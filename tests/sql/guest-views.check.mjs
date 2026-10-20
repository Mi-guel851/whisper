/**
 * A SIGNED-OUT READER IS STILL A READER — RUN.
 *
 * The report: "impressions are still staying 0 even after applying the SQL".
 * The SQL was fine. `public_feed_post_views.viewer_id` is `not null references
 * profiles(id)`, so an anonymous reader has no representation at all — the
 * ledger that the whole counter rests on can only ever contain signed-in people.
 *
 * 202610200005 adds a guest ledger with the same dedupe rule and a trigger that
 * folds into the same `view_count`. This runs it against a real Postgres and
 * proves:
 *
 *   1. one guest row per post per visitor key — a repeat read is a no-op;
 *   2. the counter moves once per guest, not once per request;
 *   3. a second visitor is a second view;
 *   4. both ledgers add up into one number;
 *   5. the backfill only ever raises a counter;
 *   6. the file is re-runnable.
 *
 * HOW TO RUN IT (PGlite is deliberately not an app dependency):
 *
 *   npm i --no-save @electric-sql/pglite
 *   node tests/sql/guest-views.check.mjs
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, "..", "..");
const MIGRATION = path.join(root, "supabase/migrations/202610200005_public_feed_guest_views.sql");
const SCHEMA = readFileSync(path.join(here, "feed-impressions.schema.sql"), "utf8");

let PGlite;
try {
  ({ PGlite } = await import("@electric-sql/pglite"));
} catch {
  console.log(
    "SKIP sql: guest views — PGlite is not installed.\n" +
      "     npm i --no-save @electric-sql/pglite && node tests/sql/guest-views.check.mjs"
  );
  process.exit(0);
}

const migration = readFileSync(MIGRATION, "utf8");

const AUTHOR = "11111111-1111-1111-1111-111111111111";
const MEMBER = "22222222-2222-2222-2222-222222222222";
const POST_ONE = "aaaaaaaa-0000-0000-0000-000000000001";
const POST_TWO = "aaaaaaaa-0000-0000-0000-000000000002";

const VISITOR_A = "bbbbbbbb-0000-0000-0000-00000000000a";
const VISITOR_B = "bbbbbbbb-0000-0000-0000-00000000000b";

function assert(condition, message) {
  if (!condition) {
    console.error(`FAIL: ${message}`);
    process.exit(1);
  }
}

const db = new PGlite();
await db.exec(SCHEMA);
await db.exec(`insert into public.profiles (id) values ('${AUTHOR}'), ('${MEMBER}');`);
await db.exec(`
  insert into public.public_feed_posts (id, author_id, body, expires_at)
  values
    ('${POST_ONE}', '${AUTHOR}', 'first', now() + interval '1 day'),
    ('${POST_TWO}', '${AUTHOR}', 'second', now() + interval '1 day');
`);

/* Nothing in the stub has a guest ledger yet — that is the state the report's
   database was in. */
const before = await db.query(
  `select to_regclass('public.public_feed_post_guest_views') as t`
);
assert(before.rows[0].t === null, "the guest ledger must not exist before the migration");

await db.exec(migration);

/* ------------------------------------------------------------------ 1 and 2 */
const guestInsert = (postId, key) =>
  db.query(
    `insert into public.public_feed_post_guest_views (post_id, visitor_key)
     values ($1, $2)
     on conflict (post_id, visitor_key) do nothing`,
    [postId, key]
  );

await guestInsert(POST_ONE, VISITOR_A);
let count = await db.query(`select view_count from public.public_feed_posts where id = $1`, [POST_ONE]);
assert(Number(count.rows[0].view_count) === 1, `one guest, one view (got ${count.rows[0].view_count})`);

/* The refresh case: same browser, same post, three more times. */
await guestInsert(POST_ONE, VISITOR_A);
await guestInsert(POST_ONE, VISITOR_A);
await guestInsert(POST_ONE, VISITOR_A);
count = await db.query(`select view_count from public.public_feed_posts where id = $1`, [POST_ONE]);
assert(
  Number(count.rows[0].view_count) === 1,
  `a refresh must not inflate the counter (got ${count.rows[0].view_count})`
);

/* ---------------------------------------------------------------------- 3 */
await guestInsert(POST_ONE, VISITOR_B);
count = await db.query(`select view_count from public.public_feed_posts where id = $1`, [POST_ONE]);
assert(Number(count.rows[0].view_count) === 2, `a second visitor is a second view (got ${count.rows[0].view_count})`);

/* ---------------------------------------------------------------------- 4 */
/* A signed-in reader on the same post, through the original ledger. */
await db.query(
  `insert into public.public_feed_post_views (post_id, viewer_id) values ($1, $2)
   on conflict (post_id, viewer_id) do nothing`,
  [POST_ONE, MEMBER]
);
count = await db.query(`select view_count from public.public_feed_posts where id = $1`, [POST_ONE]);
assert(
  Number(count.rows[0].view_count) === 3,
  `both ledgers must fold into one number (got ${count.rows[0].view_count})`
);

/* A guest opens the feed and reads both posts: each counts once. */
await guestInsert(POST_TWO, VISITOR_A);
const two = await db.query(`select view_count from public.public_feed_posts where id = $1`, [POST_TWO]);
assert(Number(two.rows[0].view_count) === 1, `opening the feed counts the post (got ${two.rows[0].view_count})`);

/* ---------------------------------------------------------------------- 5 */
/* The backfill only raises. A counter already ahead of the ledgers is left
   alone — that is the only safe direction on a database whose recording was
   broken. */
await db.exec(`update public.public_feed_posts set view_count = 99 where id = '${POST_TWO}';`);
await db.exec(migration);
const rerun = await db.query(`select view_count from public.public_feed_posts where id = $1`, [POST_TWO]);
assert(Number(rerun.rows[0].view_count) === 99, `the backfill must never lower a counter (got ${rerun.rows[0].view_count})`);

/* The backfill does raise a counter that is behind the ledgers. */
await db.exec(`update public.public_feed_posts set view_count = 0 where id = '${POST_ONE}';`);
await db.exec(migration);
const raised = await db.query(`select view_count from public.public_feed_posts where id = $1`, [POST_ONE]);
assert(Number(raised.rows[0].view_count) === 3, `the backfill must raise a behind counter (got ${raised.rows[0].view_count})`);

/* ---------------------------------------------------------------------- 6 */
await db.exec(migration);
const triggers = await db.query(
  `select tgname from pg_trigger
    where tgrelid = 'public.public_feed_post_guest_views'::regclass and not tgisinternal`
);
assert(
  triggers.rows.some((row) => row.tgname === "public_feed_guest_view_count_trigger"),
  "the guest counter trigger must exist after a second run"
);
const rows = await db.query(`select count(*)::int as n from public.public_feed_post_guest_views`);
assert(rows.rows[0].n === 3, `re-running must not duplicate ledger rows (got ${rows.rows[0].n})`);

/* RLS on, no policy: the guest ledger is service-role-only by construction. */
const rls = await db.query(
  `select relrowsecurity from pg_class where oid = 'public.public_feed_post_guest_views'::regclass`
);
assert(rls.rows[0].relrowsecurity === true, "the guest ledger must have RLS enabled");

console.log("guest-views: ok");
