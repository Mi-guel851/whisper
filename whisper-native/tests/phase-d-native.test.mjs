import { readFileSync as readCurrentFile } from "node:fs";
/**
 * PHASE D — THE NATIVE HALF, INCLUDING THE GRAMMAR ITSELF.
 *
 * The web suite reads source text because that suite runs on bare Node. This
 * one runs through `node --experimental-strip-types`, so it can import the real
 * modules and ask them questions — which matters most for the search grammar,
 * where "does a chip and the text agree" is a behaviour, not a spelling.
 *
 * The rest is the native-only half of the report: the country picker that
 * replaced the blank screen, the auth gate that no longer routes on an
 * unanswered question, the comment box that could not be seen, and the coin
 * page that now matches the web's order and controls.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  activeFilterChips,
  calendarDate,
  clearFilterToken,
  hasActiveFilters,
  hasSearchIntent,
  parseSearchQuery,
  searchRpcArgs,
  toggleFilterToken,
} from "../lib/feedSearchFilters.ts";

const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");

const index = read("../app/index.tsx");
const layout = read("../app/_layout.tsx");
const completeProfile = read("../app/complete-profile.tsx");
const countryPicker = read("../components/ui/CountryPickerSheet.tsx");
const signup = read("../app/(auth)/signup.tsx");
const googleAuth = read("../lib/googleAuth.ts");
const profileLib = read("../lib/profile.ts");
const feedLib = read("../lib/feed.ts");
const feedScreen = read("../screens/feed/PublicFeedScreen.tsx");
const detail = read("../app/whisper-detail.tsx");
const coins = read("../app/coins.tsx");
const bubbleShelf = read("../components/coins/BubbleStyleShelf.tsx");

/* ---------------------------------------------------------------------------
 * 1. The search grammar, executed
 * ------------------------------------------------------------------------ */

test("the grammar parses every operator, and leaves everything else as text", () => {
  const parsed = parseSearchQuery("hello world from:Blue_Check filter:photos min_likes:50 since:2026-10-01");
  assert.equal(parsed.text, "hello world");
  assert.equal(parsed.author, "Blue_Check");
  assert.equal(parsed.hasImage, true);
  assert.equal(parsed.minLikes, 50);
  assert.equal(parsed.since, "2026-10-01T00:00:00.000Z");
  assert.equal(parsed.until, null);
  assert.deepEqual(parsed.invalid, []);

  /* A URL is a search term, not a filter. */
  const url = parseSearchQuery("https://example.com/a:b");
  assert.equal(url.text, "https://example.com/a:b");
  assert.equal(url.author, null);

  /* A half-typed token stays text, so the field does not flicker while typing. */
  assert.equal(parseSearchQuery("from:").text, "from:");

  /* Nonsense dates and like counts are reported, not silently searched for. */
  const broken = parseSearchQuery("since:2026-02-31 min_likes:many");
  assert.deepEqual(broken.invalid, ["since:2026-02-31", "min_likes:many"]);
  assert.equal(broken.since, null);
  assert.equal(broken.text, "");
});

test("`until:` is exclusive and covers the whole day it names", () => {
  /* since:2026-10-01 until:2026-10-02 must be exactly one calendar day, with
     midnight belonging to one side only. */
  /* `until:` names a day a person can see on a calendar, and that day is
     INCLUDED — so the exclusive bound is the following midnight. */
  const one = parseSearchQuery("since:2026-10-01 until:2026-10-01");
  assert.equal(one.since, "2026-10-01T00:00:00.000Z");
  assert.equal(one.until, "2026-10-02T00:00:00.000Z");
  assert.equal(Date.parse(one.until) - Date.parse(one.since), 24 * 60 * 60 * 1000);

  const two = parseSearchQuery("since:2026-10-01 until:2026-10-02");
  assert.equal(two.until, "2026-10-03T00:00:00.000Z");
  /* And the chip shows the day the person chose, not the day after it. */
  const chip = activeFilterChips(two).find((entry) => entry.key === "until");
  assert.equal(chip.token, "until:2026-10-02");
});

test("a chip and the query string can never disagree", () => {
  /* Toggling on writes the token; toggling again removes it. There is no path
     where the chip says "photos" and the string does not. */
  const on = toggleFilterToken("cats", "filter:photos");
  assert.equal(on, "cats filter:photos");
  assert.equal(hasActiveFilters(parseSearchQuery(on)), true);
  assert.equal(toggleFilterToken(on, "filter:photos"), "cats");

  /* One shape per family: photos cannot coexist with polls — no post is both —
     so choosing the second is a correction, not an addition. */
  const second = toggleFilterToken("cats filter:photos", "filter:polls");
  assert.equal(parseSearchQuery(second).hasImage, false);
  assert.equal(parseSearchQuery(second).hasPoll, true);

  /* Removing one filter keeps the text and the others. */
  const all = "cats filter:photos from:someone min_likes:10";
  assert.equal(clearFilterToken(all, "photos"), "cats from:someone min_likes:10");

  assert.equal(hasSearchIntent(""), false);
  assert.equal(hasSearchIntent("filter:photos"), true);
});

