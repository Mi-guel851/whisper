import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import * as store from "../lib/messageStoreCore.ts";
import * as history from "../lib/messageHistoryCore.ts";
import * as bubble from "../lib/bubbleShape.ts";
import * as reactions from "../lib/reactions.ts";

const require = createRequire(import.meta.url);
const React = require("react");
const Renderer = require("react-test-renderer");
const createHarness = require("./helpers/chat-harness.cjs");
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const pure = { store, history, bubble, reactions };
const flush = () => new Promise((resolve) => setImmediate(resolve));
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
};
const message = (content, id = "m1", conversation = "chat-a") => ({
  id, conversation_id: conversation, sender_id: "peer", content, created_at: "2026-01-01T00:00:00.000Z",
  is_view_once: null, image_path: null, image_viewed_at: null, audio_path: null, audio_viewed_at: null,
  audio_duration_ms: null, audio_waveform: null, audio_mime: null, media_url: null, media_kind: null,
  media_width: null, media_height: null, delivered_at: null, read_at: null, reply_to_id: null,
});
const hasText = (rendered, text) => rendered.root.findAllByType("Text").some((node) => [].concat(node.props.children).includes(text));

async function mount(harness) {
  let rendered;
  await Renderer.act(async () => { rendered = Renderer.create(React.createElement(harness.Screen)); await flush(); });
  await Renderer.act(async () => { await flush(); });
  return rendered;
}

test("a chat warms the hidden emoji picker after loading without opening the photo editor", async () => {
  const h = createHarness(pure, { fetchMessages: async () => [message("server message")] });
  const originalError = console.error;
  console.error = () => {};
  let rendered;
  try {
    rendered = await mount(h);
    assert.equal(hasText(rendered, "server message"), true);
    assert.equal(rendered.root.findAllByType("ConversationSkeleton").length, 0);
    assert.equal(h.calls.pickerMounts, 1);
    assert.equal(h.calls.editorMounts, 0);
    assert.equal(rendered.root.findAllByType("MediaPicker").length, 1);
    assert.equal(rendered.root.findAllByType("PhotoSendPreview").length, 0);
  } finally {
    if (rendered) await Renderer.act(async () => rendered.unmount());
    console.error = originalError;
  }
});

test("picker is prewarmed, keeps its state through close, and the photo editor unmounts on close", async () => {
  const photo = { uri: "file:///chosen.jpg", width: 1200, height: 800, mimeType: "image/jpeg" };
  const h = createHarness(pure, { pickPhoto: async () => ({ canceled: false, assets: [photo] }) });
  const originalError = console.error; console.error = () => {};
  let rendered;
  try {
    rendered = await mount(h);
    await Renderer.act(async () => { rendered.root.findByProps({ accessibilityLabel: "Open emoji panel" }).props.onPress(); });
    assert.equal(h.calls.pickerMounts, 1);
    const picker = rendered.root.findByType("MediaPicker");
    await Renderer.act(async () => { picker.props.setQuery("smile"); });
    await Renderer.act(async () => { rendered.root.findByProps({ accessibilityLabel: "Close emoji panel" }).props.onPress(); });
    assert.equal(h.calls.pickerUnmounts, 0, "the close animation retains the visited panel");
    await Renderer.act(async () => { rendered.root.findByProps({ accessibilityLabel: "Open emoji panel" }).props.onPress(); });
    assert.equal(h.calls.pickerMounts, 1);
    assert.equal(rendered.root.findByType("MediaPicker").props.query, "smile");

    await Renderer.act(async () => {
      rendered.root.findByProps({ accessibilityLabel: "Send a photo — included with Premium and Gold, 10 coins on Free" }).props.onPress();
      await flush();
    });
    assert.equal(h.calls.editorMounts, 1);
    assert.equal(rendered.root.findByType("PhotoSendPreview").props.photo.uri, photo.uri);
    await Renderer.act(async () => { rendered.root.findByType("PhotoSendPreview").props.onClose(); });
    assert.equal(h.calls.editorUnmounts, 1);
    assert.equal(rendered.root.findAllByType("PhotoSendPreview").length, 0);
    await Renderer.act(async () => {
      rendered.root.findByProps({ accessibilityLabel: "Send a photo — included with Premium and Gold, 10 coins on Free" }).props.onPress();
      await flush();
    });
    assert.equal(h.calls.editorMounts, 2, "a new photo receives a fresh editor session");
  } finally {
    if (rendered) await Renderer.act(async () => rendered.unmount());
    console.error = originalError;
  }
});

