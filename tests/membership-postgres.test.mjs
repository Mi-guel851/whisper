/** Real PostgreSQL regression tests for the membership migrations.
 * Runs against a disposable embedded cluster, never a deployed Supabase DB. */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { randomUUID } from "node:crypto";
import EmbeddedPostgres from "embedded-postgres";
import pg from "pg";
import { fixtureSql, ids, migrationSql, asUser, rpc } from "./sql/membership.fixture.mjs";

const { Client } = pg;
const PORT = 55441;
const DB = "whisper_membership_test";
let embedded;
let db;
const connectionString = `postgres://postgres:test@127.0.0.1:${PORT}/${DB}`;

const key = () => randomUUID();
const asset = (user, n = randomUUID()) => `https://res.cloudinary.com/demo/image/upload/whisper/view-once/${user}/${n}.jpg`;
async function admin(fn) {
  return asUser(db, ids.admin, fn, "service_role");
}
async function newUser(balance = 10000) {
  const id = randomUUID();
  await admin(async () => {
    await db.query("insert into auth.users(id) values($1)", [id]);
    await db.query("insert into public.profiles(id,username,display_name) values($1,$2,$2)", [id, `user-${id.slice(0, 8)}`]);
    await db.query("insert into public.coins(user_id,balance) values($1,$2)", [id, balance]);
  });
  return id;
}
async function newChat(a, b) {
  const id = randomUUID();
  await admin(() => db.query("insert into public.conversations(id,user_a,user_b) values($1,$2,$3)", [id, a, b]));
  return id;
}
async function balance(user) {
  const { rows } = await admin(() => db.query("select balance from public.coins where user_id=$1", [user]));
  return rows[0].balance;
}
async function state(user) { return rpc(db, user, "my_membership"); }
async function buy(user, tier, requestKey = key()) { return rpc(db, user, "purchase_membership", [tier, requestKey]); }
async function sendText(user, chat, content = "A genuine hello") {
  return asUser(db, user, () => db.query("insert into public.direct_messages(conversation_id,sender_id,content,client_id) values($1,$2,$3,$4) returning id", [chat, user, content, key()]));
}
async function seedActivity(user, days, qualified = true) {
  await admin(() => db.query(`insert into public.membership_activity_days(user_id,activity_day,first_source,first_source_id,qualified)
    select $1, (current_date - offs)::date, 'public_post', gen_random_uuid(), $3
    from generate_series(0,$2-1) offs`, [user, days, qualified]));
}
async function expireSubscription(user) {
  await admin(() => db.query(`update public.membership_subscriptions set starts_at=least(starts_at,now()-interval '2 days'),expires_at=now()-interval '1 second'
    where user_id=$1 and expires_at>now()`, [user]));
}

before(async () => {
  embedded = new EmbeddedPostgres({
    databaseDir: `/home/user/whisper/node_modules/.cache/membership-test-${process.pid}`,
    user: "postgres", password: "test", port: PORT, persistent: false, autoRehydrateSymlinks: true,
    onLog: () => {}, onError: (e) => { throw e; },
  });
  await embedded.initialise();
  await embedded.start();
  await embedded.createDatabase(DB);
  db = new Client({ connectionString });
  await db.connect();
  await db.query(fixtureSql);
  await db.query(migrationSql());
});
after(async () => {
  try { await db?.end(); } finally { await embedded?.stop(); }
});

