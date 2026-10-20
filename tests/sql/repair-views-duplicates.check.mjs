/**
 * THE REPAIR, RUN — duplicate alerts stop being possible, and views land.
 *
 * Why this exists: the report was "migration applied, analytics still not
 * counting, notifications firing twice". Both halves are invisible in source
 * review, because the earlier migrations look correct — they were written for
 * the objects this repo can see, and a live project carries triggers from
 * migrations it skipped and hotfixes that were never committed.
 *
 * What this check proves against a real Postgres (PGlite), starting from a
 * project in exactly that state:
 *
 *   1. BEFORE — one post produces three notification rows per reader and the
 *      feed also fires the legacy broadcast push. The bug, reproduced.
 *   2. RUN 202610200004 — it applies cleanly to that state and prunes the
 *      duplicate rows already in the table.
 *   3. AFTER — one post produces one row; the legacy and hotfix triggers are
 *      gone; the canonical new-post and reply triggers both survive.
 *   4. The table itself now refuses a duplicate, so re-attaching a trigger by
 *      hand (what a hotfix does) cannot double an alert again.
 *   5. Views: the recorder exists, a repeat view is a no-op, the author never
 *      counts, `view_count` matches the ledger, and the backfill only ever
 *      raises a counter.
 *   6. The whole file is re-runnable.
 *
 * HOW TO RUN IT (PGlite is deliberately not an app dependency):
 *
 *   npm i --no-save @electric-sql/pglite
 *   node tests/sql/repair-views-duplicates.check.mjs
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, "..", "..");
const MIGRATION = path.join(
  root,
  "supabase/migrations/202610200004_repair_views_and_duplicate_notifications.sql"
);
const SCHEMA = readFileSync(path.join(here, "repair-views-duplicates.schema.sql"), "utf8");

let PGlite;
try {
  ({ PGlite } = await import("@electric-sql/pglite"));
} catch {
  console.log(
    "SKIP sql: repair views + duplicate notifications — PGlite is not installed.\n" +
      "     npm i --no-save @electric-sql/pglite && node tests/sql/repair-views-duplicates.check.mjs"
  );
  process.exit(0);
}

const migration = readFileSync(MIGRATION, "utf8");

const AUTHOR = "11111111-1111-1111-1111-111111111111";
const READER = "22222222-2222-2222-2222-222222222222";
const OTHER = "33333333-3333-3333-3333-333333333333";
const POST_ONE = "aaaaaaaa-0000-0000-0000-000000000001";
const POST_TWO = "aaaaaaaa-0000-0000-0000-000000000002";

function assert(condition, message) {
  if (!condition) {
    console.error(`FAIL: ${message}`);
    process.exit(1);
  }
}

async function freshDatabase() {
  const db = new PGlite();
  await db.exec(SCHEMA);
  await db.exec(
    `insert into public.profiles (id) values ('${AUTHOR}'), ('${READER}'), ('${OTHER}');`
  );
  return db;
}

async function triggersOn(db, table) {
  const { rows } = await db.query(
    `select tgname from pg_trigger
      where tgrelid = $1::regclass and not tgisinternal
      order by tgname`,
    [`public.${table}`]
  );
  return rows.map((row) => row.tgname);
}

async function as(db, uid, sql, params) {
  await db.exec(`select set_config('test.uid', '${uid}', false);`);
  return params ? db.query(sql, params) : db.query(sql);
}

async function notificationRows(db, postId) {
  const { rows } = await db.query(
    `select user_id, count(*)::int as n
       from public.notifications
      where source_id = $1
      group by user_id
      order by user_id`,
    [postId]
  );
  return rows;
}

let db = await freshDatabase();

/* ------------------------------------------------------------------------- *
 *  1. The reported state: one post, three rows per reader
 * ------------------------------------------------------------------------- */

await db.exec(
  `insert into public.public_feed_posts (id, author_id, body) values ('${POST_ONE}', '${AUTHOR}', 'hello');`
);

const before = await notificationRows(db, POST_ONE);
assert(before.length === 2, `two readers should be notified, got ${before.length}`);
assert(
  before.every((row) => row.n === 3),
  `BEFORE: each reader should have 3 duplicate rows (got ${before.map((r) => r.n).join(",")})`
);

const beforeTriggers = await triggersOn(db, "public_feed_posts");
assert(beforeTriggers.includes("deliver_feed_post_push_trigger"), "BEFORE: legacy push trigger present");
assert(beforeTriggers.includes("hotfix_feed_trigger"), "BEFORE: hotfix writer present");

/* ------------------------------------------------------------------------- *
 *  2. Apply the repair
 * ------------------------------------------------------------------------- */

await db.exec(migration);

/* ------------------------------------------------------------------------- *
 *  3. One writer per event, and the duplicates already in the table are gone
 * ------------------------------------------------------------------------- */

const afterTriggers = await triggersOn(db, "public_feed_posts");
assert(
  afterTriggers.includes("public_feed_notification_trigger"),
  "canonical new-post trigger must survive"
);
assert(
  afterTriggers.includes("feed_reply_notification_trigger"),
  "reply trigger is a different event and must survive"
);
assert(
  !afterTriggers.includes("notify_public_feed_post_trigger"),
  "legacy notify_public_feed_post trigger must be dropped"
);
assert(!afterTriggers.includes("hotfix_feed_trigger"), "unlisted hotfix writer must be dropped");
assert(
  !afterTriggers.includes("deliver_feed_post_push_trigger"),
  "legacy broadcast push trigger must be dropped"
);

/* A DELETE-trigger cleanup on the same table must survive the sweep: it is not
   a second alert, it is the removal of a withdrawn one. */
