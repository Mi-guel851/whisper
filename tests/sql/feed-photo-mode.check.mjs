/**
 * THE PHOTO-MODE MIGRATION, RUN.
 *
 * Every other test in this repository reads source text. This one executes the
 * SQL against a real Postgres (PGlite — Postgres compiled to WebAssembly) on the
 * stub schema next to it, because the two defects this file exists to catch were
 * both invisible to reading:
 *
 *   1. the readers negated `is_view_once`, so `photo_view_once` said the
 *      opposite of what every client and the migration's own comment said;
 *   2. `edit_own_feed_post` declared OUT parameters named `id`, `body` and
 *      `edited_at`, which shadow the columns — its `where id = p_post_id` was
 *      ambiguous, and PL/pgSQL raises on that, so every edit failed at runtime
 *      while the file still looked right.
 *
 * Neither was ever going to be found by applying the migration: it had never
 * been applied anywhere.
 *
 * HOW TO RUN IT (PGlite is not a dependency of the app, deliberately):
 *
 *   npm i --no-save @electric-sql/pglite   # keeps the lockfile's tree
 *   npm run test:sql
 *
 * The last section is a FALSIFICATION: the same harness runs against the readers
 * with the negation put back and must see the wrong answers. A check that cannot
 * fail is not a check.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, "..", "..");
const MIGRATION = path.join(root, "supabase/migrations/202609280001_feed_photo_mode_and_edit.sql");
const SCHEMA = readFileSync(path.join(here, "feed-photo-mode.schema.sql"), "utf8");

let PGlite;
try {
  ({ PGlite } = await import("@electric-sql/pglite"));
} catch {
  console.log(
    "SKIP sql: feed photo mode — PGlite is not installed.\n" +
      "     npm i --no-save @electric-sql/pglite && npm run test:sql\n" +
      "     (--no-save without --no-package-lock: the lockfile still pins every\n" +
      "     other dependency, so the check cannot move the app's tree)"
  );
  process.exit(0);
}

const migration = readFileSync(MIGRATION, "utf8");
const inverted = migration.replace(
  /and ([a-z])\.is_view_once\) as photo_view_once/g,
  "and not $1.is_view_once) as photo_view_once"
);
if (inverted === migration) {
  console.error("The falsification copy could not be built — the reader expressions moved.");
  process.exit(1);
}

const A = "11111111-1111-1111-1111-111111111111";
const V = "22222222-2222-2222-2222-222222222222";
const ORDINARY = "aaaaaaaa-0000-0000-0000-000000000001";
const WHISPER = "aaaaaaaa-0000-0000-0000-000000000002";
const TEXT_ONLY = "aaaaaaaa-0000-0000-0000-000000000003";
const OLD = "cccccccc-0000-0000-0000-000000000001";

/** Every scenario needs its own database: the roles and schema are global. */
let db;
async function freshDatabase(sql) {
  db = new PGlite();
  await db.exec(SCHEMA);
  await db.exec(`create or replace function auth.uid() returns uuid language sql stable as $$ select '${V}'::uuid $$;`);
  await db.exec(sql);
  await db.exec(`insert into public.profiles (id) values ('${A}'), ('${V}');`);
  await db.exec(`
    insert into public.public_feed_posts (id, author_id, body, expires_at, image_path, image_preview, is_view_once, topic)
    values
      ('${ORDINARY}', '${A}', 'ordinary photo', now() + interval '1 day', 'https://res.cloudinary.com/x/image/upload/v1/whisper/feed-photos/${A}/photo.jpg', 'data:image/jpeg;base64,AAAA', false, 'random'),
      ('${WHISPER}',  '${A}', 'whisper photo',  now() + interval '1 day', 'https://res.cloudinary.com/x/image/upload/v1/whisper/feed-photos/${A}/secret.jpg', 'data:image/jpeg;base64,BBBB', true,  'random'),
      ('${TEXT_ONLY}','${A}', 'text only',      now() + interval '1 day', null, null, true, 'random');

    insert into public.public_feed_posts (id, author_id, body, expires_at, parent_post_id, image_path, image_preview, is_view_once, topic)
    values
      ('bbbbbbbb-0000-0000-0000-000000000001', '${A}', 'reply ordinary', now() + interval '1 day', '${ORDINARY}', 'https://res.cloudinary.com/x/image/upload/v1/whisper/feed-photos/${A}/r1.jpg', 'data:image/jpeg;base64,CCCC', false, 'random'),
      ('bbbbbbbb-0000-0000-0000-000000000002', '${A}', 'reply whisper',  now() + interval '1 day', '${ORDINARY}', 'https://res.cloudinary.com/x/image/upload/v1/whisper/feed-photos/${A}/r2.jpg', 'data:image/jpeg;base64,DDDD', true,  'random');

    insert into public.public_feed_saves (post_id, user_id) values ('${ORDINARY}', '${V}'), ('${WHISPER}', '${V}');
  `);
}