test("a slow SQLite open never gates a successful network load or overwrites it later", async () => {
  const disk = deferred();
  const h = createHarness(pure, { loadCache: () => disk.promise, fetchMessages: async () => [message("server is current")] });
  const originalError = console.error; console.error = () => {};
  let rendered;
  try {
    rendered = await mount(h);
    assert.deepEqual(h.calls.cache, ["chat-a"]);
    assert.equal(hasText(rendered, "server is current"), true);
    assert.equal(rendered.root.findAllByType("ConversationSkeleton").length, 0);
    await Renderer.act(async () => { disk.resolve([message("stale disk")]); await flush(); });
    assert.equal(hasText(rendered, "server is current"), true);
    assert.equal(hasText(rendered, "stale disk"), false);
  } finally {
    if (rendered) await Renderer.act(async () => rendered.unmount());
    console.error = originalError;
  }
});

test("cache paints immediately and a realtime edit wins over an older in-flight network response", async () => {
  const network = deferred();
  const cached = message("cached original");
  const h = createHarness(pure, { loadCache: async () => [cached], fetchMessages: () => network.promise });
  const originalError = console.error; console.error = () => {};
  let rendered;
  try {
    rendered = await mount(h);
    assert.equal(hasText(rendered, "cached original"), true);
    assert.equal(rendered.root.findAllByType("ConversationSkeleton").length, 0, "no fixed 450ms hold after hydration");
    await Renderer.act(async () => { h.emit("direct_messages", "UPDATE", { ...cached, content: "realtime edit" }); });
    assert.equal(hasText(rendered, "realtime edit"), true);
    await Renderer.act(async () => { network.resolve([cached]); await flush(); });
    assert.equal(hasText(rendered, "realtime edit"), true);
    assert.equal(hasText(rendered, "cached original"), false);
  } finally {
    if (rendered) await Renderer.act(async () => rendered.unmount());
    console.error = originalError;
  }
});

test("overlapping refreshes share pending hydration and discard stale network replies", async () => {
  const disk = deferred(), first = deferred(), second = deferred();
  let networkCalls = 0;
  const h = createHarness(pure, { loadCache: () => disk.promise, fetchMessages: () => (++networkCalls === 1 ? first.promise : second.promise) });
  const originalError = console.error; const originalWarn = console.warn;
  console.error = () => {}; console.warn = () => {};
  let rendered;
  try {
    rendered = await mount(h);
    await Renderer.act(async () => { h.reconnect(); await flush(); });
    assert.equal(networkCalls, 2);
    assert.deepEqual(h.calls.cache, ["chat-a"]);
    await Renderer.act(async () => { first.resolve([message("obsolete response")]); await flush(); });
    assert.equal(hasText(rendered, "obsolete response"), false);
    await Renderer.act(async () => { second.reject(new Error("offline")); await flush(); });
    await Renderer.act(async () => { disk.resolve([message("offline cache")]); await flush(); });
    assert.equal(hasText(rendered, "offline cache"), true);
    assert.equal(hasText(rendered, "obsolete response"), false);
  } finally {
    if (rendered) await Renderer.act(async () => rendered.unmount());
    console.error = originalError; console.warn = originalWarn;
  }
});

test("late results from the previous chat cannot replace the current chat", async () => {
  const aDisk = deferred(), aNetwork = deferred(), bDisk = deferred();
  const h = createHarness(pure, {
    loadCache: (id) => id === "chat-a" ? aDisk.promise : bDisk.promise,
    fetchMessages: (id) => id === "chat-a" ? aNetwork.promise : Promise.resolve([message("chat B", "b1", "chat-b")]),
  });
  const originalError = console.error; console.error = () => {};
  let rendered;
  try {
    rendered = await mount(h);
    h.params.conversationId = "chat-b";
    await Renderer.act(async () => { rendered.update(React.createElement(h.Screen)); await flush(); });
    await Renderer.act(async () => { await flush(); });
    assert.equal(hasText(rendered, "chat B"), true);
    await Renderer.act(async () => {
      aDisk.resolve([message("chat A from disk")]);
      aNetwork.resolve([message("chat A from network")]);
      bDisk.resolve([message("chat B stale", "b1", "chat-b")]);
      await flush();
    });
    assert.equal(hasText(rendered, "chat B"), true);
    for (const text of ["chat A from disk", "chat A from network", "chat B stale"]) assert.equal(hasText(rendered, text), false);
  } finally {
    if (rendered) await Renderer.act(async () => rendered.unmount());
    console.error = originalError;
  }
});

test("malformed blob rows are skipped while valid offline messages remain renderable", async () => {
  const never = deferred();
  const good = message("valid offline message");
  const h = createHarness(pure, {
    loadCache: async () => null,
    readBlob: async () => ({ data: [null, { ...good, id: "broken", content: { private: "secret" } }, good] }),
    fetchMessages: () => never.promise,
  });
  const originalError = console.error; console.error = () => {};
  let rendered;
  try {
    rendered = await mount(h);
    assert.equal(hasText(rendered, "valid offline message"), true);
    assert.equal(rendered.root.findAllByType("ConversationSkeleton").length, 0);
  } finally {
    if (rendered) await Renderer.act(async () => rendered.unmount());
    console.error = originalError;
  }
});