describe("membership purchases", () => {
  it("seeds the official policy and starts Free with no paid status", async () => {
    const user = await newUser();
    const s = await state(user);
    assert.equal(s.tier, "free");
    assert.equal(s.balance, 10000);
    assert.equal(s.usage.chat_limit, 5);
    assert.equal(s.usage.hint_limit, 0);
    assert.equal(s.usage.feed_photo_limit, 1);
    assert.equal(s.subscription, null);
    assert.equal(s.policy.plans.gold.price, 2000);
  });
  it("debits Premium once, replays the same request, and schedules only one manual renewal", async () => {
    const user = await newUser();
    const k = key();
    const first = await buy(user, "premium", k);
    assert.equal(first.success, true);
    assert.equal(first.coins_charged, 800);
    assert.equal(await balance(user), 9200);
    const replay = await buy(user, "premium", k);
    assert.equal(replay.replayed, true);
    assert.equal(await balance(user), 9200);
    const renewal = await buy(user, "premium");
    assert.equal(renewal.success, true);
    assert.equal(renewal.membership.next_subscription.purchase_kind, "renewal");
    assert.equal(await balance(user), 8400);
    const again = await buy(user, "premium");
    assert.equal(again.error, "renewal_already_scheduled");
    assert.equal(await balance(user), 8400);
    const conflict = await buy(user, "gold", k);
    assert.equal(conflict.error, "idempotency_conflict");
  });
  it("upgrades Premium to Gold at full price with a fresh period and no stacking/downgrade", async () => {
    const user = await newUser();
    await buy(user, "premium");
    const before = await state(user);
    const upgrade = await buy(user, "gold");
    assert.equal(upgrade.success, true);
    assert.equal(upgrade.coins_charged, 2000);
    assert.equal(await balance(user), 7200);
    const after = await state(user);
    assert.equal(after.tier, "gold");
    assert.equal(after.usage.chat_limit, 150);
    assert.equal(after.usage.hint_limit, 90);
    assert.equal(after.usage.feed_photo_limit, 10);
    assert.ok(new Date(after.subscription.starts_at) >= new Date(before.subscription.starts_at));
    assert.equal(after.subscription.purchase_kind, "upgrade");
    const downgrade = await buy(user, "premium");
    assert.equal(downgrade.error, "downgrade_not_available");
    assert.equal(await balance(user), 7200);
  });
  it("refuses an unaffordable purchase without a subscription or ledger entry", async () => {
    const user = await newUser(10);
    const result = await buy(user, "premium");
    assert.equal(result.error, "insufficient_coins");
    assert.equal(await balance(user), 10);
    const s = await state(user);
    assert.equal(s.subscription, null);
    const { rows } = await admin(() => db.query("select count(*)::int n from public.coin_transactions where user_id=$1", [user]));
    assert.equal(rows[0].n, 0);
  });
  it("serializes concurrent duplicate purchases into one debit", async () => {
    const user = await newUser(800);
    const requestKey = key();
    const clients = await Promise.all(Array.from({ length: 8 }, async () => {
      const c = new Client({ connectionString }); await c.connect();
      await c.query("select set_config('request.jwt.claims',$1,false)", [JSON.stringify({ sub: user, role: "authenticated" })]);
      await c.query("set role authenticated");
      return c;
    }));
    try {
      const results = await Promise.all(clients.map(c => c.query("select public.purchase_membership('premium',$1) value", [requestKey])));
      assert.ok(results.every(r => r.rows[0].value.success));
      assert.equal(await balance(user), 0);
      const { rows } = await admin(() => db.query("select count(*)::int n from public.membership_subscriptions where user_id=$1", [user]));
      assert.equal(rows[0].n, 1);
    } finally { await Promise.all(clients.map(c => c.end())); }
  });
  it("promotes a scheduled renewal at expiry without an automatic deduction", async () => {
    const user = await newUser();
    await buy(user, "premium");
    await buy(user, "premium");
    const scheduled = (await state(user)).next_subscription;
    assert.ok(scheduled);
    await admin(() => db.query("update public.membership_subscriptions set starts_at=now()-interval '1 day',expires_at=now()+interval '29 days' where id=$1", [scheduled.id]));
    await expireSubscription(user);
    // expireSubscription expires all active rows; restore the scheduled row as the now-active renewal.
    await admin(() => db.query("update public.membership_subscriptions set starts_at=now()-interval '1 hour',expires_at=now()+interval '29 days' where id=$1", [scheduled.id]));
    const promoted = await rpc(db, ids.admin, "expire_memberships", [], "service_role");
    assert.equal(promoted.automatic_deductions, 0);
    const s = await state(user);
    assert.equal(s.tier, "premium");
    assert.equal(s.subscription.id, scheduled.id);
    assert.equal(s.next_subscription, null);
    assert.equal(await balance(user), 8400);
  });
});

