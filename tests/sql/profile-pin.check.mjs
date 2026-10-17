/**
 * THE PINNED-WHISPER MIGRATION, RUN.
 *
 * Most of this repository's tests read source text. This one executes
 * `202610170001_profile_pin.sql` against a real Postgres (PGlite — Postgres
 * compiled to WebAssembly) on a stub of the two tables it touches, because the
 * claims worth checking are not visible in the SQL:
 *
 *   1. the pin table is public to read and owner-only to write — RLS is a
 *      statement about who Postgres lets through, not a comment;
 *   2. a signed-in client cannot pin *someone else's* whisper to its own
 *      profile. This is the one that matters: with `auth.uid() = user_id`
 *      alone, a post would be drafted into a stranger's profile as that
 *      stranger's own opening statement;
 *   3. one pin per account is a constraint, so the client's upsert replaces
 *      rather than accumulates;
 *   4. the pin cannot outlive the whisper — deleting the post removes the pin
 *      (cascade), and an expired post cannot be pinned at all;
 *   5. the pin cannot extend a whisper's 24 hours: `expires_at` is copied from
 *      the post by the trigger, whatever the caller sent.
 *
 * HOW TO RUN IT (PGlite is not a dependency of the app, deliberately):
 *
 *   npm i --no-save --no-package-lock @electric-sql/pglite
 *   npm run test:sql
 *
 * The last section is a FALSIFICATION: the same scenarios run against a policy
 * with the ownership clause removed, and must see the hole. A check that cannot
 * fail is not a check.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

let PGlite;
try {
  ({ PGlite } = await import("@electric-sql/pglite"));
} catch {
  console.log("SKIP sql: profile pin check — install @electric-sql/pglite to run this");
  process.exit(0);
}

const MIGRATION = readFileSync(
  new URL("../../supabase/migrations/202610170001_profile_pin.sql", import.meta.url),
  "utf8"
);

const ALICE = "11111111-1111-1111-1111-111111111111";
const BOB = "22222222-2222-2222-2222-222222222222";
const POST_ALICE = "aaaaaaaa-0000-0000-0000-000000000001";
const POST_ALICE_2 = "aaaaaaaa-0000-0000-0000-000000000002";
const POST_ALICE_EXPIRED = "aaaaaaaa-0000-0000-0000-000000000003";
const POST_BOB = "bbbbbbbb-0000-0000-0000-000000000001";

let checks = 0;
const pass = (label) => {
  checks += 1;
  console.log(`  ok   ${label}`);
};

/**
 * A database with the roles, the stub schema and `auth.uid()` that PostgREST
 * supplies in production, then whatever migrations are handed to it.
 */
