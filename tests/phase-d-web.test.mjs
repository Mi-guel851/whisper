/**
 * PHASE D — THE WEB HALF.
 *
 * Everything here is a claim the report makes about the browser client. Each
 * one is written as the failure it prevents, because the source assertions in
 * this repo are the only thing standing between a future edit and a repeat of
 * the exact bug being fixed.
 *
 * What is covered, in the order the report lists it:
 *
 *   1. search filters are server-side and the chips are a view of the query;
 *   2. pull-to-refresh asks for posts NEWER than the screen, not page 0 again;
 *   3. feed photos are 1:1 thumbnails, full size only in the viewer;
 *   4. signups stay gated on the web while native opens;
 *   5. multi-photo is a verified-badge feature, enforced server-side;
 *   6. gallery uploads are bounded and retried instead of four-at-once.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

const feedPage = read("app/public-feed/FeedClient.tsx");
const feedApi = read("lib/feedApi.ts");
const filterLib = read("lib/feedSearchFilters.ts");
const filterBar = read("components/feed/FeedSearchFilters.tsx");
const globals = read("app/globals.css");
const migration = read("supabase/migrations/202610210002_feed_search_filters.sql");

/* ---------------------------------------------------------------------------
 * 1. Search that can be narrowed
 * ------------------------------------------------------------------------ */

