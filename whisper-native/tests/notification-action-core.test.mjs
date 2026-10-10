import assert from "node:assert/strict";
import { test } from "node:test";

import {
  REPLY_MAX_LENGTH,
  isRouteId,
  normalizeReplyText,
  refusedReplyMessage,
} from "../lib/notificationActionCore.ts";
import { activeConversationId, enterConversation } from "../lib/activeConversation.ts";

/*
 * Notification payloads are untrusted. These rules decide what is even shaped
 * like an id before a query runs; the database decides what is allowed.
 */

test("only UUIDs are accepted as route ids", () => {
  assert.equal(isRouteId("6f1e2d3c-4b5a-4968-8777-665544332211"), true);
  assert.equal(isRouteId("6F1E2D3C-4B5A-4968-8777-665544332211"), true, "case does not change identity");
  assert.equal(isRouteId("conversation-1"), false);
  assert.equal(isRouteId(""), false);
  assert.equal(isRouteId(undefined), false);
  assert.equal(isRouteId(42), false);
  assert.equal(isRouteId("6f1e2d3c-4b5a-4968-8777-665544332211'; drop table x;--"), false, "injection-shaped input is refused");
  assert.equal(isRouteId(" 6f1e2d3c-4b5a-4968-8777-665544332211"), false, "whitespace is not trimmed into validity");
});

test("an empty or whitespace-only reply is refused, never sent", () => {
  assert.deepEqual(normalizeReplyText(""), { ok: false, reason: "empty" });
  assert.deepEqual(normalizeReplyText("   \n\t "), { ok: false, reason: "empty" });
  assert.deepEqual(normalizeReplyText(undefined), { ok: false, reason: "empty" });
  assert.deepEqual(normalizeReplyText(null), { ok: false, reason: "empty" });
});

test("a reply is trimmed, stripped of control characters, and keeps its line breaks", () => {
  assert.deepEqual(normalizeReplyText("  Yes, I'll be there.  "), { ok: true, text: "Yes, I'll be there." });
  assert.deepEqual(normalizeReplyText("line one\nline two"), { ok: true, text: "line one\nline two" });
  assert.deepEqual(normalizeReplyText("a\u0000b\u0007c"), { ok: true, text: "abc" });
});

test("a reply longer than the composer allows is refused, not truncated", () => {
  const long = "x".repeat(REPLY_MAX_LENGTH + 1);
  assert.deepEqual(normalizeReplyText(long), { ok: false, reason: "too-long" });
  assert.deepEqual(normalizeReplyText("x".repeat(REPLY_MAX_LENGTH)), { ok: true, text: "x".repeat(REPLY_MAX_LENGTH) });
});

test("a refused reply says what happened and what to do, with the reason", () => {
  assert.equal(
    refusedReplyMessage("new row violates row-level security policy"),
    "Your reply wasn't sent (new row violates row-level security policy). Open the chat to try again."
  );
  assert.equal(refusedReplyMessage(""), "Your reply wasn't sent. Open the chat to try again.");
  assert.equal(refusedReplyMessage("Blocked."), "Your reply wasn't sent (Blocked). Open the chat to try again.");
});

test("the chat on screen is the innermost one, and leaving it reveals the one beneath", () => {
  assert.equal(activeConversationId(), null);
  const leaveOuter = enterConversation("outer");
  assert.equal(activeConversationId(), "outer");
  const leaveInner = enterConversation("inner");
  assert.equal(activeConversationId(), "inner");
  leaveInner();
  assert.equal(activeConversationId(), "outer", "closing the inner chat must not clear the one still visible");
  leaveInner();
  assert.equal(activeConversationId(), "outer", "removing an entry twice is harmless");
  leaveOuter();
  assert.equal(activeConversationId(), null);
});

test("two screens showing the same conversation remove only their own entry", () => {
  const first = enterConversation("same");
  const second = enterConversation("same");
  first();
  assert.equal(activeConversationId(), "same", "the second screen still has the chat open");
  second();
  assert.equal(activeConversationId(), null);
});
