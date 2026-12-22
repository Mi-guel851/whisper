import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { loadPureTs } from "./helpers/load-pure-ts.mjs";

/**
 * TIER 2's LIST HALF, PINNED.
 *
 * Three core lists moved to FlashList this round. Each one needed a decision
 * that a "swap the component" commit would have got wrong, so each one is
 * asserted:
 *
 *   - notifications: a SectionList's headings become rows (FlashList 2 has no
 *     `sections` prop), so the heading renderer must be reached by row kind.
 *   - the emoji grid: the same flattening, plus sticky headings that are row
 *     indices now, not `stickySectionHeadersEnabled`.
 *   - the transcript: deliberately still a FlatList. It positions rows from
 *     measured heights, and a row that grew after measurement (a voice
 *     duration, a quote wrap) left its neighbours on stale offsets. A future
 *     reader must not "finish the migration" and reintroduce that.
 */

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
/** Behaviour is asserted on code; the files narrate their history at length. */
const code = (path) => read(path).replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

const { flattenSections, sectionRowType } = await loadPureTs(fileURLToPath(new URL("../lib/sectionRows.ts", import.meta.url)));

const notifications = code("../app/(tabs)/notifications.tsx");
const emoji = code("../components/chat/EmojiPanel.tsx");
const transcript = read("../app/conversation.tsx");

test("sections flatten to heading rows followed by their items, and empty sections vanish", () => {
  const sections = [
    { title: "New", data: [{ id: "a" }, { id: "b" }] },
    { title: "Earlier", data: [] },
    { title: "Older", data: [{ id: "c" }] },
  ];
  const rows = flattenSections(sections, (item) => item.id);
  assert.deepEqual(rows.map((row) => row.key), ["section:New", "a", "b", "section:Older", "c"]);
  assert.deepEqual(rows.map((row) => row.kind), ["header", "item", "item", "header", "item"]);
  assert.equal(rows[0].section.title, "New", "a heading keeps its section, so the renderer needs no lookup");
  assert.equal(rows[3].section.title, "Older");
});

test("the row type is what FlashList recycles on", () => {
  assert.equal(sectionRowType({ kind: "header", key: "h", section: {} }), "header");
  assert.equal(sectionRowType({ kind: "item", key: "i", item: {} }), "item");
});

test("no core list still delegates to a SectionList", () => {
  for (const [name, source] of [["notifications", notifications], ["the emoji grid", emoji]]) {
    assert.doesNotMatch(source, /<SectionList/, `${name} must not render a SectionList`);
    assert.doesNotMatch(source, /renderSectionHeader/, `${name} has no section wrapper to render into`);
    assert.match(source, /<FlashList/, `${name} recycles`);
    assert.match(source, /getItemType=\{sectionRowType\}/, `${name} keeps heading and item pools apart`);
  }
});

test("notifications draws a heading from the row, not from the list", () => {
  assert.match(notifications, /row\.kind === "header" \? sectionHeader\(row\.section\) : renderWhisperItem\(\{ item: row\.item \}\)/);
  assert.match(notifications, /flattenSections<Whisper, \(typeof sections\)\[number\]>/, "the generic keeps the row item typed as a Whisper");
  assert.match(notifications, /onEndReached=/, "paging survives the migration");
});

test("the emoji grid keeps its sticky headings and its strip in sync", () => {
  assert.match(emoji, /stickyHeaderIndices=\{stickyIndices\}/, "a sticky heading is a row index now");
  assert.match(emoji, /rows\.reduce<number\[\]>\(\(all, row, index\) => \(row\.kind === "header" \? \[\.\.\.all, index\] : all\), \[\]\)/);
  assert.match(emoji, /scrollToIndex\(\{ index, animated: false \}\)/, "a jump is an exact index, not an estimated one");
  assert.doesNotMatch(emoji, /scrollToLocation|onScrollToIndexFailed/, "no settle timer, because nothing is estimated");
  assert.match(emoji, /token\.item\?\.kind === "header"/, "only a heading row names a category");
});

test("the transcript is intentionally still a FlatList, with the reason kept", () => {
  assert.match(transcript, /<FlatList/, "the transcript is not migrated");
  assert.match(transcript, /positions each row absolutely from measured\s*\n?\s*heights|positions each row absolutely from measured/, "and the measured-height reason is recorded where the next reader will look");
  assert.match(transcript, /Normal flow\s*\n?\s*cannot overlap|bubbles physically collided/, "including what went wrong the last time");
});

test("route-level code splitting is on for native, off for the web baseline", async () => {
  /* `expo-router` reads `extra.router.asyncRoutes` per platform; when it is
     true for a platform the router context is generated with `importMode:
     'lazy'`, so each route module is a separate async require instead of
     being linked into the initial bundle. The helper below is Expo's own
     resolution function, so this asserts the setting is wired, not that the
     key exists in a file. */
  const { createRequire } = await import("node:module");
  const require = createRequire(import.meta.url);
  // Resolve from Expo rather than assuming npm nested (rather than hoisted)
  // its CLI dependency. Both installation layouts must exercise the real helper.
  const fromExpo = createRequire(require.resolve("expo/package.json"));
  const fromCli = createRequire(fromExpo.resolve("@expo/cli/package.json"));
  const { getAsyncRoutesFromExpoConfig } = fromCli("./build/src/start/server/middleware/metroOptions.js");
  const exp = JSON.parse(read("../app.json")).expo;
  assert.equal(getAsyncRoutesFromExpoConfig(exp, "production", "android"), true);
  assert.equal(getAsyncRoutesFromExpoConfig(exp, "production", "ios"), true);
  assert.equal(getAsyncRoutesFromExpoConfig(exp, "production", "web"), false, "web output keeps its sync baseline");
  assert.equal(exp.extra.router.root, "./app", "the setting lives beside the router root it applies to");
});

test("images decode natively, reuse their view and skip the skeleton on a memory hit", () => {
  const image = code("../components/LoadingImage.tsx");
  assert.match(image, /recyclingKey=\{uri\}/, "the native view is reused across recycled cells");
  assert.match(image, /allowDownscaling/, "a 4000px photo is not decoded in full to fill a 56px avatar");
  assert.match(image, /cacheType === "memory"/, "a memory hit skips the pulse that exists to cover a fetch");
});
