import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

const faces = [
  "components/chat/EmojiPanel.tsx",
  "components/chat/AnimatedEmoji.tsx",
  "components/chat/AnimatedEmojiMessage.tsx",
  "whisper-native/components/chat/EmojiPanel.tsx",
  "whisper-native/components/chat/AnimatedEmoji.tsx",
  "whisper-native/components/chat/AnimatedEmojiMessage.tsx",
];

test("chat emoji keeps the animated faces, not a glossy overlay", () => {
  for (const file of faces) {
    const source = read(`../${file}`);
    assert.doesNotMatch(source, /fluentEmoji|fluentui-emoji/, file);
  }
  assert.match(read("../components/chat/AnimatedEmoji.tsx"), /notoEmojiUrl/);
  assert.match(read("../components/chat/AnimatedEmojiMessage.tsx"), /emojiArtwork/);
  assert.match(read("../whisper-native/components/chat/AnimatedEmoji.tsx"), /notoEmojiGifUrl/);
  assert.match(read("../whisper-native/components/chat/AnimatedEmojiMessage.tsx"), /LottieView/);
  assert.match(read("../whisper-native/components/chat/EmojiPanel.tsx"), /FittedEmoji/);
});
