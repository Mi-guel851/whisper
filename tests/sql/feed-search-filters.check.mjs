/**
 * THE SEARCH-FILTER MIGRATION, RUN.
 *
 * Every other search test in this repository reads source text. This one
 * executes the SQL against a real Postgres (PGlite — Postgres compiled to
 * WebAssembly) on the stub schema next to it, because a filter is a claim about
 * which ROWS come back and no amount of reading `and (p_has_poll is not true
 * or ...)` proves a row was excluded for the reason the comment says.
 *
 * Three specific defects it exists to catch, all of which read as correct:
 *
 *   1. a filter applied AFTER `limit` — the page would come back short (or
 *      empty) even though matching posts exist further down the ranking. That
 *      is the bug that makes a search box feel broken. The check asks for a
 *      single row and demands a match;
 *   2. `p_verified_only` answering `is_verified` without the expiry — an
 *      expired badge is not a badge;
 *   3. the wrapper `public_feed_page` quietly dropping a filter (or the whole
 *      filter set) when it calls `public_feed_search`. Both apps still call the
 *      wrapper, so a divergence there would go unnoticed by the new client code
 *      and would only show up as "search stopped working on old builds".
 *
 * HOW TO RUN IT (PGlite is not a dependency of the app, deliberately):
 *
 *   npm i --no-save @electric-sql/pglite   # keeps the lockfile's tree
 *   npm run test:sql
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, "..", "..");
const PHOTO_MODE = path.join(root, "supabase/migrations/202609280001_feed_photo_mode_and_edit.sql");
const SEARCH = path.join(root, "supabase/migrations/202610210002_feed_search_filters.sql");
const SCHEMA = readFileSync(path.join(here, "feed-search-filters.schema.sql"), "utf8");

let PGlite;
try {
  ({ PGlite } = await import("@electric-sql/pglite"));
} catch {
  console.log(
    "SKIP sql: feed search filters — PGlite is not installed.\n" +
      "     npm i --no-save @electric-sql/pglite && npm run test:sql"
  );
  process.exit(0);
}

const photoMode = readFileSync(PHOTO_MODE, "utf8");
const search = readFileSync(SEARCH, "utf8");

/* The falsification: move the has-image predicate into the projection's
   `where` … or rather, delete it, which is what "the filter was never wired
   up" looks like. The harness must notice. */
const withoutImageFilter = search.replace(
  /  and \(p_has_image is not true or r\.image_path is not null\)\n/,
  ""
);
if (withoutImageFilter === search) {
  console.error("The falsification copy could not be built — the has-image predicate moved.");
  process.exit(1);
}

const AUTHOR = "11111111-1111-1111-1111-111111111111";
const VERIFIED = "22222222-2222-2222-2222-222222222222";
const LAPSED = "33333333-3333-3333-3333-333333333333";
const VIEWER = "99999999-9999-9999-9999-999999999999";

const PLAIN = "aaaaaaaa-0000-0000-0000-000000000001";
const WITH_PHOTO = "aaaaaaaa-0000-0000-0000-000000000002";
const WITH_POLL = "aaaaaaaa-0000-0000-0000-000000000003";
const WITH_LINK = "aaaaaaaa-0000-0000-0000-000000000004";
const BY_VERIFIED = "aaaaaaaa-0000-0000-0000-000000000005";
const BY_LAPSED = "aaaaaaaa-0000-0000-0000-000000000006";

let db;
let failures = 0;
function ok(label, condition, detail = "") {
  console.log(`${condition ? "  ok  " : "  FAIL"} ${label}${condition ? "" : ` — ${detail}`}`);
  if (!condition) failures += 1;
}