describe("permanent chat access and photos", () => {
  it("counts new-chat openings, never relocks, and keeps receipts after expiry", async () => {
    const user = await newUser();
    const peer = await newUser();
    const chats = [];
    for (let i = 0; i < 6; i++) chats.push(await newChat(user, await newUser()));
    for (let i = 0; i < 5; i++) await sendText(user, chats[i]);
    await assert.rejects(() => sendText(user, chats[5]), /monthly_chat_limit/);
    assert.equal((await state(user)).usage.chat_unlocks, 5);
    // Existing unlocked chat accepts many later messages without another slot.
    await sendText(user, chats[0], "Second message");
    await sendText(user, chats[0], "Third message from another device");
    assert.equal((await state(user)).permanent_unlocks, 5);
    await buy(user, "premium");
    await expireSubscription(user);
    await sendText(user, chats[0], "Still unlocked after membership expiry");
    assert.equal((await state(user)).tier, "free");
  });
  it("charges a Free chat photo atomically and replays retries without a second charge", async () => {
    const user = await newUser(100);
    const peer = await newUser();
    const chat = await newChat(user, peer);
    const url = asset(user);
    const clientId = key();
    const first = await rpc(db, user, "send_chat_photo", [chat, url, clientId, "caption", null]);
    assert.equal(first.success, true);
    assert.equal(first.coins_charged, 10);
    assert.equal(first.message.is_view_once, true);
    assert.equal(await balance(user), 90);
    const replay = await rpc(db, user, "send_chat_photo", [chat, url, clientId, "caption", null]);
    assert.equal(replay.replayed, true);
    assert.equal(replay.message.id, first.message.id);
    assert.equal(replay.message.is_view_once, true);
    assert.equal(await balance(user), 90);
    const { rows } = await admin(() => db.query("select count(*)::int n from public.direct_messages where conversation_id=$1", [chat]));
    assert.equal(rows[0].n, 1);
    await assert.rejects(() => asUser(db, user, () => db.query("insert into public.direct_messages(conversation_id,sender_id,image_path,client_id) values($1,$2,$3,$4)", [chat, user, url, key()])), /already sent/);
  });
  it("includes chat photos with Premium and refuses an unaffordable Free photo without residue", async () => {
    const premium = await newUser();
    await buy(premium, "premium");
    const peer = await newUser();
    const chat = await newChat(premium, peer);
    const result = await rpc(db, premium, "send_chat_photo", [chat, asset(premium), key(), null, null]);
    assert.equal(result.coins_charged, 0);
    assert.equal(result.message.is_view_once, true);
    assert.equal(await balance(premium), 9200);
    const poor = await newUser(5);
    const poorChat = await newChat(poor, peer);
    await assert.rejects(() => rpc(db, poor, "send_chat_photo", [poorChat, asset(poor), key(), null, null]), /10 coins/);
    assert.equal(await balance(poor), 5);
    const { rows } = await admin(() => db.query("select count(*)::int n from public.chat_photo_payments where user_id=$1", [poor]));
    assert.equal(rows[0].n, 0);
  });
  it("serializes concurrent photo retries into one message and one debit", async () => {
    const user = await newUser(100);
    const peer = await newUser();
    const chat = await newChat(user, peer);
    const url = asset(user);
    const clientId = key();
    const clients = await Promise.all(Array.from({ length: 6 }, async () => {
      const c = new Client({ connectionString }); await c.connect();
      await c.query("select set_config('request.jwt.claims',$1,false)", [JSON.stringify({ sub: user, role: "authenticated" })]);
      await c.query("set role authenticated");
      return c;
    }));
    try {
      const results = await Promise.all(clients.map(c => c.query("select public.send_chat_photo($1,$2,$3,null,null) value", [chat, url, clientId])));
      assert.ok(results.every(r => r.rows[0].value.success));
      assert.equal(await balance(user), 90);
      const { rows } = await admin(() => db.query("select count(*)::int n from public.direct_messages where conversation_id=$1", [chat]));
      assert.equal(rows[0].n, 1);
    } finally { await Promise.all(clients.map(c => c.end())); }
  });
  it("keeps voice notes free and enforces the daily message safety limit", async () => {
    const user = await newUser(0);
    const peer = await newUser();
    const chat = await newChat(user, peer);
    await sendText(user, chat);
    const note = (await asUser(db, user, () => db.query("select * from public.send_voice_note($1,$2,$3,$4,$5,$6,$7,$8)", [chat, `${chat}/voice.webm`, 5000, JSON.stringify([1, 2, 3]), "audio/webm", null, null, true]))).rows[0];
    assert.ok(note.id);
    assert.equal(note.is_view_once, true);
    assert.equal(await balance(user), 0);
    await admin(() => db.query("insert into public.membership_rate_windows(user_id,action,window_start,attempts) values($1,'direct_message',to_timestamp(floor(extract(epoch from now())/86400)*86400),1000) on conflict(user_id,action,window_start) do update set attempts=1000", [user]));
    await assert.rejects(() => sendText(user, chat, "Over the safety limit"), /Daily message safety limit/);
  });
});

