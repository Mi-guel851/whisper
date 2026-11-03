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
const dms = read("app/(tabs)/dms.tsx");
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

test("every view-once surface renders the same mark", () => {
  // Conversation photo pill — and the old icon+badge pair is gone.
  assert.match(conversation, /<ViewOnceMark size=\{19\} color=\{accent\} opened=\{photoOpened\} \/>/);
  assert.doesNotMatch(conversation, /onceBadge/);
  // Locked (unclaimed) view-once voice: mic plus the mark.
  assert.match(conversation, /viewOnce \? <ViewOnceMark size=\{15\} color=\{accent\} opened=\{viewed\} \/> : null/);
  // The playable player keeps the mark, hollowing when consumed.
  assert.match(player, /<ViewOnceMark size=\{17\} color=\{accent\} opened=\{finishedOnce\}/);
  // Composer: photo preview chip and the voice review hint.
  /* The editor is theme-adaptive now (it used to force a dark sheet), so the
     mark takes the theme's text colour instead of a hard-coded white that
     would vanish on the light theme's caption bar. */
  assert.match(photoPreview, /<ViewOnceMark size=\{14\} color=\{COLORS\.text\} \/>/);
  assert.match(recorderPanel, /<ViewOnceMark size=\{13\} color=\{COLORS\.muted\} \/>/);
  // Inbox list preview prefix.
  assert.match(dms, /preview\?\.is_view_once && \(preview\.audio_path \|\| preview\.image_path\)/);
  assert.match(dms, /<ViewOnceMark size=\{13\}/);
});

test("the icon follows the persisted mode, not a local toggle", () => {
  const dmsLib = read("lib/dms.ts");
  // Both atomic RPCs enforce view-once on the server. The photo client no
  // longer inserts a writable flag after a separate payment call.
  assert.match(dmsLib, /supabase\.rpc\("send_voice_note"/);
  assert.match(dmsLib, /view_once: true,/);
  assert.match(dmsLib, /supabase\.rpc\("send_chat_photo"/);
  const migration = read("../supabase/migrations/202611020001_membership_entitlements.sql");
  const photoRpc = migration.slice(migration.indexOf("create or replace function public.send_chat_photo("), migration.indexOf("create or replace function public.spend_coins_for_image("));
  assert.match(photoRpc, /image_path,is_view_once,client_id\)\s*values\([^;]+,true,p_client_id::text\)/);
  // The bubble derives its indicator from the row's own flag.
  assert.match(conversation, /const viewOncePhoto = Boolean\(message\.is_view_once\) \|\| hasPhoto;/);
  // Playback still refuses a second play of a consumed view-once note.
  assert.match(player, /if \(viewOnce && finishedOnce\) return;/);
});

test("notifications rows are memoized behind stable actions and a Map lookup", () => {
  assert.match(notifications, /const rowKey = \(item: \{ id: string \}\) => item\.id;/);
  assert.match(notifications, /keyExtractor=\{rowKey\}/);
  assert.match(notifications, /const hintByMessageId = useMemo\(/);
  assert.doesNotMatch(notifications, /hints\.find\(\(hint\) => hint\.message_id === item\.id\)/);
  assert.match(notifications, /const WhisperRow = React\.memo\(function WhisperRow/);
  assert.match(notifications, /const AlertRow = React\.memo\(function AlertRow/);
  assert.match(notifications, /const rowActions = useMemo<NotificationRowActions>/);
  // Entrance fires once per id — no index-staggered spring replay.
  assert.match(notifications, /const enteredIds = useRef\(new Set<string>\(\)\);/);
  assert.doesNotMatch(notifications, /FadeInDown\.delay\(Math\.min\(index, 8\)/);
  assert.match(notifications, /windowSize=\{9\}/);
});
