import { readFileSync } from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

test("the emoji dataset warms at conversation mount, not behind the idle slot", () => {
  /* The first-emoji-tap latency lived here: the dataset parse waited for an
     idle task after loading, so a tap in the first moments of a chat mounted
     the panel cold (parse + recents read + grid build in the tap frame). The
     mount warm moves the parse to screen mount; the idle task still owns
     mounting the hidden panel. */
  const thread = read("../app/conversation.tsx");
  assert.match(thread, /import \{ loadEmojiCategories, readRecentEmojis \} from "@\/lib\/emoji";/);
  assert.match(thread, /useEffect\(\(\) => \{\s*void loadEmojiCategories\(\)\.catch\(\(\) => \{\}\);\s*void readRecentEmojis\(\)\.catch\(\(\) => \[\]\);\s*\}, \[\]\);/);
  /* The panel prewarm stays on the idle slot (mounting UI is the expensive
     part, parsing the dataset is not). */
  assert.match(thread, /const task = scheduleUiWork\(\(\) => \{\s*void loadEmojiCategories\(\)\.catch\(\(\) => \{\}\);\s*setEmojiMounted\(true\);/);
});

test("recent emojis are read once per process and kept current by pushes", () => {
  const emoji = read("../lib/emoji/index.ts");
  assert.match(emoji, /let recentsCache: Promise<string\[\]> \| null = null;/);
  assert.match(emoji, /if \(!recentsCache\) recentsCache = readRecentEmojisUncached\(\);/);
  assert.match(emoji, /recentsCache = Promise\.resolve\(next\);/);
});

test("media picker tabs stay mounted once visited instead of remounting per switch", () => {
  const picker = read("../components/chat/MediaPicker.tsx");
  assert.match(picker, /const \[visited, setVisited\] = useState<ReadonlySet<MediaTab>>\(new Set\(\["emoji", "stickers", "created"\]\)\);/);
  assert.match(picker, /visited\.has\("emoji"\)/);
  assert.match(picker, /visited\.has\("stickers"\)/);
  assert.match(picker, /visited\.has\("created"\)/);
  assert.match(picker, /<ActivityPane active=\{tab === "emoji"\}/);
  assert.doesNotMatch(picker, /display: "none"/);
  /* The old conditional renders (unmount on every switch) are gone. */
  assert.doesNotMatch(picker, /tab === "emoji" \? <EmojiPanel/);
  assert.doesNotMatch(picker, /tab === "stickers" \? <StickerPanel/);
});

test("private sync skips the recent-transcript refetch when the preview is unchanged", () => {
  const sync = read("../lib/localFirst/sync.ts");
  /* The top-8 loop gates on a sync_state marker keyed by the preview id the
     last 60-fetch landed on — no network, no re-save, no reconcile when the
     thread's newest message is already the one local storage ends at. */
  assert.match(sync, /const previewId = previews\[row\.id\]\?\.id;/);
  assert.match(sync, /const markerKey = previewId \? `recent60:\$\{row\.id\}` : null;/);
  assert.match(sync, /if \(markerKey && \(await getLocalValue<string>\(owner, markerKey, ""\)\) === previewId\)\s*continue;/);
  assert.match(sync, /if \(markerKey\) await setLocalValue\(owner, markerKey, previewId\);/);
});

test("the inbox writes its AsyncStorage mirror deferred, and coalesces local refresh bursts", () => {
  const dms = read("../screens/InboxScreen.tsx");
  assert.match(dms, /writeCacheDeferred<InboxCache>\(inboxKey, partialSnapshot\)/);
  assert.match(dms, /writeCacheDeferred<InboxCache>\(inboxKey, snapshot\)/);
  assert.doesNotMatch(dms, /void writeCache<InboxCache>/);
  /* Burst notifies (a sync saving thread-by-thread) collapse into one
     trailing re-read; the first hydrate stays immediate (lastDone starts 0). */
  assert.match(dms, /if \(lastDone && sinceDone < 120\)/);
  assert.match(dms, /trailing = setTimeout\(/);
});

test("preview fallback window scales with conversation count; inbox enumeration pages past 300", () => {
  const dms = read("../lib/dms.ts");
  assert.match(dms, /\.limit\(Math\.min\(3000, Math\.max\(600, conversationIds\.length \* 4\)\)\)/);
  assert.match(dms, /const pageThroughConversations = async /);
  assert.match(dms, /\.range\(page \* PAGE, page \* PAGE \+ PAGE - 1\)/);
  assert.match(dms, /if \(rows\.length < 300\) return \{ rows, authoritative: true \};\s*return pageThroughConversations\(\);/);
  assert.match(dms, /return pageThroughConversations\(\);\s*\}/);
});
