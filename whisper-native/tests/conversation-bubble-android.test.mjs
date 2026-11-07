import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { WHISPER_CONVERSATIONS_KOTLIN } = require("../plugins/withWhisperNotifications.js");

test("Android conversation bubbles use the AndroidX NotificationCompat metadata type", () => {
  assert.match(WHISPER_CONVERSATIONS_KOTLIN, /import androidx\.core\.app\.NotificationCompat/);
  assert.match(
    WHISPER_CONVERSATIONS_KOTLIN,
    /NotificationCompat\.BubbleMetadata\.Builder\(shortcutId\)/
  );
  assert.doesNotMatch(WHISPER_CONVERSATIONS_KOTLIN, /import androidx\.core\.app\.BubbleMetadata/);
});
