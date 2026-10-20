/**
 * THE IMPRESSION RECORDER, RUN — and the bug it was shipped to fix, reproduced.
 *
 * Why this exists: "analytics isn't recording" is invisible in source review.
 * `record_public_feed_impressions` looked correct in both of the migrations that
 * re-created it; the flaw was that a repeat view collided with the ledger's
 * primary key and Postgres aborted the whole insert, so a batch was lost
 * wholesale. Only running it shows that.
 *
 * The check does three things:
 *   1. reproduces the failure on the shape that shipped (no conflict guard):
 *      the second call raises 23505 and takes the rest of the batch with it;
 *   2. runs 202610200003_feed_analytics_recording.sql and proves the same calls
 *      now land — the repeat view is a no-op, and a new post in the same batch
 *      is still counted;
 *   3. proves the author does not count toward their own post, and that the
 *      `view_count` trigger folds each landing row into the counter the UI reads.
 *
 * HOW TO RUN IT (PGlite is deliberately not an app dependency):
 *
 *   npm i --no-save @electric-sql/pglite
 *   node tests/sql/feed-impressions.check.mjs
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, "..", "..");
const MIGRATION = path.join(root, "supabase/migrations/202610200003_feed_analytics_recording.sql");
const SCHEMA = readFileSync(path.join(here, "feed-impressions.schema.sql"), "utf8");

let PGlite;
try {
  ({ PGlite } = await import("@electric-sql/pglite"));
} catch {
  console.log(
    "SKIP sql: feed impressions — PGlite is not installed.\n" +
      "     npm i --no-save @electric-sql/pglite && node tests/sql/feed-impressions.check.mjs"
  );
  process.exit(0);
}

const migration = readFileSync(MIGRATION, "utf8");

const AUTHOR = "11111111-1111-1111-1111-111111111111";
const VIEWER = "22222222-2222-2222-2222-222222222222";
const POST_ONE = "aaaaaaaa-0000-0000-0000-000000000001";
const POST_TWO = "aaaaaaaa-0000-0000-0000-000000000002";

let db;

async function freshDatabase() {
  db = new PGlite();
  await db.exec(SCHEMA);
  await db.exec(`insert into public.profiles (id) values ('${AUTHOR}'), ('${VIEWER}');`);
  await db.exec(`
    insert into public.public_feed_posts (id, author_id, body, expires_at)
    values
      ('${POST_ONE}', '${AUTHOR}', 'first post', now() + interval '1 day'),
      ('${POST_TWO}', '${AUTHOR}', 'second post', now() + interval '1 day');
  `);
}

async function as(uid, sql) {
  await db.exec(`select set_config('test.uid', '${uid}', false);`);
  return db.exec(sql);
}

async function countOf(postId) {
  const result = await db.query(`select view_count from public.public_feed_posts where id = $1`, [postId]);
  return result.rows[0].view_count;
}

function assert(condition, message) {
  if (!condition) {
    console.error(`FAIL: ${message}`);
    process.exit(1);
  }
}

/* ---------------------------------------------------------------------------
 * 1. The shipped shape fails, and fails the whole batch.
 * ------------------------------------------------------------------------ */

const brokenFunction = `
create or replace function public.record_public_feed_impressions(post_ids uuid[])
returns table (post_id uuid, view_count integer)
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); batch uuid[];
begin
  if v_uid is null then return; end if;
  batch := post_ids[1:200];
  insert into public.public_feed_post_views (post_id, viewer_id)
  select p.id, v_uid from public.public_feed_posts p
  where p.id = any(batch)
    and p.expires_at > now()
    and not exists (
      select 1 from public.public_feed_post_views v
      where v.post_id = p.id and v.viewer_id = v_uid
        and v.created_at > now() - interval '2 seconds'
    );
  return query select p.id, p.view_count from public.public_feed_posts p where p.id = any(batch);
end;
$$;
`;

await freshDatabase();
await db.exec(brokenFunction);

await as(VIEWER, `select * from public.record_public_feed_impressions(array['${POST_ONE}']::uuid[]);`);
assert((await countOf(POST_ONE)) === 1, "the first view lands on the shipped function");

/* Move the ledger row outside the 2-second window: this is the state of any
   account that has scrolled the feed for more than a moment. */
await db.exec(`update public.public_feed_post_views set created_at = now() - interval '1 hour';`);

let batchFailed = false;
try {
  await as(
    VIEWER,
    `select * from public.record_public_feed_impressions(array['${POST_ONE}','${POST_TWO}']::uuid[]);`
  );
} catch (error) {
  batchFailed = /duplicate key|23505/i.test(String(error?.message ?? error));
}
assert(batchFailed, "the shipped function raises a unique violation on a repeat view");
assert((await countOf(POST_TWO)) === 0, "…and the unseen post in the same batch is lost with it");

/* ---------------------------------------------------------------------------
 * 2. The migration fixes it.
 * ------------------------------------------------------------------------ */

await freshDatabase();
await db.exec(migration);

await as(VIEWER, `select * from public.record_public_feed_impressions(array['${POST_ONE}']::uuid[]);`);
assert((await countOf(POST_ONE)) === 1, "a view increments the counter once");

await db.exec(`update public.public_feed_post_views set created_at = now() - interval '1 hour';`);
await as(
  VIEWER,
  `select * from public.record_public_feed_impressions(array['${POST_ONE}','${POST_TWO}']::uuid[]);`
);
assert((await countOf(POST_ONE)) === 1, "a repeat view is a no-op, not an error");
assert((await countOf(POST_TWO)) === 1, "the new post in that batch still counts");

/* The same id twice in one batch is one view, not a violation. */
await db.exec(`delete from public.public_feed_post_views where post_id = '${POST_TWO}';`);
await db.exec(`update public.public_feed_posts set view_count = 0 where id = '${POST_TWO}';`);
await as(
  VIEWER,
  `select * from public.record_public_feed_impressions(array['${POST_TWO}','${POST_TWO}']::uuid[]);`
);
assert((await countOf(POST_TWO)) === 1, "a duplicated id in the batch counts once");

/* ---------------------------------------------------------------------------
 * 3. An author never counts toward their own post.
 * ------------------------------------------------------------------------ */

await as(AUTHOR, `select * from public.record_public_feed_impressions(array['${POST_ONE}']::uuid[]);`);
assert((await countOf(POST_ONE)) === 1, "the author's own view is not counted");

const rows = await db.query(`select viewer_id from public.public_feed_post_views where post_id = $1`, [POST_ONE]);
assert(rows.rows.length === 1, "one ledger row, from the reader — not the author");

console.log("feed-impressions: ok");
