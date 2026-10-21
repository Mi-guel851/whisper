/**
 * "IT STILL SAYS 0" — THE THIRD TIME, AND THE REASON NOTHING SQL COULD FIX.
 *
 * Three migrations made the recording path correct. The counters still read
 * zero, and the database could not have been the reason:
 *
 *   * `public_feed_post_views.viewer_id` is `not null references profiles(id)`.
 *     A signed-out reader is *unrepresentable*. No grant, trigger or backfill
 *     can store a view by somebody who has no profile row.
 *   * `lib/feedApi.ts` returned `{ failed: [], counts: [] }` without a session —
 *     a failure shaped exactly like success, so the caller had nothing to retry.
 *   * `app/public-feed/page.tsx` refused to load the feed at all without one:
 *     `if (!session) { setLoading(false); return }`.
 *
 * On a PUBLIC feed, that is most of the audience — and all of it for a shared
 * link opened by somebody who does not have an account yet.
 *
 * The rule now, in the user's words: "anytime a user opens the public feeds, it
 * counts, but won't count for the post authors"; and a shared link is readable
 * by anyone, with a sign-up prompt instead of a dead button when they try to
 * like or comment.
 *
 * The database half is executed against real Postgres by
 * tests/sql/guest-views.check.mjs. This file guards the properties execution
 * cannot express, and the client halves on both platforms.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

const migration = read("supabase/migrations/202610200005_public_feed_guest_views.sql");
const route = read("app/api/feed/view/route.ts");
const feedApi = read("lib/feedApi.ts");
const page = read("app/public-feed/page.tsx");
const topBar = read("components/feed/FeedTopBar.tsx");
const gate = read("components/feed/SignUpGate.tsx");
const nativeFeed = read("whisper-native/lib/feed.ts");
const nativeScreen = read("whisper-native/screens/feed/PublicFeedScreen.tsx");
const css = read("app/globals.css");

/* ------------------------------------------------------------------------- *
 *  1. The guest ledger — the thing the schema was missing
 * ------------------------------------------------------------------------- */

assert.match(migration, /create table if not exists public\.public_feed_post_guest_views/);
assert.match(migration, /visitor_key text not null/);
assert.match(migration, /primary key \(post_id, visitor_key\)/);
assert.match(migration, /alter table public\.public_feed_post_guest_views enable row level security/);

/* No FK to profiles is the entire point: a guest is not a profile. */
assert.doesNotMatch(migration, /viewer_id uuid not null references public\.profiles/);

/* One counter, both ledgers. */
assert.match(migration, /create or replace function public\.sync_public_feed_guest_view_count/);
assert.match(migration, /create trigger public_feed_guest_view_count_trigger/);
assert.match(migration, /set view_count = view_count \+ 1/);

/* Reading a shared link is public; writing is not. */
assert.match(migration, /grant select on public\.public_feed_posts to anon/);
assert.match(migration, /grant execute on function public\.public_feed_page/);
assert.doesNotMatch(migration, /grant (insert|update|delete|all)/i);

/* Column-level, never the whole profile row. */
assert.match(migration, /grant select \(id, username, display_name, avatar_url\) on public\.profiles to anon/);

/* ------------------------------------------------------------------------- *
 *  2. The route records a guest instead of refusing one
 * ------------------------------------------------------------------------- */

assert.match(route, /const VISITOR_COOKIE = "whisper-visitor"/);
assert.match(route, /httpOnly/i);
assert.match(route, /SameSite=Lax/);
assert.match(route, /HttpOnly/);

/* An 8-4-4-4-12 UUID or nothing: a cookie is attacker-controlled input, and an
   arbitrary key would let one browser mint unlimited visitors. */
assert.match(route, /const UUID_RE =/);
assert.match(route, /if \(UUID_RE\.test\(existing\)\)/);

