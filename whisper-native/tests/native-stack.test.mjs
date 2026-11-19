// Native stack pins: FlashList lists, the MMKV storage layer, SQLite store.
//
// The hot lists left FlatList for FlashList, hot key-value state left
// AsyncStorage for MMKV (behind lib/storage), and chat transcripts gained a
// row-level SQLite cache (lib/messageStore). These pins keep each choice
// intact — and keep AsyncStorage out of the hot paths — without a device.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), "utf8");

test("the hot lists render the engine their content deserves", () => {
  const conversation = read("app/conversation.tsx");
  const inbox = read("app/(tabs)/dms.tsx");
  const home = read("app/(tabs)/feed.tsx");
  const feed = read("screens/feed/PublicFeedScreen.tsx");
  for (const [name, src] of [["inbox", inbox], ["home", home], ["public feed", feed]]) {
    assert.match(src, /from "@shopify\/flash-list"/, `${name} imports FlashList`);
    assert.match(src, /<FlashList/, `${name} renders FlashList`);
    assert.doesNotMatch(src, /<FlatList/, `${name} renders no FlatList`);
    assert.doesNotMatch(src, /initialNumToRender|maxToRenderPerBatch/, `${name} carries no dead FlatList windowing props`);
  }
  /* THE TRANSCRIPT IS THE EXCEPTION (task 36): chat rows grow after
     measurement (voice durations, meta swaps, quotes), and FlashList's
     absolute offsets from stale heights made bubbles collide. FlatList's
     normal flow cannot overlap — the same guarantee the web transcript
     has always had. */
  assert.match(conversation, /<FlatList/);
  assert.doesNotMatch(conversation, /<FlashList|@shopify\/flash-list/);
  assert.match(conversation, /maintainVisibleContentPosition=\{\{ minIndexForVisible: 0, autoscrollToTopThreshold: 120 \}\}/);
  assert.doesNotMatch(conversation, /onContentSizeChange=\{/);
  assert.match(feed, /getItemType=\{\(item\) => \(item\.has_image \? "media" : "text"\)\}/);
  assert.match(home, /getItemType=\{\(item\) => \(item\.has_image \? "media" : "text"\)\}/);
  // No sticky indices exist in FlashList — the blur header is a fixed sibling.
  assert.doesNotMatch(feed, /stickyHeaderIndices=\{/);
  assert.match(feed, /<Animated\.View style=\{\[styles\.stickyHeader, collapsingHeaderStyle\]\}[\s\S]*?>\{header\}<\/Animated\.View>/);
});

test("the storage layer is MMKV behind one small sync API, with honest fallbacks", () => {
  const storage = read("lib/storage.ts");
  assert.match(storage, /createMMKV\(\{ id: "whisper-hot" \}\)/);
  assert.match(storage, /export function kvGet\(/);
  assert.match(storage, /export function kvSet\(/);
  assert.match(storage, /export function kvIsNative\(\): boolean/);
  // Builds without the native module (Expo Go / web / tests) keep working.
  assert.match(storage, /new Map<string, string>\(\)/);
  // The Supabase session adapter MIGRATES the AsyncStorage token instead of
  // discarding it — an upgrade must never sign anyone out.
  assert.match(storage, /await AsyncStorage\.getItem\(key\)/);
  assert.match(storage, /\.set\(key, value\)/);
});

test("the hot paths read and write MMKV, not AsyncStorage", () => {
  const supabase = read("lib/supabase.ts");
  const cache = read("lib/offlineCache.ts");
  const outbox = read("lib/outbox.ts");
  assert.match(supabase, /storage: supabaseStorage/);
  assert.match(cache, /from "\.\/storage"/);
  assert.match(cache, /const raw = kvGet\(storageKey\(key\)\)/);
  assert.match(cache, /kvSetAsync\(storageKey\(key\),/);
  assert.match(outbox, /kvSetAsync\(STORAGE_KEY, snapshot\)/);
  assert.match(outbox, /const raw = await kvGetAsync\(STORAGE_KEY\)/);
  assert.doesNotMatch(cache, /await AsyncStorage\.(getItem|setItem|removeItem)/);
  assert.match(cache, /legacyKeys = await AsyncStorage\.getAllKeys\(\)/);
  assert.doesNotMatch(outbox, /AsyncStorage/);
  // The one remaining AsyncStorage use in the cache is the one-time legacy
  // purge on schema migration — dynamic import, old keys only.
  assert.match(cache, /await import\("@react-native-async-storage\/async-storage"\)/);
});

test("the SQLite transcript store is a cache with a blob fallback, never a gate", () => {
  const store = read("lib/messageStore.ts");
  const conversation = read("app/conversation.tsx");
  const core = read("lib/messageStoreCore.ts");
  /* One SQLite file per conversation, opened lazily by the cache layer. */
  assert.match(store, /openDatabaseAsync\(`whisper-chat-\$\{key\}\.db`\)/);
  assert.doesNotMatch(store + core, /openDatabaseSync|execSync|runSync|getAllSync|withTransactionSync/);
  assert.match(core, /PRIMARY KEY \(conversation_id, id\)/);
  assert.match(core, /INSERT OR REPLACE INTO messages/);
  assert.match(core, /falling back to blob cache/);
  // Reads prefer rows; writes mirror after the durable acknowledgement; the
  // offlineCache path stays in place behind every SQLite miss.
  /* Every store call is scoped to both the account and the conversation. */
  assert.match(conversation, /\(\) => loadTranscript\(userId, conversationId\)/);
  assert.match(conversation, /hydrateCachedTranscript\(/);
  assert.match(conversation, /saveTranscript\(userId, conversationId, changed\)/);
  assert.match(conversation, /const removedIds = \[\.\.\.new Set\(\[\.\.\.removed, \.\.\.\(freshHint\?\.deletedIds/);
  assert.match(conversation, /removeTranscriptMessages\(userId, conversationId, removedIds\)/);
  assert.match(conversation, /reconcileCachedRange\(userId, conversationId/);
  assert.match(core, /DELETE FROM messages WHERE conversation_id = \? AND id IN/);
  assert.doesNotMatch(conversation, /saveTranscript\(conversationId, older\)/);
  assert.match(conversation, /readCache<unknown>\(transcriptCacheKey\(userId, conversationId\)\)/);
});

test("the native dependencies are declared for the rebuild", () => {
  const pkg = JSON.parse(read("package.json"));
  for (const dep of ["@shopify/flash-list", "react-native-mmkv", "react-native-nitro-modules", "expo-sqlite"]) {
    assert.ok(pkg.dependencies[dep], `${dep} is a runtime dependency`);
  }
});
