/**
 * "MIGRATION APPLIED" IS NOT THE SAME AS "REPAIRED".
 *
 * The report: analytics still counting nothing on web and native, and new
 * anonymous-whisper alerts arriving twice — after the migration that was
 * supposed to fix notifications had been applied.
 *
 * Neither half was a missing file. Both were fixes scoped to the objects this
 * repo can see:
 *
 *   duplicates — 202610200001 normalised triggers only on `direct_messages` and
 *                `friend_requests`, and only by FUNCTION NAME. `public_feed_posts`
 *                was never in its table list, and a writer with a name nobody
 *                wrote down is invisible to a name list. A second writer for the
 *                same post therefore kept firing.
 *
 *   views      — the fix lives in 202610200003, a different file. A project that
 *                applied the notifications migration and not that one still has
 *                the ledger with no counter trigger and the recorder without its
 *                conflict guard. "I applied the migration" is literally true and
 *                the counters still never move.
 *
 * The repair is 202610200004 — structural, re-runnable, and it repairs STATE
 * rather than replaying a recipe. The SQL itself is executed against a real
 * Postgres by tests/sql/repair-views-duplicates.check.mjs; this file guards the
 * properties that execution cannot express, and the client halves.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

const repair = read("supabase/migrations/202610200004_repair_views_and_duplicate_notifications.sql");
const ledger = read("supabase/migrations/202610200003_feed_analytics_recording.sql");
const route = read("app/api/feed/view/route.ts");
const feedApi = read("lib/feedViewRecording.ts");
const observer = read("lib/useFeedImpressions.ts");
const feedPage = read("app/public-feed/FeedClient.tsx");
const card = read("components/feed/FeedPostCard.tsx");

/* ------------------------------------------------------------------------- *
 *  1. The duplicate-notification sweep is structural, not a name list
 * ------------------------------------------------------------------------- */

/* It asks the database what each trigger's FUNCTION DOES. A name whitelist is
   exactly what left `public_feed_posts` uncovered. */
assert.match(repair, /ilike '%notifications%'/);
assert.match(repair, /join pg_proc p on p\.oid = tg\.tgfoid/);

/* A writer whose name appears nowhere in this repo must still be found. */
assert.match(repair, /'public\.public_feed_posts'/);
assert.match(repair, /'public\.direct_messages'/);
assert.match(repair, /'public\.messages'/);
assert.match(repair, /'public\.friend_requests'/);

/* Two different EVENTS on one table are not two writers for one event: the new
   post and the reply both keep their trigger. */
assert.match(repair, /'public_feed_notification_trigger', 'feed_reply_notification_trigger'/);

/* A DELETE trigger on the same table (the cleanup for a withdrawn request)
   mentions `notifications` too and must never be swept away — that leaves a
   stale alert behind. tgtype bits: 2 = BEFORE, 4 = INSERT, 8 = DELETE. */
assert.match(repair, /\(tg\.tgtype & 2\) = 0/);
assert.match(repair, /\(tg\.tgtype & 20\) <> 0/);

/* The sweep must put the canonical trigger back if it is missing, or a project
   that had only the hotfix writer would end with no notifications at all. */
assert.match(repair, /to_regprocedure\('public\.' \|\| v_table\.fns\[v_i\] \|\| '\(\)'\)/);
assert.match(repair, /create trigger %I after %s on %s for each row execute function public\.%I\(\)/);

/* The legacy broadcast push path: its function never mentions `notifications`,
   so only the explicit removal can see it — and it is a second push per post. */
assert.match(repair, /p\.proname = 'deliver_feed_post_push'/);
assert.match(repair, /drop trigger if exists deliver_feed_post_push_trigger on public\.public_feed_posts/);
assert.match(repair, /drop function if exists public\.deliver_feed_post_push\(\)/);

/* ------------------------------------------------------------------------- *
 *  2. The table itself refuses a duplicate, and the pruning happens first
 * ------------------------------------------------------------------------- */

assert.match(repair, /create or replace function public\.notifications_skip_duplicate\(\)/);
assert.match(repair, /before insert on public\.notifications/);
assert.match(repair, /create unique index notifications_user_type_source_uniq/);
assert.match(repair, /where source_id is not null/);