test("offline loads do not wait on a stalled cache or strand the screen on a skeleton", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const disk = deferred(), network = deferred();
  const h = createHarness(pure, { online: false, loadCache: () => disk.promise, fetchMessages: () => network.promise });
  const originalError = console.error; console.error = () => {};
  let rendered;
  try {
    rendered = await mount(h);
    assert.equal(rendered.root.findAllByType("ConversationSkeleton").length, 0);
    assert.equal(rendered.root.findAllByProps({ accessibilityLabel: "Loading messages" }).length, 0);
    assert.equal(rendered.root.findAllByProps({ title: "You're offline" }).length, 0);
    assert.equal(h.calls.network.length, 0);
  } finally {
    if (rendered) await Renderer.act(async () => rendered.unmount());
    console.error = originalError;
  }
});

test("a thrown query clears loading and shows retry even if disk never answers", async () => {
  const disk = deferred();
  /* No local conversation row exists, so opening still pays the single-row
     network query — and that query is the one that throws. */
  const h = createHarness(pure, { loadCache: () => disk.promise, localConversation: async () => null, fetchConversation: async () => { throw new Error("query failed"); } });
  const originalError = console.error; const originalWarn = console.warn;
  console.error = () => {}; console.warn = () => {};
  let rendered;
  try {
    rendered = await mount(h);
    assert.equal(rendered.root.findAllByType("ConversationSkeleton").length, 0);
    assert.equal(rendered.root.findAllByType("Pressable").filter(node => node.props.accessibilityLabel === "Retry loading message history").length, 1);
  } finally {
    if (rendered) await Renderer.act(async () => rendered.unmount());
    console.error = originalError; console.warn = originalWarn;
  }
});

test("an apparently online but stalled first load is bounded, and late success replaces retry", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const disk = deferred(), network = deferred();
  const h = createHarness(pure, { loadCache: () => disk.promise, fetchMessages: () => network.promise });
  const originalError = console.error; console.error = () => {};
  let rendered;
  try {
    rendered = await mount(h);
    await Renderer.act(async () => { t.mock.timers.tick(3999); await flush(); });
    assert.equal(rendered.root.findAllByProps({ accessibilityLabel: "Loading messages" }).length, 1);
    await Renderer.act(async () => { t.mock.timers.tick(1); await flush(); });
    assert.equal(rendered.root.findAllByType("Pressable").filter(node => node.props.accessibilityLabel === "Retry loading message history").length, 1);
    await Renderer.act(async () => { network.resolve([message("late server data")]); await flush(); });
    assert.equal(hasText(rendered, "late server data"), true);
    assert.equal(rendered.root.findAllByType("Pressable").filter(node => node.props.accessibilityLabel === "Retry loading message history").length, 0);
  } finally {
    if (rendered) await Renderer.act(async () => rendered.unmount());
    console.error = originalError;
  }
});

test("a paged response racing a realtime deletion persists only reconciled history", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const newest = deferred(), older = deferred();
  const rows = Array.from({ length: 120 }, (_, i) => ({
    ...message(`message ${i}`, `id-${String(i).padStart(3, "0")}`),
    created_at: new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString(),
  }));
  const deleted = rows[50];
  const h = createHarness(pure, {
    loadCache: async () => [deleted],
    fetchMessages: (_id, _limit, before) => before ? older.promise : newest.promise,
  });
  const originalError = console.error; console.error = () => {};
  let rendered;
  try {
    rendered = await mount(h);
    await Renderer.act(async () => { newest.resolve(rows.slice(60)); await flush(); });
    assert.equal(hasText(rendered, deleted.content), true);
    assert.equal(hasText(rendered, rows[119].content), true);
    await Renderer.act(async () => { rendered.root.findByType("FlatList").props.onEndReached(); await flush(); });
    assert.equal(h.calls.network.length, 2);
    await Renderer.act(async () => { h.emit("direct_messages", "DELETE", deleted); t.mock.timers.tick(320); await flush(); });
    assert.equal(hasText(rendered, deleted.content), false);
    assert.ok(h.calls.removes.some(({ rows: removed }) => removed.includes(deleted.id)));
    const writesBeforeOlder = h.calls.saves.length;
    await Renderer.act(async () => { older.resolve(rows.slice(0, 60)); await flush(); });
    assert.equal(hasText(rendered, rows[0].content), true);
    assert.equal(hasText(rendered, deleted.content), false);
    const pageWrites = h.calls.saves.slice(writesBeforeOlder).flatMap(({ rows: saved }) => saved);
    assert.ok(pageWrites.some((row) => row.id === rows[0].id), "older history reaches the cache");
    assert.equal(pageWrites.some((row) => row.id === deleted.id), false, "stale raw page cannot resurrect the deleted row");
  } finally {
    if (rendered) await Renderer.act(async () => rendered.unmount());
    console.error = originalError;
  }
});

