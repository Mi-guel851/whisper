/** Who may review their own badge application, against the actual migrations on
 * disposable PostgreSQL. No deployed Supabase project or user record is touched.
 *
 *   node tests/superadmin-self-review-postgres.test.mjs
 *
 * 202612030008 narrows the self-review rule: an active superadmin may review
 * their own application, every other admin still may not. This exercises the
 * real function, so the check is proven in the place it is enforced.
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import EmbeddedPostgres from "embedded-postgres";
import pg from "pg";
import { fixtureSql, migrationSql, asUser, rpc } from "./sql/membership.fixture.mjs";

const { Client } = pg;
const PORT = 55447;
const DB = "whisper_self_review_test";
const connectionString = `postgres://postgres:test@127.0.0.1:${PORT}/${DB}`;
const readMigration = name => readFileSync(new URL(`../supabase/migrations/${name}`, import.meta.url), "utf8");
let embedded;
let db;
const key = () => randomUUID();
const service = (user, fn) => asUser(db, user, fn, "service_role");

async function newUser(balance = 10000) {
  const id = randomUUID();
  await service(id, async () => {
    await db.query("insert into auth.users(id) values($1)", [id]);
    await db.query("insert into public.profiles(id,username,display_name,avatar_url) values($1,$2,$3,$4)", [id, `self-${id.slice(0, 8)}`, "Applicant", "https://example.test/avatar.png"]);
    await db.query("insert into public.coins(user_id,balance) values($1,$2)", [id, balance]);
  });
  return id;
}
/** Puts the account in admin_users with a console role. */
const grant = (user, role, isActive = true) =>
  service(user, () => db.query("insert into public.admin_users(user_id,role,email,is_active) values($1,$2,$3,$4)", [user, role, `${role}-${user.slice(0, 8)}@example.test`, isActive]));
const buy = (user, tier = "premium", requestKey = key()) => rpc(db, user, "purchase_membership", [tier, requestKey]);
const apply = (user, requestKey = key()) => rpc(db, user, "apply_member_verification", ["blue", requestKey]);
/** The reviewer is always the applicant here: this file is about self-review. */
const selfReview = (application, actor) => rpc(db, actor, "admin_review_verification", [application, actor, true, null, false, false, false], "service_role");
const reviewOther = (application, actor) => rpc(db, actor, "admin_review_verification", [application, actor, true, null, false, false, false], "service_role");
const scalar = async (sql, params = []) => (await db.query(sql, params)).rows[0];

async function applicant() {
  const user = await newUser();
  await buy(user);
  const application = await apply(user);
  assert.equal(application.success, true, "the fixture must produce a pending application");
  return { user, application: application.application_id };
}

before(async () => {
  embedded = new EmbeddedPostgres({
    databaseDir: `/home/user/whisper/node_modules/.cache/self-review-test-${process.pid}`,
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
  await db.query(readMigration("202612030001_admin_users.sql"));
  await db.query(readMigration("202612030008_superadmin_self_review.sql"));
});

after(async () => { try { await db?.end(); } finally { await embedded?.stop(); } });

describe("202612030008 — self-review is a superadmin's alone", () => {
  it("replaces the function instead of adding a second one, and keeps it closed to clients", async () => {
    assert.equal((await scalar("select count(*)::int n from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='admin_review_verification'")).n, 1);
    const { user, application } = await applicant();
    await assert.rejects(() => rpc(db, user, "admin_review_verification", [application, user, true, null, false, false, false]), /Not authorized|permission denied/);
  });

  it("refuses an admin with no console role — the legacy gate's caller", async () => {
    const { user, application } = await applicant();
    await assert.rejects(() => selfReview(application, user), /cannot review their own application/);
    assert.equal((await scalar("select status from public.verification_applications where id=$1", [application])).status, "pending");
  });

  it("refuses a moderator", async () => {
    const { user, application } = await applicant();
    await grant(user, "moderator");
    await assert.rejects(() => selfReview(application, user), /cannot review their own application/);
  });

  it("refuses a deactivated superadmin", async () => {
    const { user, application } = await applicant();
    await grant(user, "superadmin", false);
    await assert.rejects(() => selfReview(application, user), /cannot review their own application/);
  });

  it("lets an active superadmin approve their own application, and records it as a self-review", async () => {
    const { user, application } = await applicant();
    await grant(user, "superadmin");
    const result = await selfReview(application, user);
    assert.equal(result.success, true);
    assert.equal(result.status, "approved");
    assert.equal(result.badge_type, "blue");

    const row = await scalar("select status,reviewed_by from public.verification_applications where id=$1", [application]);
    assert.equal(row.status, "approved");
    assert.equal(row.reviewed_by, user, "the reviewer is the applicant, and the row says so");
    assert.equal((await scalar("select status from public.verification_badges where user_id=$1 and badge_type='blue'", [user])).status, "active");

    const audit = await scalar("select metadata from public.admin_audit_logs where admin_user_id=$1 and action='verification.approve' order by id desc limit 1", [user]);
    assert.equal(audit.metadata.self_review, true, "the audit trail must show this was a self-approval");
    assert.equal(audit.metadata.application_id, application);
    const event = await scalar("select metadata from public.verification_badge_events where user_id=$1 and event='approved' order by created_at desc limit 1", [user]);
    assert.equal(event.metadata.self_review, true);
  });

  it("still re-checks eligibility for a self-review: an expired paid period is refused", async () => {
    const { user, application } = await applicant();
    await grant(user, "superadmin");
    /* starts_at moves with expires_at: the table requires expires_at > starts_at,
       and this models the clock passing the end of a period, not a backdated buy. */
    await service(user, () => db.query("update public.membership_subscriptions set starts_at=least(starts_at,now()-interval '2 days'),expires_at=now()-interval '1 second' where user_id=$1 and expires_at>now()", [user]));
    const result = await selfReview(application, user);
    assert.equal(result.success, false);
    assert.equal(result.error, "not_eligible");
  });

  it("does not change a review of someone else's application", async () => {
    const { user, application } = await applicant();
    const moderator = await newUser();
    await grant(moderator, "moderator");
    const result = await reviewOther(application, moderator);
    assert.equal(result.success, true);
    const audit = await scalar("select metadata from public.admin_audit_logs where admin_user_id=$1 and action='verification.approve' order by id desc limit 1", [moderator]);
    assert.equal(audit.metadata.self_review, false);
  });
});
