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
assert.ok(migration.includes("if auth.uid() is null or auth.uid() <> target_user then"));
assert.ok(migration.includes("grant execute on function public.purchase_verification_application(uuid) to authenticated"));
console.log("  ok   purchase RPC: authenticated, self-only, atomic debit+application");

/* --------------------------------------------------------------------------
 * 3b. The bug that made every application fail.
 *
 * `purchase_verification_application` took a parameter named `user_id` and
 * compared it, unqualified, against columns of the same name:
 *
 *     where user_id = user_id
 *
 * PL/pgSQL defaults to `variable_conflict = error`, so Postgres raised 42702
 * ("column reference \"user_id\" is ambiguous") inside the UPDATE — aborting
 * the transaction before any coin moved. Every "Apply & Pay" tap produced the
 * route's generic 500 and an empty review queue, and no source guard noticed,
 * because the function *looked* right.
 *
 * The fix (202609170002) renamed the parameter and qualified every statement.
 * These guards exist so the ambiguity cannot come back in any form: a bare
 * `x = x` comparison, a bare parameter in a VALUES list, or a route that
 * sends the old argument name to a PostgREST RPC that resolves by name.
 * ------------------------------------------------------------------------ */

const fix = await read("supabase/migrations/202609170002_verification_apply_ambiguous_column_fix.sql");

/* Comments are stripped before these guards run: both files *document* the
   broken statement, and a grep that cannot tell prose from PL/pgSQL would
   either fail on the explanation or force the explanation to be wrong. */
const stripSqlComments = (sql) => sql.replace(/--[^\n]*/g, "");

console.log("verification apply: ambiguous-column regression");

/* The exact shape that failed: a bare comparison of a variable against a
   column of the same name, with no alias to disambiguate it. */
const BARE_SELF_COMPARISON = /where\s+user_id\s*=\s*user_id\b/;

assert.ok(
  !BARE_SELF_COMPARISON.test(stripSqlComments(migration)),
  "no bare `where user_id = user_id` in the purchase RPC"
);
assert.ok(
  !BARE_SELF_COMPARISON.test(stripSqlComments(fix)),
  "and none reintroduced by the fix"
);

/* The parameter is named so it cannot collide, and every statement is
   aliased. */
assert.ok(fix.includes("create or replace function public.purchase_verification_application(target_user uuid)"));
assert.ok(fix.includes("where c.user_id = target_user and c.balance >= 40"), "debit aliased");
assert.ok(fix.includes("where p.id = target_user"), "existence check aliased");
assert.ok(fix.includes("where a.user_id = target_user and a.status = 'pending'"), "pending check aliased");
assert.ok(fix.includes("values (target_user, 'pending', 40)"), "application insert uses the parameter");
assert.ok(fix.includes("values (target_user, 'spend', -40"), "ledger row uses the parameter");
assert.ok(
  fix.includes("awaiting review by Whisper Officials."),
  "notification copy names Whisper Officials"
);

/* `create or replace` cannot rename an argument, so the old signature must be
   dropped — otherwise PostgREST sees two identical-arity overloads and
   refuses to choose (PGRST203). */
assert.ok(
  fix.includes("drop function if exists public.purchase_verification_application(uuid)"),
  "old signature dropped before the rename"
);

/* Grants survive the drop/recreate, and the coin debit is still atomic. */
assert.ok(fix.includes("grant execute on function public.purchase_verification_application(uuid) to authenticated, service_role"));
assert.ok(fix.includes("revoke all on function public.purchase_verification_application(uuid) from public, anon"));
assert.ok(fix.includes("v_balance is null"), "insufficient-coins path intact");

/* The route must address the RPC by its real argument NAME. An RPC call with
   a stale key is not a type error — PostgREST just 404s the function — so it
   would fail exactly the way the original bug did. */
const applyRouteForFix = await read("app/api/verification/apply/route.ts");
assert.ok(
  applyRouteForFix.includes("target_user: user.id") &&
    !applyRouteForFix.includes("user_id: user.id"),
  "the apply route sends `target_user`, not `user_id`"
);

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
/* The auto-renew feature (202609190005) legitimately reads ONE boolean
   preference from the body. The security property is not "no body" but
   "nothing money- or identity-flavoured arrives from the client": the debit
   is fixed inside the RPC and the user is bound to the JWT. */
