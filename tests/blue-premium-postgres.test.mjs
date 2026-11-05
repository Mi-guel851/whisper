/** Blue Premium lifecycle against the actual migrations on disposable PostgreSQL.
 * No deployed Supabase project, wallet, or user record is touched.
 * Scenarios 16–19 (reminder presentation/dismissal) are in blue-premium.test.mjs.
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { randomUUID, createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import EmbeddedPostgres from "embedded-postgres";
import pg from "pg";
import { fixtureSql, ids, migrationSql, asUser, rpc } from "./sql/membership.fixture.mjs";

const { Client } = pg;
const PORT = 55443;
const DB = "whisper_blue_premium_test";
const connectionString = `postgres://postgres:test@127.0.0.1:${PORT}/${DB}`;
const readMigration = name => readFileSync(new URL(`../supabase/migrations/${name}`, import.meta.url), "utf8");
let embedded;
let db;
const key = () => randomUUID();
const admin = fn => asUser(db, ids.admin, fn, "service_role");
const service = (name, args = []) => rpc(db, ids.admin, name, args, "service_role");
const verification = user => rpc(db, user, "my_member_verification");
const membership = user => rpc(db, user, "my_membership");
const buy = (user, tier = "premium", requestKey = key()) => rpc(db, user, "purchase_membership", [tier, requestKey]);
const apply = (user, requestKey = key()) => rpc(db, user, "apply_member_verification", ["blue", requestKey]);
const review = (application, approve = true, actor = ids.admin, reason = null) =>
  rpc(db, actor, "admin_review_verification", [application, actor, approve, reason, false, false, false], "service_role");

async function newUser(balance = 10000) {
  const id = randomUUID();
  await admin(async () => {
    await db.query("insert into auth.users(id) values($1)", [id]);
    await db.query("insert into public.profiles(id,username,display_name,avatar_url) values($1,$2,$3,$4)", [id, `blue-${id.slice(0, 8)}`, "Blue applicant", "https://example.test/avatar.png"]);
    await db.query("insert into public.coins(user_id,balance) values($1,$2)", [id, balance]);
  });
  return id;
}
async function approvedUser(tier = "premium") {
  const user = await newUser();
  await buy(user, tier);
  const application = await apply(user);
  assert.equal(application.success, true);
  assert.equal((await review(application.application_id)).success, true);
  return { user, application: application.application_id };
}
async function scalar(sql, params = []) { return (await admin(() => db.query(sql, params))).rows[0]; }
async function expire(user) {
  await admin(() => db.query("update public.membership_subscriptions set starts_at=least(starts_at,now()-interval '2 days'),expires_at=now()-interval '1 second' where user_id=$1 and expires_at>now()", [user]));
}
async function crossRenewalBoundary(user) {
  // Move the pair together in ONE statement, preserving starts_at == prior
  // expires_at. This models the clock crossing a boundary, not a backdated buy.
  const moved = await admin(() => db.query(`
    with current_period as (
      select s.id,s.expires_at,now()-interval '1 second'-s.expires_at as delta
      from public.membership_accounts a join public.membership_subscriptions s on s.id=a.current_subscription_id where a.user_id=$1
    )
    update public.membership_subscriptions s
       set starts_at=s.starts_at+c.delta,expires_at=s.expires_at+c.delta
      from current_period c
     where s.id=c.id or (s.previous_subscription_id=c.id and s.purchase_kind='renewal')
  `, [user]));
  assert.equal(moved.rowCount, 2, JSON.stringify((await admin(() => db.query("select * from public.membership_accounts where user_id=$1", [user]))).rows));
}
async function publicBadge(user) { return (await asUser(db, user, () => db.query("select * from public.verified_author_badges($1)", [[user]]))).rows; }
async function badgeRow(user) {
  return (await admin(() => db.query("select * from public.verification_badges where user_id=$1 and badge_type='blue'", [user]))).rows[0];
}
async function recordFlaggedAttempt(user) {
  const hash = createHash("sha256").update(key()).digest("hex");
  return service("record_public_moderation_violation", [user, hash, "private-category", "post"]);
}

before(async () => {
  embedded = new EmbeddedPostgres({
    databaseDir: `/home/user/whisper/node_modules/.cache/blue-premium-test-${process.pid}`,
    user: "postgres", password: "test", port: PORT, persistent: false, autoRehydrateSymlinks: true,
    onLog: () => {}, onError: e => { throw e; },
  });
  await embedded.initialise();
  await embedded.start();
  await embedded.createDatabase(DB);
  db = new Client({ connectionString });
  await db.connect();
  await db.query(fixtureSql);
  await db.query(migrationSql());
  // Exercise the real existing moderation recorder and notification triggers,
  // not a reimplementation of their rules. The fixture models their columns.
  await db.query("alter table public.public_moderation_strikes add column if not exists updated_at timestamptz not null default now()");
  await db.query("alter table public.user_bans add column if not exists banned_by uuid, add column if not exists reason text, add column if not exists revoked_at timestamptz");
  await db.query(readMigration("202611010002_public_moderation_three_strikes.sql"));
  await db.query(readMigration("202611010006_verification_event_notifications.sql"));
});
after(async () => { try { await db?.end(); } finally { await embedded?.stop(); } });

describe("Blue eligibility: only two requirements", () => {
  it("1. Free users cannot apply, even with a forged request key", async () => {
    const user = await newUser();
    const result = await apply(user, "forged-eligible-request");
    assert.equal(result.success, false);
    assert.equal(result.error, "not_eligible");
    assert.equal((await verification(user)).blue.active_membership, false);
    assert.equal((await verification(user)).applications.length, 0);
    assert.equal((await verification(user)).badge, null);
  });
  for (const [number, tier] of [[2, "premium"], [3, "gold"]]) {
    it(`${number}. Active ${tier} with clean conduct is eligible without activity days or integrity review`, async () => {
      const user = await newUser();
      await buy(user, tier);
      const state = await verification(user);
      assert.equal(state.blue.active_membership, true);
      assert.equal(state.blue.no_recent_violations, true);
      assert.equal(state.blue.eligible, true);
      assert.equal(state.blue.lookback_days, 7);
      assert.equal(state.blue.activity_days, undefined);
      assert.equal(state.blue.integrity_passed, undefined);
      assert.equal(state.badge, null);
      assert.equal(Date.parse(state.blue.conduct_checked_at) - Date.parse(state.blue.conduct_window_start), 7 * 86400000);
    });
  }
  for (const [number, tier] of [[4, "premium"], [5, "gold"]]) {
    it(`${number}. ${tier} with a real recent flagged-word violation cannot apply`, async () => {
      const user = await newUser();
      await buy(user, tier);
      const recorded = await recordFlaggedAttempt(user);
      assert.equal(recorded.strikes, 1);
      const state = await verification(user);
      assert.equal(state.blue.active_membership, true);
      assert.equal(state.blue.no_recent_violations, false);
      assert.equal(state.blue.eligible, false);
      assert.equal((await apply(user)).error, "not_eligible");
      assert.ok(!JSON.stringify(state.blue).includes("private-category"));
    });
  }
  it("counts existing moderation events, confirmed violations and bans; not reports, notes or successful checks", async () => {
    for (const kind of ["blocked", "flagged", "hidden", "confirmed", "ban", "allowed", "restored", "unconfirmed", "report"]) {
      const user = await newUser(); await buy(user);
      await admin(async () => {
        if (["blocked", "flagged", "hidden", "allowed", "restored"].includes(kind)) {
          await db.query("insert into public.moderation_events(content_type,user_id,action,reason) values('post',$1,$2,'PRIVATE MODERATOR NOTE')", [user, kind]);
        } else if (kind === "confirmed" || kind === "unconfirmed") {
          await db.query("insert into public.verification_violations(user_id,category,reason,confirmed,confirmed_by,confirmed_at) values($1,'community','PRIVATE FLAGGED WORD',$2,$3,now())", [user, kind === "confirmed", kind === "confirmed" ? ids.admin : null]);
        } else if (kind === "ban") {
          await db.query("insert into public.user_bans(user_id,active,duration,reason) values($1,false,'temporary','PRIVATE BAN NOTE')", [user]);
        } else {
          const post = randomUUID();
          await db.query("insert into public.public_feed_posts(id,author_id,body) values($1,$2,'Reported but not a recorded violation')", [post, user]);
          await db.query("insert into public.public_feed_reports(post_id,reporter_id) values($1,$2)", [post, ids.bob]);
        }
      });
      const state = await verification(user);
      const clean = ["allowed", "restored", "unconfirmed", "report"].includes(kind);
      assert.equal(state.blue.no_recent_violations, clean, kind);
      assert.equal((await apply(user)).success, clean, kind);
      assert.ok(!JSON.stringify(state).includes("PRIVATE"), kind);
    }
  });
  it("uses a complete rolling 168-hour server window, including today's partial day", async () => {
    const user = await newUser(); await buy(user);
    const event = randomUUID();
    await admin(() => db.query("insert into public.moderation_events(id,content_type,user_id,action) values($1,'post',$2,'blocked')", [event, user]));
    const { recorded_at } = await scalar("select created_at as recorded_at from public.moderation_events where id=$1", [event]);
    const at = new Date(recorded_at);
    const exact = (await db.query("select public.verification_blue_conduct($1,$2::timestamptz) value", [user, new Date(at.getTime() + 7 * 86400000).toISOString()])).rows[0].value;
    const before = (await db.query("select public.verification_blue_conduct($1,$2::timestamptz) value", [user, new Date(at.getTime() + 7 * 86400000 - 1).toISOString()])).rows[0].value;
    const after = (await db.query("select public.verification_blue_conduct($1,$2::timestamptz) value", [user, new Date(at.getTime() + 7 * 86400000 + 1).toISOString()])).rows[0].value;
    assert.equal(exact.no_recent_violations, false);
    assert.equal(before.no_recent_violations, false);
    assert.equal(after.no_recent_violations, true);
    await admin(() => db.query("update public.moderation_events set created_at=now()-interval '7 days 1 second' where id=$1", [event]));
    assert.equal((await apply(user)).success, true);
    // A cumulative lifetime strike count must not poison an otherwise clean window.
    await admin(() => db.query("insert into public.public_moderation_strikes(user_id,strikes) values($1,2) on conflict(user_id) do update set strikes=2", [user]));
    assert.equal((await verification(user)).blue.no_recent_violations, true);
    await assert.rejects(() => rpc(db, user, "verification_blue_conduct", [user, at.toISOString()]), /permission denied/);
  });
});

describe("Human review, privacy and authorization", () => {
  it("6. Submission is Pending Approval, idempotent and concurrent-safe; no badge is awarded", async () => {
    const user = await newUser(); await buy(user);
    const requestKey = key();
    const clients = await Promise.all(Array.from({ length: 6 }, async () => {
      const client = new Client({ connectionString }); await client.connect();
      await client.query("select set_config('request.jwt.claims',$1,false)", [JSON.stringify({ sub: user, role: "authenticated" })]);
      await client.query("set role authenticated"); return client;
    }));
    try {
      const values = await Promise.all(clients.map(client => rpc(client, user, "apply_member_verification", ["blue", requestKey])));
      assert.ok(values.every(value => value.success));
      assert.equal(new Set(values.map(value => value.application_id)).size, 1);
      assert.equal((await apply(user)).error, "already_pending");
      const state = await verification(user);
      assert.equal(state.applications.length, 1);
      assert.equal(state.applications[0].status, "pending");
      assert.equal(state.badge, null);
      assert.equal((await publicBadge(user)).length, 0);
      assert.equal((await scalar("select count(*)::int n from public.notifications where user_id=$1 and metadata->>'verification_event'='pending'", [user])).n, 1);
    } finally { await Promise.all(clients.map(client => client.end())); }
  });
  it("7. Admin approval activates Blue everywhere and writes timestamps, audit history and a notification", async () => {
    const user = await newUser(); await buy(user);
    const application = await apply(user);
    const result = await review(application.application_id, true, ids.admin, "INTERNAL APPROVAL NOTE");
    assert.equal(result.success, true);
    const state = await verification(user);
    assert.equal(state.badge, "blue");
    assert.equal(state.applications[0].status, "approved");
    assert.ok(state.applications[0].reviewed_at);
    assert.ok(state.applications[0].activated_at);
    assert.equal(state.applications[0].reviewed_by, undefined);
    assert.equal(state.applications[0].eligibility_snapshot, undefined);
    assert.equal(state.applications[0].rejection_reason, null);
    assert.ok(!JSON.stringify(state).includes("INTERNAL APPROVAL NOTE"));
    assert.deepEqual((await publicBadge(user)).map(row => row.badge_type), ["blue"]);
    assert.equal(await rpc(db, user, "user_is_verified", [user]), true);
    assert.equal((await scalar("select is_verified from public.profiles where id=$1", [user])).is_verified, true);
    const queue = await service("admin_member_verification_queue", [ids.admin, "approved", 100, 0]);
    const row = queue.find(item => item.id === application.application_id);
    assert.equal(row.username, `blue-${user.slice(0, 8)}`);
    assert.ok(row.avatar_url);
    assert.ok(row.account_created_at);
    assert.equal(row.current_subscription.tier, "premium");
    assert.equal(row.eligibility.no_recent_violations, true);
    assert.equal((await scalar("select count(*)::int n from public.admin_audit_logs where action='verification.approve' and target_user_id=$1", [user])).n, 1);
    assert.equal((await scalar("select count(*)::int n from public.verification_badge_events where event='approved' and actor_id=$1 and application_id=$2", [ids.admin, application.application_id])).n, 1);
    assert.equal((await scalar("select count(*)::int n from public.notifications where user_id=$1 and metadata->>'verification_event'='approved'", [user])).n, 1);
  });
  it("8. Rejection keeps the badge off, hides internal notes, and permits a fresh eligible request", async () => {
    const user = await newUser(); await buy(user);
    const first = await apply(user);
    assert.equal((await review(first.application_id, false, ids.admin, "PRIVATE REJECTION DISCUSSION")).success, true);
    const state = await verification(user);
    assert.equal(state.badge, null);
    assert.equal(state.applications[0].status, "rejected");
    assert.ok(state.applications[0].reviewed_at);
    assert.equal(state.applications[0].rejection_reason, null);
    assert.ok(!JSON.stringify(state).includes("PRIVATE REJECTION"));
    assert.equal((await publicBadge(user)).length, 0);
    const second = await apply(user);
    assert.equal(second.success, true);
    assert.notEqual(second.application_id, first.application_id);
    assert.equal((await verification(user)).applications[0].status, "pending");
    assert.equal((await scalar("select count(*)::int n from public.notifications where user_id=$1 and metadata->>'verification_event'='rejected'", [user])).n, 1);
  });
  it("20. Clients cannot approve, self-review, forge eligibility, or read private application columns", async () => {
    const user = await newUser(); await buy(user);
    const application = await apply(user);
    await assert.rejects(() => rpc(db, user, "admin_review_verification", [application.application_id, user, true, null, false, false, false]), /Not authorized|permission denied/);
    await assert.rejects(() => review(application.application_id, true, user), /cannot review their own application/);
    await assert.rejects(() => asUser(db, user, () => db.query("update public.verification_applications set status='approved',eligibility_snapshot='{\"eligible\":true}' where id=$1", [application.application_id])), /permission denied/);
    await assert.rejects(() => asUser(db, user, () => db.query("insert into public.verification_badges(user_id,badge_type,status,expires_at) values($1,'blue','active',now()+interval '1 day')", [user])), /permission denied/);
    await assert.rejects(() => asUser(db, user, () => db.query("update public.profiles set is_verified=true where id=$1", [user])), /server-managed/);
    await assert.rejects(() => asUser(db, user, () => db.query("select eligibility_snapshot,reviewed_by,rejection_reason from public.verification_applications where id=$1", [application.application_id])), /permission denied/);
    const other = await newUser();
    assert.equal((await asUser(db, other, () => db.query("select id,status from public.verification_applications where user_id=$1", [user]))).rows.length, 0);
    assert.equal((await asUser(db, user, () => db.query("select id,status from public.verification_applications where user_id=$1", [user]))).rows.length, 1);
    assert.equal((await verification(user)).badge, null);
    await assert.rejects(() => asUser(db, user, () => db.query("insert into public.membership_subscriptions(user_id,tier,starts_at,expires_at,duration_days,price_coins,purchase_kind,request_key) values($1,'gold',now(),now()+interval '30 days',30,0,'new',$2)", [user, key()])), /row-level security|permission denied/);
  });
});

describe("Subscription-bound badge lifetime", () => {
  it("9. Buying Premium or Gold never awards a badge, including on idempotent replay", async () => {
    for (const tier of ["premium", "gold"]) {
      const user = await newUser(); const requestKey = key();
      const purchase = await buy(user, tier, requestKey);
      assert.equal(purchase.success, true);
      assert.equal((await buy(user, tier, requestKey)).replayed, true);
      assert.equal((await verification(user)).badge, null);
      assert.equal((await badgeRow(user)), undefined);
    }
  });
  it("10–13. Expiry deactivates; manual renewal does not restore; a new application and approval do", async () => {
    const { user, application: oldApplication } = await approvedUser();
    const oldSubscription = (await membership(user)).subscription.id;
    const oldBalance = (await membership(user)).balance;
    await expire(user);
    // Live predicates are already false before any maintenance sweep.
    assert.equal((await verification(user)).badge, null);
    assert.equal((await publicBadge(user)).length, 0);
    assert.equal((await badgeRow(user)).status, "expired");
    assert.equal((await scalar("select is_verified from public.profiles where id=$1", [user])).is_verified, false);
    await service("expire_memberships");
    assert.equal((await scalar("select count(*)::int n from public.notifications where user_id=$1 and metadata->>'verification_event' in ('expired','revoked')", [user])).n, 1);

    // 11. The lapsed period is not an active anchor. This checkout starts a
    // fresh chain after a gap; even a receipt that pointed at the old period
    // could not pass the uninterrupted-coverage check in blue_badge_subscription.
    const renewed = await buy(user);
    assert.equal(renewed.success, true);
    const newSubscription = (await membership(user)).subscription;
    assert.notEqual(newSubscription.id, oldSubscription);
    assert.equal((await scalar("select previous_subscription_id from public.membership_subscriptions where id=$1", [newSubscription.id])).previous_subscription_id, null);
    const oldPeriod = (await scalar("select expires_at from public.membership_subscriptions where id=$1", [oldSubscription])).expires_at;
    assert.ok(Date.parse(newSubscription.starts_at) > Date.parse(oldPeriod));
    assert.equal((await verification(user)).badge, null);
    assert.equal((await badgeRow(user)).status, "expired");
    assert.equal((await membership(user)).balance, oldBalance - 800);
    assert.equal((await service("admin_set_badge_suspension", [user, "blue", ids.admin, false, "Try to restore old approval"])).error, "not_eligible");
    assert.equal((await review(oldApplication)).error, "not_pending");

    // 12. A new request is pending, not an activation.
    const fresh = await apply(user);
    assert.equal(fresh.success, true);
    assert.notEqual(fresh.application_id, oldApplication);
    assert.equal((await verification(user)).applications[0].status, "pending");
    assert.equal((await verification(user)).badge, null);
    // 13. Only the new explicit approval binds the new paid period.
    assert.equal((await review(fresh.application_id)).success, true);
    assert.equal((await verification(user)).badge, "blue");
    assert.equal((await badgeRow(user)).application_id, fresh.application_id);
    assert.equal((await scalar("select membership_subscription_id from public.verification_applications where id=$1", [fresh.application_id])).membership_subscription_id, newSubscription.id);
    assert.equal((await scalar("select count(*)::int n from public.verification_applications where user_id=$1", [user])).n, 2);
  });
  it("14. An already-funded renewal before expiry preserves approval without a new application or debit", async () => {
    const { user } = await approvedUser();
    const before = await membership(user);
    const renewal = await buy(user);
    assert.equal(renewal.success, true);
    assert.equal(renewal.membership.next_subscription.purchase_kind, "renewal");
    assert.equal(renewal.membership.next_subscription.starts_at, before.subscription.expires_at);
    assert.equal((await verification(user)).badge, "blue");
    await crossRenewalBoundary(user);
    // No sweep yet: the live chain already recognizes contiguous coverage.
    assert.equal((await verification(user)).badge, "blue");
    assert.equal((await membership(user)).subscription.id, renewal.membership.next_subscription.id);
    const swept = await service("expire_memberships");
    assert.equal(swept.automatic_deductions, 0);
    assert.equal((await verification(user)).badge, "blue");
    assert.equal((await verification(user)).applications.length, 1);
    assert.equal((await membership(user)).balance, before.balance - 800);
    assert.equal((await scalar(`select (b.expires_at=s.expires_at) as matches
      from public.verification_badges b
      join public.membership_accounts a on a.user_id=b.user_id
      join public.membership_subscriptions s on s.id=a.current_subscription_id
      where b.user_id=$1 and b.badge_type='blue'`, [user])).matches, true);
    assert.deepEqual((await publicBadge(user)).map(row => row.badge_type), ["blue"]);
  });
  it("15. With no successful funded renewal, expiry turns the badge off (failed-renewal outcome)", async () => {
    const { user } = await approvedUser("gold");
    const balance = (await membership(user)).balance;
    await expire(user);
    await service("expire_memberships");
    assert.equal((await membership(user)).tier, "free");
    assert.equal((await verification(user)).badge, null);
    assert.equal((await badgeRow(user)).status, "expired");
    assert.equal((await membership(user)).balance, balance);
    // This checkout has no automatic debit engine. A later successful provider
    // receipt is still a new period and must not resurrect the old approval.
    await buy(user, "gold");
    assert.equal((await verification(user)).badge, null);
  });
  it("rechecks conduct at approval, not just at submission", async () => {
    const user = await newUser(); await buy(user);
    const application = await apply(user);
    await recordFlaggedAttempt(user);
    const result = await review(application.application_id);
    assert.equal(result.success, false);
    assert.equal(result.error, "not_eligible");
    assert.equal((await verification(user)).badge, null);
    assert.equal((await verification(user)).applications[0].status, "pending");
  });
  it("rechecks live membership at approval and refuses an expired paid period", async () => {
    const user = await newUser(); await buy(user);
    const application = await apply(user);
    await expire(user);
    assert.equal((await review(application.application_id)).error, "not_eligible");
    assert.equal((await verification(user)).badge, null);
  });
  it("preserves White/Gold and legacy rules and survives a repeat migration without resetting history", async () => {
    const { user } = await approvedUser("gold");
    const before = await verification(user);
    const balance = (await membership(user)).balance;
    await db.query(readMigration("202611050001_blue_premium_verification.sql"));
    assert.equal((await verification(user)).badge, "blue");
    assert.equal((await verification(user)).applications.length, before.applications.length);
    assert.equal((await membership(user)).balance, balance);
    // White still requires its own activity and enhanced human review.
    const white = await rpc(db, user, "apply_member_verification", ["white", key()]);
    assert.equal(white.error, "not_eligible");
    await admin(() => db.query("insert into public.membership_activity_days(user_id,activity_day,first_source,first_source_id) select $1,(current_date-offs)::date,'public_post',gen_random_uuid() from generate_series(0,29) offs", [user]));
    const whiteApplication = await rpc(db, user, "apply_member_verification", ["white", key()]);
    assert.equal(whiteApplication.success, true);
    const partial = await service("admin_review_verification", [whiteApplication.application_id, ids.admin, true, null, true, false, false]);
    assert.equal(partial.error, "integrity_review_required");
    const approved = await service("admin_review_verification", [whiteApplication.application_id, ids.admin, true, null, true, true, false]);
    assert.equal(approved.badge_type, "white");
    assert.equal((await verification(user)).badge, "white");
  });
});
