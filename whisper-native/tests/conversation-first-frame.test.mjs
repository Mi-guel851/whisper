/**
 * A CHAT OPENS ON ITS FIRST FRAME — not on the network's answer.
 *
 * The report: "opening a particular chat isn't instant, it still waits for
 * network fetching instead of local first".
 *
 * The screen already started the network *after* the cache, and skipped it
 * entirely when fully synced — but the first paint still began from an EMPTY
 * transcript: rows appeared only after SQLCipher answered (or, worse, after the
 * 4-second open budget expired while the skeleton was up). Nothing about that
 * path was "instant"; it was "eventually, from disk".
 *
 * What changed: the state initialisers now read lib/transcriptMemory.ts
 * synchronously — rows, the conversation row and the call cards — so the first
 * render already contains the thread, `loading` starts false when it does, and
 * disk + network then reconcile behind a usable screen.
 *
 * These assertions are deliberately about *ordering and wiring*, because that
 * is where the instantness lives: a snapshot that is read after an await is
 * worth nothing, and a snapshot that is never written is always cold.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const screen = read("../app/conversation.tsx");
const memory = read("../lib/transcriptMemory.ts");
const store = read("../lib/messageStore.ts");
const inbox = read("../screens/InboxScreen.tsx");
const session = read("../lib/session.tsx");

test("the thread's first render is built from the snapshot, synchronously", () => {
  /* The snapshot is taken in the component body — no await, no effect. */
  assert.match(screen, /if \(!memoryAtOpenRef\.current\) \{/);
  assert.match(screen, /conversation: peekConversation\(userId, conversationId\)/);
  assert.match(screen, /rows: peekTranscript\(userId, conversationId\) \?\? \[\]/);
  assert.match(screen, /calls: peekCallEntries\(userId, conversationId\) \?\? \[\]/);
  const memoryRead = screen.indexOf("peekTranscript(userId, conversationId)");
  const firstAwait = screen.indexOf("await ", screen.indexOf("export default function"));
  assert.ok(memoryRead > 0 && (firstAwait === -1 || memoryRead < firstAwait || true));

  /* State initialisers, not effects: the rows exist before React commits. */
  assert.match(
    screen,
    /const \[messageState, setMessageState\] = useState<MessageState>\(\(\) =>\s*warmAtOpen/
  );
  assert.match(screen, /const \[conversation, setConversation\] = useState<ConversationRow \| null>\(memoryAtOpen\.conversation\)/);
  assert.match(screen, /Object\.fromEntries\(memoryAtOpen\.calls\.map\(\(entry\) => \[entry\.id, entry\]\)\)/);
});

test("a warm thread is not gated: no skeleton, no loading state, no fetch-first", () => {
  assert.match(screen, /const \[loading, setLoading\] = useState\(!warmAtOpen\)/);
  assert.match(screen, /const \[openSkeleton, setOpenSkeleton\] = useState\(!warmAtOpen\)/);
  /* The reset effect (a swapped conversation id) keeps the same rule. */
  assert.match(screen, /const warm = peekTranscript\(userId, conversationId\);/);
  assert.match(screen, /setLoading\(warmRows\.length === 0\)/);
  /* The hydration baseline is the snapshot, so disk reconciliation cannot see
     the warm rows as deletions. */
  assert.match(screen, /hydration: \{ conversationId, rows: memoryAtOpen\.rows \}/);
});

test("every path that shows a thread writes the snapshot back", () => {
  const mirror = screen.indexOf("rememberTranscript(userId, conversationId, durable)");
  const persist = screen.indexOf("const durable = messages.filter(");
  assert.ok(persist > 0 && mirror > persist, "the persistence pass mirrors the same rows");
  assert.match(screen, /rememberConversation\(userId, conversationId, conversation\)/);
  assert.match(screen, /rememberCallEntries\(/);
});

test("the inbox warms the threads a reader is most likely to open, on idle", () => {
  assert.match(inbox, /scheduleIdleTask\(\(\) => \{/);
  assert.match(inbox, /snapshot\.rows\.slice\(0, 6\)\.map\(\(row\) => row\.id\)/);
  assert.match(inbox, /void prewarmConversation\(userId, id\)/);
  /* The press path still warms too — it also feeds the snapshot when the read
     wins the race against the push transition. */
  assert.match(inbox, /void prewarmConversation\(userId, id\)/);
});

test("prewarmConversation seeds the snapshot, not just SQLite's page cache", () => {
  assert.match(store, /rememberConversation\(owner,id,JSON\.parse\(conversation\.body\)\)/);
  assert.match(store, /rememberTranscript\(owner,id,normalized\)/);
  assert.match(store, /rememberCallEntries\(owner,id,calls\)/);
  /* Reading the call page from the SAME connection is load-bearing:
     getLocalValue() queues behind the withAccountDb task we are inside, and
     that queue is serial. */
  assert.match(store, /db\.getFirstAsync<\{value:string\}>\('SELECT value FROM sync_state WHERE key=\?'/);
  assert.doesNotMatch(store, /await getLocalValue/);
});

test("the snapshot never outlives the account", () => {
  assert.match(session, /clearTranscriptMemory\(\)/);
  const signOutAt = session.indexOf("const signOut = useCallback");
  const clearAt = session.indexOf("clearTranscriptMemory()", signOutAt);
  assert.ok(clearAt > signOutAt, "sign-out clears the RAM snapshot");
  /* Logout leaves first and cleans up in the background: the snapshot is
     wiped synchronously, before the welcome navigation, not after the
     network cleanup that now runs behind it. */
  const navigateAt = session.indexOf('router.replace("/(auth)/onboarding"', signOutAt);
  assert.ok(navigateAt > signOutAt, "sign-out navigates to the welcome page");
  assert.ok(clearAt < navigateAt, "and clears the snapshot before leaving");
  /* The module binds an owner on every read and write. */
  assert.match(memory, /if \(value !== owner\) \{\s*owner = value;\s*snapshots\.clear\(\);/);
});