async function database({ migrations = [MIGRATION], weaken = null } = {}) {
  const db = new PGlite();
  const sql = async (query, params) => (await db.query(query, params)).rows;

  const asRole = async (role, claims) => {
    await db.exec("reset role;");
    await db.exec(`set role ${role};`);
    await db.exec(
      claims
        ? `select set_config('request.jwt.claims', '${JSON.stringify(claims).replace(/'/g, "''")}', false);`
        : "select set_config('request.jwt.claims', '', false);"
    );
  };

  const asOwner = () => asRole("postgres", null);
  const asAlice = () => asRole("authenticated", { sub: ALICE, role: "authenticated" });
  const asBob = () => asRole("authenticated", { sub: BOB, role: "authenticated" });
  const asAnon = () => asRole("anon", { role: "anon" });

  await asOwner();
  await db.exec(`
    create role anon nologin;
    create role authenticated nologin;
    create role service_role nologin bypassrls;
    grant anon, authenticated, service_role to postgres;
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;

    create schema if not exists auth;
    grant usage on schema auth to anon, authenticated, service_role;

    create or replace function auth.uid() returns uuid language sql stable as
      $$ select nullif(current_setting('request.jwt.claims', true)::jsonb ->> 'sub', '')::uuid $$;
    grant execute on function auth.uid() to anon, authenticated, service_role;
  `);

  /* The two tables the pin touches, as the feed's own migrations left them:
     posts expire 24 hours after they are written, are readable while live, and
     deletable by their author. `profiles` is only an FK target here. */
  await db.exec(`
    create table public.profiles (id uuid primary key, username text);
    create table public.public_feed_posts (
      id uuid primary key,
      author_id uuid not null references public.profiles(id) on delete cascade,
      body text not null,
      expires_at timestamptz not null
    );

    alter table public.public_feed_posts enable row level security;
    create policy "Anyone can view active feed posts" on public.public_feed_posts
      for select using (expires_at > now());
    create policy "Users can delete own feed posts" on public.public_feed_posts
      for delete using (auth.uid() = author_id);
  `);

  await db.exec(`
    insert into public.profiles (id, username) values
      ('${ALICE}', 'alice'), ('${BOB}', 'bob');
    insert into public.public_feed_posts (id, author_id, body, expires_at) values
      ('${POST_ALICE}', '${ALICE}', 'alice one', now() + interval '20 hours'),
      ('${POST_ALICE_2}', '${ALICE}', 'alice two', now() + interval '10 hours'),
      ('${POST_ALICE_EXPIRED}', '${ALICE}', 'alice gone', now() - interval '1 hour'),
      ('${POST_BOB}', '${BOB}', 'bob one', now() + interval '20 hours');
  `);

  for (const migration of migrations) await db.exec(migration);

  if (weaken) await db.exec(weaken);

  return { db, sql, asOwner, asAlice, asBob, asAnon };
}

/** The role the session is actually in — an attack that ran as `postgres`
 *  would prove nothing, and this is how that mistake gets caught. */
const currentRole = async (sql) => (await sql("select current_user as role"))[0].role;

/** Run `fn` and report whether Postgres refused it, plus the message it gave. */
const attempt = async (fn) => {
  try {
    await fn();
    return { denied: false, message: "" };
  } catch (err) {
    return { denied: true, message: String(err?.message ?? err).split("\n")[0] };
  }
};

/* ===================================================================== *
 * 1. The real migration                                                 *
 * ===================================================================== */

const real = await database();
const { db, sql, asAlice, asBob, asAnon, asOwner } = real;

/* --- 1a. RLS is on, and the table carries the constraints ---------------- */

await asOwner();
const rls = await sql(`
  select c.relrowsecurity as enabled
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relname = 'profile_pins'
`);
assert.equal(rls[0]?.enabled, true, "row level security must be enabled on public.profile_pins");
pass("row level security enabled  [profile_pins]");

const pk = await sql(`
  select a.attname as column
  from pg_index i
  join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any (i.indkey)
  where i.indrelid = 'public.profile_pins'::regclass and i.indisprimary
`);
assert.deepEqual(pk.map((row) => row.column), ["user_id"], "the primary key is the account, not the post");
pass("one pin per account is a primary key  [user_id]");

/* --- 1b. the owner pins, and the pin is public ------------------------- */

await asAlice();
await sql("insert into public.profile_pins (user_id, post_id) values ($1, $2)", [ALICE, POST_ALICE]);
let rows = await sql("select user_id, post_id, expires_at from public.profile_pins where user_id = $1", [ALICE]);
assert.equal(rows.length, 1);
assert.equal(rows[0].post_id, POST_ALICE);
pass("an account can pin its own whisper");

/* Copied from the whisper, not chosen: the caller never sent an expiry. */
const postExpiry = await sql("select expires_at from public.public_feed_posts where id = $1", [POST_ALICE]);
assert.equal(
  new Date(rows[0].expires_at).toISOString(),
  new Date(postExpiry[0].expires_at).toISOString(),
  "the pin inherits the whisper's own deadline"
);
pass("the pin inherits the whisper expiry (the trigger copies it)");

await asBob();
rows = await sql("select post_id from public.profile_pins where user_id = $1", [ALICE]);
assert.equal(rows[0]?.post_id, POST_ALICE);
pass("another account can see the pin  [public read]");

await asAnon();
rows = await sql("select post_id from public.profile_pins where user_id = $1", [ALICE]);
assert.equal(rows[0]?.post_id, POST_ALICE);
pass("a signed-out visitor can see the pin");