/* The old hard 401 for a missing Bearer must be gone from POST. */
assert.doesNotMatch(
  route,
  /if \(!authHeader\?\.startsWith\("Bearer "\)\) \{\s*return NextResponse\.json\(\{ error: "Not authenticated" \}, \{ status: 401 \}\);/
);

/* Guest writes land in the guest ledger; members in the original one. */
assert.match(route, /who\.kind === "user" \? "public_feed_post_views" : "public_feed_post_guest_views"/);
assert.match(route, /onConflict: "post_id,visitor_key", ignoreDuplicates: true/);

/* The author exclusion survives, and is stated for both identities. */
assert.match(route, /who\.kind === "guest" \|\| row\.author_id !== who\.id/);

/* ------------------------------------------------------------------------- *
 *  3. The client stops pretending a signed-out batch succeeded
 * ------------------------------------------------------------------------- */

assert.doesNotMatch(
  feedApi,
  /if \(!accessToken\) return \{ failed: \[\], counts: \[\] \};/,
  "a missing session must not return silent success — that is what hid the bug"
);
assert.match(feedApi, /\.\.\.\(accessToken \? \{ Authorization: `Bearer \$\{accessToken\}` \} : \{\}\)/);

/* The RPC fallback needs a session. Without one it 401s, and a 401 read as
   transient is a batch that is retried forever. */
assert.match(feedApi, /if \(!data\.session\) return \{ failed: \[\], counts: \[\] \};/);
assert.match(feedApi, /error\.code === "42501"/);

/* ------------------------------------------------------------------------- *
 *  4. The page opens the feed for a guest
 * ------------------------------------------------------------------------- */

assert.doesNotMatch(
  page,
  /if \(!session\) \{ setLoading\(false\); return; \}/,
  "a signed-out visitor must still get the feed"
);
assert.match(page, /const uid = session\?\.user\?\.id \?\? "";/);
assert.match(page, /setAuthResolved\(true\);\s*\n\s*setReady\(true\);/);

/* ------------------------------------------------------------------------- *
 *  5. "Anytime a user opens the public feeds, it counts"
 * ------------------------------------------------------------------------- */

assert.match(page, /const recordOpenedPosts = useCallback/);
assert.match(page, /if \(replace\) \{\s*\n\s*threadsLoaded\.current\.clear\(\);/);
assert.match(page, /recordOpenedPosts\(rows\);/);

/* Authors never count for their own posts, on the client as well as the server. */
assert.match(page, /\.filter\(\(row\) => !myIdRef\.current \|\| row\.author_id !== myIdRef\.current\)/);

/* The old rule required half the smaller of (card, viewport). That is a scroll
   metric, not a view — it fired for nobody who opened the feed and left. */
assert.doesNotMatch(page, /Math\.min\(cardHeight, viewportHeight\) \* 0\.5/);
assert.match(page, /const enoughOnScreen = entry\.intersectionRect\.height >= 40;/);

/* The observer no longer bails on a missing session. */
assert.doesNotMatch(page, /const trackImpression = useCallback\(\(postId: string\) => \{\s*\n\s*if \(!myIdRef\.current\) return;/);

/* Native: the same rule, recorded when a fresh first page lands. */
assert.match(nativeScreen, /if \(reset\) recordImpressionsNow\(fresh\);/);
assert.match(nativeScreen, /const recordImpressionsNow = useCallback/);
assert.match(nativeScreen, /\.filter\(\(row\) => !userId \|\| row\.author_id !== userId\)/);
assert.match(nativeFeed, /export async function recordFeedImpressions/);

/* ------------------------------------------------------------------------- *
 *  6. Reading is open; writing asks for an account
 * ------------------------------------------------------------------------- */

assert.match(gate, /Sign up to/);
assert.match(gate, /Reading is open to everyone. Join Whisper to take part in the conversation./);
assert.match(gate, /go\("\/signup"\)/);
assert.match(gate, /go\("\/login"\)/);

/* One place decides what needs an account. */
assert.match(page, /const requireAccount = useCallback/);
for (const [label, action] of [
  ["like", '"like this"'],
  ["reply", '"reply"'],
  ["repost", '"repost this"'],
  ["vote", '"vote in this poll"'],
  ["save", '"save this"'],
  ["post", '"post"'],
]) {
  assert.ok(page.includes(`requireAccount(${action})`), `${label} must require an account`);
}

/* A guest is never blocked from READING a thread or a shared link. */
assert.doesNotMatch(page, /const toggleThread = useCallback\(async \(postId: string\) => \{\s*if \(!requireAccount/);
assert.doesNotMatch(page, /const focusPost = useCallback\(\s*async \(postId: string, preloaded\?: FeedPost\) => \{\s*if \(!requireAccount/);

/* The gate is mounted. */
assert.match(page, /<SignUpGate/);

/* Guests see a real control, not an avatar for an account they do not have. */
assert.match(topBar, /guest\?: boolean;/);
assert.match(topBar, /className="feed-topbar-signup"/);
assert.match(page, /guest=\{isGuest\}/);

/* Styling exists for both new surfaces. */
assert.match(css, /\.signup-gate \{/);
assert.match(css, /\.feed-guest-strip \{/);
assert.match(css, /\.feed-topbar-signup \{/);

/* The gate's primary button is the brand ramp like every other primary. */
assert.match(css, /\.feed-topbar-signup \{[^}]*background: var\(--brand-gradient\);/s);

console.log("public-feed-guest-views: ok");
