/**
 * Task H guards: the badge lasts a month, feed posts live a week, expiring or
 * deleted pictures are actually destroyed, the perks list is detailed, and the
 * eligibility check is paced.
 *
 * Everything here is a SOURCE guard, on purpose. Each of the five changes is a
 * rule that can be silently reverted by one edit in one file — a copy string
 * back to "24 hours", a constant back to 7, a swept route that stops queueing
 * gallery photos — and none of them would fail a type check. Reading the source
 * is the cheapest way to keep the promise from drifting.
 */
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const has = (path) => existsSync(new URL(`../${path}`, import.meta.url));

/* ── 1. the badge lasts one calendar month ────────────────────────────────── */

const approve = read("supabase/migrations/202610300002_verification_one_month.sql");
assert.match(approve, /v_expires_at timestamptz := now\(\) \+ interval '1 month'/, "approval grants a calendar month");
assert.doesNotMatch(
  approve.replace(/--[^\n]*/g, ""),
  /interval '7 days'/,
  "the approval function no longer grants a week"
);
assert.match(approve, /'period', '1 month'/, "the audit row records the period it granted");
assert.match(approve, /active for one month/, "the approval notification says a month");

const webVerification = read("lib/verification.ts");
const nativeVerification = read("whisper-native/lib/verification.ts");
for (const [name, source] of [["web", webVerification], ["native", nativeVerification]]) {
  assert.match(source, /export const VERIFICATION_PERIOD = "1 month"/, `${name}: one month, as copy`);
  assert.doesNotMatch(source, /VERIFICATION_DAYS/, `${name}: the old day count is gone`);
  assert.match(source, /VERIFICATION_ELIGIBILITY_MS = 20_000/, `${name}: the check is twenty seconds`);
}

/* ── 2. a public feed post lives a week ───────────────────────────────────── */

const feedExpiry = read("supabase/migrations/202610300001_feed_expiry_one_week.sql");
assert.match(feedExpiry, /alter column expires_at set default \(now\(\) \+ interval '7 days'\)/, "column default is a week");
assert.match(feedExpiry, /new\.expires_at := coalesce\(new\.created_at, now\(\)\) \+ interval '7 days'/, "the trigger stamps a week");
/* The extension is scoped to live rows: a post whose deadline already passed is
   the cleanup function's to delete, and putting it back into a feed would undo
   a promise its author was already told about. */
const extension = feedExpiry.match(/update public\.public_feed_posts\s+set expires_at = created_at \+ interval '7 days'([\s\S]*?);/)?.[1] ?? "";
assert.match(extension, /where expires_at > now\(\)/, "the extension UPDATE only touches live rows");
assert.doesNotMatch(extension, /expires_at <= now\(\)/, "expired rows are not resurrected");

const webFeed = read("lib/feed.ts");
const nativeFeed = read("whisper-native/lib/feed.ts");
for (const [name, source] of [["web", webFeed], ["native", nativeFeed]]) {
  assert.match(source, /PUBLIC_FEED_TTL_MS = 7 \* 24 \* 60 \* 60 \* 1000/, `${name}: optimistic rows predict a week`);
}

/* Copy: the feed's user-facing strings say a week, not a day. The list is the
   surfaces that actually print the deadline; admin/password/announcement
   "24 hours" strings are unrelated and stay. */
const FEED_COPY = [
  "app/public-feed/page.tsx",
  "app/saved-posts/page.tsx",
  "app/creator/page.tsx",
  "app/post/[id]/page.tsx",
  "lib/ai/server/knowledge.ts",
  "whisper-native/app/saved.tsx",
  "whisper-native/app/topic/[topic].tsx",
  "whisper-native/app/feed-search.tsx",
  "whisper-native/screens/feed/PublicFeedScreen.tsx",
  "whisper-native/lib/feedTrends.ts",
];
for (const path of FEED_COPY) {
  const source = read(path);
  const stale = source.match(/24 hours?|24-hour|24h\b/g) ?? [];
  /* knowledge.ts keeps "24 hours" as an assistant KEYWORD (people still ask
     that way) while its answer text says a week — the keyword is the one
     allowed survivor. */
  const allowed = path === "lib/ai/server/knowledge.ts" ? 1 : 0;
  assert.equal(stale.length, allowed, `${path}: feed copy still says 24 hours (${stale.join(", ")})`);
}

/* The countdown has a day form now that posts live a week. */
assert.match(webFeed, /`\$\{Math\.floor\(hours \/ 24\)\}d left`/, "the countdown can say '6d left'");

/* ── 3. expiring or deleted pictures are destroyed ────────────────────────── */

/* The queue is written in the same transaction that removes the row: an orphan
   in Cloudinary costs storage, a live post whose photo was destroyed loses data. */
const deletePost = read("supabase/migrations/202610300003_feed_delete_queues_cloudinary.sql");
assert.match(deletePost, /insert into public\.cloudinary_deletion_queue/, "deleting a post queues its photos");
assert.match(deletePost, /from public\.public_feed_post_photos photos/, "the gallery photos are queued too");
assert.ok(
  deletePost.indexOf("insert into public.cloudinary_deletion_queue") <
    deletePost.indexOf("delete from public.public_feed_posts"),
  "queueing happens before the delete"
);

const expirySweep = read("supabase/migrations/202610300004_feed_gallery_photo_sweep.sql");
assert.match(expirySweep, /insert into public\.cloudinary_deletion_queue/, "expiry queues Cloudinary photos");
assert.match(expirySweep, /from public\.public_feed_post_photos photos/, "expiry queues the gallery photos");
assert.ok(
  expirySweep.lastIndexOf("insert into public.cloudinary_deletion_queue") <
    expirySweep.indexOf("delete from public.public_feed_posts"),
  "the gallery URLs are read before the cascade removes them"
);

