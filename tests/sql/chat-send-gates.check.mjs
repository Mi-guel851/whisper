/**
 * WHY DID A SEND FAIL? Reproduce the direct_messages INSERT gate in a real
 * Postgres, before and after 202610180001, and assert which writes the database
 * refuses.
 *
 * PGlite only, outside the app dependency tree (same arrangement as the other
 * files in this folder):
 *
 *   npm i --no-save --no-package-lock @electric-sql/pglite
 *   node tests/sql/chat-send-gates.check.mjs
 *
 * WHY THIS FILE EXISTS
 *
 * Every user-visible symptom of "I can't send a message" is a refusal from a
 * policy, not from a client, so no test that runs TypeScript can see it. This
 * one builds the smallest schema that makes the question meaningful — the
 * conversation / friendship / block / unlock tables plus `direct_messages` —
 * installs the gate functions verbatim out of 202609090002, 202609170001 and
 * 202609190005, and then runs the migrations' own SQL against it. Objects are
 * owned by the harness superuser with RLS ENABLED but not FORCED, which is
 * Supabase's arrangement: the definer helpers bypass RLS, a browser holding the
 * anon key does not.
 *
 * THE THREE THINGS IT PINS
 *
 *   1. The relationship arm and the caps that were always intended: a stranger
 *      cannot message, >500 characters needs the unlock, message #101 needs the
 *      unlock, a block or a ban refuses.
 *   2. The behaviour 202610180001 changed: inside the hundred free messages, an
 *      attachment is admissible whether or not the sender typed a caption. The
 *      `BEFORE` block asserts the old, wrong outcome on purpose — it is the
 *      reproduction of the bug report, and it is what makes the `AFTER` block
 *      mean something.
 *   3. That `public.conversations` finally carries the INSERT policy both
 *      clients write through, membership-scoped.
 *
 * The `spend_coins_for_image` / `send_voice_note` prices are NOT exercised here:
 * they are definer RPCs that bypass this policy, and they are charged the same
 * in every case.
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

let PGlite;
try {
  ({ PGlite } = await import("@electric-sql/pglite"));
} catch {
  console.log("SKIP sql: chat send gates — install @electric-sql/pglite to run this");
  process.exit(0);
}

const MIGRATION = readFileSync(
  new URL("../../supabase/migrations/202610180001_free_tier_is_one_hundred_messages.sql", import.meta.url),
  "utf8"
);
const migrationDir = new URL("../../supabase/migrations/", import.meta.url);

const db = new PGlite();

/* exec, not query: these blocks are multi-statement, and the harness asserts on
   the outcome of the statements rather than on their rows. */
const sql = async (q) => {
  const result = await db.exec(q);
  const last = Array.isArray(result) ? result[result.length - 1] : result;
  return last?.rows ?? [];
};

/* --------------------------------------------------------------------------
 * auth.uid() — the one piece of the Supabase runtime every policy reads.
 * ------------------------------------------------------------------------ */
await sql(`
  create schema if not exists auth;
  create or replace function auth.uid() returns uuid
  language sql stable as $$
    select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
  $$;
  do $$ begin
    if not exists (select 1 from pg_roles where rolname = 'authenticated') then
      create role authenticated nologin;
    end if;
  end $$;
`);

/* --------------------------------------------------------------------------
 * Schema. `user_is_banned` is stubbed false so a refusal can only come from the
 * relationship, the unlock, or the shape of the row itself.
 * ------------------------------------------------------------------------ */
await sql(`
  create table profiles (id uuid primary key);
  create table conversations (
    id uuid primary key default gen_random_uuid(),
    user_a uuid not null, user_b uuid not null,
    last_message_at timestamptz default now()
  );
  create table friends (user_id uuid not null, friend_id uuid not null, primary key (user_id, friend_id));
  create table friend_requests (
    id uuid primary key default gen_random_uuid(),
    sender_id uuid not null, receiver_id uuid not null,
    status text not null default 'pending'
  );
  create table blocked_users (user_id uuid not null, blocked_user_id uuid not null, primary key (user_id, blocked_user_id));
  create table chat_unlocks (user_id uuid not null, conversation_id uuid not null, primary key (user_id, conversation_id));
  create table direct_messages (
    id uuid primary key default gen_random_uuid(),
    conversation_id uuid not null,
    sender_id uuid not null,
    content text,
    media_url text,
    image_path text,
    audio_path text,
    created_at timestamptz not null default now()
  );
  create or replace function public.user_is_banned(target uuid) returns boolean
  language sql stable as $$ select false $$;
`);