async function freshDatabase(migrationSql) {
  db = new PGlite();
  await db.exec(SCHEMA);
  await db.exec(
    `create or replace function auth.uid() returns uuid language sql stable as $$ select '${VIEWER}'::uuid $$;`
  );
  /* The search migration builds on the shape the photo-mode migration leaves
     behind (is_view_once, edited_at, …), which is the order a real deployment
     applies them in. Running both is also the only way to prove the wrapper
     did not collide with the earlier definition. */
  await db.exec(photoMode);
  await db.exec(migrationSql);

  await db.exec(`
    insert into public.profiles (id, username, is_verified, verification_expires_at) values
      ('${AUTHOR}',   'plain_handle', false, null),
      ('${VERIFIED}', 'blue_check',   true,  now() + interval '30 days'),
      ('${LAPSED}',   'old_check',    true,  now() - interval '1 day');

    insert into public.public_feed_posts
      (id, author_id, body, expires_at, image_path, image_preview, poll_options, whisper_link, topic, created_at)
    values
      ('${PLAIN}',       '${AUTHOR}',   'just words',        now() + interval '1 day', null, null, null, null, 'random', now() - interval '6 hours'),
      ('${WITH_PHOTO}',  '${AUTHOR}',   'a photo post',      now() + interval '1 day', 'https://res.cloudinary.com/x/p.jpg', 'data:image/jpeg;base64,AAAA', null, null, 'random', now() - interval '5 hours'),
      ('${WITH_POLL}',   '${AUTHOR}',   'a poll post',       now() + interval '1 day', null, null, array['yes','no'], null, 'random', now() - interval '4 hours'),
      ('${WITH_LINK}',   '${AUTHOR}',   'read this',         now() + interval '1 day', null, null, null, 'https://example.com/w/1', 'random', now() - interval '3 hours'),
      ('${BY_VERIFIED}', '${VERIFIED}', 'from a blue check', now() + interval '1 day', null, null, null, null, 'random', now() - interval '2 hours'),
      ('${BY_LAPSED}',   '${LAPSED}',   'from a lapsed one', now() + interval '1 day', null, null, null, null, 'random', now() - interval '1 hour');

    insert into public.public_feed_likes (post_id, user_id) values
      ('${PLAIN}', '${AUTHOR}'),
      ('${WITH_PHOTO}', '${AUTHOR}'),
      ('${WITH_PHOTO}', '${VERIFIED}'),
      ('${WITH_PHOTO}', '${LAPSED}'),
      ('${WITH_POLL}', '${AUTHOR}'),
      ('${WITH_LINK}', '${AUTHOR}'),
      ('${BY_VERIFIED}', '${AUTHOR}'),
      ('${BY_LAPSED}', '${AUTHOR}');
  `);
}

const bodies = async (sql) => (await db.query(sql)).rows.map((row) => row.body).sort();

/* ---------------------------------------------------------------------------
 * 1. Each filter, alone
 * ------------------------------------------------------------------------ */
await freshDatabase(search);

ok(
  "no filters returns every live root post",
  (await bodies(`select body from public.public_feed_search('new', null, null, 50, 0)`)).length === 6,
  JSON.stringify(await bodies(`select body from public.public_feed_search('new', null, null, 50, 0)`))
);

ok(
  "has_image keeps only posts with a photo",
  JSON.stringify(await bodies(`select body from public.public_feed_search('new', null, null, 50, 0, null, true)`)) ===
    JSON.stringify(["a photo post"]),
  JSON.stringify(await bodies(`select body from public.public_feed_search('new', null, null, 50, 0, null, true)`))
);

ok(
  "has_poll keeps only posts with a poll",
  JSON.stringify(await bodies(`select body from public.public_feed_search('new', null, null, 50, 0, null, null, true)`)) ===
    JSON.stringify(["a poll post"])
);

ok(
  "has_link matches an attached Whisper link",
  JSON.stringify(await bodies(`select body from public.public_feed_search('new', null, null, 50, 0, null, null, null, true)`)) ===
    JSON.stringify(["read this"])
);

ok(
  "min_likes is a threshold, not an equality",
  JSON.stringify(await bodies(`select body from public.public_feed_search('new', null, null, 50, 0, null, null, null, null, 2)`)) ===
    JSON.stringify(["a photo post"])
);