test("scrolling and repeated picker taps remain interactive while the disk cache is stalled", async () => {
  const disk = deferred();
  const h = createHarness(pure, { loadCache: () => disk.promise, fetchMessages: async () => [message("visible")] });
  const originalError = console.error; console.error = () => {};
  let rendered;
  try {
    rendered = await mount(h);
    for (let i = 0; i < 8; i++) {
      await Renderer.act(async () => {
        rendered.root.findByType("FlatList").props.onScroll({ nativeEvent: { contentOffset: { y: i % 2 ? 0 : 300 } } });
        const label = i % 2 ? "Close emoji panel" : "Open emoji panel";
        rendered.root.findByProps({ accessibilityLabel: label }).props.onPress();
      });
    }
    assert.equal(hasText(rendered, "visible"), true);
    assert.equal(h.calls.pickerMounts, 1);
  } finally {
    if (rendered) await Renderer.act(async () => rendered.unmount());
    console.error = originalError;
  }
});

test("queued rows deduplicate against local transcript rows without hiding other queued messages", async () => {
  const local = { ...message("already displayed", "local-q1"), sender_id: "me" };
  const outbox = [
    { id: "q1", conversationId: "chat-a", senderId: "me", content: "duplicate queued", createdAt: Date.now(), replyToId: null },
    { id: "q2", conversationId: "chat-a", senderId: "me", content: "other queued", createdAt: Date.now(), replyToId: null },
  ];
  const h = createHarness(pure, { outbox, fetchMessages: async () => [local] });
  const originalError = console.error; console.error = () => {};
  let rendered;
  try {
    rendered = await mount(h);
    assert.equal(hasText(rendered, "already displayed"), true);
    assert.equal(hasText(rendered, "other queued"), true);
    assert.equal(hasText(rendered, "duplicate queued"), false);
  } finally {
    if (rendered) await Renderer.act(async () => rendered.unmount());
    console.error = originalError;
  }
});

test("a stalled SQLite read cannot hide an available offline blob", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const disk = deferred(), network = deferred();
  let blobReads = 0;
  const h = createHarness(pure, {
    online: false,
    loadCache: () => disk.promise,
    readBlob: async () => { blobReads++; return { data: [message("blob fallback")] }; },
    fetchMessages: () => network.promise,
  });
  const originalError = console.error; console.error = () => {};
  let rendered;
  try {
    rendered = await mount(h);
    assert.equal(blobReads, 0, "do not parse the whole blob when SQLite is fast");
    await Renderer.act(async () => { t.mock.timers.tick(250); await flush(); });
    assert.equal(blobReads, 1);
    assert.equal(hasText(rendered, "blob fallback"), true);
    assert.equal(rendered.root.findAllByType("ConversationSkeleton").length, 0);
    await Renderer.act(async () => { disk.resolve([message("late sqlite")]); await flush(); });
    assert.equal(hasText(rendered, "blob fallback"), true);
    assert.equal(hasText(rendered, "late sqlite"), false);
  } finally {
    if (rendered) await Renderer.act(async () => rendered.unmount());
    console.error = originalError;
  }
});

test("a realtime insert batched with cache hydration cannot make the server drop cached history", async () => {
  const disk = deferred(), network = deferred();
  const cached = message("batched cached", "cached-id"), fresh = message("batched realtime", "realtime-id");
  const h = createHarness(pure, { loadCache: () => disk.promise, fetchMessages: () => network.promise });
  const originalError = console.error; console.error = () => {};
  let rendered;
  try {
    rendered = await mount(h);
    await Renderer.act(async () => {
      h.emit("direct_messages", "INSERT", fresh);
      disk.resolve([cached]);
      await flush();
    });
    assert.equal(hasText(rendered, "batched cached"), true, "older cached history remains visible");
    assert.equal(hasText(rendered, "batched realtime"), true);
    await Renderer.act(async () => { network.resolve([cached, fresh]); await flush(); });
    assert.equal(hasText(rendered, "batched cached"), true);
    assert.equal(hasText(rendered, "batched realtime"), true);
  } finally {
    if (rendered) await Renderer.act(async () => rendered.unmount());
    console.error = originalError;
  }
});