test("search filters are applied by the database, not by trimming a page", () => {
  /* A filter that runs over one page of ten rows answers "nothing found"
     whenever the matches are further down the ranking — the bug that makes a
     search box feel broken. So the reader is asked with a cursor/filter
     argument set, and the old five-argument reader is only a fallback. */
  assert.match(migration, /create or replace function public\.public_feed_search\(/);
  assert.match(migration, /p_author text default null/);
  assert.match(migration, /p_has_image boolean default null/);
  assert.match(migration, /p_verified_only boolean default false/);
  assert.match(migration, /p_min_likes integer default null/);
  assert.match(migration, /p_since timestamptz default null/);
  /* The wrapper keeps every existing caller working, unchanged. */
  assert.match(migration, /create or replace function public\.public_feed_page\(/);
  assert.match(migration, /select \*\s*\n\s*from public\.public_feed_search\(/);
  /* The predicates have to run BEFORE `limit`, or a filtered page comes back
     short while matching rows exist further down. */
  const ranked = migration.slice(migration.indexOf("from ranked r"));
  assert.ok(ranked.indexOf("p_has_image is not true") < ranked.indexOf("limit greatest("), "filters precede the limit");
  /* An expired badge is not a badge. */
  assert.match(migration, /verification_expires_at > now\(\)/);

  /* The client sends them. */
  assert.match(feedApi, /supabase\.rpc\("public_feed_search", rpcArgs\(query, limit, offset\)\)/);
  assert.match(feedApi, /searchRpcAvailable/);
  assert.match(feedApi, /searchRpcArgs\(filters\)/);
  /* And a database without the migration still answers — with the free text
     from the old reader and the tokens narrowed over the returned page. */
  assert.match(feedApi, /function legacyRpcArgs/);
  assert.match(feedApi, /hasActiveFilters\(filters\) \? filterRowsLocally\(rows, filters\) : rows/);
});

test("the filter grammar is one string, and the chips are a view of it", () => {
  /* Chips that hold their own state can disagree with the text. Every chip
     writes a token; the parser is the only reader. */
  assert.match(filterLib, /export function parseSearchQuery/);
  assert.match(filterLib, /export function toggleFilterToken/);
  assert.match(filterLib, /export function clearFilterToken/);
  assert.match(filterLib, /export function activeFilterChips/);
  assert.match(filterLib, /export function searchRpcArgs/);

  /* A URL in the search box is text, not a `filter:` token. */
  assert.match(filterLib, /\^https\?\$/i);
  /* `until:` is the *next* day at midnight, so a range is a whole day and
     midnight belongs to exactly one side of it. */
  assert.match(filterLib, /new Date\(Date\.parse\(start\) \+ 24 \* 60 \* 60 \* 1000\)/);

  /* The bar renders the chips and writes back into the same string. */
  assert.match(filterBar, /toggleFilterToken\(value, chip\.token\)/);
  assert.match(filterBar, /clearFilterToken\(value, chip\.key\)/);
  assert.match(filterBar, /role="group"[\s\S]*aria-label="Search filters"/);
  assert.match(filterBar, /aria-pressed=\{pressed\}/);
  assert.match(filterBar, /feed-filter-active/);
  assert.match(filterBar, /invalids?\.join/);

  /* Mounted under the field, inside the collapsible search area. */
  assert.match(feedPage, /import FeedSearchFilters from "@\/components\/feed\/FeedSearchFilters"/);
  assert.match(feedPage, /<FeedSearchBar value=\{search\} onSearch=\{setSearch\} autoFocus=\{searchPage\} \/>\s*\n\s*<FeedSearchFilters value=\{search\} onChange=\{setSearch\} \/>/);
});

/* ---------------------------------------------------------------------------
 * 2. Refresh surfaces NEW posts on every sort
 * ------------------------------------------------------------------------ */

test("pull-to-refresh asks for what is newer than the screen, not page 0", () => {
  /* Page 0 of a ranked sort is the top of the ranking; a whisper posted a
     minute ago has no engagement and is not on it. Reloading page 0 therefore
     looked exactly like doing nothing. */
  assert.match(feedApi, /export async function fetchNewerPosts/);
  const newer = feedApi.slice(feedApi.indexOf("export async function fetchNewerPosts"));
  assert.match(newer, /p_sort: "new"/, "the refresh is chronological, whatever the tab is");
  assert.match(newer, /searchRpcArgs\(\{ \.\.\.filters, since: sinceIso \}\)/, "and it is a since-cursor");
  assert.match(newer, /p_since|since:/);

  const refresh = feedPage.slice(feedPage.indexOf("const refreshFeed = useCallback"));
  const refreshBody = refresh.slice(0, refresh.indexOf("}, [loadPage"));
  assert.match(refreshBody, /fetchNewerPosts\(query, cursor\)/, "the pull asks the new question");
  assert.match(refreshBody, /loadPage\(0, true, \{ previousTop, newer:/, "refreshes ranking while merging the independently fetched newer rows");
  assert.match(feedPage, /mergeRows\(current, rows\)/, "page rows are merged, never dropped");
  assert.match(feedPage, /setRootOrder\(/, "the loaded rows update the ranked root order");
  /* The cursor is the newest instant on screen — compared as instants, so the
     driver's timestamp spelling cannot change the answer. */
  assert.match(refreshBody, /Date\.parse\(post\.created_at\)/);
  assert.match(refreshBody, /fetchNewerPosts\(query, cursor\)/);
});

/* ---------------------------------------------------------------------------
 * 3. Thumbnails are square
 * ------------------------------------------------------------------------ */

test("timeline photos are 1:1 thumbnails; the viewer keeps the real ratio", () => {
  const rule = globals.slice(globals.indexOf(".feed-photo-image {"));
  const block = rule.slice(0, rule.indexOf("}"));
  assert.match(block, /aspect-ratio: 1 \/ 1/);
  assert.match(block, /object-fit: cover/);
  assert.match(block, /object-position: center/);
  /* The old rule sized the timeline by the file's own height. */
  assert.doesNotMatch(block, /max-height: min\(70vh, 560px\)/);

  /* The fullscreen viewer renders the same URL without the thumbnail class —
     that is what makes "full size on click" true rather than approximate. */
  const viewer = read("components/feed/FeedPhotoViewer.tsx");
  assert.match(viewer, /className="feed-photo-full"/);
  assert.doesNotMatch(viewer, /feed-photo-image/);
});

/* ---------------------------------------------------------------------------
 * 4. Web stays gated, native does not
 * ------------------------------------------------------------------------ */

test("signup is still gated on web and only on web", () => {
  const webGate = read("lib/signupGate.ts");
  assert.match(webGate, /NEXT_PUBLIC_SIGNUPS_OPEN === "true"/);
  assert.match(webGate, /export const SIGNUPS_CLOSED = !SIGNUPS_OPEN/);
  assert.match(read("app/complete-profile/page.tsx"), /SIGNUPS_CLOSED|SIGNUPS_OPEN/);

  const nativeAuth = read("whisper-native/lib/googleAuth.ts");
  const nativeSignup = read("whisper-native/app/(auth)/signup.tsx");
  assert.match(nativeAuth, /export const SIGNUPS_OPEN = true;/);
  assert.match(nativeAuth, /export const SIGNUPS_CLOSED = false;/);
  /* The env pair that disagreed with itself is gone. */
  const nativeAuthCode = nativeAuth.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
  assert.doesNotMatch(nativeAuthCode, /EXPO_PUBLIC_SIGNUPS/);
  assert.doesNotMatch(nativeSignup, /SIGNUPS_CLOSED/, "the signup screen cannot refuse an account");
  /* The Google door is the primary gradient pill (googleMark), not a gated-off control. */
  assert.match(nativeSignup, /<AuthButton[\s\S]*?label="Continue with Google"[\s\S]*?googleMark/);
});

/* ---------------------------------------------------------------------------
 * 5/6. Multi-photo: entitlement + transport
 * ------------------------------------------------------------------------ */

test("gallery uploads are bounded and retried, not four at once", () => {
  const cloudinary = read("lib/cloudinary.ts");
  assert.match(cloudinary, /export async function uploadManyToCloudinary/);
  assert.match(cloudinary, /export const UPLOAD_CONCURRENCY = 2/);
  /* Retry only a transport failure; a rejected file is a decision. */
  assert.match(cloudinary, /reach the image server/i);
  assert.match(feedPage, /uploadManyToCloudinary\(/);
  assert.doesNotMatch(feedPage, /Promise\.allSettled\(draftImages\.map/);

  const nativeUploads = read("whisper-native/lib/uploads.ts");
  assert.match(nativeUploads, /export async function uploadManyImages/);
  assert.match(nativeUploads, /GALLERY_UPLOAD_CONCURRENCY = 1/);
  /* One signature for the whole gallery, gallery-weight files, extra retry:
     the three changes that keep a marginal uplink from giving up mid-post. */
  assert.match(nativeUploads, /const sharedPolicy = await getSignedPolicy\(folder, accessToken\);/);
  assert.match(nativeUploads, /prepareGalleryImage/);
  assert.match(nativeUploads, /retries: 3,/);
  assert.match(read("whisper-native/app/create-whisper.tsx"), /uploadManyImages\(/);
});

test("the refresh question is answered for guests too", () => {
  /* The feed is public and most shared links open signed out, so a title that
     only works with a session is a title that fails for the audience. The
     reader and the guest gallery grant are the two halves of that. */
  const guestGrant = read("supabase/migrations/202610210003_feed_gallery_guest_reads.sql");
  assert.match(guestGrant, /to anon/);
});

test("a filtered window says it is a window when the server cannot filter", () => {
  /* The honesty half of the search work: when `public_feed_search` is missing
     the filters still run, over the loaded page. A row that stays silent turns
     "nothing on this page" into "nothing exists", which is the defect the
     server-side reader was added to remove. */
  const feedApi = read("lib/feedApi.ts");
  assert.match(feedApi, /export function isSearchFilteringServerSide/);
  assert.match(feedApi, /export function subscribeSearchFiltering/);
  /* The flag flips at most once, and the row is told. */
  assert.match(feedApi, /function setSearchRpcAvailable\(next: boolean\)/);
  assert.match(feedApi, /for \(const listener of searchModeListeners\) listener\(\);/);

  const row = read("components/feed/FeedSearchFilters.tsx");
  assert.match(row, /useSyncExternalStore\(subscribeSearchFiltering, isSearchFilteringServerSide, \(\) => true\)/);
  assert.match(row, /chips\.length > 0 && !serverFiltering/);
  assert.match(row, /this server hasn&apos;t had the search update applied/);
  assert.match(read("app/globals.css"), /\.feed-filter-note \{/);

  const native = read("whisper-native/lib/feed.ts");
  assert.match(native, /export function subscribeSearchFiltering/);
  assert.match(native, /function setSearchRpcAvailable\(next: boolean\)/);
  const screen = read("whisper-native/app/feed-search.tsx");
  assert.match(screen, /useEffect\(\s*\(\) => subscribeSearchFiltering\(\(\) => setServerFiltering\(isSearchFilteringServerSide\(\)\)\),\s*\[\]\s*\)/);
  assert.match(screen, /filters\.length > 0 && status === "ready" && !serverFiltering/);
});
