import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { loadStripped } from "./helpers/load-stripped.mjs";

function fixture(storage) {
  return loadStripped(new URL("../lib/emoji/index.ts", import.meta.url), {
    "@react-native-async-storage/async-storage": storage,
  }, ["loadEmojiCategories", "peekEmojiCategories", "readRecentEmojis", "pushRecentEmoji"], {
    require: createRequire(new URL("../lib/emoji/index.ts", import.meta.url)),
  });
}

test("fast emoji selections retain every tap and persist writes in selection order", async () => {
  let raw = JSON.stringify(["🙂"]), reads = 0;
  const writes = [];
  const api = fixture({
    getItem: async () => { reads++; return raw; },
    setItem: async (_key, value) => {
      await new Promise(resolve => setImmediate(resolve));
      raw = value; writes.push(JSON.parse(value));
    },
  });
  await Promise.all([api.pushRecentEmoji("😀"), api.pushRecentEmoji("🎉"), api.pushRecentEmoji("❤️")]);
  assert.equal(reads, 1);
  assert.deepEqual(JSON.parse(raw), ["❤️", "🎉", "😀", "🙂"]);
  assert.deepEqual(Array.from(await api.readRecentEmojis()), JSON.parse(raw));
  assert.equal(writes.length, 3);
});

test("a failed recent write does not poison the next selection", async () => {
  let attempts = 0;
  const api = fixture({ getItem: async () => null, setItem: async () => {
    if (++attempts === 1) throw new Error("disk unavailable");
  } });
  await api.pushRecentEmoji("😀"); await api.pushRecentEmoji("🎉");
  assert.deepEqual(Array.from(await api.readRecentEmojis()), ["🎉", "😀"]);
});

test("a prewarmed picker can synchronously read categories without parsing or waiting for an effect", async () => {
  const api = fixture({ getItem: async () => null });
  assert.equal(api.peekEmojiCategories(), null);
  const categories = await api.loadEmojiCategories();
  assert.ok(categories.length > 0);
  assert.equal(api.peekEmojiCategories(), categories);
  assert.equal(await api.loadEmojiCategories(), categories);
});