test("a reconnect batched before hydration commits can remove a server-deleted cache row", async () => {
  const disk = deferred(), first = deferred(), second = deferred();
  let calls = 0;
  const stale = message("deleted on server", "m1"), kept = message("still on server", "m2");
  const h = createHarness(pure, { loadCache: () => disk.promise, fetchMessages: () => (++calls === 1 ? first.promise : second.promise) });
  const originalError = console.error; console.error = () => {};
  let rendered;
  try {
    rendered = await mount(h);
    await Renderer.act(async () => {
      disk.resolve([stale, kept]);
      await flush();
      h.reconnect();
      await flush();
    });
    assert.equal(calls, 2);
    assert.equal(hasText(rendered, "deleted on server"), true);
    await Renderer.act(async () => { second.resolve([kept]); await flush(); });
    assert.equal(hasText(rendered, "deleted on server"), false);
    assert.equal(hasText(rendered, "still on server"), true);
    assert.equal(h.calls.removes.some((entry) => entry.rows.includes("m1")), true);
  } finally {
    if (rendered) await Renderer.act(async () => rendered.unmount());
    console.error = originalError;
  }
});

test("a realtime edit batched after cache application wins over an older server response", async () => {
  const disk = deferred(), network = deferred();
  const cached = message("cached original", "m1");
  const h = createHarness(pure, { loadCache: () => disk.promise, fetchMessages: () => network.promise });
  const originalError = console.error; console.error = () => {};
  let rendered;
  try {
    rendered = await mount(h);
    await Renderer.act(async () => {
      disk.resolve([cached]);
      await flush();
      h.emit("direct_messages", "UPDATE", { ...cached, content: "batched edit" });
    });
    assert.equal(hasText(rendered, "batched edit"), true);
    await Renderer.act(async () => { network.resolve([cached]); await flush(); });
    assert.equal(hasText(rendered, "batched edit"), true);
    assert.equal(hasText(rendered, "cached original"), false);
  } finally {
    if (rendered) await Renderer.act(async () => rendered.unmount());
    console.error = originalError;
  }
});

test("a realtime edit arriving before cache hydration updates even an unseen row", async () => {
  const disk = deferred(), network = deferred();
  const cached = message("cached original", "m1"), older = message("older history", "m0");
  const h = createHarness(pure, { loadCache: () => disk.promise, fetchMessages: () => network.promise });
  const originalError = console.error; console.error = () => {};
  let rendered;
  try {
    rendered = await mount(h);
    await Renderer.act(async () => {
      h.emit("direct_messages", "UPDATE", { ...cached, content: "early realtime edit" });
      disk.resolve([older, cached]);
      await flush();
    });
    assert.equal(hasText(rendered, "older history"), true);
    assert.equal(hasText(rendered, "early realtime edit"), true);
    assert.equal(hasText(rendered, "cached original"), false);
    await Renderer.act(async () => { network.resolve([older, cached]); await flush(); });
    assert.equal(hasText(rendered, "early realtime edit"), true);
    assert.equal(hasText(rendered, "cached original"), false);
  } finally {
    if (rendered) await Renderer.act(async () => rendered.unmount());
    console.error = originalError;
  }
});

test("a realtime delete before hydration cannot resurrect cached history, even from a stale response", async () => {
  const disk = deferred(), network = deferred();
  const deleted = message("deleted before hydration", "m1"), kept = message("remaining history", "m0");
  const h = createHarness(pure, { loadCache: () => disk.promise, fetchMessages: () => network.promise });
  const originalError = console.error; console.error = () => {};
  let rendered;
  try {
    rendered = await mount(h);
    await Renderer.act(async () => {
      h.emit("direct_messages", "DELETE", { id: deleted.id, conversation_id: "chat-a" });
      disk.resolve([kept, deleted]);
      await flush();
    });
    assert.equal(hasText(rendered, "remaining history"), true);
    assert.equal(hasText(rendered, "deleted before hydration"), false);
    assert.equal(h.calls.removes.some(({ rows }) => rows.includes(deleted.id)), true);
    await Renderer.act(async () => { network.resolve([kept, deleted]); await flush(); });
    assert.equal(hasText(rendered, "deleted before hydration"), false);
  } finally {
    if (rendered) await Renderer.act(async () => rendered.unmount());
    console.error = originalError;
  }
});

test("unmounting with cache and network pending prevents late writes or state updates", async () => {
  const disk = deferred(), network = deferred();
  const h = createHarness(pure, { loadCache: () => disk.promise, fetchMessages: () => network.promise });
  const originalError = console.error; console.error = () => {};
  let rendered;
  try {
    rendered = await mount(h);
    await Renderer.act(async () => rendered.unmount());
    rendered = null;
    const savesBefore = h.calls.saves.length, removesBefore = h.calls.removes.length;
    await Renderer.act(async () => {
      disk.resolve([message("late cache")]);
      network.resolve([message("late network")]);
      await flush();
    });
    assert.equal(h.calls.saves.length, savesBefore);
    assert.equal(h.calls.removes.length, removesBefore);
  } finally {
    if (rendered) await Renderer.act(async () => rendered.unmount());
    console.error = originalError;
  }
});

