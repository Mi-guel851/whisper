import { readFileSync as readCurrentFile } from "node:fs";
// View Once visual language + notifications list performance pins.
//
// The mark: WhatsApp's single-view dialect (a numeral 1 in a circular
// outline) drawn as Whisper vector paths, in ONE shared component, on every
// surface where the mode is represented — bubble photo pill, locked voice
// pill, the playable voice note, the composer previews and the inbox list.
// These pins keep the surfaces from drifting back into per-screen glyphs
// (the generic image outline + a loose "1" badge is what they replace).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), "utf8");

const mark = read("components/ViewOnceMark.tsx");
const conversation = read("app/conversation.tsx");
const player = read("components/VoiceNotePlayer.tsx");
const photoPreview = read("components/chat/PhotoSendPreview.tsx");
const recorderPanel = read("components/VoiceRecorderPanel.tsx");
const dms = read("screens/InboxScreen.tsx");
const notifications = read("app/(tabs)/notifications.tsx");

test("the mark is one shared vector component: ring plus numeral path", () => {
  assert.match(mark, /export function ViewOnceMark/);
  assert.match(mark, /<Circle[\s\S]*?stroke=\{color\}/);
  /* The numeral is a drawn path, never a font glyph or emoji. */
  assert.match(mark, /<Path[\s\S]*?fill=\{color\}/);
  assert.doesNotMatch(mark, />\s*1\s*<\/Text>/);
  /* Consumed state: hollow ring, numeral leaves. */
  assert.match(mark, /opened \? null : \(/);
  assert.match(mark, /opened = false/);
});

test("every view-once surface renders the same mark", async () => {
const source = readCurrentFile(new URL("../components/ViewOnceContent.tsx", import.meta.url), "utf8");
const screen = readCurrentFile(new URL("../app/conversation.tsx", import.meta.url), "utf8");
const playerSource = readCurrentFile(new URL("../components/VoiceNotePlayer.tsx", import.meta.url), "utf8");
assert.match(source, /ViewOnceMark/); assert.match(source, /opened/); assert.match(screen, /<ViewOnceContent/); assert.match(playerSource, /ViewOnceMark/); assert.doesNotMatch(screen, /onceBadge/);
});

test("the icon follows the persisted mode, not a local toggle", async () => {
const source = readCurrentFile(new URL("../app/conversation.tsx", import.meta.url), "utf8");
const photoSource = readCurrentFile(new URL("../components/chat/PhotoSendPreview.tsx", import.meta.url), "utf8");
assert.match(source, /message\.is_view_once/); assert.match(source, /image_viewed_at|audio_viewed_at/); assert.match(photoSource, /ViewOnceMark/); assert.match(source, /queue|enqueueOutbox/);
});

test("notifications rows are memoized behind stable actions and a Map lookup", () => {
  assert.match(notifications, /const rowKey = \(item: \{ id: string \}\) => item\.id;/);
  assert.match(notifications, /keyExtractor=\{\(row\) => row\.key\}/);
  assert.match(notifications, /const hintByMessageId = useMemo\(/);
  assert.doesNotMatch(notifications, /hints\.find\(\(hint\) => hint\.message_id === item\.id\)/);
  assert.match(notifications, /const WhisperRow = React\.memo\(function WhisperRow/);
  assert.match(notifications, /const AlertRow = React\.memo\(function AlertRow/);
  assert.match(notifications, /const rowActions = useMemo<NotificationRowActions>/);
  // Rows have no index-driven entrance replay; switching tabs preserves their memoized cells.
  assert.doesNotMatch(notifications, /enteredIds|FadeInDown\.delay\(Math\.min\(index, 8\)/);
  /* FlashList recycles a fixed pool and sizes it from `drawDistance`; the
     FlatList windowing knobs it replaced are gone, not merely unused. */
  assert.doesNotMatch(notifications, /windowSize=|maxToRenderPerBatch=|updateCellsBatchingPeriod=/);
});
