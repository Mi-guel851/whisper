/*
 * A REFUSED MESSAGE MUST NOT DISAPPEAR.
 *
 * `flushOutbox` dequeue'd an entry the moment the server refused it. The
 * transcript renders queued rows from exactly that queue, so the bubble — the
 * only copy of what the user wrote — vanished at the same moment the toast
 * appeared. A block, a paywall or an RLS refusal therefore looked like the
 * message had never been written.
 *
 * The fix: a refusal is recorded ON the entry and the entry is kept. The flush
 * skips it from then on (retrying a policy refusal forever is a loop, not a
 * queue), the bubble says "Not sent", and only the user's Retry puts it back.
 *
 * These are source-contract assertions. `lib/outbox.ts` imports AsyncStorage
 * and React, so it is not importable under `node --test`; the behaviour it
 * protects is stated in the assertion messages.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const outbox = read("../lib/outbox.ts");
const conversation = read("../app/conversation.tsx");
const types = read("../lib/types.ts");

test("a refusal is recorded on the entry instead of deleting it", () => {
  const start = outbox.indexOf("A real refusal");
  assert.ok(start > 0, "the refusal branch is still identifiable");
  const tail = outbox.slice(start, start + 900);

  assert.match(tail, /error: result\.error/, "the server's reason is stored on the entry");
  assert.match(tail, /await persist\(\)/, "it survives a restart");
  assert.doesNotMatch(tail, /await dequeue\(entry\.id\)/, "the entry is not removed");
});

test("the queue never retries a refusal by itself", () => {
  assert.match(outbox, /if \(entry\.error\) continue;/, "a failed entry is skipped by every flush");
  assert.match(outbox, /export async function retryOutboxEntry\(id: string\)/);
  const retry = outbox.slice(outbox.indexOf("export async function retryOutboxEntry"));
  assert.match(retry.slice(0, 600), /error: null/, "Retry clears the refusal");
  assert.match(retry.slice(0, 600), /await persist\(\)/, "and persists the cleared state");
});

test("the bubble has a real failed state, not a second 'Queued'", () => {
  assert.match(types, /send_state\?: "sending" \| "failed"/);
  assert.match(conversation, /send_state: entry\.error \? "failed" as const : "sending" as const/);
  assert.match(conversation, /const sendFailed = pending && message\.send_state === "failed";/);
  assert.match(conversation, />Not sent</);
  assert.match(conversation, /accessibilityLabel="Retry sending this message"/);
  /* The clock is not shown for a refusal: a clock promises it will go. */
  const failedAt = conversation.indexOf("{sendFailed ? (");
  const pendingAt = conversation.indexOf(") : pending ? (");
  assert.ok(failedAt > 0 && pendingAt > failedAt, "the failed branch is tested before the clock branch");
});

test("Retry goes back through the queue, not around it", () => {
  const start = conversation.indexOf("const retryQueuedMessage");
  const body = conversation.slice(start, start + 700);
  assert.match(body, /retryOutboxEntry\(clientId\)/);
  assert.match(body, /kickOutbox\(\)/);
  assert.doesNotMatch(body, /sendMessage\(/, "the screen does not bypass the outbox");
});