test("the RPC arguments name every filter explicitly", () => {
  const args = searchRpcArgs(parseSearchQuery("filter:verified min_likes:5"));
  assert.deepEqual(args, {
    p_search: null,
    p_author: null,
    p_has_image: null,
    p_has_poll: null,
    p_has_link: null,
    p_min_likes: 5,
    p_since: null,
    p_until: null,
    p_verified_only: true,
  });
});

test("the calendar helper is the local day, not UTC's", () => {
  const date = new Date(2026, 9, 20, 23, 30);
  assert.equal(calendarDate(0, date), "2026-10-20");
  assert.equal(calendarDate(6, date), "2026-10-14");
});

/* ---------------------------------------------------------------------------
 * 2. Search + refresh wiring on the client
 * ------------------------------------------------------------------------ */

test("native search and feed use the new reader, with the old one as fallback", () => {
  assert.match(feedLib, /supabase\.rpc\("public_feed_search", rpcArgs\(query, limit, offset\)\)/);
  assert.match(feedLib, /function legacyRpcArgs/);
  assert.match(feedLib, /filterRowsLocally\(rows, filters\)/);
  assert.match(feedLib, /export async function fetchNewerPosts/);
  assert.match(feedLib, /p_sort: "new"/);
  assert.match(feedLib, /since: sinceIso/);

  /* The pull-to-refresh handler merges the newer rows on top, and still
     reloads the ranking behind them. */
  assert.match(feedScreen, /const refreshFeed = useCallback/);
  const refresh = feedScreen.slice(feedScreen.indexOf("const refreshFeed = useCallback"));
  assert.match(refresh.slice(0, 1600), /fetchNewerPosts\(query, cursor\)/);
  assert.match(refresh.slice(0, 1600), /await load\(\{ reset: true, refresh:/);
  assert.match(feedScreen, /onRefresh=\{\(\) => void refreshFeed\(\)\}/);

  /* The filter chips write the same grammar the web does. */
  const searchScreen = read("../app/feed-search.tsx");
  assert.match(searchScreen, /from "@\/lib\/feedSearchFilters"/);
  assert.match(searchScreen, /toggleFilterToken\(base, token\)/);
  assert.match(searchScreen, /filterError/);
});

/* ---------------------------------------------------------------------------
 * 3. The signed-out-of-the-app gate
 * ------------------------------------------------------------------------ */

test("the fork routes home immediately; the profile check cannot hold or eject it", () => {
  /* Instant open supersedes the checking-hold: HOME FIRST means the feed is
     the destination regardless of the profile answer, so waiting for that
     answer only delayed the first frame. The check refreshes the cache in
     the background for the nudge/containment readers. */
  const fork = index.slice(index.indexOf('if (session) {'));
  assert.doesNotMatch(index, /profileCheck/);
  assert.match(index, /void isProfileComplete\(profileUserId\)\.catch/);
  /* Home first, always (2026-10-24): incomplete AND unknown fall through to
     the feed; the nudge card on Home carries the ask. */
  assert.match(index, /HOME FIRST, ALWAYS/);
  assert.doesNotMatch(fork, /Redirect href="\/complete-profile"/);

  /* The root guard keeps containment for pushed surfaces only, on the
     device-local answer only — never the home tabs, never a bare server
     answer at launch. */
  assert.match(layout, /const PRE_APP_SEGMENTS = new Set\(\["\(auth\)", "complete-profile", "setup", "onboarding", "legal", "banned"\]\)/);
  assert.match(layout, /if \(firstSegment === "\(tabs\)"\) return;/);
  assert.match(layout, /if \(local === false\) router\.replace\("\/complete-profile"\);/);
  assert.doesNotMatch(layout, /if \(fresh === false\) router\.replace\("\/complete-profile"\)/);
});

test("both completion paths write the local answer", () => {
  /* `lib/profile.ts` cached it; the screen that native signup actually finishes
     on did not. A finished account with no local evidence depended on one round
     trip landing inside a launch timer. */
  assert.match(profileLib, /export async function rememberProfileComplete/);
  assert.match(profileLib, /await writeCache\(`profile-complete:\$\{userId\}`, complete\)/);
  assert.match(completeProfile, /await rememberProfileComplete\(userId, true\)/);
  assert.match(completeProfile, /void rememberProfileComplete\(userId, false\)/);
  /* A completed account that reaches the setup screen is sent back to the app. */
  assert.match(completeProfile, /if \(row\.profile_completed === true\) \{/);
  assert.match(profileLib, /completeProfile[\s\S]{0,900}rememberProfileComplete\(userId, true\)/);
});

/* ---------------------------------------------------------------------------
 * 4. The country picker
 * ------------------------------------------------------------------------ */

test("the country picker is its own surface, not a 198-row scroller in a modal", () => {
  assert.match(countryPicker, /<Modal[\s\S]*animationType="fade"/);
  assert.match(countryPicker, /<FlashList/);
  assert.match(countryPicker, /drawDistance=\{600\}/);
  assert.match(countryPicker, /keyExtractor=\{\(item\) => item\.code\}/);
  assert.match(countryPicker, /const cardHeight = Math\.round\(/);
  /* A floor, so a zero window measurement cannot yield a zero-height card. */
  assert.match(countryPicker, /Math\.max\(windowHeight - insets\.top - insets\.bottom - 48, 320\)/);
  assert.match(countryPicker, /Search a country or code/);

  /* Wired into the form, dismissing the keyboard first. */
  assert.match(completeProfile, /<CountryPickerSheet/);
  assert.match(completeProfile, /Keyboard\.dismiss\(\)/);
  assert.doesNotMatch(completeProfile, /<Sheet\s[\s\S]*COUNTRIES\.map/, "the old sheet is gone");
});

/* ---------------------------------------------------------------------------
 * 5. The comment box you can see
 * ------------------------------------------------------------------------ */

test("the reply field has a box on both surfaces", () => {
  /* `flex: 1` in a content-sized column is a zero basis; on Android a multiline
     TextInput then lays out at zero height and is focusable, typeable and
     invisible. */
  for (const [name, source, styleName] of [
    ["feed", feedScreen, "replyInput"],
    ["detail", detail, "input"],
  ]) {
    const at = source.indexOf(`${styleName}: {`);
    assert.ok(at > 0, `${name} has the style`);
    const block = source.slice(at, source.indexOf("},", at));
    assert.match(block, /flexBasis: "auto"/, `${name} measures its own text`);
    assert.match(block, /minHeight: 40/, `${name} keeps a minimum box`);
    assert.doesNotMatch(block, /flex: 1,/, `${name} no longer collapses to zero`);
    assert.match(block, /color: COLORS\.text/, `${name} is not white on white`);
  }

  /* The feed scrolls the composer into view when it opens — a field below the
     fold is not visible even with a box. */
  assert.match(feedScreen, /listRef\.current\?\.scrollToIndex\(\{ index, viewPosition: 1, animated: true \}\)/);
  assert.doesNotMatch(feedScreen, /replyInput: \{\s*flex: 1,/);

  /* The composer is wrapped by `KeyboardShift`, not by `KeyboardAvoidingView`.
     KAV's Android `height` mode shrank the composer twice (the window already
     resizes on non-edge-to-edge, and `overflow: hidden` then clipped it out);
     `undefined` avoided that but left the caret under the keys on edge-to-edge
     devices, where the window does NOT resize. KeyboardShift measures the
     focused field and lifts by the real overlap on both platforms, so the KAV
     wrapper — and the `behavior` prop — are gone entirely. */
  assert.match(detail, /<KeyboardShift style=\{styles\.flex\}>/);
  assert.doesNotMatch(detail, /KeyboardAvoidingView/);
  assert.doesNotMatch(detail, /behavior=\{Platform\.OS === "ios" \? "padding" : "height"\}/);
});

/* ---------------------------------------------------------------------------
 * 6. Coin page parity
 * ------------------------------------------------------------------------ */

test("the coin page carries the web's controls in the web's order", () => {
  /* Order: rail → address → membership plans → verified badge → buy →
     your membership → ledger. */
  const order = ["CoinActionRail", "Wallet Address", "CoinMembershipStatus", "CoinMembershipPlans", "Add Coins", "Enter Coin Amount", "historySection"];
  let previous = -1;
  for (const marker of order) {
    const next = coins.indexOf(marker, previous + 1);
    assert.ok(next > previous, `${marker} follows the web's hierarchy`);
    previous = next;
  }

  /* `More` is the web's three-row sheet, not a jump to another screen. */
  assert.match(coins, /<Sheet visible=\{moreOpen\} onClose=\{\(\) => setMoreOpen\(false\)\} title="Wallet"/);
  for (const row of ["Copy Address", "Refresh balance", "Verified badge"]) {
    assert.ok(coins.includes(row), `the More sheet carries "${row}"`);
  }
  assert.doesNotMatch(coins, /id: "more",[\s\S]{0,220}router\.push\("\/coin-history"\)/, "More no longer navigates away");

  /* The ledger toolbar is the web's: filters left, Refresh right. */
  assert.match(coins, /historyToolbar/);
  assert.match(coins, /accessibilityLabel="Refresh wallet history"/);
  assert.match(coins, /<CoinFilterTabs active=\{historyFilter\} onChange=\{setHistoryFilter\} \/>/);

  /* Neither client renders verbose Paystack charging explanations on /coins. */
  for (const retired of ["Via Paystack", "Charged securely via Paystack"]) {
    assert.ok(!coins.includes(retired), `native store omits "${retired}"`);
    assert.ok(!read("../../app/coins/page.tsx").includes(retired), `web store omits "${retired}"`);
  }
});

test("bubble customization uses membership authorization without a second coin purchase", async () => {
const source = readCurrentFile(new URL("../lib/bubbleStyle.ts", import.meta.url), "utf8");
assert.match(source, /p_expected_price: 0/); assert.match(source, /WH203/); assert.match(source, /Premium and Gold/); assert.match(source, /included: data\.included === true/);
});
