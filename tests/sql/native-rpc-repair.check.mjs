/**
 * THE NATIVE RPC REPAIR, RUN — the schema-cache warning, reproduced and closed.
 *
 * Why this exists: the native console reported
 *
 *   Could not find the function public.inbox_message_previews
 *   (p_conversation_ids) in the schema cache
 *   [feed] impression batch failed: impressions were not recorded
 *
 * The function has existed in the repo since 202609100004; the live project
 * had simply never applied it, and the fallback paths (correctly) carried
 * the app while saying so on every repaint. 202610220001 is the single
 * file that restores the whole surface. This check proves, against a real
 * Postgres (PGlite) starting from that project's state:
 *
 *   1. BEFORE — none of the four RPCs exist (the reported state).
 *   2. RUN 202610220001 — afterwards all four answer, with the membership
 *      rules their definer bodies owe (a non-member sees no preview, no
 *      unread count, no conversation).
 *   3. Views land through the recorder: once per viewer, never for the
 *      author, folded into `view_count` by the trigger the file installs.
 *   4. The whole file is re-runnable and the second run changes nothing.
 *
 * HOW TO RUN IT (PGlite is deliberately not an app dependency):
 *
 *   npm i --no-save @electric-sql/pglite
 *   node tests/sql/native-rpc-repair.check.mjs
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, "..", "..");
const MIGRATION = path.join(root, "supabase/migrations/202610220001_repair_native_rpc_surface.sql");
const SCHEMA = readFileSync(path.join(here, "native-rpc-repair.schema.sql"), "utf8");

let PGlite;
try {
  ({ PGlite } = await import("@electric-sql/pglite"));
} catch {
  console.log(
    "SKIP sql: native RPC repair — PGlite is not installed.\n" +
      "     npm i --no-save @electric-sql/pglite && node tests/sql/native-rpc-repair.check.mjs"
  );
  process.exit(0);
}

const migration = readFileSync(MIGRATION, "utf8");

const ALICE = "11111111-1111-1111-1111-111111111111";
const BOB = "22222222-2222-2222-2222-222222222222";
const EVE = "33333333-3333-3333-3333-333333333333";
const CONVERSATION = "bbbbbbbb-0000-0000-0000-000000000001";
const POST = "aaaaaaaa-0000-0000-0000-000000000001";

function assert(condition, message) {
  if (!condition) {
    console.error(`FAIL: ${message}`);
    process.exit(1);
  }
}

const db = new PGlite();
await db.exec(SCHEMA);
await db.exec(`insert into public.profiles (id) values ('${ALICE}'), ('${BOB}'), ('${EVE}');`);
await db.exec(
  `insert into public.conversations (id, user_a, user_b) values ('${CONVERSATION}', '${ALICE}', '${BOB}');`
);
await db.exec(`
  insert into public.direct_messages (conversation_id, sender_id, content, created_at) values
    ('${CONVERSATION}', '${BOB}', 'first', now() - interval '2 minutes'),
    ('${CONVERSATION}', '${BOB}', 'latest', now() - interval '1 minute');
  insert into public.public_feed_posts (id, author_id, body) values ('${POST}', '${ALICE}', 'hello');
`);

async function as(uid, sql) {
  await db.exec(`select set_config('test.uid', '${uid}', false);`);
  return db.query(sql);
}

async function rpcCount(name) {
  const { rows } = await db.query(`select count(*)::int as n from pg_proc where proname = $1`, [name]);
  return rows[0].n;
}

/* ------------------------------------------------------------------------- *
 *  1. The reported state: the RPCs are not there.
 * ------------------------------------------------------------------------- */

for (const name of [
  "inbox_conversations",
  "inbox_message_previews",
  "unread_message_counts",
  "record_public_feed_impressions",
]) {
  assert((await rpcCount(name)) === 0, `${name} should not exist before the repair`);
}

/* ------------------------------------------------------------------------- *
 *  2. The repair, and the membership rules.
 * ------------------------------------------------------------------------- */

await db.exec(migration);

for (const name of [
  "inbox_conversations",
  "inbox_message_previews",
  "unread_message_counts",
  "record_public_feed_impressions",
]) {
  assert((await rpcCount(name)) === 1, `${name} must exist after the repair`);
}

{
  const { rows } = await as(
    ALICE,
    `select content from public.inbox_message_previews(array['${CONVERSATION}']::uuid[])`
  );
  assert(rows.length === 1 && rows[0].content === "latest", "preview is the newest message, one row only");

  const counts = await as(ALICE, `select * from public.unread_message_counts(array['${CONVERSATION}']::uuid[])`);
  assert(counts.rows.length === 1 && Number(counts.rows[0].unread) === 2, "both of Bob's messages are unread for Alice");

  const inbox = await as(ALICE, `select id from public.inbox_conversations()`);
  assert(inbox.rows.length === 1, "Alice sees her conversation in the inbox list");

  const evePreview = await as(EVE, `select * from public.inbox_message_previews(array['${CONVERSATION}']::uuid[])`);
  assert(evePreview.rows.length === 0, "a non-member gets no preview");
  const eveCounts = await as(EVE, `select * from public.unread_message_counts(array['${CONVERSATION}']::uuid[])`);
  assert(eveCounts.rows.length === 0, "a non-member gets no unread count");
  const eveInbox = await as(EVE, `select * from public.inbox_conversations()`);
  assert(eveInbox.rows.length === 0, "a non-member gets no inbox row");
}

/* ------------------------------------------------------------------------- *
 *  3. Views land: once per viewer, never the author, counter folded in.
 * ------------------------------------------------------------------------- */

{
  await as(BOB, `select * from public.record_public_feed_impressions(array['${POST}']::uuid[])`);
  await as(BOB, `select * from public.record_public_feed_impressions(array['${POST}']::uuid[])`);
  await as(ALICE, `select * from public.record_public_feed_impressions(array['${POST}']::uuid[])`);

  const { rows } = await db.query(`select view_count from public.public_feed_posts where id = '${POST}'`);
  assert(rows[0].view_count === 1, `view_count should be 1 (repeat + author excluded), got ${rows[0].view_count}`);
}

/* ------------------------------------------------------------------------- *
 *  4. Re-runnable: a second application changes nothing.
 * ------------------------------------------------------------------------- */

await db.exec(migration);

{
  const { rows } = await db.query(`select view_count from public.public_feed_posts where id = '${POST}'`);
  assert(rows[0].view_count === 1, "re-running the repair must not move the counter");
  const { rows: previews } = await as(
    ALICE,
    `select content from public.inbox_message_previews(array['${CONVERSATION}']::uuid[])`
  );
  assert(previews.length === 1 && previews[0].content === "latest", "previews still answer after re-run");
}

console.log("PASS sql: native RPC repair — inbox RPCs restored, views record, file re-runnable.");