/* And something must actually drain it. The queue was written for months with
   nothing behind it; this route plus its traffic-triggered twin is the drainer. */
assert.ok(has("app/api/cloudinary/sweep/route.ts"), "the drain route exists");
const sweepRoute = read("app/api/cloudinary/sweep/route.ts");
assert.match(sweepRoute, /CRON_SECRET/, "the drain route requires the cron secret");
assert.match(sweepRoute, /drainCloudinaryDeletionQueue/, "the drain route drains the queue");

const sweepLib = read("lib/serverCloudinarySweep.ts");
assert.match(sweepLib, /destroyCloudinaryUrl/, "the drainer destroys through the Cloudinary client");
assert.match(sweepLib, /\.from\("cloudinary_deletion_queue"\)\.delete\(\)\.eq\("url"/, "success removes the row");
assert.match(sweepLib, /attempts: \(row\.attempts \?\? 0\) \+ 1/, "failure bumps attempts");
assert.match(sweepLib, /export function drainCloudinaryDeletionQueueSoon/, "traffic can drain it without a cron");
const mediaRoute = read("app/api/feed/photo/route.ts");
assert.match(mediaRoute, /drainCloudinaryDeletionQueueSoon\(\)/, "the feed media route drains the queue");
/* The expiry sweep cannot depend on `pg_cron` alone: 202608080001 schedules it
   only when the extension exists and says so when it does not. Traffic runs the
   same RPC, so the queue fills on a database without cron too. */
assert.match(mediaRoute, /sweepExpiredFeedPostsSoon\(\)/, "traffic also deletes expired posts, not just the cron job");
const expiryLib = read("lib/serverFeedExpirySweep.ts");
assert.match(expiryLib, /rpc\("cleanup_expired_public_feed_posts"\)/, "the sweep calls the same RPC the cron does");
assert.match(expiryLib, /await drainCloudinaryDeletionQueue\(\)/, "and drains what it queued, in the same pass");

/* View-once photos already destroyed on consume; guard that too, since it is
   the third "picture that must not outlive its message" path. */
assert.match(read("app/api/photos/view/route.ts"), /destroyCloudinaryUrl/, "a viewed view-once photo is destroyed");
assert.match(read("app/api/messages/delete/route.ts"), /destroyCloudinaryUrl/, "a deleted view-once photo is destroyed");

/* ── 4. the perks list is detailed and ends with "and lots more…" ──────────── */

const webModal = read("components/verification/VerificationModal.tsx");
const nativeSheet = read("whisper-native/screens/profile/VerificationSheet.tsx");
for (const [name, source] of [["web", webModal], ["native", nativeSheet]]) {
  const perks = source.match(/const PERKS = \[([\s\S]*?)\];/)?.[1] ?? "";
  const bullets = perks.split("\n").filter((line) => line.trim().startsWith('"') || line.trim().startsWith("`"));
  assert.ok(bullets.length >= 5, `${name}: the perks list is detailed (${bullets.length} bullets)`);
  for (const claim of ["600 characters", "4 photos", "featured", "real person"]) {
    assert.ok(perks.includes(claim), `${name}: the perks name ${claim}`);
  }
  assert.match(source, /const PERK_CLOSER = "and lots more…"/, `${name}: the list closes with the promise`);
  assert.match(source, /\{PERK_CLOSER\}/, `${name}: the closer is rendered, not just declared`);
}
/* The coin surfaces show the same promise, not a different one. */
const webPremium = read("app/premium/page.tsx");
assert.match(webPremium, /VERIFICATION_PERIOD/, "the web coin card quotes the period");
assert.match(read("whisper-native/components/coins/CoinPremiumCard.tsx"), /and lots more…/, "the native coin card closes the same way");
assert.match(webPremium, /and lots more…/, "so does the web coin card — the two cards never disagree");

/* ── 5. the eligibility check runs ~20 seconds before the charge ──────────── */

assert.ok(has("components/verification/EligibilityCheck.tsx"), "the web check exists");
assert.ok(has("whisper-native/components/verification/EligibilityCheck.tsx"), "the native check exists");

const webCheck = read("components/verification/EligibilityCheck.tsx");
const nativeCheck = read("whisper-native/components/verification/EligibilityCheck.tsx");
for (const [name, source] of [["web", webCheck], ["native", nativeCheck]]) {
  assert.match(source, /onDone/, `${name}: the check reports completion`);
  assert.match(source, /VERIFICATION_ELIGIBILITY_MS/, `${name}: the duration comes from the shared constant`);
  assert.match(source, /clearInterval|clearTimeout/, `${name}: the timer is cleared on unmount`);
}

/* The purchase is gated, not merely decorated: the apply request is made from
   the check's completion callback, and the button only opens the check. */
assert.match(webModal, /<EligibilityCheck[^>]*onDone=\{\(\) => void submitApplication\(\)\}/, "web: the charge follows the check");
assert.match(nativeSheet, /<EligibilityCheck[^>]*onDone=\{\(\) => void submitApplication\(\)\}/, "native: the charge follows the check");
for (const [name, source] of [["web", webModal], ["native", nativeSheet]]) {
  const button = source.match(/const apply = useCallback\((async )?\(\) => \{([\s\S]*?)\n  \}, \[/)?.[2] ?? "";
  assert.ok(button.includes('setPhase("applying")'), `${name}: the button starts the check`);
  assert.ok(!button.includes("applyForVerification("), `${name}: the button never buys directly`);
  assert.match(source, /submittingRef\.current/, `${name}: a second completion cannot charge twice`);
}

console.log("TASK H GUARDS PASSED: one-month badge, one-week feed, photo purge, perks, 20s check");
