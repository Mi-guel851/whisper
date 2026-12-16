import { readFileSync as readCurrentFile } from "node:fs";
// Smoothness / blank-page / staleness regression pins.
//
// These tests pin the architecture that keeps the app feeling instant:
// exactly-one tab selection owned by the native tab bar, react-native-screens
// freezing so buried screens cannot blank or steal frames, memoized
// feed rows with one stable actions object, a drawer that republishes
// and re-reads at open instead of snapshotting at tap, a Friends screen
// with no private legacy dock, one arranged search filter row, and
// wallet tokens that resolve against the live palette.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), "utf8");

const tabsLayout = read("app/(tabs)/_layout.tsx");
const rootLayout = read("app/_layout.tsx");
const feedScreen = read("screens/feed/PublicFeedScreen.tsx");
const homeFeed = read("app/(tabs)/feed.tsx");
const drawerStore = read("lib/feedDrawerStore.ts");
const drawer = read("components/feed/FeedDrawer.tsx");
const friends = read("app/friends.tsx");
const feedSearch = read("app/feed-search.tsx");
const walletTheme = read("lib/walletTheme.ts");

test("tab selection is owned by the native bar, with no JS index to disagree with it", () => {
  /* THE POINT OF THE NATIVE DOCK: "exactly one tab is selected" is no longer a
   * theorem about render-time state — it is a property of the OS control. There
   * is no JS index, no optimistic value and no indicator to fall out of step, so
   * the old failure ("two tabs lit during a slow frame") cannot be expressed. */
  const source = readCurrentFile(new URL("../app/(tabs)/_layout.tsx", import.meta.url), "utf8");
  assert.match(source, /<NativeTabs/);
  assert.doesNotMatch(source, /setActiveIndex|optimisticTab|selected=\{focused\}/);
  assert.doesNotMatch(source, /TabIndicator/);
  /* The tabs themselves are still one list, in one place. */
  assert.match(source, /\{NATIVE_TABS\.map\(\(item\) => \{/);
});

test("buried screens freeze on both navigators so they cannot blank or jank", () => {
  assert.match(rootLayout, /import \{ enableFreeze \} from "react-native-screens"/);
  assert.match(rootLayout, /enableFreeze\(true\)/);
  assert.match(rootLayout, /freezeOnBlur: true,/);
  /* The native tab host keeps every scene mounted and frozen while it is
     buried — Expo Router's `NativeTabs` does not expose `freezeOnBlur`, and
     `enableFreeze(true)` below is what suspends a hidden scene's reconciler. */
  assert.match(rootLayout, /enableFreeze\(true\)/);
  assert.match(tabsLayout, /NativeTabs/);
});

test("feed rows are memoized behind one stable actions object", () => {
  assert.match(feedScreen, /const FeedRow = React\.memo\(function FeedRow/);
  assert.match(feedScreen, /const rowActions = useMemo<FeedRowActions>/);
  assert.match(feedScreen, /rowLatest\.current = \{/);
  // Dense timeline rows mount in place; recycled measurement never starts motion.
  assert.doesNotMatch(feedScreen, /const enteredIds/);
  assert.match(feedScreen, /entering=\{false\}/);
  // Inline per-row closures into the card are gone from the list.
  const listChunk = feedScreen.slice(feedScreen.indexOf("renderItem={({ item, index })"), feedScreen.indexOf("ListEmptyComponent"));
  assert.doesNotMatch(listChunk, /onToggleLike=\{\(\) =>/);
});

test("drawer payload republishes on change and identity re-reads at open", () => {
  assert.match(drawerStore, /export function updateFeedDrawerPayload/);
  for (const host of [feedScreen, homeFeed]) {
    assert.match(host, /updateFeedDrawerPayload\(\{ userId, question: dailyQuestion, spotlight, onOpenPost: focusPost \}\)/);
  }
  assert.match(drawer, /hydrateAccount\(userId, \{ force: true \}\)/);
  // The shared question is keyed to a UTC day and refreshed, not mount-once.
  assert.match(feedScreen, /const \[questionDay, setQuestionDay\] = useState\(\(\) => Math\.floor\(Date\.now\(\) \/ 86_400_000\)\);/);
  assert.doesNotMatch(feedScreen, /const dailyQuestion = useMemo\(\(\) => dailyQuestionFor\(new Date\(\)\), \[\]\)/);
});

test("friends carries no private dock and nothing stacks the tab navigator", () => {
  assert.doesNotMatch(friends, /FriendsDock|friendsDock|dockItem/);
  for (const [name, source] of [
    ["friends", friends],
    ["tabs layout", tabsLayout],
    ["feed screen", feedScreen],
    ["drawer", drawer],
  ]) {
    assert.doesNotMatch(source, /router\.push\("\/\(tabs\)\/[a-z]/, `${name} must not stack a duplicate (tabs) navigator`);
  }
});

test("feed search uses a premium discovery hierarchy without dropping search categories", () => {
  assert.match(feedSearch, /styles\.pageTitle\}>Search whispers/);
  assert.match(feedSearch, /styles\.filterRow/);
  assert.match(feedSearch, /styles\.sortSegment/);
  assert.match(feedSearch, /styles\.topicChips/);
  /* 2026-12-16 — the People/Media/Topics pill row above the list is gone (the
     web page has no such tabs; the pills were the screenshot's stretched
     vertical blobs). People lives inline in the list header instead. */
  assert.doesNotMatch(feedSearch, /option\.key === "people" \|\| option\.key === "media"/);
  assert.match(feedSearch, /const peopleTerm = parsePremiumSearch\(query\)\.text;/);
  assert.match(feedSearch, /peopleTerm && userId \? renderPeopleSection\(\) : null/);
  for (const filter of ["Photos", "Polls", "Links", "Verified", "50\\+ likes"]) {
    assert.match(feedSearch, new RegExp(`label: "${filter}"`));
  }
  assert.doesNotMatch(feedSearch, /label: "Following"|label: "From people you follow"|label: "Top accounts"/);
});

test("wallet card tokens resolve against the live palette", () => {
  assert.match(walletTheme, /export function walletCard\(\)/);
  assert.match(walletTheme, /export function walletBg\(\)/);
  assert.doesNotMatch(walletTheme, /export const WALLET_CARD/);
  assert.doesNotMatch(read("app/coins.tsx"), /backgroundColor: WALLET_CARD/);
  assert.doesNotMatch(read("components/coins/CoinUnlockGrid.tsx"), /backgroundColor: WALLET_CARD/);
});