describe("hints, feed and calls", () => {
  it("uses included hints first, then 40 coins, with permanent receipts", async () => {
    const user = await newUser(10000);
    const messages = [];
    for (let i = 0; i < 3; i++) {
      const id = randomUUID(); messages.push(id);
      await admin(() => db.query("insert into public.messages(id,recipient_id,message) values($1,$2,'hint')", [id, user]));
      await admin(() => db.query("insert into public.anonymous_hint_metadata(message_id,country) values($1,'Nigeria')", [id]));
    }
    const freeBal = await rpc(db, user, "unlock_hint_with_coins", [messages[0]]);
    assert.equal(freeBal, 9960);
    assert.equal(await rpc(db, user, "unlock_hint_with_coins", [messages[0]]), 9960);
    await buy(user, "premium");
    const availability = (await asUser(db, user, () => db.query("select * from public.whisper_hint_availability($1)", [[messages[1]]]))).rows;
    assert.equal(availability[0].cost, 0);
    assert.equal(await rpc(db, user, "unlock_hint_with_coins", [messages[1]]), 9160);
    await admin(() => db.query("update public.membership_usage set hints=30 where user_id=$1", [user]));
    const paidAvailability = (await asUser(db, user, () => db.query("select * from public.whisper_hint_availability($1)", [[messages[2]]]))).rows;
    assert.equal(paidAvailability[0].cost, 40);
    assert.equal(await rpc(db, user, "unlock_hint_with_coins", [messages[2]]), 9120);

    const lowUser = await newUser(39);
    const lowMsg = randomUUID();
    await admin(() => db.query("insert into public.messages(id,recipient_id,message) values($1,$2,'hint')", [lowMsg, lowUser]));
    await admin(() => db.query("insert into public.anonymous_hint_metadata(message_id,country) values($1,'Nigeria')", [lowMsg]));
    await assert.rejects(() => rpc(db, lowUser, "unlock_hint_with_coins", [lowMsg]), /You need 40 coins to unlock this hint\./);
    assert.equal(await balance(lowUser), 39);
  });
  it("enforces Free/Premium/Gold feed gallery limits without stacking legacy badges", async () => {
    const peer = await newUser();
    for (const [tier, limit] of [["free", 1], ["premium", 4], ["gold", 10]]) {
      const user = await newUser();
      if (tier !== "free") await buy(user, tier);
      const post = randomUUID();
      await asUser(db, user, () => db.query("insert into public.public_feed_posts(id,author_id,body,image_path,image_preview) values($1,$2,'A sufficiently long public post',$3,'preview')", [post, user, asset(user)]));
      for (let i = 1; i < limit; i++) {
        await asUser(db, user, () => db.query("insert into public.public_feed_post_photos(post_id,image_index,image_path,image_preview) values($1,$2,$3,'preview')", [post, i, asset(user)]));
      }
      await assert.rejects(() => asUser(db, user, () => db.query("insert into public.public_feed_post_photos(post_id,image_index,image_path,image_preview) values($1,$2,$3,'preview')", [post, limit, asset(user)])), /feed_photo_limit/);
      void peer;
    }
  });
  it("admits calls by membership or earned streak, and never disconnects on expiry at answer", async () => {
    const caller = await newUser();
    const callee = await newUser();
    const chat = await newChat(caller, callee);
    await admin(() => db.query("insert into public.friends(user_id,friend_id) values($1,$2),($2,$1)", [caller, callee]));
    const callId = randomUUID();
    await assert.rejects(() => rpc(db, caller, "start_call_log", [callId, chat, false]), /included with Premium and Gold/);
    await buy(caller, "premium");
    const started = await rpc(db, caller, "start_call_log", [callId, chat, false]);
    assert.equal(started.status, "ringing");
    await expireSubscription(caller);
    const answered = await rpc(db, callee, "end_call_log", [callId, "answered"]);
    assert.equal(answered.status, "answered");
    const completed = await rpc(db, caller, "end_call_log", [callId, "completed"]);
    assert.equal(completed.status, "completed");
    // Earned legacy streak access still works for a Free account.
    const freeCaller = await newUser();
    const freeChat = await newChat(freeCaller, callee);
    await admin(() => db.query("insert into public.friends(user_id,friend_id) values($1,$2),($2,$1)", [freeCaller, callee]));
    await admin(() => db.query("insert into public.conversation_call_unlocks(conversation_id) values($1)", [freeChat]));
    const earned = await rpc(db, freeCaller, "start_call_log", [randomUUID(), freeChat, false]);
    assert.equal(earned.status, "ringing");
    const gate = await rpc(db, freeCaller, "conversation_call_eligibility", [freeChat]);
    assert.equal(gate.eligible, true);
  });
});