const friendTriggers = await triggersOn(db, "friend_requests");
assert(
  friendTriggers.includes("friend_request_delete_purge"),
  "the AFTER DELETE purge trigger must survive the notification sweep"
);
assert(
  friendTriggers.includes("friend_request_event_trigger"),
  "the canonical friend-request writer must survive"
);

const { rows: fnRows } = await db.query(
  `select count(*)::int as n from pg_proc where proname = 'deliver_feed_post_push'`
);
assert(fnRows[0].n === 0, "deliver_feed_post_push() must be dropped");

const pruned = await notificationRows(db, POST_ONE);
assert(
  pruned.length === 2 && pruned.every((row) => row.n === 1),
  `AFTER: exactly one row per reader (got ${pruned.map((r) => r.n).join(",")})`
);

const dupes = await as(
  db,
  AUTHOR,
  `select count(*)::int as n from (
     select user_id, type, source_id, count(*)
       from public.notifications
      where source_id is not null
      group by 1, 2, 3
     having count(*) > 1
   ) d`
);
assert(dupes.rows[0].n === 0, "no (user, type, source) group may hold more than one row");

/* A new post, on the repaired layout: one row per reader. */
await db.exec(
  `insert into public.public_feed_posts (id, author_id, body) values ('${POST_TWO}', '${AUTHOR}', 'again');`
);
const fresh = await notificationRows(db, POST_TWO);
assert(
  fresh.length === 2 && fresh.every((row) => row.n === 1),
  `AFTER: a new post notifies each reader exactly once (got ${fresh.map((r) => r.n).join(",")})`
);

/* ------------------------------------------------------------------------- *
 *  4. The table refuses a duplicate even if a trigger is re-attached by hand
 * ------------------------------------------------------------------------- */

await db.exec(`
  create or replace function public.temp_reregistered_writer()
  returns trigger language plpgsql security definer set search_path = public as $$
  begin
    insert into public.notifications (user_id, type, title, source_id)
    select p.id, 'public_feed', 'New public post', new.id
    from public.profiles p
    where p.id <> new.author_id;
    return new;
  end;
  $$;

  create trigger temp_reregistered_writer_trigger
    after insert on public.public_feed_posts
    for each row execute function public.temp_reregistered_writer();
`);

await db.exec(
  `insert into public.public_feed_posts (id, author_id, body)
   values ('aaaaaaaa-0000-0000-0000-000000000003', '${AUTHOR}', 'third');`
);
const third = await notificationRows(db, "aaaaaaaa-0000-0000-0000-000000000003");
assert(
  third.every((row) => row.n === 1),
  `a re-attached writer must not double an alert (got ${third.map((r) => r.n).join(",")})`
);

/* ------------------------------------------------------------------------- *
 *  5. Views: the ledger, the recorder, the counter
 * ------------------------------------------------------------------------- */

const { rows: ledger } = await db.query(
  `select count(*)::int as n from public.public_feed_post_views`
);
assert(ledger[0].n === 0, "ledger starts empty");

const recorder = await db.query(`select 1 from pg_proc where proname = 'record_public_feed_impressions'`);
assert(recorder.rows.length === 1, "record_public_feed_impressions must exist after the repair");

/* Reader views both of the author's posts: two rows, counters = 1 each. */
await as(
  db,
  READER,
  `select * from public.record_public_feed_impressions(array['${POST_ONE}','${POST_TWO}']::uuid[])`
);

/* Same view again, plus a repeat of an id inside the same batch: no-op, no error. */
await as(
  db,
  READER,
  `select * from public.record_public_feed_impressions(array['${POST_ONE}','${POST_ONE}']::uuid[])`
);

/* The author's own view must never count. */
await as(
  db,
  AUTHOR,
  `select * from public.record_public_feed_impressions(array['${POST_ONE}']::uuid[])`
);

/* A second reader does count. */
await as(
  db,
  OTHER,
  `select * from public.record_public_feed_impressions(array['${POST_ONE}']::uuid[])`
);

const { rows: counts } = await db.query(
  `select id, view_count from public.public_feed_posts
    where id in ($1, $2) order by id`,
  [POST_ONE, POST_TWO]
);
assert(Number(counts[0].view_count) === 2, `POST_ONE should have 2 views, got ${counts[0].view_count}`);
assert(Number(counts[1].view_count) === 1, `POST_TWO should have 1 view, got ${counts[1].view_count}`);

const { rows: ledgerRows } = await db.query(
  `select post_id, count(*)::int as n from public.public_feed_post_views group by 1 order by 1`
);
assert(ledgerRows.length === 2, "two posts must have ledger rows");
assert(
  ledgerRows.find((row) => row.post_id === POST_ONE).n === 2,
  "the ledger must hold one row per distinct viewer"
);

/* The backfill is monotonic: a counter that is already higher is not lowered. */
await db.exec(`update public.public_feed_posts set view_count = 99 where id = '${POST_TWO}';`);
await db.exec(migration);
const { rows: afterRerun } = await db.query(
  `select view_count from public.public_feed_posts where id = $1`,
  [POST_TWO]
);
assert(
  Number(afterRerun[0].view_count) === 99,
  `the backfill must never lower a counter (got ${afterRerun[0].view_count})`
);

/* ------------------------------------------------------------------------- *
 *  6. Re-runnable, end to end, on an already-repaired database
 * ------------------------------------------------------------------------- */

await db.exec(migration);
const triggersAgain = await triggersOn(db, "public_feed_posts");
assert(
  triggersAgain.includes("public_feed_notification_trigger"),
  "the repair must not drop the canonical trigger when run twice"
);
const again = await notificationRows(db, POST_ONE);
assert(again.every((row) => row.n === 1), "a second run must not create duplicates");

console.log("repair-views-duplicates: ok");
