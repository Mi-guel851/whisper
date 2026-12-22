import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import vm from "node:vm";
import { mergeCachedWithLive } from "../lib/messageHistoryCore.ts";

const message = index => ({ id: String(index), conversation_id: "thread", sender_id: "owner", created_at: `2026-12-22T12:00:${String(index).padStart(2, "0")}Z`, content: "Saved message" });

test("a failed latest sync never disables scrolling through previously downloaded history", async () => {
  const source = readFileSync(new URL("../app/conversation.tsx", import.meta.url), "utf8");
  const start = source.indexOf("  const loadOlder = useCallback(");
  const end = source.indexOf('\n  /* "I am looking', start);
  const current = [message(5), message(6)];
  let reads = 0;
  const context = vm.createContext({
    console, useCallback: fn => fn, conversationId: "thread", userId: "owner", historyError: "latest", hasMoreHistory: true,
    loadingOlderRef: { current: false }, oldestLoadedRef: { current: current[0] }, latestLoadedRef: { current: current.at(-1) },
    activeConversationRef: { current: "thread" }, messagesRef: { current }, historicalWindow: { current: false }, windowEvictions: { current: new Set() },
    MESSAGE_PAGE_SIZE: 60, isOnline: () => false,
    loadTranscriptBefore: async () => { reads++; await new Promise(resolve => setImmediate(resolve)); return [message(3), message(4)]; },
    fetchMessages: assert.fail, loadReactionsFor: assert.fail, markRead: assert.fail,
    setLoadingOlder() {}, setHasMoreHistory() {}, setHistoryError() {},
    mergeCachedWithLive, setMessages: update => { context.messagesRef.current = update(context.messagesRef.current); },
  });
  vm.runInContext(stripTypeScriptTypes(source.slice(start, end)) + "\nglobalThis.loadOlder = loadOlder;", context);
  await Promise.all([context.loadOlder(), context.loadOlder()]);
  assert.equal(reads, 1, "rapid end-reached events share the screen's paging guard");
  assert.deepEqual(Array.from(context.messagesRef.current, row => row.id), ["3", "4", "5", "6"]);
  assert.equal(context.loadingOlderRef.current, false);
});
