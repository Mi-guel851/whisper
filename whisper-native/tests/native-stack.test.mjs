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
  const inbox = read("screens/InboxScreen.tsx");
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
  assert.match(feed, /getItemType=\{\(item, index\) => \(okToShowModule && index === MODULE_SLOT_INDEX \? "module" : item\.has_image \? "media" : "text"\)\}/);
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

test('lightweight preferences retain MMKV while private messages and retries use SQLite',async()=>{
 const fs=await import('node:fs');const readNative=path=>fs.readFileSync(new URL('../'+path,import.meta.url),'utf8');
 const source=readNative('lib/outbox.ts');assert.match(source,/readOutboxRows/);assert.match(source,/writeOutboxRow/);assert.doesNotMatch(source,/kvSetAsync|AsyncStorage/);assert.match(readNative('lib/storage.ts'),/createMMKV/);assert.match(readNative('lib/localFirst/outboxStore.ts'),/INSERT OR REPLACE INTO outbox/);
});

test('SQLite is the account-gated source for local conversation history',async()=>{
 const fs=await import('node:fs');const readNative=path=>fs.readFileSync(new URL('../'+path,import.meta.url),'utf8');
 const source=readNative('lib/messageStore.ts');assert.match(source,/withAccountDb/);assert.match(source,/revoked=0/);assert.match(source,/legacyPage/);assert.match(readNative('app/conversation.tsx'),/localConversation\(userId,conversationId\)/);assert.match(readNative('lib/messageStoreCore.ts'),/DELETE FROM messages WHERE conversation_id/);
});

test("the native dependencies are declared for the rebuild", () => {
  const pkg = JSON.parse(read("package.json"));
  for (const dep of ["@shopify/flash-list", "react-native-mmkv", "react-native-nitro-modules", "expo-sqlite"]) {
    assert.ok(pkg.dependencies[dep], `${dep} is a runtime dependency`);
  }
});
