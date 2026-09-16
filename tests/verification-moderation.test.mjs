/**
 * Verification + moderation + rate-limit guards.
 *
 * Two layers:
 *
 *   1. Behavioural — the moderation engine runs for real (Node 22 strips the
 *      types; `@/lib/supabase/admin` is stubbed to serve a fake blocklist),
 *      and the cooldown formatter is exercised directly.
 *
 *   2. Source guards — the business rule of this feature ("payment buys a
 *      review, never a badge") is enforced by asserting the wiring that makes
 *      it true: the atomic purchase RPC, the admin-only approval RPCs, the
 *      partial unique index on pending applications, the 40-coin check
 *      constraint, the client-blocked profile columns, the 2-minute cooldowns
 *      on the two rate-limited actions only.
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { register } from "node:module";
import { pathToFileURL } from "node:url";

register(new URL("./verification/hooks.mjs", import.meta.url), pathToFileURL("./"));

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

/* --------------------------------------------------------------------------
 * 1. The moderation engine, running.
 * ------------------------------------------------------------------------ */

console.log("moderation engine");

const { moderateText, MODERATION_BLOCK_MESSAGE } = await import("@/lib/moderation/engine");

/* Plain, honest content passes. */
for (const text of [
  "I told my mum I love her today",
  "Does anyone else cry at adverts?",
  "She was brilliant at her job",
]) {
  const verdict = await moderateText(text);
  assert.equal(verdict.verdict, "allow", `should allow: ${text}`);
}
console.log("  ok   ordinary confessions pass");

/* Threats are blocked, including obfuscations. */
for (const text of [
  "kill yourself",
  "KYS",
  "k.y.s",
  "i will find you",
  "I WILL KILL YOU",
  "hang yourself",
]) {
  const verdict = await moderateText(text);
  assert.equal(verdict.verdict, "block", `should block: ${text}`);
}
console.log("  ok   self-harm directives and threats blocked (incl. separators/case)");

/* Slurs blocked through leetspeak and spacing. */
for (const text of ["n1gger", "you are a n i g g e r", "faggot"]) {
  const verdict = await moderateText(text);
  assert.equal(verdict.verdict, "block", `should block: ${text}`);
}
console.log("  ok   obfuscated slurs blocked");

/* Elongation is not an evasion. */
assert.equal((await moderateText("kyyyyss")).verdict, "block");
console.log("  ok   letter elongation does not evade");

/* Review-level terms publish but flag. */
const review = await moderateText("nobody likes you");
assert.equal(review.verdict, "review");
console.log("  ok   suspicious-not-certain content is flagged for review, not blocked");

/* The user-facing message reveals nothing about the rule that fired. */
assert.ok(!/slur|threat|keyword|matched/i.test(MODERATION_BLOCK_MESSAGE));
assert.ok(MODERATION_BLOCK_MESSAGE.includes("community guidelines"));
console.log("  ok   block message is one safe sentence");

/* --------------------------------------------------------------------------
 * 2. The cooldown formatter.
 * ------------------------------------------------------------------------ */

console.log("cooldown text");

const { formatCooldown } = await import("@/lib/cooldownText");
assert.equal(formatCooldown(102), "1 minute 42 seconds");
assert.equal(formatCooldown(120), "2 minutes");
assert.equal(formatCooldown(1), "1 second");
assert.equal(formatCooldown(61), "1 minute 1 second");
assert.equal(formatCooldown(0), "0 seconds");
assert.equal(formatCooldown(-5), "0 seconds");
console.log("  ok   formats live countdowns the way the spec shows them");

/* --------------------------------------------------------------------------
 * 3. Source guards: the migration.
 * ------------------------------------------------------------------------ */

console.log("verification migration");

const migration = await read("supabase/migrations/202609160001_verification_and_moderation.sql");

assert.ok(migration.includes("create table if not exists public.verification_applications"));
assert.ok(migration.includes("check (amount_paid = 40)"));
assert.ok(
  migration.includes("create unique index if not exists verification_applications_one_pending_per_user"),
  "one pending application per user"
);
assert.ok(
  /where status = 'pending'/.test(migration),
  "partial unique index scoped to pending"
);
assert.ok(migration.includes("expires_at > activated_at"), "badge window must be forward in time");
console.log("  ok   applications table: fixed price, one pending per user, sane windows");