/* --------------------------------------------------------------------------
 * The gate functions, lifted verbatim out of the migrations that define them,
 * and the send policy as 202609190005 left it.
 * ------------------------------------------------------------------------ */
const gateSql = [
  ["202609090002_pending_friend_threads.sql", /create or replace function public\.can_send_direct_message[\s\S]*?\$\$;/],
  ["202609170001_chat_free_tier.sql", /create or replace function public\.can_send_free_message[\s\S]*?\$\$;/],
  ["202609190005_pricing_hint40_verify100_autorenew_free100.sql", /create or replace function public\.free_messages_remaining[\s\S]*?\$\$;/],
]
  .map(([file, re]) => {
    const text = readFileSync(new URL(`../../supabase/migrations/${file}`, import.meta.url), "utf8");
    const hit = text.match(re);
    assert.ok(hit, `could not extract ${re} from ${file}`);
    return hit[0];
  })
  .join("\n\n");

await sql(gateSql);

await sql(`
  create policy "Conversation members can send direct messages"
    on public.direct_messages
    for insert
    with check (
      auth.uid() = sender_id
      and (
        public.can_send_direct_message(conversation_id, sender_id)
        or (
          public.can_send_free_message(conversation_id, sender_id)
          and media_url is null
          and char_length(coalesce(content, '')) between 1 and 500
          and public.free_messages_remaining(conversation_id, sender_id) > 0
        )
      )
    );
  alter table public.direct_messages enable row level security;
  /* Production has RLS on public.conversations (dashboard era) with a
     member-scoped read and no write policy the repository owns — which is the
     whole point of part 3 of the migration. */
  alter table public.conversations enable row level security;
  create policy "Members can read their threads" on public.conversations
    for select using (auth.uid() in (user_a, user_b));
  grant usage on schema public, auth to authenticated;
  grant insert on public.direct_messages to authenticated;
  grant select on public.conversations, public.friends, public.friend_requests,
    public.blocked_users, public.chat_unlocks to authenticated;
  grant execute on function
    public.can_send_direct_message(uuid, uuid),
    public.can_send_free_message(uuid, uuid),
    public.free_messages_remaining(uuid, uuid) to authenticated;
`);

const A = "11111111-1111-1111-1111-111111111111";
const B = "22222222-2222-2222-2222-222222222222";
const C = "33333333-3333-3333-3333-333333333333";
const PHOTO = (owner, name) => `https://res.cloudinary.com/x/image/upload/whisper/view-once/${owner}/${name}`;

await sql(`
  insert into profiles (id) values ('${A}'), ('${B}'), ('${C}');
  insert into conversations (id, user_a, user_b) values
    ('ffffffff-0000-0000-0000-000000000001', '${A}', '${B}'),
    ('ffffffff-0000-0000-0000-000000000002', '${A}', '${C}');
`);

const CONV_AB = "ffffffff-0000-0000-0000-000000000001"; // A <-> B, friends
const CONV_AC = "ffffffff-0000-0000-0000-000000000002"; // A <-> C, nothing between them

/** One attempted send, as role `authenticated` with `as` in the JWT claim. */
async function send({ as, conv, content = null, media = null, image = null, audio = null }) {
  const lit = (v) => (v === null ? "null" : `'${v}'`);
  await sql("begin");
  await sql("set local role authenticated");
  await sql(`select set_config('request.jwt.claim.sub', '${as}', true)`);
  try {
    await sql(
      `insert into public.direct_messages (conversation_id, sender_id, content, media_url, image_path, audio_path)
       values (${lit(conv)}, ${lit(as)}, ${lit(content)}, ${lit(media)}, ${lit(image)}, ${lit(audio)})`
    );
    await sql("commit");
    return { ok: true, error: null };
  } catch (error) {
    await sql("rollback");
    return { ok: false, error: String(error?.message ?? error).split("\n")[0] };
  }
}

/** One attempted `startChat`, the client-side insert into `conversations`. */
async function createThread({ as, userA, userB }) {
  await sql("begin");
  await sql("set local role authenticated");
  await sql(`select set_config('request.jwt.claim.sub', '${as}', true)`);
  try {
    await sql(`insert into public.conversations (user_a, user_b) values ('${userA}', '${userB}')`);
    await sql("commit");
    return { ok: true, error: null };
  } catch (error) {
    await sql("rollback");
    return { ok: false, error: String(error?.message ?? error).split("\n")[0] };
  }
}