async function rowsByBody(sql) {
  const { rows } = await db.query(sql);
  return new Map(rows.map((row) => [row.body, row]));
}

async function asAuthor(fn) {
  await db.exec(`create or replace function auth.uid() returns uuid language sql stable as $$ select '${A}'::uuid $$;`);
  return fn();
}

let failures = 0;
function ok(label, condition, detail = "") {
  console.log(`${condition ? "  ok  " : "  FAIL"} ${label}${condition ? "" : ` — ${detail}`}`);
  if (!condition) failures += 1;
}

/* ---------------------------------------------------------------------------
 * 1. The migration as shipped
 * ------------------------------------------------------------------------ */
await freshDatabase(migration);

const page = await rowsByBody(`select id, body, has_image, photo_view_once from public.public_feed_page('new', null, null, 10, 0)`);
ok("public_feed_page: an ordinary photo reads as ordinary", page.get("ordinary photo")?.photo_view_once === false, JSON.stringify(page.get("ordinary photo")));
ok("public_feed_page: a view-once photo reads as view-once", page.get("whisper photo")?.photo_view_once === true, JSON.stringify(page.get("whisper photo")));
ok("public_feed_page: a post with no photo is not a photo", page.get("text only")?.has_image === false);

const saved = await rowsByBody(`select id, body, has_image, photo_view_once from public.public_feed_saved(20, 0)`);
ok("public_feed_saved: an ordinary photo reads as ordinary", saved.get("ordinary photo")?.photo_view_once === false, JSON.stringify(saved.get("ordinary photo")));
ok("public_feed_saved: a view-once photo reads as view-once", saved.get("whisper photo")?.photo_view_once === true, JSON.stringify(saved.get("whisper photo")));

const thread = await rowsByBody(`select id, body, has_image, photo_view_once from public.public_feed_thread('${ORDINARY}')`);
ok("public_feed_thread: a reply's ordinary photo reads as ordinary", thread.get("reply ordinary")?.photo_view_once === false, JSON.stringify(thread.get("reply ordinary")));
ok("public_feed_thread: a reply's view-once photo reads as view-once", thread.get("reply whisper")?.photo_view_once === true, JSON.stringify(thread.get("reply whisper")));

/* The function that nobody could run: its OUT parameters shadow the table's
   columns, and an unqualified key raises "column reference id is ambiguous". */
await db.exec(`insert into public.public_feed_posts (id, author_id, body, created_at, expires_at)
  values ('${OLD}', '${A}', 'old post', now() - interval '11 minutes', now() + interval '1 day');`);

const edited = await asAuthor(() => db.query(`select * from public.edit_own_feed_post('${TEXT_ONLY}', 'corrected')`));
ok("edit_own_feed_post corrects the author's own post", edited.rows[0]?.body === "corrected");

let refusedOtherAuthor = false;
await db.exec(`create or replace function auth.uid() returns uuid language sql stable as $$ select '${V}'::uuid $$;`);
try {
  await db.query(`select * from public.edit_own_feed_post('${ORDINARY}', 'not mine')`);
} catch {
  refusedOtherAuthor = true;
}
ok("edit_own_feed_post refuses another author's post", refusedOtherAuthor);

let refusedLate = false;
await asAuthor(async () => {
  try {
    await db.query(`select * from public.edit_own_feed_post('${OLD}', 'too late')`);
  } catch {
    refusedLate = true;
  }
});
ok("edit_own_feed_post refuses an edit past the ten-minute window", refusedLate);

/* Re-running is the REPAIR path: a deployment that applied the earlier revision
   fixes it by running this file again, so the second application has to succeed
   and the readers have to answer correctly afterwards. Every "re-run this file"
   instruction in the migration, the docs and the tests rests on this. */
await db.exec(migration);
const repaired = await rowsByBody(`select id, body, has_image, photo_view_once from public.public_feed_page('new', null, null, 10, 0)`);
ok(
  "running the migration a second time is the repair, and still correct",
  repaired.get("ordinary photo")?.photo_view_once === false && repaired.get("whisper photo")?.photo_view_once === true,
  JSON.stringify([repaired.get("ordinary photo"), repaired.get("whisper photo")])
);

/* ---------------------------------------------------------------------------
 * 2. Falsification: the negated readers must fail this same harness
 * ------------------------------------------------------------------------ */
await db.close();
await freshDatabase(inverted);

const wrong = await rowsByBody(`select id, body, has_image, photo_view_once from public.public_feed_page('new', null, null, 10, 0)`);
const caughtBoth = wrong.get("ordinary photo")?.photo_view_once === true && wrong.get("whisper photo")?.photo_view_once === false;
ok("the harness catches the inverted projection it was written for", caughtBoth, JSON.stringify([wrong.get("ordinary photo"), wrong.get("whisper photo")]));

await db.close();
console.log(failures === 0 ? "SQL CHECK PASSED" : `${failures} SQL CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