ok(
  "from: matches the profile handle, case-insensitively",
  JSON.stringify(await bodies(`select body from public.public_feed_search('new', null, null, 50, 0, 'BLUE_Check')`)) ===
    JSON.stringify(["from a blue check"])
);

ok(
  "verified_only excludes a lapsed badge",
  JSON.stringify(await bodies(`select body from public.public_feed_search('new', null, null, 50, 0, null, null, null, null, null, null, null, true)`)) ===
    JSON.stringify(["from a blue check"]),
  JSON.stringify(await bodies(`select body from public.public_feed_search('new', null, null, 50, 0, null, null, null, null, null, null, null, true)`))
);

ok(
  "since/until is a half-open window",
  JSON.stringify(
    await bodies(
      `select body from public.public_feed_search('new', null, null, 50, 0, null, null, null, null, null, now() - interval '3 hours 30 minutes', now() - interval '1 hour 30 minutes')`
    )
  ) === JSON.stringify(["from a blue check", "read this"]),
  JSON.stringify(
    await bodies(
      `select body from public.public_feed_search('new', null, null, 50, 0, null, null, null, null, null, now() - interval '3 hours 30 minutes', now() - interval '1 hour 30 minutes')`
    )
  )
);

/* ---------------------------------------------------------------------------
 * 2. Filters compose, and a limit of one still returns a match
 * ------------------------------------------------------------------------ */
ok(
  "a filter with limit 1 still returns a matching row, not an empty page",
  (await bodies(`select body from public.public_feed_search('new', null, null, 1, 0, null, true)`)).length === 1,
  "the predicate has to run before limit"
);

ok(
  "search text and a filter compose",
  JSON.stringify(await bodies(`select body from public.public_feed_search('new', null, 'poll', 10, 0, null, null, true)`)) ===
    JSON.stringify(["a poll post"])
);

ok(
  "search text and an incompatible filter return nothing",
  (await bodies(`select body from public.public_feed_search('new', null, 'poll', 10, 0, null, true)`)).length === 0
);

/* ---------------------------------------------------------------------------
 * 3. The wrapper old builds still call
 * ------------------------------------------------------------------------ */
ok(
  "public_feed_page still answers its five arguments",
  (await bodies(`select body from public.public_feed_page('new', null, null, 50, 0)`)).length === 6
);

ok(
  "public_feed_page applies the search term",
  JSON.stringify(await bodies(`select body from public.public_feed_page('new', null, 'blue', 50, 0)`)) ===
    JSON.stringify(["from a blue check"])
);

/* The wrapper must pass nulls for every new filter: a wrapper that quietly
   defaulted `p_verified_only` to true would hide posts from this suite's own
   five unverified rows, and a wrapper that passed the wrong positional
   argument would show up here as a wrong row count. */
ok(
  "public_feed_page does not silently apply a new filter",
  (await bodies(`select body from public.public_feed_page('discussed', null, null, 50, 0)`)).length === 6
);

/* ---------------------------------------------------------------------------
 * 4. Re-runnable, which is the repair path
 * ------------------------------------------------------------------------ */
await db.exec(search);
ok(
  "running the migration twice succeeds and the filters still work",
  JSON.stringify(await bodies(`select body from public.public_feed_search('new', null, null, 50, 0, null, true)`)) ===
    JSON.stringify(["a photo post"])
);

await db.close();

/* ---------------------------------------------------------------------------
 * 5. FALSIFICATION: the harness must fail without a filter
 * ------------------------------------------------------------------------ */
await freshDatabase(withoutImageFilter);
const unfiltered = await bodies(`select body from public.public_feed_search('new', null, null, 3, 0, null, true)`);
ok(
  "the harness catches a filter that was never wired up",
  unfiltered.includes("read this"),
  `a photo-only query returned ${JSON.stringify(unfiltered)}`
);
await db.close();

console.log(failures === 0 ? "SQL CHECK PASSED" : `${failures} SQL CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