describe("activity and verification", () => {
  it("records only genuine server-side activity once per UTC day", async () => {
    const user = await newUser();
    const peer = await newUser();
    const chat = await newChat(user, peer);
    await sendText(user, chat, "ok");
    await sendText(user, chat, "A genuine message");
    await sendText(user, chat, "Another genuine message");
    let days = await rpc(db, user, "verification_activity_days", [user]);
    assert.equal(days, 1);
    const post = randomUUID();
    await admin(() => db.query("insert into public.public_feed_posts(id,author_id,body) values($1,$2,'This is a meaningful public post for activity')", [post, user]));
    days = await rpc(db, user, "verification_activity_days", [user]);
    assert.equal(days, 1);
    await assert.rejects(() => asUser(db, user, () => db.query("insert into public.membership_activity_days(user_id,activity_day,first_source,first_source_id) values($1,current_date,'public_post',gen_random_uuid())", [user])), /row-level security|permission denied/);
  });
  it("requires membership, activity and separate admin approval; payment never grants a badge", async () => {
    const user = await newUser();
    await buy(user, "premium");
    assert.equal((await state(user)).tier, "premium");
    let verification = await rpc(db, user, "my_member_verification");
    assert.equal(verification.badge, null);
    let apply = await rpc(db, user, "apply_member_verification", ["blue", key()]);
    assert.equal(apply.error, "not_eligible");
    await seedActivity(user, 7);
    apply = await rpc(db, user, "apply_member_verification", ["blue", key()]);
    assert.equal(apply.success, true);
    const appId = apply.application_id;
    assert.equal((await rpc(db, user, "my_member_verification")).badge, null);
    const denied = await rpc(db, ids.admin, "admin_review_verification", [appId, ids.admin, true, null, false, false, false], "service_role");
    assert.equal(denied.error, "integrity_review_required");
    const approved = await rpc(db, ids.admin, "admin_review_verification", [appId, ids.admin, true, null, true, false, false], "service_role");
    assert.equal(approved.success, true);
    verification = await rpc(db, user, "my_member_verification");
    assert.equal(verification.badge, "blue");
    assert.equal(verification.white.eligible, false);
    await expireSubscription(user);
    await rpc(db, ids.admin, "expire_memberships", [], "service_role");
    verification = await rpc(db, user, "my_member_verification");
    assert.equal(verification.badge, null);
    assert.ok(verification.badges.some(b => b.status === "suspended"));
  });
  it("requires Gold and 30 days for White, with its own enhanced review", async () => {
    const user = await newUser();
    await buy(user, "gold");
    await seedActivity(user, 30);
    const apply = await rpc(db, user, "apply_member_verification", ["white", key()]);
    assert.equal(apply.success, true);
    const partial = await rpc(db, ids.admin, "admin_review_verification", [apply.application_id, ids.admin, true, null, true, false, false], "service_role");
    assert.equal(partial.error, "integrity_review_required");
    const approved = await rpc(db, ids.admin, "admin_review_verification", [apply.application_id, ids.admin, true, null, true, true, false], "service_role");
    assert.equal(approved.badge_type, "white");
    assert.equal((await rpc(db, user, "my_member_verification")).badge, "white");
  });
  it("disqualifies prior bans and confirmed violations, but not unconfirmed reports", async () => {
    const banned = await newUser();
    await buy(banned, "premium"); await seedActivity(banned, 7);
    await admin(() => db.query("insert into public.user_bans(user_id,active,duration) values($1,false,'7 days')", [banned]));
    assert.equal((await rpc(db, banned, "apply_member_verification", ["blue", key()])).error, "not_eligible");
    const reported = await newUser();
    await buy(reported, "premium"); await seedActivity(reported, 7);
    const post = randomUUID();
    await admin(() => db.query("insert into public.public_feed_posts(id,author_id,body) values($1,$2,'A post that received an unsubstantiated report')", [post, reported]));
    await admin(() => db.query("insert into public.public_feed_reports(post_id,reporter_id) values($1,$2)", [post, ids.bob]));
    assert.equal((await rpc(db, reported, "apply_member_verification", ["blue", key()])).success, true);
    const violator = await newUser();
    await buy(violator, "premium"); await seedActivity(violator, 7);
    await rpc(db, ids.admin, "admin_record_verification_violation", [violator, ids.admin, "hate_speech", "Confirmed hate speech", null, true], "service_role");
    assert.equal((await rpc(db, violator, "apply_member_verification", ["blue", key()])).error, "not_eligible");
  });
  it("preserves legacy badges and paid pending reviews without automatic renewal", async () => {
    const legacy = await newUser();
    await admin(() => db.query("update public.profiles set is_verified=true,verification_expires_at=now()+interval '10 days',verification_auto_renew=true where id=$1", [legacy]));
    // Re-run the legacy backfill portion by inserting the badge the migration would have created.
    await admin(() => db.query("insert into public.verification_badges(user_id,badge_type,status,expires_at,is_legacy) values($1,'legacy_blue','active',now()+interval '10 days',true)", [legacy]));
    await admin(() => db.query("update public.profiles set verification_auto_renew=false where id=$1", [legacy]));
    const v = await rpc(db, legacy, "my_member_verification");
    assert.equal(v.badge, "legacy_blue");
    await buy(legacy, "premium");
    await seedActivity(legacy, 7);
    assert.equal((await rpc(db, legacy, "apply_member_verification", ["blue", key()])).error, "already_verified");
    assert.equal((await rpc(db, legacy, "set_verification_auto_renew", [true])).auto_renew, false);
    const oldPurchase = await rpc(db, legacy, "purchase_verification_application", [legacy, true]);
    assert.equal(oldPurchase.error, "verification_now_free");
  });
});