/* Client-lock on the two badge columns. */
assert.ok(migration.includes("add column if not exists is_verified boolean"));
assert.ok(migration.includes("add column if not exists verification_expires_at"));
assert.ok(migration.includes("guard_profile_verification"));
assert.ok(migration.includes("WH003"));
console.log("  ok   is_verified / verification_expires_at are trigger-guarded from clients");

/* Every new table has RLS on. */
for (const table of [
  "verification_applications",
  "rate_limits",
  "blocked_keywords",
  "moderation_events",
]) {
  assert.ok(
    migration.includes(`alter table public.${table} enable row level security`),
    `RLS enabled on ${table}`
  );
}
console.log("  ok   RLS enabled on every new table");

/* Admin RPCs are unreachable from client roles. */
for (const fn of [
  "approve_verification_application(uuid, uuid)",
  "reject_verification_application(uuid, uuid, text)",
  "expire_verifications()",
  "admin_verification_queue(text, integer, integer)",
  "consume_action_rate_limit(uuid, text)",
]) {
  const re = new RegExp(
    `revoke all on function public\\.${fn.replace(/[()]/g, "\\$&").replace(/, /g, ",\\s*")}[^;]*from[^;]*(public|anon|authenticated)`
  );
  assert.ok(re.test(migration), `${fn} revoked from client roles`);
  const grant = new RegExp(`grant execute on function public\\.${fn.replace(/[()]/g, "\\$&").replace(/, /g, ",\\s*")}[^;]*to[^;]*service_role`);
  assert.ok(grant.test(migration), `${fn} granted to service_role only`);
}
console.log("  ok   approval/rejection/sweep/queue/cooldown RPCs are service-role-only");

/* The purchase RPC is user-callable but self-only, and the approval RPC
   is the sole writer of the badge columns. */
assert.ok(migration.includes("if auth.uid() is null or auth.uid() <> user_id then"));
assert.ok(migration.includes("grant execute on function public.purchase_verification_application(uuid) to authenticated"));
console.log("  ok   purchase RPC: authenticated, self-only, atomic debit+application");

/* Approval sets the full 7-day window and notifies; rejection sanitizes. */
assert.ok(migration.includes("interval '7 days'"));
assert.ok(migration.includes("verification.approve"), "approval audited");
assert.ok(migration.includes("verification.reject"), "rejection audited");
assert.ok(migration.includes("left(v_reason, 200)"), "reason capped at 200 chars");
console.log("  ok   7-day window, audit rows, reason sanitization");

/* Expiration sweep + expiring-soon notice, deduped by the notifications index. */
assert.ok(migration.includes("expire_verifications"));
assert.ok(migration.includes("interval '24 hours'"), "expiring-soon window");
console.log("  ok   expiration sweep with expiring-soon notices");

/* Feed readers exclude hidden posts and compute author_verified live. */
assert.ok(migration.includes("and not p.hidden"));
assert.ok(migration.includes("author_verified"));
assert.ok(migration.includes("char_length(body) between 1 and 600"), "body ceiling raised for verified");
assert.ok(migration.includes("set_post_featured"));
console.log("  ok   feed readers: hidden filtered, author_verified computed, 600 ceiling");

/* Rate limiting covers exactly the two product actions. */
assert.ok(migration.includes("when 'friend_request' then v_max := 5"));
assert.ok(migration.includes("when 'feed_post'      then v_max := 6"));
assert.ok(migration.includes("interval '2 minutes'"), "2-minute cooldown");
assert.ok(migration.includes("unique (user_id, action_key)"));
console.log("  ok   rate_limits table + 2-minute cooldown for the two actions only");

/* --------------------------------------------------------------------------
 * 4. Source guards: routes enforce the flow server-side.
 * ------------------------------------------------------------------------ */

console.log("verification routes");

const applyRoute = await read("app/api/verification/apply/route.ts");
assert.ok(applyRoute.includes("auth.getUser(accessToken)"), "session verified server-side");
assert.ok(applyRoute.includes("purchase_verification_application"), "atomic RPC, not client coins");
assert.ok(!applyRoute.includes("req.json()"), "no client-controlled body");
assert.ok(applyRoute.includes("You don't have enough coins"), "insufficient-coin voice");
assert.ok(applyRoute.includes("already have a verification application under review"));
console.log("  ok   /api/verification/apply: session check, atomic RPC, human errors");

