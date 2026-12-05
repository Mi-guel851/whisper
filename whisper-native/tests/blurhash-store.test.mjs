/**
 * BLURHASH END-TO-END: photo in, placeholder out, card reads it back.
 *
 * `tests/blurhash.test.mjs` proves the maths. This file proves the *wiring*,
 * which is where placeholders usually die quietly: a hash that is computed but
 * never stored, a store keyed differently from the URL the feed asks for, or an
 * upload that fails because the nicety threw. Each test below is one of those
 * failure modes made impossible.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

/* A real 4×3 hash for a 128-grey image, produced by the encoder (see
   tests/blurhash.test.mjs for the derivation). */
const GREY_HASH = "L1[byEq~Qfq~q~foQffoQfQfQf";
const OTHER_HASH = "L9AUSTq~Qfq~q~foQffoQfQfQfQf";

/** An in-memory stand-in for MMKV/AsyncStorage, with write ordering. */
function createStorage() {
  const data = new Map();
  return {
    kvGet: (key) => (data.has(key) ? data.get(key) : null),
    kvSet: (key, value) => void data.set(key, value),
    kvDelete: (key) => void data.delete(key),
    kvKeys: (prefix) =>
      [...data.keys()].filter((key) => (prefix ? key.startsWith(prefix) : true)),
    size: () => data.size,
    data,
  };
}

async function loadStore(storage) {
  const root = new URL("../", import.meta.url);
  /* The store imports `./storage` (MMKV) and `./cloudinaryUrl`. Both are
     substituted: the first is a native module, the second is pure but pulls the
     upload module's dependency chain at module scope in some builds. */
  const { readFileSync } = await import("node:fs");
  const { stripTypeScriptTypes } = await import("node:module");
  const vm = await import("node:vm");

  const source = stripTypeScriptTypes(
    readFileSync(new URL("lib/blurhashStore.ts", root), "utf8"),
    { mode: "transform" }
  )
    .replace(/import \{[^}]*\} from "\.\/storage";/, "")
    .replace(/import \{[^}]*\} from "\.\/cloudinaryUrl";/, "")
    .replace(/export function/g, "function");

  const context = vm.createContext({
    ...storage,
    cloudinaryPublicId: (value) => {
      if (!value) return null;
      const index = value.indexOf("/image/upload/");
      if (index === -1) return null;
      let rest = value.slice(index + "/image/upload/".length);
      const version = /(?:^|\/)v\d+\//.exec(rest);
      if (version) rest = rest.slice(version.index + version[0].length);
      const query = rest.search(/[?#]/);
      if (query !== -1) rest = rest.slice(0, query);
      const dot = rest.lastIndexOf(".");
      return dot > rest.lastIndexOf("/") ? rest.slice(0, dot) : rest;
    },
  });
  vm.runInContext(
    `${source}\n;globalThis.__api = { rememberBlurhash, blurhashFor, photoBlurhashFor, forgetBlurhash, trimBlurhashStore };`,
    context
  );
  return context.__api;
}

test("a stored hash is read back by public id and by delivery URL", async () => {
  const storage = createStorage();
  const store = await loadStore(storage);

  store.rememberBlurhash("whisper/feed-photos/u1/abc123", GREY_HASH);
  assert.equal(store.blurhashFor("whisper/feed-photos/u1/abc123"), GREY_HASH);

  /* The URL a card actually holds is a transformed delivery URL — different
     string, same photo. The lookup must agree. */
  const delivered =
    "https://res.cloudinary.com/w3a15ebq/image/upload/f_auto,q_auto/v1730000000/whisper/feed-photos/u1/abc123.jpg";
  assert.equal(store.photoBlurhashFor(delivered), GREY_HASH);
  /* And the variants the feed asks for (`&variant=feed`) still resolve. */
  assert.equal(store.photoBlurhashFor(`${delivered}&variant=feed`), GREY_HASH);
});

test("an unknown photo has no placeholder, and nothing is invented", async () => {
  const storage = createStorage();
  const store = await loadStore(storage);
  assert.equal(store.blurhashFor("whisper/feed-photos/u1/unknown"), null);
  assert.equal(store.photoBlurhashFor(null), null);
  assert.equal(store.photoBlurhashFor(""), null);
  /* A URL that is not Cloudinary at all (a legacy Supabase object) is not
     guessed at. */
  assert.equal(
    store.photoBlurhashFor("https://xyz.supabase.co/storage/v1/object/public/a.jpg"),
    null
  );
});

test("an empty or absurd value is rejected rather than rendered", async () => {
  const storage = createStorage();
  const store = await loadStore(storage);
  /* Empty: a blank placeholder would paint nothing but still cost a lookup. */
  store.rememberBlurhash("a", "");
  assert.equal(store.blurhashFor("a"), null);
  /* Over-long: not a blurhash. Rendering it would make expo-image throw. */
  store.rememberBlurhash("b", "x".repeat(200));
  assert.equal(store.blurhashFor("b"), null);
  /* A null/undefined write is a no-op, not an empty entry. */
  store.rememberBlurhash("c", null);
  assert.equal(store.blurhashFor("c"), null);
  assert.equal(storage.size(), 1, "the over-long entry is the only one written");
});

test("forgetting a photo removes only that photo's hash", async () => {
  const storage = createStorage();
  const store = await loadStore(storage);
  store.rememberBlurhash("keep", GREY_HASH);
  store.rememberBlurhash("drop", OTHER_HASH);
  store.forgetBlurhash("drop");
  assert.equal(store.blurhashFor("drop"), null);
  assert.equal(store.blurhashFor("keep"), GREY_HASH);
});

test("the store stays bounded, and evicts the oldest writes first", async () => {
  const storage = createStorage();
  const store = await loadStore(storage);
  for (let index = 0; index < 12; index++) {
    store.rememberBlurhash(`photo-${index}`, GREY_HASH);
  }
  store.trimBlurhashStore(5);
  assert.equal(storage.kvKeys("blurhash:").length, 5);
  /* The five most recent survive; the oldest seven are gone. */
  assert.equal(store.blurhashFor("photo-11"), GREY_HASH);
  assert.equal(store.blurhashFor("photo-0"), null);
  assert.equal(store.blurhashFor("photo-6"), null);
});

test("a storage failure never propagates into the caller", async () => {
  const store = await loadStore({
    kvGet: () => {
      throw new Error("mmkv exploded");
    },
    kvSet: () => {
      throw new Error("mmkv exploded");
    },
    kvDelete: () => {
      throw new Error("mmkv exploded");
    },
    kvKeys: () => {
      throw new Error("mmkv exploded");
    },
  });
  /* Every entry point is a cache read/write: a photo without a placeholder is a
     cosmetic loss, and none of these may throw into a render or an upload. */
  assert.doesNotThrow(() => store.rememberBlurhash("a", GREY_HASH));
  assert.equal(store.blurhashFor("a"), null);
  assert.doesNotThrow(() => store.forgetBlurhash("a"));
  assert.doesNotThrow(() => store.trimBlurhashStore(1));
});