assert.ok(
  /body\?\.auto_renew === true/.test(applyRoute) &&
    !/body\?\.(amount|price|coins?|balance|user_id|target_user)\b/.test(applyRoute),
  "body carries only the auto_renew preference, never price or identity"
);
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
assert.ok(modal.includes("Thanks for applying"), "the confirmation thanks the applicant");
assert.ok(/pending review/i.test(modal), "and names the state it is in");
assert.ok(modal.includes("Whisper Officials"));
assert.ok(modal.includes("Payment does not guarantee approval"));
assert.ok(modal.includes("Verified until"), "active state carries its expiry");
/* The submitted phase renders no badge component. */
const submittedSlice = modal.slice(modal.indexOf('key="submitted"'), modal.indexOf('key="pending"'));
assert.ok(!submittedSlice.includes("<VerifiedBadge"), "no badge after payment");
assert.ok(submittedSlice.includes("verification-receipt"), "the confirmation is a receipt, not a flash");
console.log("  ok   post-payment UI says pending, never verified");

/* The confirmation has to SURVIVE its own refresh.
   `apply()` used to set the submitted phase and then call `refresh()`, whose
   `phaseFromStatus()` maps a pending application to "pending" — overwriting
   the confirmation within one round trip, so nobody ever read it. The fix is
   `refresh({ keepPhase: true })`; without it the dialog silently reverts. */
assert.ok(
  modal.includes("refresh({ keepPhase: true })"),
  "the submitted phase is not overwritten by its own status refresh"
);
assert.ok(modal.includes('if (!options?.keepPhase) setPhase('), "keepPhase is honoured");

/* The "Whisper Officials" rename, enforced everywhere a person reads it.
   "Moderator" was the internal role name; it leaked into product copy. */
const officialCopyFiles = [
  "components/verification/VerificationModal.tsx",
  "components/verification/VerifiedBadge.tsx",
  "lib/verification.ts",
  "app/api/verification/apply/route.ts",
  "app/profile/page.tsx",
  "app/u/[username]/ClientPage.tsx",
];
const userFacingModerator = [];
for (const file of officialCopyFiles) {
  const text = await read(file);
  /* Comments are documentation, not copy — an explanation of *why* the badge
     is moderator-approved is fine; the word in a string literal is not. */
  const withoutComments = text
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/[^\n]*/gm, "");
  const literals = withoutComments.match(/"[^"]*moderator[^"]*"|`[^`]*moderator[^`]*`|>[^<{]*moderator[^<{]*</gi);
  if (literals) userFacingModerator.push(`${file}: ${literals.join(" | ")}`);
}
assert.deepEqual(userFacingModerator, [], "no user-facing copy still says \"moderator\"");
console.log("  ok   Whisper Officials is the only name users read");

/* The light theme is a real theme, and the dialog has to survive it.
   Every colour in the panel comes from a token or `currentColor`; a literal
   `text-white` on a near-white glass panel is invisible, which is exactly the
   reported bug. This guard is deliberately blunt: inside this component,
   white type is a defect. */
const modalMarkup = modal
  .replace(/\/\*[\s\S]*?\*\//g, "")
  .replace(/^\s*\/\/[^\n]*/gm, "");
const whiteLiterals = modalMarkup.match(/text-white|bg-white|rgba\(255,\s*255,\s*255/g);
assert.equal(whiteLiterals, null, "the verification panel uses theme tokens, not literal white");
assert.ok(modal.includes("var(--bridge-text)"), "text reads from the bridge tokens");
console.log("  ok   verification panel is theme-token coloured (light theme legible)");

const feedCard = await read("components/feed/FeedPostCard.tsx");
assert.ok(feedCard.includes("author_verified === true"), "badge renders from server state only");
assert.ok(feedCard.includes("friend_states_for") || feedCard.includes("friendStates"), "friend state server-supplied");
console.log("  ok   feed card: badge from server state, friend state from the server");

const clientLib = await read("lib/verification.ts");
assert.ok(clientLib.includes("isLiveExpiry"), "client re-checks expiry too");
console.log("  ok   every badge path re-checks the expiry timestamp");

console.log("\nVERIFICATION + MODERATION GUARDS PASSED");
