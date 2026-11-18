/**
 * THE NOVEMBER CONTRACT, AGAINST A REAL POSTGRES (PGlite).
 *
 * Install the runner locally with
 *
 *   npm i --no-save --no-package-lock @electric-sql/pglite
 *
 * then run `node tests/sql/membership-daily-limits.check.mjs`. A runner without
 * PGlite reports a clear skip, like the other files in this folder.
 *
 * WHAT THIS FILE PROVES
 *
 *   Part A — the policy each tier is told: new chats are a DAILY allowance
 *            (Free 5, Premium 50, Gold 500), feed photos are 1 / 10 / 10, and
 *            only Free has a feed character ceiling (650).
 *   Part B — the allowance is spent by the FIRST message in a new
 *            conversation, the sixth Free chat of the day is refused with
 *            `daily_chat_limit`, and a granted conversation stays permanent.
 *   Part C — the feed ceiling: 650 characters pass on Free, 651 do not, a
 *            Premium post of 5,000 characters does, and a Free gallery photo
 *            is refused with `feed_photo_limit`.
 *   Part D — calls require a membership: a Free account is refused even with a
 *            legacy streak-unlock row, and the eligibility reader agrees.
 *   Part E — verified-only inboxes: an unverified sender is refused in a chat
 *            AND in the whisper inbox, a verified sender is accepted, and the
 *            gate does nothing while the owner is not verified.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";

let PGlite;
try {
  ({ PGlite } = await import("@electric-sql/pglite"));
} catch {
  console.log("SKIP sql: membership daily limits check — install @electric-sql/pglite to run this");
  process.exit(0);
}

const ROOT = new URL("../../", import.meta.url);
const read = (p) => readFileSync(new URL(p, ROOT), "utf8");
const { fixtureSql, MEMBERSHIP_MIGRATIONS } = await import("./membership.fixture.mjs");

const db = new PGlite();
await db.exec(fixtureSql);
for (const name of MEMBERSHIP_MIGRATIONS) await db.exec(read(`supabase/migrations/${name}`));

/* One session: role and claims always move together, as PostgREST does. */
async function asRole(role, uid) {
  await db.exec("reset role;");
  await db.exec(`set role ${role};`);
  const claims = uid ? JSON.stringify({ sub: uid, role }) : "{}";
  await db.exec(`select set_config('request.jwt.claims', '${claims.replace(/'/g, "''")}', false);`);
}
const admin = (fn) => asRole("service_role", null).then(fn);
const rpc = async (uid, name, args = []) => {
  await asRole("authenticated", uid);
  const placeholders = args.map((_, i) => `$${i + 1}`).join(",");
  const { rows } = await db.query(`select public.${name}(${placeholders}) r`, args);
  return rows[0].r;
};
async function newUser({ verified = false } = {}) {
  const id = randomUUID();
  await admin(async () => {
    await db.query("insert into auth.users(id) values($1)", [id]);
    await db.query(
      "insert into public.profiles(id,username,display_name,is_verified,verification_expires_at) values($1,$2,$2,$3,$4)",
      [id, `u-${id.slice(0, 8)}`, verified, verified ? new Date(Date.now() + 86_400_000) : null],
    );
    await db.query("insert into public.coins(user_id,balance) values($1,10000)", [id]);
    if (verified) {
      await db.query(
        `insert into public.verification_badges(user_id,badge_type,status,is_legacy,expires_at)
         values($1,'legacy_blue','active',true,now()+interval '1 day')`,
        [id],
      );
    }
  });
  return id;
}
const newChat = (a, b) => admin(async () => {
  const id = randomUUID();
  await db.query("insert into public.conversations(id,user_a,user_b) values($1,$2,$3)", [id, a, b]);
  return id;
});
async function sendText(uid, chat, content = "A genuine hello") {
  await asRole("authenticated", uid);
  return db.query(
    "insert into public.direct_messages(conversation_id,sender_id,content,client_id) values($1,$2,$3,$4) returning id",
    [chat, uid, content, randomUUID()],
  );
}
const buy = (uid, tier) => rpc(uid, "purchase_membership", [tier, randomUUID()]);

/* ---------------------------------------------------------------------- */
/* Part A — the tier contract                                             */
/* ---------------------------------------------------------------------- */
const free = await newUser();
const premium = await newUser();
const gold = await newUser();
await buy(premium, "premium");
await buy(gold, "gold");

const expectations = {
  free: { chats: 5, photos: 1, text: 650 },
  premium: { chats: 50, photos: 10, text: null },
  gold: { chats: 500, photos: 10, text: null },
};
for (const [tier, user] of [["free", free], ["premium", premium], ["gold", gold]]) {
  const state = await rpc(user, "my_membership");
  const want = expectations[tier];
  assert.equal(state.usage.chat_limit, want.chats, `${tier}: daily new-chat allowance`);
  assert.equal(state.usage.chat_window, "day", `${tier}: the window is a day`);
  assert.ok(state.usage.chat_reset_at, `${tier}: the next reset is published`);
  assert.equal(state.usage.feed_photo_limit, want.photos, `${tier}: feed photos`);
  assert.equal(state.usage.feed_text_limit, want.text, `${tier}: feed characters`);
}
console.log("Part A ok — the policy each tier is told");