const pruneAt = repair.indexOf("delete from public.notifications n");
const indexAt = repair.indexOf("create unique index notifications_user_type_source_uniq");
assert.ok(pruneAt > 0 && indexAt > 0, "both pruning and the unique index must be present");
assert.ok(
  pruneAt < indexAt,
  "duplicates must be pruned BEFORE the unique index is attached — otherwise the index cannot be created"
);

/* A failing index must not abort the file: the trigger repair above it has to
   survive on a database whose duplicates cannot be pruned yet. */
assert.match(repair, /exception when unique_violation then/);

/* ------------------------------------------------------------------------- *
 *  3. Views: the ledger, the recorder's guard, the counter trigger
 * ------------------------------------------------------------------------- */

for (const piece of [
  /create table if not exists public\.public_feed_post_views/,
  /add column if not exists view_count integer not null default 0/,
  /create or replace function public\.record_public_feed_impressions\(post_ids uuid\[\]\)/,
  /on conflict \(post_id, viewer_id\) do nothing/,
  /and p\.author_id <> v_uid/,
  /create or replace function public\.sync_public_feed_view_count\(\)/,
  /create trigger public_feed_view_count_trigger/,
]) {
  assert.match(repair, piece, `the repair must re-assert ${piece}`);
}

/* The guard that 20260902 and 20260907 both dropped, and the reason a batch of
   views was lost wholesale on the second sight of a post. */
assert.match(repair, /#variable_conflict use_column/);

/* Monotonic backfill. 202610200003 zeroes every post with no ledger rows, which
   is right on a healthy database and destroys history on a broken one — an
   empty ledger is evidence of broken recording, not of no views. */
assert.match(repair, /and p\.view_count < v\.total/);
assert.doesNotMatch(
  repair,
  /and p\.view_count <> coalesce\(v\.total, 0\)/,
  "the repair must not copy the zeroing backfill from 202610200003"
);
assert.doesNotMatch(repair, /set view_count = 0/);

/* 202610200003 keeps its own behaviour; the repair supersedes it by ordering,
   not by editing a migration that has already been applied somewhere. */
assert.match(ledger, /create table if not exists public\.public_feed_post_views/);

/* ------------------------------------------------------------------------- *
 *  4. Client halves: views are attributed, and a signed-out reader is not a
 *     silent success
 * ------------------------------------------------------------------------- */

/* 2026-10-20: this used to assert the silent no-session short-circuit. That
   short-circuit was the bug — a signed-out reader was answered with a
   success-shaped empty result and nothing was ever recorded. The batch is now
   sent without an Authorization header and the route identifies the guest. */
assert.ok(
  !/if \(!accessToken\) return \{ failed: \[\], counts: \[\] \};/.test(feedApi),
  "a missing session must not be reported as a successful batch"
);
assert.match(feedApi, /token \? \{ Authorization/);
assert.match(feedApi, /parseImpressionReceipt/);
assert.match(feedApi, /fetch\("\/api\/feed\/view"/);

/* The card the observer tracks must carry the id the observer reads. */
assert.match(card, /data-post-id=\{node\.id\}/);
assert.match(observer, /node\.dataset\.impressionPostId/);
assert.match(card, /ref=\{impressionRef \?\? automaticImpressionRef\}/);

/* ------------------------------------------------------------------------- *
 *  5. The route: a read-only health check, and a limiter that cannot refuse a
 *     real reader
 * ------------------------------------------------------------------------- */

assert.match(route, /export async function GET\(\)/);
assert.match(route, /checks\.recorderFunction/);

/* `consume()` is the durable limiter and it FAILS CLOSED: any database fault
   answers 429 for every impression. On a view counter that converts a broken
   database into a permanently throttled one, and the client re-queues 429s —
   the batch is retried forever and nothing is ever counted. */
assert.doesNotMatch(
  route,
  /await consume\(/,
  "the impression route must not rate-limit on the fail-closed durable limiter"
);
assert.match(route, /consumeLocal\(/);

console.log("feed-views-and-duplicate-alerts: ok");
