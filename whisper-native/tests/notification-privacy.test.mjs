/*
 * Notification preview privacy, enforced on the server paths that build pushes.
 *
 * Product rule: Full is the default for a device that has never chosen. Sender
 * only and Hidden are enforced whenever they are stored. A failed or missing
 * lookup must never be read as a Full choice.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  GENERIC_MESSAGE_BODY,
  HIDDEN_TITLE,
  messageAlertFor,
  parsePreviewMode,
  previewModesByToken,
} from "../../supabase/functions/_shared/messagePreview.ts";

const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
const input = { senderName: "Mike", messageText: "Meet me at nine, code 4417", senderAvatar: "https://img/a.png" };

test("Full sends the sender name and the message text", () => {
  const alert = messageAlertFor("full", input);
  assert.equal(alert.title, "Mike");
  assert.equal(alert.body, "Meet me at nine, code 4417");
  assert.equal(alert.image, "https://img/a.png");
});

test("Sender only shows the name and never the message text", () => {
  const alert = messageAlertFor("sender", input);
  assert.equal(alert.title, "Mike");
  assert.equal(alert.body, GENERIC_MESSAGE_BODY);
  assert.equal(JSON.stringify(alert).includes("4417"), false);
});

test("Hidden never includes the message text or the sender's name or face", () => {
  const alert = messageAlertFor("hidden", input);
  assert.equal(alert.title, HIDDEN_TITLE);
  assert.equal(alert.body, GENERIC_MESSAGE_BODY);
  assert.equal(alert.image, null);
  const serialised = JSON.stringify(alert);
  assert.equal(serialised.includes("Mike"), false);
  assert.equal(serialised.includes("4417"), false);
});

test("a missing, unknown or differently-cased mode resolves to Sender only, never Full", () => {
  for (const mode of [undefined, null, "", "FULL", "full ", "everything", { mode: "full" }, 1]) {
    assert.equal(parsePreviewMode(mode), "sender", JSON.stringify(mode));
    const alert = messageAlertFor(mode, input);
    assert.equal(alert.body, GENERIC_MESSAGE_BODY, JSON.stringify(mode));
    assert.equal(JSON.stringify(alert).includes("4417"), false, JSON.stringify(mode));
  }
});

test("a failed preference lookup yields no modes, so every device gets Sender only", async () => {
  const failing = { from: () => ({ select: () => ({ eq: async () => ({ data: null, error: { message: "boom" } }) }) }) };
  const modes = await previewModesByToken(failing, "user-1");
  assert.equal(modes.size, 0);
  assert.equal(messageAlertFor(modes.get("tok"), input).body, GENERIC_MESSAGE_BODY);
});

test("a thrown lookup also yields no modes (never a Full choice)", async () => {
  const throwing = { from: () => { throw new Error("network"); } };
  const modes = await previewModesByToken(throwing, "user-1");
  assert.equal(modes.size, 0);
});

test("stored modes are read per token, and an unreadable stored value is Sender only", async () => {
  const rows = [
    { fcm_token: "a", message_preview: "full" },
    { fcm_token: "b", message_preview: "hidden" },
    { fcm_token: "c", message_preview: "garbage" },
    { fcm_token: "d", message_preview: null },
  ];
  const client = { from: () => ({ select: () => ({ eq: async () => ({ data: rows, error: null }) }) }) };
  const modes = await previewModesByToken(client, "user-1");
  assert.equal(modes.get("a"), "full");
  assert.equal(modes.get("b"), "hidden");
  assert.equal(modes.get("c"), "sender");
  assert.equal(modes.get("d"), "sender");
});

test("the direct-message sender passes the real text only through the preview gate", () => {
  const dm = read("../../supabase/functions/notify-new-direct-message/index.ts");
  assert.match(dm, /messageText: body,/);
  assert.match(dm, /messageAlertFor\(previewModes\.get\(t\.fcm_token\)/);
  // The text is never placed into a payload field directly.
  assert.doesNotMatch(dm, /body: body\b/);
});

test("every message push path uses the same gate, not a private body", () => {
  const onNotification = read("../../supabase/functions/notify-on-notification/index.ts");
  assert.match(onNotification, /messageAlertFor\(previewModes\.get\(t\.fcm_token\)/);
  const friend = read("../../supabase/functions/notify-friend-request/index.ts");
  assert.doesNotMatch(friend, /messageAlertFor/, "friend requests do not carry message text");
});

test("the migration defaults new devices to Full and resets a changed owner to Full", () => {
  const sql = read("../../supabase/migrations/202610110001_device_notification_sounds.sql");
  const defaults = sql.match(/'full'/g) ?? [];
  assert.ok(defaults.length >= 4, "both registration functions insert and reset to full");
  assert.doesNotMatch(sql, /'sender'/, "no path defaults a new device to Sender only");
});