/* ---------------------------------------------------------------------- */
/* Part B — five new chats, then the daily refusal                        */
/* ---------------------------------------------------------------------- */
const peers = [];
for (let i = 0; i < 6; i += 1) peers.push(await newUser());
for (let i = 0; i < 5; i += 1) await sendText(free, await newChat(free, peers[i]));
assert.equal((await rpc(free, "my_membership")).usage.chat_unlocks, 5);
const sixth = await newChat(free, peers[5]);
await assert.rejects(() => sendText(free, sixth, "One more new friend"), /daily_chat_limit/);

/* A granted chat is permanent: 40 more messages spend nothing. */
const firstChat = (await admin(() => db.query(
  "select conversation_id from public.chat_unlocks where user_id=$1 limit 1", [free],
))).rows[0].conversation_id;
for (let i = 0; i < 40; i += 1) await sendText(free, firstChat, `Existing chat ${i}`);
assert.equal((await rpc(free, "my_membership")).usage.chat_unlocks, 5);
console.log("Part B ok — daily new-chat allowance, permanent receipts");

/* ---------------------------------------------------------------------- */
/* Part C — feed ceiling: 650 characters, one picture on Free             */
/* ---------------------------------------------------------------------- */
await asRole("authenticated", free);
await assert.rejects(
  () => db.query("insert into public.public_feed_posts(id,author_id,body) values($1,$2,$3)",
    [randomUUID(), free, "x".repeat(651)]),
  /feed_text_limit/,
);
await db.query("insert into public.public_feed_posts(id,author_id,body) values($1,$2,$3)",
  [randomUUID(), free, "y".repeat(650)]);

await asRole("authenticated", premium);
await db.query("insert into public.public_feed_posts(id,author_id,body) values($1,$2,$3)",
  [randomUUID(), premium, "z".repeat(5000)]);

const freePost = randomUUID();
await asRole("authenticated", free);
await db.query(
  "insert into public.public_feed_posts(id,author_id,body,image_path,image_preview) values($1,$2,$3,$4,'p')",
  [freePost, free, "One picture", `https://res.cloudinary.com/demo/image/upload/whisper/${free}/root.jpg`],
);
await assert.rejects(
  () => db.query(
    "insert into public.public_feed_post_photos(post_id,image_index,image_path,image_preview) values($1,1,$2,'p')",
    [freePost, `https://res.cloudinary.com/demo/image/upload/whisper/${free}/1.jpg`],
  ),
  /feed_photo_limit/,
);
console.log("Part C ok — 650 characters and one picture on Free");

/* ---------------------------------------------------------------------- */
/* Part D — calls are a membership benefit                                */
/* ---------------------------------------------------------------------- */
const freeCaller = await newUser();
const callee = await newUser();
const freeChat = await newChat(freeCaller, callee);
await admin(() => db.query("insert into public.friends(user_id,friend_id) values($1,$2),($2,$1)", [freeCaller, callee]));
await admin(() => db.query("insert into public.conversation_call_unlocks(conversation_id) values($1)", [freeChat]));
await assert.rejects(
  () => rpc(freeCaller, "start_call_log", [randomUUID(), freeChat, false]),
  /included with Premium and Gold/,
);
assert.equal((await rpc(freeCaller, "conversation_call_eligibility", [freeChat])).eligible, false);

const memberChat = await newChat(premium, callee);
await admin(() => db.query("insert into public.friends(user_id,friend_id) values($1,$2),($2,$1)", [premium, callee]));
assert.equal((await rpc(premium, "start_call_log", [randomUUID(), memberChat, false])).status, "ringing");
assert.equal((await rpc(premium, "conversation_call_eligibility", [memberChat])).eligible, true);
console.log("Part D ok — calls require Premium or Gold");

/* ---------------------------------------------------------------------- */
/* Part E — verified-only inboxes                                         */
/* ---------------------------------------------------------------------- */
const owner = await newUser({ verified: true });
await admin(() => db.query("update public.profiles set verified_only_dms=true where id=$1", [owner]));

const stranger = await newUser();
const strangerChat = await newChat(stranger, owner);
await assert.rejects(() => sendText(stranger, strangerChat, "hi"), /verified_only_messages/);

const verifiedSender = await newUser({ verified: true });
await sendText(verifiedSender, await newChat(verifiedSender, owner), "Hello from a verified account");

await asRole("authenticated", stranger);
await assert.rejects(
  () => db.query("insert into public.messages(id,recipient_id,message) values($1,$2,'psst')", [randomUUID(), owner]),
  /verified_only_messages/,
);

/* The switch does nothing while the owner's badge has lapsed. */
const lapsed = await newUser({ verified: true });
await admin(async () => {
  await db.query("update public.profiles set verified_only_dms=true where id=$1", [lapsed]);
  // The live badge is the authority; the profile's cached boolean is not.
  await db.query("delete from public.verification_badges where user_id=$1", [lapsed]);
});
await sendText(stranger, await newChat(stranger, lapsed), "Allowed while the gate owner is unverified");
console.log("Part E ok — verified-only inboxes");

console.log("All membership daily-limit checks passed.");