test("when the server beats SQLite, unseen realtime updates still win over stale server rows", async () => {
  const disk = deferred(), network = deferred();
  const old = message("old from server", "m1");
  const h = createHarness(pure, { loadCache: () => disk.promise, fetchMessages: () => network.promise });
  const originalError = console.error; console.error = () => {};
  let rendered;
  try {
    rendered = await mount(h);
    await Renderer.act(async () => { h.emit("direct_messages", "UPDATE", { ...old, content: "live update" }); });
    await Renderer.act(async () => { network.resolve([old]); await flush(); });
    assert.equal(hasText(rendered, "live update"), true);
    assert.equal(hasText(rendered, "old from server"), false);
    await Renderer.act(async () => { disk.resolve([old]); await flush(); });
    assert.equal(hasText(rendered, "live update"), true);
    assert.equal(hasText(rendered, "old from server"), false);
  } finally {
    if (rendered) await Renderer.act(async () => rendered.unmount());
    console.error = originalError;
  }
});

test("when the server beats SQLite, a realtime deletion cannot resurrect from its stale response", async () => {
  const disk = deferred(), network = deferred();
  const deleted = message("stale deleted", "m1"), kept = message("server kept", "m0");
  const h = createHarness(pure, { loadCache: () => disk.promise, fetchMessages: () => network.promise });
  const originalError = console.error; console.error = () => {};
  let rendered;
  try {
    rendered = await mount(h);
    await Renderer.act(async () => { h.emit("direct_messages", "DELETE", { id: deleted.id, conversation_id: "chat-a" }); });
    await Renderer.act(async () => { network.resolve([kept, deleted]); await flush(); });
    assert.equal(hasText(rendered, "server kept"), true);
    assert.equal(hasText(rendered, "stale deleted"), false);
    await Renderer.act(async () => { disk.resolve([kept, deleted]); await flush(); });
    assert.equal(hasText(rendered, "stale deleted"), false);
  } finally {
    if (rendered) await Renderer.act(async () => rendered.unmount());
    console.error = originalError;
  }
});

test("server-first hydration queues an authoritative cache-range repair without dropping live IDs", async () => {
  const disk = deferred(), network = deferred();
  const server = Array.from({ length: 60 }, (_, index) => message(`server-${index}`, `server-${String(index).padStart(3, "0")}`));
  const live = message("live beyond snapshot", "live-id");
  const h = createHarness(pure, { loadCache: () => disk.promise, fetchMessages: () => network.promise });
  const originalError = console.error; console.error = () => {};
  let rendered;
  try {
    rendered = await mount(h);
    await Renderer.act(async () => {
      h.emit("direct_messages", "INSERT", live);
      network.resolve(server);
      await flush();
    });
    assert.equal(hasText(rendered, "live beyond snapshot"), true);
    assert.equal(h.calls.reconciles.length, 1);
    const { id, range } = h.calls.reconciles[0];
    assert.equal(id, "chat-a");
    assert.equal(range.reachedStart, false);
    assert.equal(range.oldest.id, "server-000");
    assert.equal(range.keepIds.includes("live-id"), true);
    assert.equal(range.keepIds.includes("server-059"), true);
  } finally {
    if (rendered) await Renderer.act(async () => rendered.unmount());
    console.error = originalError;
  }
});

test("a successful empty server result replaces a stale empty-chat blob even when SQLite is pending", async () => {
  const disk = deferred();
  const h = createHarness(pure, { loadCache: () => disk.promise, fetchMessages: async () => [] });
  const originalError = console.error; console.error = () => {};
  let rendered;
  try {
    rendered = await mount(h);
    assert.equal(h.calls.blobWrites.some(({ key }) => key === "transcript:me:chat-a"), false, "canonical SQLite reconciliation must not recreate a transcript preference blob");
    assert.equal(h.calls.reconciles.some(({ range }) => range.reachedStart && range.oldest === null), true);
  } finally {
    if (rendered) await Renderer.act(async () => rendered.unmount());
    console.error = originalError;
  }
});

test("an empty cache keeps journaling realtime changes until the server answers", async () => {
  const network = deferred();
  const old = message("stale new-chat row", "m1"), gone = message("deleted new-chat row", "m2");
  const h = createHarness(pure, { loadCache: async () => null, fetchMessages: () => network.promise });
  const originalError = console.error; console.error = () => {};
  let rendered;
  try {
    rendered = await mount(h); // empty SQLite and blob have both settled
    await Renderer.act(async () => {
      h.emit("direct_messages", "UPDATE", { ...old, content: "live new-chat update" });
      h.emit("direct_messages", "DELETE", { id: gone.id, conversation_id: "chat-a" });
    });
    await Renderer.act(async () => { network.resolve([old, gone]); await flush(); });
    assert.equal(hasText(rendered, "live new-chat update"), true);
    assert.equal(hasText(rendered, "stale new-chat row"), false);
    assert.equal(hasText(rendered, "deleted new-chat row"), false);
    assert.equal(h.calls.removes.some(({ rows }) => rows.includes(gone.id)), true);
  } finally {
    if (rendered) await Renderer.act(async () => rendered.unmount());
    console.error = originalError;
  }
});