/* --- 1c. the client's upsert replaces, and stays one row ---------------- */

await asAlice();
await sql(`
  insert into public.profile_pins (user_id, post_id, pinned_at) values ($1, $2, now())
  on conflict (user_id) do update set post_id = excluded.post_id, pinned_at = excluded.pinned_at
`, [ALICE, POST_ALICE_2]);
rows = await sql("select post_id from public.profile_pins where user_id = $1", [ALICE]);
assert.equal(rows.length, 1, "a second pin replaces the first");
assert.equal(rows[0].post_id, POST_ALICE_2);
pass("pinning a second whisper replaces the first  [upsert on user_id]");

/* --- 1d. nobody can pin a whisper that is not theirs ------------------- */

await asBob();
const stolen = await attempt(() =>
  sql("insert into public.profile_pins (user_id, post_id) values ($1, $2)", [BOB, POST_ALICE])
);
assert.equal(stolen.denied, true, "pinning another account's whisper must be refused");
assert.match(stolen.message, /row-level security/i);
pass("refused: pinning someone else's whisper");

/* Bob's own whisper is fine — the policy is about ownership, not about Bob. */
await sql("insert into public.profile_pins (user_id, post_id) values ($1, $2)", [BOB, POST_BOB]);
rows = await sql("select post_id from public.profile_pins where user_id = $1", [BOB]);
assert.equal(rows[0].post_id, POST_BOB);
pass("the same rule lets Bob pin his own whisper");

/* The upsert path must be closed too: moving an existing pin onto a stranger's
   post is an UPDATE, and the `with check` is what stops it. */
await asAlice();
const moved = await attempt(() =>
  sql(`
    insert into public.profile_pins (user_id, post_id) values ($1, $2)
    on conflict (user_id) do update set post_id = excluded.post_id
  `, [ALICE, POST_BOB])
);
assert.equal(moved.denied, true, "an upsert must not be able to move a pin onto someone else's whisper");
pass("refused: an upsert moving the pin onto someone else's whisper");

/* --- 1e. an expired whisper cannot be pinned --------------------------- */

const expired = await attempt(() =>
  sql(`
    insert into public.profile_pins (user_id, post_id) values ($1, $2)
    on conflict (user_id) do update set post_id = excluded.post_id
  `, [ALICE, POST_ALICE_EXPIRED])
);
assert.equal(expired.denied, true, "an expired whisper must not be pinnable");
/* Either layer may answer — the policy cannot see the expired row, and the
   trigger refuses it by name. Both are refusals; the message says which. */
assert.match(expired.message, /expired|row-level security/i);
pass(`refused: pinning an expired whisper (${expired.message.includes("expired") ? "trigger" : "policy"})`);

/* --- 1f. nobody can move or clear someone else's pin ------------------- */

/* Counts run as the owner, so every caller re-enters the role it is testing
   afterwards — otherwise the next "attack" would run as postgres and pass. */
const countAlice = async () => {
  await asOwner();
  return (await sql("select count(*)::int as n from public.profile_pins where user_id = $1", [ALICE]))[0].n;
};

await asBob();
assert.equal(await currentRole(sql), "authenticated");
await sql("delete from public.profile_pins where user_id = $1", [ALICE]);
assert.equal(await countAlice(), 1, "Bob's delete must not reach Alice's pin");
pass("refused: deleting someone else's pin");

await asBob();
assert.equal(await currentRole(sql), "authenticated");
const bobUpdate = await attempt(() =>
  sql("update public.profile_pins set post_id = $1 where user_id = $2", [POST_BOB, ALICE])
);
if (bobUpdate.denied) {
  pass("refused: updating someone else's pin");
} else {
  /* An UPDATE with no matching row is not an error; it is a no-op. The pin is
     what proves it: Alice's row still points at her own whisper. */
  await asOwner();
  const still = await sql("select post_id from public.profile_pins where user_id = $1", [ALICE]);
  assert.equal(still[0].post_id, POST_ALICE_2, "Bob's update must not move Alice's pin");
  pass("refused: updating someone else's pin (no row matched)");
}

