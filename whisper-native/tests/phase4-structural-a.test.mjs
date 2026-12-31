import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { loadStripped } from "./helpers/load-stripped.mjs";

const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
const lib = (n) => new URL(`../lib/${n}.ts`, import.meta.url);

/* Item 1 — focus gate core. */
test("focus gate: blurred events only mark dirty, focus reconciles once", () => {
  const { createFocusGate } = loadStripped(lib("focusGateCore"), {}, ["createFocusGate"]);
  const gate = createFocusGate();
  assert.equal(gate.focused, false, "starts blurred: keep-alive tabs can mount behind another tab");
  assert.equal(gate.noteEvent(), false);
  assert.equal(gate.noteEvent(), false);
  assert.equal(gate.setFocused(true), true, "first focus reconciles the dirty backlog");
  assert.equal(gate.setFocused(true), false, "dirty is consumed exactly once");
  assert.equal(gate.noteEvent(), true, "focused events apply immediately");
  assert.equal(gate.setFocused(false), false);
  assert.equal(gate.noteEvent(), false);
  assert.equal(gate.consumeDirty(), true);
  assert.equal(gate.setFocused(true), false, "manual consume leaves nothing for focus");
});

test("blurred tabs gate reconcile behind the focus gate", () => {
  const dms = read("../screens/InboxScreen.tsx");
  assert.match(dms, /createFocusGate/);
  assert.match(dms, /if\(!focusGateRef\.current\.noteEvent\(\)\)\{/);
  assert.match(dms, /if \(focusGateRef\.current\.setFocused\(true\)\) reconcileRef\.current\?\.\(\)/);
  const notifications = read("../app/(tabs)/notifications.tsx");
  assert.match(notifications, /const wasDirty = focusGateRef\.current\.setFocused\(true\)/);
  assert.match(notifications, /if \(wasDirty\) \{/);
  const stats = read("../components/home/HomeStatsRow.tsx");
  assert.match(stats, /shouldRevalidate\(loadedAtRef\.current, 60_000\)/);
});

/* Item 2 — sync write batching. */
test("sync saves previews/cursors/tombstones in batches, not per conversation", () => {
  const sync = read("../lib/localFirst/sync.ts");
  assert.match(sync, /await saveTranscriptsBatch\(owner, previewEntries\)/);
  assert.match(sync, /await advanceConversationSyncCursors\(/);
  assert.match(sync, /await tombstoneMessages\(/);
  assert.doesNotMatch(sync, /for \(const row of rows\)\s*\n\s*if \(previews\[row\.id\]\) \{\s*\n\s*await saveTranscript/);
  const store = read("../lib/messageStore.ts");
  assert.match(store, /export const saveTranscriptsBatch/);
  assert.match(store, /conversationIds:work\.map\(entry=>entry\.id\)/, "one scoped notify per batch");
  const db = read("../lib/localFirst/database.ts");
  assert.match(db, /pendingNotices/, "notifyLocal coalesces within a microtask turn");
  assert.match(db, /queueMicrotask/);
});

/* Item 3 — realtime consolidation. */
test("dispatch registry shares one channel per binding with remount grace", () => {
  const channels = [];
  const removals = [];
  const supabase = {
    channel: (topic) => {
      const handlers = [];
      const channel = {
        topic,
        on(type, filter, fn) { handlers.push({ type, filter, fn }); return this; },
        subscribe() { return this; },
        emit(payload) { for (const h of handlers) h.fn(payload); },
      };
      channels.push(channel);
      return channel;
    },
    removeChannel: (channel) => { removals.push(channel); return Promise.resolve("ok"); },
  };
  let timerFn = null;
  const api = loadStripped(
    lib("realtimeDispatch"),
    { "./supabase": { supabase }, "./realtime": { subscriptionTopic: (b) => `${b}-x` } },
    ["subscribePostgres", "postgresDispatchBindingCount", "postgresBindingKey"],
    { setTimeout: (fn) => { timerFn = fn; return 1; }, clearTimeout: () => { timerFn = null; } }
  );
  const seen = [];
  const stopA = api.subscribePostgres({ table: "message_reactions" }, (p) => seen.push(["a", p.eventType]));
  const stopB = api.subscribePostgres({ table: "message_reactions" }, (p) => seen.push(["b", p.eventType]));
  assert.equal(channels.length, 1, "same binding shares one channel");
  assert.equal(api.postgresDispatchBindingCount(), 1);
  channels[0].emit({ eventType: "INSERT", new: {}, old: {} });
  assert.deepEqual(seen, [["a", "INSERT"], ["b", "INSERT"]]);
  stopA();
  assert.equal(timerFn, null, "channel survives while a handler remains");
  stopB();
  assert.ok(timerFn, "last handler arms the remount grace");
  const stopC = api.subscribePostgres({ table: "message_reactions" }, () => {});
  assert.equal(channels.length, 1, "remount inside grace rejoins the live channel");
  stopC();
  timerFn();
  assert.equal(removals.length, 1, "channel removed after grace with no handlers");
  assert.equal(api.postgresDispatchBindingCount(), 0);
  assert.equal(
    api.postgresBindingKey({ table: "messages", filter: "recipient_id=eq.u" }),
    "messages|*|recipient_id=eq.u"
  );
});

test("no screen opens its own postgres_changes channel any more", () => {
  const files = [
    "../screens/InboxScreen.tsx", "../app/(tabs)/notifications.tsx", "../app/analytics.tsx",
    "../app/coins.tsx", "../app/coin-history.tsx", "../app/conversation.tsx",
    "../app/friends.tsx", "../components/calls/CallSessionProvider.tsx",
    "../components/home/HomeStatsRow.tsx", "../lib/badges.ts", "../lib/bubbleStyle.ts",
    "../lib/calls/callGate.ts", "../lib/calls/callSession.ts", "../lib/chatNames.ts",
    "../lib/localFirst/sync.ts", "../lib/membership.ts", "../lib/useOpenedActivity.ts",
    "../screens/profile/ProfileScreen.tsx",
  ];
  for (const file of files) {
    const source = read(file);
    assert.doesNotMatch(source, /\.channel\(/, `${file} must use subscribePostgres`);
    assert.match(source, /subscribePostgres/, file);
  }
  const badges = read("../lib/badges.ts");
  assert.match(badges, /sender_id=neq\.\$\{userId\}/, "own sends cannot raise my badge");
  const gate = read("../lib/calls/callGate.ts");
  assert.match(gate, /membership_accounts", filter: `user_id=eq\.\$\{userId\}`/);
  const conversation = read("../app/conversation.tsx");
  assert.match(conversation, /pinned_messages", filter: `conversation_id=eq\.\$\{conversationId\}`/);
});

test("presence interest subscriptions only fire on relevant changes", () => {
  const presence = read("../lib/presence.ts");
  assert.match(presence, /subscribeInterest\(/);
  assert.match(presence, /private emit\(immediate = false\)/);
  for (const file of ["../screens/InboxScreen.tsx", "../app/conversation.tsx", "../components/chat/ChatProfilePage.tsx", "../components/home/HomePeopleRail.tsx", "../app/(tabs)/discover.tsx"]) {
    assert.match(read(file), /subscribeInterest/, file);
  }
  const migration = read("../../supabase/migrations/202612310002_presence_scoping.sql");
  assert.match(migration, /whisper_presence_read_guard/);
  assert.match(migration, /MANUAL MIGRATION/);
});

/* Item 8 — conversation screen. */
test("conversation: freshness-gated focus load, channels survive blur, blanking guard", () => {
  const conversation = read("../app/conversation.tsx");
  assert.match(conversation, /shouldRevalidate\(focusLoadedAtRef\.current, 15_000\)/);
  assert.match(conversation, /removeClippedSubviews=\{false\}/);
  assert.match(conversation, /windowSize=\{11\}/);
  assert.match(conversation, /emojiMounted \? \(/, "emoji picker mounts on first open / idle prewarm");
});

/* Item 9 (resume half) — coordinated catch-up. */
test("resume coordinator staggers, coalesces bursts, queues reconnect", () => {
  let now = 100_000;
  const timers = [];
  const api = loadStripped(lib("resumeCoordinator"), {}, ["registerResumeTask", "runResume", "resumeTaskKeys"], {
    Date: class extends Date { static now() { return now; } },
    setTimeout: (fn, ms) => { timers.push({ fn, at: now + ms }); return timers.length; },
    clearTimeout: () => {},
  });
  const run = [];
  api.registerResumeTask("a", (reason) => run.push(["a", reason]));
  api.registerResumeTask("b", (reason) => run.push(["b", reason]), { minIntervalMs: 60_000 });
  const advance = (ms) => {
    now += ms;
    for (;;) {
      const due = timers.filter((t) => t.at <= now).sort((x, y) => x.at - y.at)[0];
      if (!due) break;
      timers.splice(timers.indexOf(due), 1);
      due.fn();
    }
  };
  api.runResume("foreground");
  api.runResume("foreground"); // burst: joins the pending pass
  advance(250);
  assert.deepEqual(run, [["a", "foreground"]], "one task per slot");
  api.runResume("reconnect"); // stronger evidence queues its own pass
  advance(250);
  assert.deepEqual(run, [["a", "foreground"], ["b", "foreground"]]);
  advance(250);
  assert.deepEqual(run.at(-1), ["a", "reconnect"], "reconnect pass runs after, b throttled by min interval");
  advance(1_000);
  assert.equal(run.filter(([k]) => k === "b").length, 1);
  const net = read("../lib/net.ts");
  assert.match(net, /runResume\("foreground"\)/);
  assert.match(net, /runResume\("reconnect"\)/);
});
