// Smoothness / blank-page / staleness regression pins.
//
// These tests pin the architecture that keeps the app feeling instant:
// exactly-one tab highlight derived at render, react-native-screens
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

test("tab highlight is render-derived from the single focused flag", () => {
  // No animated indicator state may exist: two tabs lit at once (the
  // reported bug) was an animation cross-fading between indicators.
  assert.doesNotMatch(tabsLayout, /indicatorProgress|useSharedValue/);
  /* One derived value per frame: the URL-derived `activeTab`, with the
     optimistic override that only paints the selected chrome mid-switch. */
  assert.match(tabsLayout, /const focused = \(optimisticTarget \?\? activeTab\) === item\.name;/);
  assert.match(tabsLayout, /\{focused \? \(\s*<View style=\{styles.indicator\}/);
});

test("buried screens freeze on both navigators so they cannot blank or jank", () => {
  assert.match(rootLayout, /import \{ enableFreeze \} from "react-native-screens"/);
  assert.match(rootLayout, /enableFreeze\(true\)/);
  assert.match(rootLayout, /freezeOnBlur: true,/);
  assert.match(tabsLayout, /freezeOnBlur: true/);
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

test("feed search arranges filters in one X-style chip row", () => {
  assert.match(feedSearch, /styles\.filterRow/);
  assert.match(feedSearch, /filterDivider/);
  assert.doesNotMatch(feedSearch, /label: "Following"|label: "From people you follow"|label: "Top accounts"/);
  for (const filter of ["Photos", "Polls", "Links", "Verified"]) {
    assert.match(feedSearch, new RegExp(`label: "${filter}"`));
  }
});

test("wallet card tokens resolve against the live palette", () => {
  assert.match(walletTheme, /export function walletCard\(\)/);
  assert.match(walletTheme, /export function walletBg\(\)/);
  assert.doesNotMatch(walletTheme, /export const WALLET_CARD/);
  assert.doesNotMatch(read("app/coins.tsx"), /backgroundColor: WALLET_CARD/);
  assert.doesNotMatch(read("components/coins/CoinUnlockGrid.tsx"), /backgroundColor: WALLET_CARD/);
});