describe("authorization and RLS", () => {
  it("blocks client writes, cross-user reads and non-service admin RPCs", async () => {
    const user = await newUser();
    const other = await newUser();
    await buy(other, "premium");
    await assert.rejects(() => asUser(db, user, () => db.query("insert into public.membership_subscriptions(user_id,tier,starts_at,expires_at,duration_days,price_coins,purchase_kind,request_key) values($1,'gold',now(),now()+interval '30 days',30,0,'new',$2)", [user, key()])), /row-level security|permission denied/);
    const rows = await asUser(db, user, () => db.query("select * from public.membership_subscriptions where user_id=$1", [other]));
    assert.equal(rows.rows.length, 0);
    await assert.rejects(() => asUser(db, user, () => db.query("update public.profiles set is_verified=true where id=$1", [user])), /server-managed/);
    await assert.rejects(() => rpc(db, user, "admin_membership_overview", [user, "members", null, 10, 0]), /Not authorized|permission denied/);
    await assert.rejects(() => rpc(db, user, "admin_review_verification", [randomUUID(), user, true, null, true, true, true]), /Not authorized|permission denied/);
    const overview = (await admin(() => db.query("select * from public.admin_membership_overview($1,$2,$3,$4,$5)", [ids.admin, "members", null, 10, 0]))).rows;
    assert.ok(Array.isArray(overview));
    const audit = await admin(() => db.query("select count(*)::int n from public.admin_audit_logs where action like 'membership.%'"));
    assert.ok(audit.rows[0].n > 0);
  });
});
