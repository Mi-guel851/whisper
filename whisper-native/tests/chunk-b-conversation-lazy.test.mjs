import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");

/* Chunk B — conversation lazy subtrees. Opening a chat must not evaluate
 * the picker/editor/menu/ceremony/viewer/voice/plane graphs, nor the
 * image-picker/clipboard/media-library native modules; they load on
 * first need or at idle preload. */
test("conversation does not statically import overlay subtrees or picker modules", () => {
  const screen = read("../app/conversation.tsx");
  for (const mod of [
    "@/components/chat/MediaPicker",
    "@/components/chat/PhotoSendPreview",
    "@/components/chat/MessageActionMenu",
    "@/components/ConnectionCeremony",
    "@/components/chat/PhotoViewer",
    "@/components/PaperPlaneFlight",
    "@/components/VoiceRecorderPanel",
    "expo-image-picker",
    "expo-clipboard",
    "expo-media-library",
  ]) {
    assert.doesNotMatch(
      screen,
      new RegExp(`^import (?!type)[^;]*from "${mod.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"`, "m"),
      `${mod} must not be a static value import of the conversation screen`,
    );
  }
  assert.match(screen, /LazyMediaPicker/);
  assert.match(screen, /LazyPhotoSendPreview/);
  assert.match(screen, /LazyMessageActionMenu/);
  assert.match(screen, /preloadConversationSubtrees\(\)/, "idle preload keeps taps warm");
  assert.match(screen, /require\("expo-image-picker"\)/);
  assert.match(screen, /require\("expo-clipboard"\)/);
  assert.match(screen, /require\("expo-media-library"\)/);
});

test("lazy wrappers load synchronously on need and preload at idle", () => {
  const lazy = read("../components/chat/LazyConversationSubtrees.tsx");
  for (const mod of [
    "@/components/chat/MediaPicker",
    "@/components/chat/PhotoSendPreview",
    "@/components/chat/MessageActionMenu",
    "@/components/ConnectionCeremony",
    "@/components/chat/PhotoViewer",
    "@/components/PaperPlaneFlight",
    "@/components/VoiceRecorderPanel",
  ]) {
    assert.match(lazy, new RegExp(`require\\("${mod.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"\\)`), mod);
  }
  assert.match(lazy, /scheduleIdleTask/, "preload rides the idle slot, not the open frame");
  assert.doesNotMatch(lazy, /^import (?!type)[^;]*from "@\/components\/(chat\/(MediaPicker|PhotoSendPreview|MessageActionMenu|PhotoViewer)|ConnectionCeremony|PaperPlaneFlight|VoiceRecorderPanel)"/m);
});
