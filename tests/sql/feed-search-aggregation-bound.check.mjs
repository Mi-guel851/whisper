import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

/* Equivalence check for 202612310005_feed_search_aggregation_bound.sql:
 * the bounded public_feed_search must return byte-identical rows to the
 * 202610210002 original across sorts/filters on a fixture with nested
 * replies, likes on non-candidate posts, polls, blocks and reports.
 * Run: node tests/sql/feed-search-aggregation-bound.check.mjs */

let PGlite;
try { ({ PGlite } = await import("@electric-sql/pglite")); }
catch { console.log("SKIP sql: feed search bound — install @electric-sql/pglite"); process.exit(0); }

const read = (name) => readFileSync(new URL(`../../supabase/migrations/${name}`, import.meta.url), "utf8");
const original = read("202610210002_feed_search_filters.sql");
const bounded = read("202612310005_feed_search_aggregation_bound.sql");
const fnOf = (sql) => sql.slice(
  sql.indexOf("create or replace function public.public_feed_search("),
  sql.indexOf("$fn$;") + "$fn$;".length,
);

const db = new PGlite();
const sql = async (query, args) => (await db.query(query, args)).rows;
const ok = (value, label) => { assert.ok(value, label); console.log(`  ok  ${label}`); };
const uid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ME = uid(100);

await db.exec(`
  create role anon nologin;
  create role authenticated nologin;
  grant usage on schema public to anon, authenticated;
  create schema auth;
  create function auth.uid() returns uuid language sql stable as $$ select '${ME}'::uuid $$;
  create table public.profiles (id uuid primary key, username text, is_verified boolean default false, verification_expires_at timestamptz);
  create table public.blocked_users (user_id uuid, blocked_user_id uuid);
  create table public.public_feed_reports (post_id uuid, reporter_id uuid);
  create table public.public_feed_posts (
    id uuid primary key, author_id uuid, body text, whisper_link text,
    created_at timestamptz default now(), edited_at timestamptz,
    expires_at timestamptz default now() + interval '1 day',
    parent_post_id uuid, view_count integer default 0, topic text,
    image_path text, image_preview text, is_view_once boolean default false,
    poll_options text[], author_role text, featured boolean default false,
    hidden boolean default false
  );
  create table public.public_feed_likes (post_id uuid, user_id uuid, created_at timestamptz default now());
  create table public.public_feed_post_views (post_id uuid, viewer_id uuid);
  create table public.public_feed_post_image_views (post_id uuid, viewer_id uuid);
  create table public.public_feed_poll_votes (post_id uuid, user_id uuid, option_index integer);
  insert into public.profiles values ('${ME}', 'me', true, now() + interval '1 day'),
    ('${uid(1)}', 'alice', false, null), ('${uid(2)}', 'bob', false, null), ('${uid(3)}', 'mallory', false, null);
  insert into public.blocked_users values ('${ME}', '${uid(3)}');
`);
/* Roots: alice (poll, topic x), bob (topic y), mallory (blocked), expired, hidden. */
await db.exec(`
  insert into public.public_feed_posts (id, author_id, body, topic, poll_options, view_count, created_at) values
    ('${uid(11)}', '${uid(1)}', 'hello world', 'x', array['a','b'], 50, now() - interval '2 hours'),
    ('${uid(12)}', '${uid(2)}', 'another post https://example.com', 'y', null, 5, now() - interval '1 hour'),
    ('${uid(13)}', '${uid(3)}', 'blocked author', 'x', null, 999, now()),
    ('${uid(14)}', '${uid(1)}', 'expired', 'x', null, 0, now() - interval '2 days');
  update public.public_feed_posts set expires_at = now() - interval '1 hour' where id = '${uid(14)}';
  insert into public.public_feed_posts (id, author_id, body, topic, hidden) values
    ('${uid(15)}', '${uid(1)}', 'hidden', 'x', true);
  -- Nested replies under alice + bob, plus replies under blocked/expired roots.
  insert into public.public_feed_posts (id, author_id, body, parent_post_id, created_at) values
    ('${uid(21)}', '${uid(2)}', 'reply1', '${uid(11)}', now() - interval '30 minutes'),
    ('${uid(22)}', '${uid(1)}', 'reply2', '${uid(21)}', now() - interval '20 minutes'),
    ('${uid(23)}', '${uid(1)}', 'reply3', '${uid(12)}', now() - interval '10 minutes'),
    ('${uid(24)}', '${uid(1)}', 'reply-blocked', '${uid(13)}', now()),
    ('${uid(25)}', '${uid(1)}', 'reply-expired', '${uid(14)}', now());
  insert into public.public_feed_likes (post_id, user_id, created_at) values
    ('${uid(11)}', '${ME}', now()), ('${uid(11)}', '${uid(2)}', now() - interval '1 day'),
    ('${uid(12)}', '${uid(1)}', now()),
    ('${uid(13)}', '${uid(1)}', now()), ('${uid(14)}', '${uid(1)}', now()),
    ('${uid(21)}', '${uid(1)}', now());
  insert into public.public_feed_poll_votes values ('${uid(11)}', '${ME}', 1), ('${uid(11)}', '${uid(2)}', 0);
  insert into public.public_feed_post_views values ('${uid(11)}', '${ME}');
`);

const calls = [
  ["new", null, null], ["trending", null, null], ["discussed", null, null],
  ["for_you", null, null], ["new", "x", null], ["new", null, "hello"],
  ["trending", "y", "post"],
];
const runAll = async () => {
  const out = [];
  for (const [sort, topic, search] of calls) {
    out.push(await sql(
      "select * from public.public_feed_search($1, $2, $3, 10, 0, null, null, null, null, null, null, null, false)",
      [sort, topic, search],
    ));
  }
  out.push(await sql(
    "select * from public.public_feed_search('new', null, null, 10, 0, 'alice', null, true, null, 1, null, null, false)"));
  /* rank_score embeds now() (age decay), so it drifts between the two
     runs; row identity/order/counts are the equivalence claim. */
  return JSON.stringify(out, (key, value) => (key === "rank_score" ? undefined : value));
};

await db.exec(fnOf(original));
const before = await runAll();
await db.exec(bounded);
const after = await runAll();
ok(before === after, "bounded function returns identical rows across sorts/filters");
await db.exec(bounded); // idempotent
ok((await runAll()) === before, "re-apply idempotent, still identical");

const rows = await sql("select id, like_count, reply_count, poll_counts from public.public_feed_search('new', null, null, 10, 0)");
const alice = rows.find((r) => r.id === uid(11));
ok(alice.like_count === 2 && alice.reply_count === 2 && JSON.stringify(alice.poll_counts) === "[1,1]",
  "counts correct (nested replies, poll tallies)");
ok(!rows.some((r) => r.id === uid(13) || r.id === uid(14) || r.id === uid(15)),
  "blocked/expired/hidden roots absent");

const idx = await sql("select indexname from pg_indexes where indexname = 'public_feed_likes_post_created_idx'");
ok(idx.length === 1, "likes post_id index created");

console.log("feed-search-aggregation-bound.check: all ok");
