/**
 * THE REPORT CEILING, RUN.
 *
 * `202612010001_strict_report_rate_limit.sql` claims three things that a
 * grep cannot verify: ordinary reporting still works, the forty-first report in
 * an hour is refused, and the refusal is the database's — not a policy the app
 * could forget to call. This runs the actual migration against PGlite on a stub
 * schema shaped like the real one (the primary key on post_id + reporter_id, the
 * profiles and posts it references).
 *
 * HOW TO RUN IT (PGlite is not a dependency of the app, deliberately):
 *
 *   npm i --no-save @electric-sql/pglite && node tests/sql/strict-report-guard.check.mjs
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, "..", "..");
const MIGRATION = path.join(root, "supabase/migrations/202612010001_strict_report_rate_limit.sql");

let PGlite;
try {
  ({ PGlite } = await import("@electric-sql/pglite"));
} catch {
  console.log(
    "SKIP sql: strict report guard — PGlite is not installed.\n" +
      "     npm i --no-save @electric-sql/pglite && node tests/sql/strict-report-guard.check.mjs"
  );
  process.exit(0);
}

const HOUR = 60 * 60 * 1000;
const ok = (value, label) => {
  if (!value) throw new Error(`FAILED: ${label}`);
  console.log(`  ok  ${label}`);
};
const denied = async (run, label) => {
  let thrown = false;
  try { await run(); } catch { thrown = true; }
  ok(thrown, label);
};

const db = new PGlite();
await db.exec(`
  create schema if not exists auth;
  do $$ begin
    if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
    if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
    if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin; end if;
  end $$;
  create table public.profiles (id uuid primary key);
  create table public.public_feed_posts (
    id uuid primary key,
    author_id uuid not null references public.profiles(id),
    body text not null default 'x',
    created_at timestamptz not null default now()
  );
  create table public.public_feed_reports (
    post_id uuid not null references public.public_feed_posts(id) on delete cascade,
    reporter_id uuid not null references public.profiles(id) on delete cascade,
    reason text not null check (reason in ('spam','harassment','sexual','violence','self_harm','other')),
    details text,
    created_at timestamptz not null default now(),
    primary key (post_id, reporter_id)
  );
`);
await db.exec(readFileSync(MIGRATION, "utf8"));
console.log("  applied 202612010001_strict_report_rate_limit.sql");

const reporter = "11111111-1111-4111-8111-111111111111";
const author = "22222222-2222-4222-8222-222222222222";
await db.query("insert into public.profiles(id) values ($1),($2)", [reporter, author]);
await db.query("insert into public.public_feed_posts(id, author_id) values ('33333333-3333-4333-8333-333333333333', $1)", [author]);

const report = (post, at = null) => db.query(
  at
    ? "insert into public.public_feed_reports(post_id, reporter_id, reason, created_at) values ($1,$2,'spam',$3)"
    : "insert into public.public_feed_reports(post_id, reporter_id, reason) values ($1,$2,'spam')",
  at ? [post, reporter, at] : [post, reporter],
);

/* Thirty-nine distinct posts reported inside the hour: ordinary. */
for (let i = 0; i < 39; i += 1) {
  const post = `44444444-4444-4444-8444-${String(i).padStart(12, "0")}`;
  await db.query("insert into public.public_feed_posts(id, author_id) values ($1,$2)", [post, author]);
  await report(post, new Date(Date.now() - 60_000).toISOString());
}
ok(true, "39 reports inside an hour are accepted");

/* The fortieth is still fine (the cap is "already 40"). */
const fortieth = "55555555-5555-4555-8555-000000000040";
await db.query("insert into public.public_feed_posts(id, author_id) values ($1,$2)", [fortieth, author]);
await report(fortieth, new Date(Date.now() - 60_000).toISOString());
ok(true, "the 40th report inside an hour is accepted");

/* The forty-first is refused, by the trigger. */
const fortyFirst = "55555555-5555-4555-8555-000000000041";
await db.query("insert into public.public_feed_posts(id, author_id) values ($1,$2)", [fortyFirst, author]);
await denied(() => report(fortyFirst), "the 41st report in the same hour is refused");

/* A report older than the window does not count, so a quiet account is not
   locked out forever by a burst yesterday. */
const quiet = "66666666-6666-4666-8666-666666666666";
await db.query("insert into public.profiles(id) values ($1)", [quiet]);
const old = new Date(Date.now() - 2 * HOUR).toISOString();
for (let i = 0; i < 40; i += 1) {
  const post = `77777777-7777-4777-8777-${String(i).padStart(12, "0")}`;
  await db.query("insert into public.public_feed_posts(id, author_id) values ($1,$2)", [post, author]);
  await db.query(
    "insert into public.public_feed_reports(post_id, reporter_id, reason, created_at) values ($1,$2,'spam',$3)",
    [post, quiet, old],
  );
}
const fresh = "88888888-8888-4888-8888-888888888888";
await db.query("insert into public.public_feed_posts(id, author_id) values ($1,$2)", [fresh, author]);
await db.query("insert into public.public_feed_reports(post_id, reporter_id, reason) values ($1,$2,'spam')", [fresh, quiet]);
ok(true, "reports older than the hour do not count against a fresh one");

/* Same post twice is still the primary key's job, unchanged. */
await denied(() => report(fortieth), "reporting the same post twice is refused");

/* The helper is not callable by clients. */
const acl = await db.query(
  "select has_function_privilege('public', 'public.enforce_report_rate_limit()', 'execute') as public_can",
);
ok(acl.rows[0].public_can === false, "the trigger function is not executable by public");

console.log("STRICT REPORT GUARD PASSED");
