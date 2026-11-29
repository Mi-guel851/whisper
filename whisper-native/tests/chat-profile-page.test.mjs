import { readFileSync as readCurrentFile } from "node:fs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { peekChatProfilePreview, queueChatProfileIntent, rememberChatProfilePreview, takeChatProfileIntent } from "../lib/chatProfileIntent.ts";
import { BUBBLE_STYLES } from "../lib/bubbleStyleCore.ts";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("native profile intents are scoped, consumed once and expire", () => {
  queueChatProfileIntent("conversation-a", "viewer-a", "search");
  queueChatProfileIntent("conversation-b", "viewer-a", "pin");
  assert.equal(takeChatProfileIntent("conversation-a", "viewer-b"), null, "another account cannot use an old action");
  queueChatProfileIntent("conversation-a", "viewer-a", "search");
  assert.equal(takeChatProfileIntent("conversation-a", "viewer-a"), "search");
  assert.equal(takeChatProfileIntent("conversation-a", "viewer-a"), null);
  assert.equal(takeChatProfileIntent("conversation-b", "viewer-a"), "pin");
  const now = Date.now;
  try {
    Date.now = () => 1;
    queueChatProfileIntent("old-chat", "viewer-a", "call");
    Date.now = () => 31_002;
    assert.equal(takeChatProfileIntent("old-chat", "viewer-a"), null, "an abandoned call cannot dial later");
  } finally { Date.now = now; }
});

test("native profile shows an owner-scoped public header immediately while RLS checks tools", () => {
  const chat = read("app/conversation.tsx");
  const page = read("components/chat/ChatProfilePage.tsx");
  /* Deferred to idle time (scheduleIdleTask since InteractionManager's
     deprecation), so the prefetch never competes with the chat's first paint. */
  assert.match(chat, /scheduleUiWork\(/);
  assert.match(chat, /router\.prefetch\(\{ pathname: "\/chat-profile", params: \{ conversationId \} \}\)/);
  assert.match(chat, /otherParticipant\(conversation, userId\)\)/);
  assert.match(page, /if \(!isFocused \|\| sessionLoading\) return;/);
  assert.match(page, /loadError \? null : peerId \?\? previewPeerId/);
  /* Chat anonymity is global: the counterpart's real display name is never
     fetched or shown here. The server does not release one. */
  assert.match(page, /const name = anonymousName;/);
  assert.doesNotMatch(page, /peer_display_name/);
  assert.doesNotMatch(page, /useChatIdentities/);
  assert.ok(page.indexOf("setMember({ conversationId, userId, peerId: other })") <
    page.indexOf("const [friends, blocks, pins] = await Promise.all"));
  assert.match(page, /Loading chat settings…/);
  assert.match(read("app/_layout.tsx"), /name="conversation" options=\{\{[^\n]*freezeOnBlur: true/);
  const originalNow = Date.now;
  try {
    Date.now = () => 50_000;
    rememberChatProfilePreview("thread", "my-id", "peer-id");
    assert.equal(peekChatProfilePreview("thread", "my-id"), "peer-id");
    assert.equal(peekChatProfilePreview("thread", "different-account"), null);
    assert.equal(peekChatProfilePreview("another-thread", "my-id"), null);
    Date.now = () => 80_001;
    assert.equal(peekChatProfilePreview("thread", "my-id"), null);
  } finally { Date.now = originalNow; }
});

test("the style selector uses the shared catalogue and included membership entitlements", async () => {
const source = readCurrentFile(new URL("../components/chat/ChatProfilePage.tsx", import.meta.url), "utf8");
assert.match(source, /BUBBLE_STYLES/); assert.match(source, /aurora/); assert.match(source, /chooseStyle/); assert.match(source, /included|Premium/);
});