const RLS_DENIED = /row-level security|policy/i;

/** Judged: `shouldPass` is what the rule says, so a wrong answer is a failed run. */
async function expect(label, attempt, shouldPass) {
  const r = await attempt();
  const refusedByRls = !r.ok && RLS_DENIED.test(r.error ?? "");
  const state = r.ok ? "ACCEPTED" : refusedByRls ? "REFUSED by RLS" : `ERROR: ${r.error}`;
  console.log(`${r.ok === shouldPass ? "ok  " : "FAIL"}  ${label.padEnd(66)} ${state}`);
  assert.ok(r.ok || refusedByRls, `${label}: unexpected database error: ${r.error}`);
  assert.equal(r.ok, shouldPass, `${label}: expected ${shouldPass ? "ACCEPTED" : "REFUSED"}, got ${state}`);
  return r.ok;
}

/** Reported, not judged: used for the before/after pair the file exists for. */
async function probe(label, attempt) {
  const r = await attempt();
  const refusedByRls = !r.ok && RLS_DENIED.test(r.error ?? "");
  const state = r.ok ? "ACCEPTED" : refusedByRls ? "REFUSED by RLS" : `ERROR: ${r.error}`;
  console.log(`probe ${label.padEnd(66)} ${state}`);
  assert.ok(r.ok || refusedByRls, `${label}: unexpected database error: ${r.error}`);
  return r.ok;
}

const friends = () =>
  sql(`insert into friends (user_id, friend_id) values ('${A}','${B}'),('${B}','${A}')`);
const reset = () => sql(`delete from chat_unlocks; delete from blocked_users; truncate public.direct_messages;`);

await friends();

/* ==========================================================================
 * BEFORE — the policy as 202609190005 left it. These are the reports users
 * filed; the file asserts them so the AFTER section cannot pass by accident.
 * ======================================================================== */
console.log("\nBEFORE 202610180001 (the free arm tested media_url only)\n");
const beforeNoCaption = await probe("free tier: view-once photo, NO caption (what the shutter sends)", () =>
  send({ as: A, conv: CONV_AB, image: PHOTO(A, "p1.jpg") })
);
const beforeCaption = await probe("free tier: the same photo, WITH a 12-char caption", () =>
  send({ as: A, conv: CONV_AB, content: "look at this", image: PHOTO(A, "p2.jpg") })
);
assert.equal(beforeNoCaption, false, "the bug being fixed was the refusal of an uncaptioned photo");
assert.equal(beforeCaption, true, "…and the leak that let the captioned one through");
await sql(`truncate public.direct_messages;`);

/* ==========================================================================
 * Apply the real migration file, then re-run every case against it.
 * ======================================================================== */
await sql(MIGRATION);
console.log("\nAFTER 202610180001\n");

/* ---- the attachments, which is what changed ---- */
await expect("free tier: uncaptioned view-once photo", () =>
  send({ as: A, conv: CONV_AB, image: PHOTO(A, "p3.jpg") }), true
);
await expect("free tier: captioned view-once photo", () =>
  send({ as: A, conv: CONV_AB, content: "look at this", image: PHOTO(A, "p4.jpg") }), true
);
await expect("free tier: voice note", () =>
  send({ as: A, conv: CONV_AB, audio: `${CONV_AB}/note.m4a` }), true
);
await expect("free tier: photo in media_url too", () =>
  send({ as: A, conv: CONV_AB, media: PHOTO(A, "p5.gif") }), true
);
await expect("free tier: an empty row (no text, no attachment)", () =>
  send({ as: A, conv: CONV_AB }), false
);
await expect("free tier: 500-char text", () =>
  send({ as: A, conv: CONV_AB, content: "x".repeat(500) }), true
);
await expect("free tier: 501-char text (the cap is still a cap)", () =>
  send({ as: A, conv: CONV_AB, content: "y".repeat(501) }), false
);

/* ---- ownership: the predicate 202609170001 dropped, restored ---- */
await expect("free tier: photo whose Cloudinary folder belongs to someone else", () =>
  send({ as: A, conv: CONV_AB, image: PHOTO(C, "stolen.jpg") }), false
);
await sql(`truncate public.direct_messages;`);
await expect("unlocked: someone else's photo is refused too, not just in the free tier", async () => {
  await sql(`insert into chat_unlocks (user_id, conversation_id) values ('${A}', '${CONV_AB}')`);
  const r = await send({ as: A, conv: CONV_AB, image: PHOTO(C, "stolen.jpg") });
  await sql(`delete from chat_unlocks;`);
  return r;
}, false);