/* --- 1g. deleting the whisper deletes the pin -------------------------- */

await asAlice();
assert.equal(await currentRole(sql), "authenticated");
await sql("delete from public.public_feed_posts where id = $1", [POST_ALICE_2]);
assert.equal(await countAlice(), 0, "deleting the pinned whisper must remove the pin");
pass("deleting the whisper removes the pin  [on delete cascade]");

/* --- 1h. the pin cannot extend a whisper's life ------------------------ */

await asAlice();
await sql("insert into public.profile_pins (user_id, post_id) values ($1, $2)", [ALICE, POST_ALICE]);
const farFuture = await attempt(() =>
  sql(`
    insert into public.profile_pins (user_id, post_id, expires_at) values ($1, $2, '2999-01-01T00:00:00Z')
    on conflict (user_id) do update set post_id = excluded.post_id, expires_at = excluded.expires_at
  `, [ALICE, POST_ALICE])
);
/* Whatever the caller sent, the trigger overwrote it with the whisper's own
   deadline — so this either succeeded with the post's expiry or was refused by
   the window; it can never mean "pinned until 2999". */
await asOwner();
rows = await sql("select expires_at from public.profile_pins where user_id = $1", [ALICE]);
assert.equal(rows.length, 1);
assert.ok(
  new Date(rows[0].expires_at).getTime() < new Date("2999-01-01T00:00:00Z").getTime(),
  "a client-supplied expiry must not survive the trigger"
);
pass(`a client cannot choose the pin's expiry (${farFuture.denied ? "refused" : "overwritten"})`);

/* --- 1i. an expired pin is not returned, and a dead whisper cannot resolve -- */

/* The snapshot is safe because a whisper's deadline cannot move after it is
   written: there is no client UPDATE policy on `public_feed_posts`, and the
   expiry trigger stamps on INSERT only (`202608080001`). So walking the pin's
   copied deadline into the past is exactly "24 hours later" — the same read the
   app makes, without waiting. */
await asOwner();
/* The expiry trigger also fires on UPDATE — that is what 1h just proved — so
   even the owner has to stand it down to move a deadline. Which is the point:
   only time can expire a pin. */
await sql("alter table public.profile_pins disable trigger profile_pin_expiry_trigger");
await sql(
  "update public.profile_pins set expires_at = now() - interval '1 second' where user_id = $1",
  [ALICE]
);
await sql("alter table public.profile_pins enable trigger profile_pin_expiry_trigger");
await asAlice();
rows = await sql(
  "select post_id from public.profile_pins where user_id = $1 and expires_at > now()",
  [ALICE]
);
assert.equal(rows.length, 0, "an expired pin must not be returned to the profile");
pass("the profile's read drops an expired pin");

/* And the second half of the same promise: a whisper past its window is not
   readable at all, so the pin has nothing to point at even if the row lingered. */
rows = await sql("select id from public.public_feed_posts where id = $1", [POST_ALICE_EXPIRED]);
assert.equal(rows.length, 0, "an expired whisper must not be readable");
pass("an expired whisper cannot resolve into a card");

/* ===================================================================== *
 * 2. Falsification: without the ownership clause, the hole is real       *
 * ===================================================================== */

const broken = await database({
  weaken: `
    drop policy "Users can pin their own post" on public.profile_pins;
    create policy "Users can pin their own post" on public.profile_pins
      for insert with check (auth.uid() = user_id);
  `,
});

await broken.asBob();
const hole = await attempt(() =>
  broken.sql("insert into public.profile_pins (user_id, post_id) values ($1, $2)", [BOB, POST_ALICE])
);
assert.equal(
  hole.denied,
  false,
  "the falsification must succeed: a policy without the ownership clause lets Bob pin Alice's whisper"
);
broken.db.close();
pass("FALSIFICATION: dropping the ownership clause lets Bob pin Alice's whisper");

real.db.close();

console.log(`\nOK: ${checks} profile-pin checks pass, and the ownership clause is proven load-bearing.`);