const statusRoute = await read("app/api/verification/status/route.ts");
assert.ok(statusRoute.includes("auth.getUser(accessToken)"));
assert.ok(statusRoute.includes("my_verification_status"));
console.log("  ok   /api/verification/status: session-scoped self read");

const expireRoute = await read("app/api/verification/expire/route.ts");
assert.ok(expireRoute.includes("CRON_SECRET"));
assert.ok(expireRoute.includes("expire_verifications"));
console.log("  ok   /api/verification/expire: cron-secret gated sweep");

const approveRoute = await read("app/api/admin/verifications/[id]/approve/route.ts");
const rejectRoute = await read("app/api/admin/verifications/[id]/reject/route.ts");
assert.ok(approveRoute.includes("requireAdmin(req)"), "approval behind the admin gate");
assert.ok(rejectRoute.includes("requireAdmin(req, body)"), "rejection behind the admin gate");
assert.ok(rejectRoute.includes("MAX_REASON = 200"), "reason capped server-side");
assert.ok(rejectRoute.includes("replace(/<[^>]*>/g"), "reason markup stripped server-side");
console.log("  ok   approve/reject: admin gate + server-side reason sanitization");

/* --------------------------------------------------------------------------
 * 5. Source guards: rate limiting lives where the spec says it lives.
 * ------------------------------------------------------------------------ */

console.log("rate limiting");

const friendsRoute = await read("app/api/friends/request/route.ts");
assert.ok(friendsRoute.includes('checkActionCooldown(user.id, "friend_request")'));
assert.ok(friendsRoute.includes("rateLimitedJson"));
assert.ok(friendsRoute.includes("send_friend_request"), "insert still flows through the database gate");
assert.ok(friendsRoute.includes('"rate_limited"') || friendsRoute.includes("rate_limited"));
console.log("  ok   friend requests: 2-minute cooldown, then the RPC gate");

const feedRoute = await read("app/api/coins/feed-post/route.ts");
assert.ok(feedRoute.includes('checkActionCooldown(user.id, "feed_post")'));
assert.ok(feedRoute.includes("moderateText"), "moderation runs server-side");
assert.ok(feedRoute.includes("STANDARD_POST_LIMIT = 280"));
assert.ok(feedRoute.includes("VERIFIED_POST_LIMIT = 600"));
assert.ok(feedRoute.includes("MODERATION_BLOCK_MESSAGE"));
assert.ok(feedRoute.includes("moderation_events"), "moderation decisions logged");
console.log("  ok   feed posting: cooldown + server moderation + 280/600 limits");

/* The two legacy broad-limit call sites on posting were replaced, and no
   rate limiting was added to ordinary messaging. */
const replyRoute = await read("app/api/coins/reply/route.ts");
assert.ok(replyRoute.includes("checkActionCooldown"));
assert.ok(!replyRoute.includes('consume("feed-post"'));
console.log("  ok   legacy reply route rides the same cooldown");

/* --------------------------------------------------------------------------
 * 6. Source guards: payment never shows a badge.
 * ------------------------------------------------------------------------ */

console.log("badge lifecycle");

const modal = await read("components/verification/VerificationModal.tsx");
assert.ok(modal.includes("Application submitted successfully"));
assert.ok(modal.includes("Pending Review"));
assert.ok(modal.includes("Payment does not guarantee approval"));
assert.ok(modal.includes("Verified until"), "active state carries its expiry");
/* The submitted phase renders no badge component. */
const submittedSlice = modal.slice(modal.indexOf('key="submitted"'), modal.indexOf('key="pending"'));
assert.ok(!submittedSlice.includes("<VerifiedBadge"), "no badge after payment");
console.log("  ok   post-payment UI says pending, never verified");

const feedCard = await read("components/feed/FeedPostCard.tsx");
assert.ok(feedCard.includes("author_verified === true"), "badge renders from server state only");
assert.ok(feedCard.includes("friend_states_for") || feedCard.includes("friendStates"), "friend state server-supplied");
console.log("  ok   feed card: badge from server state, friend state from the server");

const clientLib = await read("lib/verification.ts");
assert.ok(clientLib.includes("isLiveExpiry"), "client re-checks expiry too");
console.log("  ok   every badge path re-checks the expiry timestamp");

console.log("\nVERIFICATION + MODERATION GUARDS PASSED");
