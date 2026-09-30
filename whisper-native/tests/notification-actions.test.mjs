import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

test("message notification exposes actionable reply, read, and mute controls", () => {
  const push = read("../lib/push.ts");
  const root = read("../app/_layout.tsx");
  const actions = read("../lib/messageNotificationActions.ts");
  assert.match(push, /MESSAGE_CATEGORY_ID = "whisper-message"/);
  for (const action of ["reply", "read", "mute"]) assert.match(push, new RegExp(`whisper-message-${action}`));
  assert.match(push, /textInput: \{ submitButtonTitle: "Send"/);
  assert.match(root, /handleMessageNotificationAction\(/);
  assert.match(actions, /\.from\("conversations"\)/);
  assert.match(actions, /\.from\("muted_conversations"\)/);
  assert.match(actions, /sendMessage\(/);
});

test("incoming call buttons retain their intent across a cold launch", () => {
  const push = read("../lib/push.ts");
  const pending = read("../lib/calls/pendingRing.ts");
  const provider = read("../components/calls/CallSessionProvider.tsx");
  assert.match(push, /CALL_ACTIONS\.accept/);
  assert.match(push, /CALL_ACTIONS\.decline/);
  assert.match(pending, /JSON\.stringify\(\{ \.\.\.ring, intent, at:/);
  assert.match(provider, /pending\.intent === "accept"/);
  assert.match(provider, /pending\.intent === "decline"/);
});

test("both message push senders honor per-conversation mute and native category", () => {
  for (const path of ["../../supabase/functions/notify-on-notification/index.ts", "../../supabase/functions/notify-new-direct-message/index.ts"]) {
    const sender = read(path);
    assert.match(sender, /muted_conversations/);
    assert.match(sender, /whisper-message/);
  }
  assert.match(read("../../supabase/migrations/202609300001_muted_conversations.sql"), /enable row level security/);
});