/* ---- the rules that were right before and must stay right ---- */
await reset();
await expect("stranger (no friendship, no request) sends a short text", () =>
  send({ as: A, conv: CONV_AC, content: "hello?" }), false
);
await sql(`delete from friends; insert into friend_requests (sender_id, receiver_id, status) values ('${B}', '${A}', 'pending')`);
await expect("replying to someone's PENDING request (not yet accepted)", () =>
  send({ as: A, conv: CONV_AB, content: "hey, saw your request" }), false
);
await sql(`delete from friend_requests; `);
await friends();
await expect("message #100 of the free allowance", async () => {
  await sql(`
    insert into public.direct_messages (conversation_id, sender_id, content)
    select '${CONV_AB}', '${A}', 'm' || n from generate_series(1, 99) n;
  `);
  return send({ as: A, conv: CONV_AB, content: "the hundredth" });
}, true);
await expect("message #101, uncaptioned photo and all, without the unlock", () =>
  send({ as: A, conv: CONV_AB, image: PHOTO(A, "late.jpg") }), false
);
await expect("…and the same photo after the 40-coin unlock", async () => {
  await sql(`insert into chat_unlocks (user_id, conversation_id) values ('${A}', '${CONV_AB}')`);
  return send({ as: A, conv: CONV_AB, image: PHOTO(A, "late.jpg") });
}, true);
await expect("a 5000-character message, unlocked", () =>
  send({ as: A, conv: CONV_AB, content: "z".repeat(5000) }), true
);
await sql(`delete from chat_unlocks; truncate public.direct_messages;`);
await sql(`insert into blocked_users (user_id, blocked_user_id) values ('${B}', '${A}')`);
await expect("friend whose counterpart blocked them sends a text", () =>
  send({ as: A, conv: CONV_AB, content: "why is my message stuck?" }), false
);
await sql(`delete from blocked_users;`);
await sql(`create or replace function public.user_is_banned(target uuid) returns boolean language sql stable as $$ select true $$`);
await expect("banned account sends a text", () => send({ as: A, conv: CONV_AB, content: "hi" }), false);
await sql(`create or replace function public.user_is_banned(target uuid) returns boolean language sql stable as $$ select false $$`);

/* ---- part 3: the thread both clients create by hand ---- */
console.log("");
await expect("A creates the A–B thread (A is a member)", () =>
  createThread({ as: A, userA: A, userB: B }), true
);
await expect("A creates a thread between B and C (A is in neither column)", () =>
  createThread({ as: A, userA: B, userB: C }), false
);

/* ==========================================================================
 * A deployment that never received the migration keeps the old behaviour — and
 * this is the check an operator runs when the report says "nobody can send".
 * ======================================================================== */
await sql(`drop policy if exists "Conversation members can send direct messages" on public.direct_messages;`);
const stuck = await sql(`
  select count(*)::int as n from pg_policies
  where schemaname = 'public' and tablename = 'direct_messages' and cmd = 'INSERT'
`);
assert.equal(stuck[0].n, 0, "no INSERT policy at all is a different failure than a wrong one");
await expect("a database with NO send policy on direct_messages: any insert", () =>
  send({ as: A, conv: CONV_AB, content: "hello" }), false
);

/* And the static half of the story: no migration other than the new one owns
   the write path clients use, so the file that adds it must keep existing. */
const conversationWriteOwned = readdirSync(migrationDir)
  .filter((f) => f.endsWith(".sql"))
  .some((f) => {
    const text = readFileSync(new URL(f, migrationDir), "utf8");
    return /create\s+policy[\s\S]{0,400}?on\s+public\.conversations[\s\S]{0,80}?for\s+insert/i.test(text);
  });
assert.ok(
  conversationWriteOwned,
  "no migration owns an INSERT policy on public.conversations, yet both clients insert into it to open a chat (web startChat, whisper-native/lib/friends.ts startChatWithFriend). Add one, or route both through ensure_friend_conversation / ensure_pending_conversation."
);

await db.close();
console.log("\nOK: every gate assertion matched the migrations, before and after.");