test("a saved ordinary voice note resolves offline without autoplay, including legacy null view-once flags", async () => {
  const voice = { ...message("", "saved-voice"), audio_path: "private/voice.m4a", audio_duration_ms: 1000 };
  const h = createHarness(pure, { online: false, mediaOwner: "me", loadCache: async () => [voice],
    localMedia: async (owner, id) => { assert.equal(owner, "me"); assert.equal(id, "voice:saved-voice"); return "file:///documents/saved-voice.m4a"; } });
  const original = console.error; console.error = () => {};
  let rendered;
  try {
    rendered = await mount(h);
    await Renderer.act(async () => { await flush(); });
    assert.equal(rendered.root.findAllByType("VoiceNotePlayer").length, 1, JSON.stringify(rendered.root.findByType("FlatList").props.data));
    const player = rendered.root.findByType("VoiceNotePlayer");
    assert.equal(player.props.uri, "file:///documents/saved-voice.m4a");
    assert.equal(player.props.autoPlay, false);
    assert.equal(player.props.viewOnce, false);
    assert.equal(h.calls.network.length, 0);
    assert.equal(rendered.root.findAllByProps({ title: "You're offline" }).length, 0);
  } finally { if (rendered) await Renderer.act(async () => rendered.unmount()); console.error = original; }
});


test("offline history can traverse beyond the retained window in both directions and revisit evicted rows", async () => {
  const rows = Array.from({ length: 2400 }, (_, index) => ({ ...message(`cached ${index}`, `history-${index}`), created_at: new Date(Date.UTC(2026, 0, 1) + index * 60000).toISOString() }));
  const options = { online: false, renderLimit: 8, loadCache: async () => rows.slice(-60),
    loadOlderCache: async (_owner, _chat, before, limit) => rows.filter(row => row.created_at < before.created_at).slice(-limit),
    loadNewerCache: async (_owner, _chat, after, limit) => rows.filter(row => row.created_at > after.created_at).slice(0, limit) };
  const h = createHarness(pure, options); let rendered;
  const original = console.error; console.error = () => {};
  const visible = () => rendered.root.findByType("FlatList").props.data.filter(row => row.kind === "message").map(row => row.message);
  const edge = async (key) => { await Renderer.act(async () => { rendered.root.findByType("FlatList").props[key](); await flush(); }); };
  try {
    rendered = await mount(h);
    for (let page = 0; page < 42; page++) { await edge("onEndReached"); assert.ok(visible().length <= 1200); }
    assert.ok(visible().some(row => row.id === "history-0"));
    for (let page = 0; page < 24; page++) { await edge("onStartReached"); assert.ok(visible().length <= 1200); }
    assert.ok(visible().some(row => row.id === "history-2399"));
    for (let page = 0; page < 24; page++) await edge("onEndReached");
    assert.ok(visible().some(row => row.id === "history-0"), "newer paging must re-enable older local paging after its window eviction");
    assert.equal(h.calls.network.length, 0);
    assert.equal(rendered.root.findAllByProps({ title: "You're offline" }).length, 0);
  } finally { if (rendered) await Renderer.act(async () => rendered.unmount()); console.error = original; }
});

test("offline cached call outcomes render alongside cached messages without a server fetch", async () => {
  const log = { id: "cached-call", caller_id: "me", callee_id: "peer", started_at: "2026-01-01T00:00:02.000Z", ended_at: "2026-01-01T00:01:02.000Z", status: "completed", call_type: "voice" };
  const h = createHarness(pure, { online: false, loadCache: async () => [message("offline message")], getLocalValue: async (_owner, key, fallback) => key === "call-logs:chat-a" ? [log] : fallback });
  const originalError = console.error; console.error = () => {};
  let rendered;
  try {
    rendered = await mount(h);
    assert.equal(hasText(rendered, "offline message"), true);
    const list = rendered.root.findAllByType("FlatList").find(node => node.props.data?.some(row => row.kind === "call"));
    assert.equal(list.props.data.find(row => row.kind === "call").call.id, "cached-call");
  } finally { if (rendered) await Renderer.act(async () => rendered.unmount()); console.error = originalError; }
});

