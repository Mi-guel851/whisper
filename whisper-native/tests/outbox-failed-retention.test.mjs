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

test('a server refusal remains a durable failed outbox row',async()=>{
 const fs=await import('node:fs');const readNative=path=>fs.readFileSync(new URL('../'+path,import.meta.url),'utf8');
 const source=readNative('lib/outbox.ts');assert.match(source,/state: "failed"/);assert.match(source,/error: result.error/);assert.match(source,/await writeOutboxRow\(row.senderId, row\)/);
});

test('terminal refusals wait for an explicit persisted retry',async()=>{
 const fs=await import('node:fs');const readNative=path=>fs.readFileSync(new URL('../'+path,import.meta.url),'utf8');
 const source=readNative('lib/outbox.ts');assert.match(source,/if \(entry.error\) \{ waitingConversations.add\(entry.conversationId\); continue; \}/);const start=source.indexOf('export async function retryOutboxEntry');const body=source.slice(start,source.indexOf('export function retryDelay',start));assert.match(body,/error: null/);assert.match(body,/await update/);
});

test('failed local messages keep Retry and never claim delivery',async()=>{
 const fs=await import('node:fs');const readNative=path=>fs.readFileSync(new URL('../'+path,import.meta.url),'utf8');
 assert.match(readNative('lib/localFirst/pendingMessage.ts'),/entry.error \? "failed" : "sending"/);const source=readNative('app/conversation.tsx');assert.match(source,/sendFailed = pending/);assert.match(source,/Retry sending this message/);assert.match(source,/>Not sent</);
});

test("Retry goes back through the queue, not around it", () => {
  const start = conversation.indexOf("const retryQueuedMessage");
  const body = conversation.slice(start, start + 700);
  assert.match(body, /retryOutboxEntry\(clientId\)/);
  assert.match(body, /kickOutbox\(\)/);
  assert.doesNotMatch(body, /sendMessage\(/, "the screen does not bypass the outbox");
});