test("a late cached call snapshot cannot overwrite a newer server result", async () => {
  const disk = deferred();
  const call = (id) => ({ id, caller_id: "me", callee_id: "peer", started_at: "2026-01-01T00:00:02.000Z", ended_at: "2026-01-01T00:01:02.000Z", status: "completed", call_type: "voice" });
  const saved = [];
  const h = createHarness(pure, { getLocalValue: async (_owner, key, fallback) => key === "call-logs:chat-a" ? disk.promise : fallback,
    callLogResponse: () => ({ data: [call("new")], error: null }), setLocalValue: async (_owner, key, value) => { if (key.startsWith("call-logs:")) saved.push(value); } });
  const originalError = console.error; console.error = () => {};
  let rendered;
  try {
    rendered = await mount(h);
    await Renderer.act(async () => { disk.resolve([call("stale")]); await flush(); });
    assert.deepEqual(saved.at(-1).map(entry => entry.id), ["new"]);
    const list = rendered.root.findAllByType("FlatList").find(node => node.props.data?.some(row => row.kind === "call"));
    assert.deepEqual(list.props.data.filter(row => row.kind === "call").map(row => row.call.id), ["new"]);
  } finally { if (rendered) await Renderer.act(async () => rendered.unmount()); console.error = originalError; }
});

test("call history pages beyond 120 and persists a complete offline snapshot", async () => {
  const logs = Array.from({ length: 245 }, (_, index) => ({ id: `call-${index}`, caller_id: "me", callee_id: "peer", started_at: "2026-01-01T00:00:02.000Z", ended_at: "2026-01-01T00:01:02.000Z", status: "completed", call_type: "voice" }));
  const ranges = [], saved = [];
  const h = createHarness(pure, { callLogResponse: (from, to) => { ranges.push([from, to]); return { data: logs.slice(from, to + 1), error: null }; }, setLocalValue: async (_owner, key, value) => { if (key.startsWith("call-logs:")) saved.push(value); } });
  const originalError = console.error; console.error = () => {};
  let rendered;
  try {
    rendered = await mount(h);
    assert.deepEqual(ranges, [[0,199],[200,399]]);
    assert.equal(saved.at(-1).length, 245);
    const list = rendered.root.findAllByType("FlatList").find(node => node.props.data?.some(row => row.kind === "call"));
    assert.equal(list.props.data.filter(row => row.kind === "call").length, 245);
  } finally { if (rendered) await Renderer.act(async () => rendered.unmount()); console.error = originalError; }
});

test("an interrupted call-history scan retains older cached entries and does not overwrite disk", async () => {
  const saved = [];
  const cached = { id: "older", caller_id: "me", callee_id: "peer", started_at: "2025-01-01T00:00:02.000Z", status: "completed", call_type: "voice" };
  const page = Array.from({ length: 200 }, (_, index) => ({ ...cached, id: `new-${index}` }));
  const h = createHarness(pure, { getLocalValue: async (_owner, key, fallback) => key === "call-logs:chat-a" ? [cached] : fallback,
    callLogResponse: (from) => from ? { data: null, error: { message: "offline" } } : { data: page, error: null },
    setLocalValue: async (_owner, key, value) => { if (key.startsWith("call-logs:")) saved.push(value); } });
  const originalError = console.error; console.error = () => {};
  let rendered;
  try {
    rendered = await mount(h);
    const list = rendered.root.findAllByType("FlatList").find(node => node.props.data?.some(row => row.kind === "call"));
    assert.ok(list.props.data.some(row => row.kind === "call" && row.call.id === "older"));
    assert.equal(saved.length, 0);
  } finally { if (rendered) await Renderer.act(async () => rendered.unmount()); console.error = originalError; }
});

test("incoming request shows accept and decline instead of the composer, and accept unlocks it", async () => {
  const calls = [];
  const h = createHarness(pure, { isFriend: false, friendRequestResponse: () => ({ data: { id: "request-1" }, error: null }), acceptRequest: async (...args) => { calls.push(args); return { ok: true }; } });
  const originalError = console.error; console.error = () => {};
  let rendered;
  try {
    rendered = await mount(h);
    assert.equal(rendered.root.findAllByProps({ accessibilityLabel: "Accept friend request" }).length, 1);
    assert.equal(rendered.root.findAllByProps({ accessibilityLabel: "Open emoji panel" }).length, 0);
    await Renderer.act(async () => { rendered.root.findByProps({ accessibilityLabel: "Accept friend request" }).props.onPress(); await flush(); });
    assert.deepEqual(calls, [["me", "request-1"]]);
    assert.equal(rendered.root.findAllByProps({ accessibilityLabel: "Accept friend request" }).length, 0);
    assert.equal(rendered.root.findAllByProps({ accessibilityLabel: "Open emoji panel" }).length, 1);
  } finally { if (rendered) await Renderer.act(async () => rendered.unmount()); console.error = originalError; }
});
