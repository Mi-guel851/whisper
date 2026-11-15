/**
 * WHICH INBOX ROWS MAY CLAIM TO COST COINS — AND WHAT THEY MAY SAY.
 *
 * The complaint: rows for conversations the user is happily using were printing
 * "Unlock for 40 coins" over the message preview. The older rule behind that —
 * "not in `chat_unlocks` and not a friend, therefore paywalled" — predates the
 * free tier (202609170001 + 202609190005), which makes the first 100 messages a
 * user sends in a conversation free and names the SENDER of a still-pending
 * friend request among the people who may use them. Reading was never gated at
 * all, in either client: only the composer locks.
 *
 * The gate itself is RUN, because it is now a pure function over the inbox's own
 * data (`lib/inboxGate.ts`). The wiring and the row are read: those files import
 * react-native and supabase, which cannot load in plain Node.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { computeInboxGate, lockedRowHint } from "../lib/inboxGate.ts";

const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
const inbox = read("../app/(tabs)/dms.tsx");
const gate = read("../lib/inboxGate.ts");
const dms = read("../lib/dms.ts");

const STRANGER = "them-1111";
const FRIEND = "them-2222";
const ASKED = "them-3333";
const BLOCKED = "them-4444";

const rows = [
  { id: "conv-paid", other: STRANGER },
  { id: "conv-friend", other: FRIEND },
  { id: "conv-asked", other: ASKED },
  { id: "conv-blocked", other: BLOCKED },
  { id: "conv-stranger", other: STRANGER },
  { id: "conv-unreadable", other: null },
];

const base = {
  rows,
  unlockedIds: ["conv-paid"],
  locallyUnlockedIds: [],
  friendIds: [FRIEND],
  pendingOutgoingIds: [ASKED],
  blockedIds: [BLOCKED],
};

/* --------------------------------------------------------------------- *
 * The rule                                                              *
 * --------------------------------------------------------------------- */

test("a bought conversation is not gated, however the purchase is known", () => {
  /* The server's row… */
  assert.equal(computeInboxGate(base).has("conv-paid"), false);
  /* …and the device's own memory of it, which is what `unlockChat` writes the
     instant the coins are spent. That is the row the user just came back from. */
  const withoutServerRow = computeInboxGate({ ...base, unlockedIds: [], locallyUnlockedIds: ["conv-paid"] });
  assert.equal(withoutServerRow.has("conv-paid"), false, "a cached purchase must not be re-priced");
});

test("the free tier is not a paywall: friends and my own pending requests", () => {
  const gated = computeInboxGate(base);
  assert.equal(gated.has("conv-friend"), false, "friends send their first 100 messages free");
  assert.equal(gated.has("conv-asked"), false, "so does the sender of a still-pending request");
  /* Which is how every conversation here started: the row that whispers somebody
     new must not wear a price before a single message has been sent. */
  assert.equal(computeInboxGate({ ...base, friendIds: [], unlockedIds: [] }).has("conv-asked"), false);
});

test("coins are claimed only where coins are what is owed", () => {
  const gated = computeInboxGate(base);
  assert.deepEqual([...gated], ["conv-stranger"], "a stranger thread with no request and no unlock is the only hit");
  /* A block is not something coins fix: that row must never be sold a send. */
  assert.equal(gated.has("conv-blocked"), false);
  /* A row whose other participant could not be read is not a paywall either. */
  assert.equal(gated.has("conv-unreadable"), false);
  assert.ok(gate.includes("if (!other) continue;"));
  assert.ok(gate.includes("if (blocked.has(other)) continue;"));
});

test("an empty inbox, and an inbox where everything answers yes, gate nothing", () => {
  assert.equal(computeInboxGate({ ...base, rows: [] }).size, 0);
  const everything = computeInboxGate({
    rows,
    unlockedIds: rows.map((row) => row.id),
    locallyUnlockedIds: [],
    friendIds: [STRANGER, FRIEND, ASKED, BLOCKED],
    pendingOutgoingIds: [],
    blockedIds: [],
  });
  assert.equal(everything.size, 0);
});

test("the hint names the chat, and never quotes a price", () => {
  /* The list is a list. The number belongs where the send is refused — the
     thread's own banner reads the constant at the moment it draws — so a stale
     or discounted price can never be printed by a row. */
  const hint = lockedRowHint("Mystery");
  assert.ok(hint.startsWith("Mystery:"), "the hint names the conversation it is on");
  assert.doesNotMatch(hint, /\d/, "no price in the row's hint");
  /* Not even as a constant: the module that decides WHO is gated has no
     business knowing WHAT it costs, and the doc comment's quotation of the old
     string is prose, not a value. */
  assert.doesNotMatch(gate, /UNLOCK_CHAT_COST/, "the gate module owns no price");
  assert.doesNotMatch(gate, /import .*coins/, "and does not import one");
});

/* --------------------------------------------------------------------- *
 * The wiring                                                            *
 * --------------------------------------------------------------------- */

test("the inbox reads the pending requests the free tier turns on", () => {
  assert.match(inbox, /supabase\.from\("friend_requests"\)\.select\("receiver_id"\)\.eq\("sender_id", userId\)\.eq\("status", "pending"\)/);
  /* The per-conversation text-trial read joined the same batch: the free tier
     is a server-owned allowance per chat, not a client-side count. */
  assert.match(inbox, /const \[previewMap, unreadMap, blocked, unlockResult, friendshipResult, pendingResult, trialResult\] = await Promise\.all\(\[/);
  assert.match(inbox, /pendingOutgoingIds: \(pendingResult\.data \?\? \[\]\)\.map\(\(row\) => \(row as any\)\.receiver_id as string\)/);
  assert.match(inbox, /blockedIds: blocked,/);
});

test("the gate is the pure function, and never re-derived by hand", () => {
  assert.match(inbox, /const gated =\s*unlockError \|\| trialResult\.error\s*\?\s*new Set<string>\(\)\s*: computeInboxGate\(\{/);
  /* The old two-fact rule — the thing that printed the price — cannot come back
     as an inline loop. */
  assert.doesNotMatch(inbox, /if \(!other \|\| unlockedIds\.has\(conversation\.id\) \|\| friendSet\.has\(other\)\) continue;/);
  /* A failed metadata read invents no paywall at all: an unknown gate prints no
     price (the thread still quotes the real cost when the send is refused). */
  assert.match(inbox, /unlockError \|\| trialResult\.error/);
  assert.doesNotMatch(inbox, /\?\s*new Set\(inboxSnapshotRef\.current\.locked\)/);
});

test("a purchase the device knows about outranks a stale or failed bulk read", () => {
  assert.match(dms, /export async function readCachedUnlock\(userId: string, conversationId: string\): Promise<boolean> \{/);
  assert.match(dms, /const entry = await readCache<boolean>\(unlockCacheKey\(userId, conversationId\)\);/);
  assert.match(dms, /return entry\?\.data === true;/);
  assert.match(inbox, /const bought = await Promise\.all\(\s*\[\.\.\.gated\]\.map\(async \(id\) => \(\(await readCachedUnlock\(userId, id\)\) \? id : null\)\)\s*\);/);
  assert.match(inbox, /for \(const id of bought\) if \(id\) gated\.delete\(id\);/);
  /* Only the rows that would otherwise be gated are consulted: no per-row read
     across the whole inbox, and no network. */
  assert.match(inbox, /if \(gated\.size\) \{/);
});

test("the cached gate is not restored, because a decision can go stale", () => {
  const hydrate = inbox.slice(inbox.indexOf("useCacheHydrate<InboxCache>"), inbox.indexOf("const load = useCallback"));
  assert.match(hydrate, /locked: \[\],/);
  assert.doesNotMatch(hydrate, /setLocked\(new Set\(saved\.locked\)\)/, "the old gate must not be painted back");
  assert.match(hydrate, /THE CACHED GATE IS DELIBERATELY NOT RESTORED/);
  /* Rows, previews and counts still hydrate: only the decision is dropped. */
  assert.match(hydrate, /if \(saved\.rows\?\.length\) setRows\(saved\.rows\);/);
  assert.match(hydrate, /setPreviews\(saved\.previews \?\? \{\}\);/);
  assert.match(hydrate, /setUnread\(saved\.unread \?\? \{\}\);/);
});

test("the row shows the message, and marks the coin gate with a glyph", () => {
  /* The price is gone from the preview. `body` is what the thread itself shows
     for free, so the list may not hide it behind a number. */
  assert.doesNotMatch(inbox, /Unlock for \$\{UNLOCK_CHAT_COST\}/, "no price over the preview");
  assert.doesNotMatch(inbox, /locked \? `Unlock/, "and no ternary that swaps the preview for one");
  assert.doesNotMatch(inbox, /rowPreviewLocked/, "readable text is not styled as a warning");
  assert.doesNotMatch(inbox, /UNLOCK_CHAT_COST/, "the inbox does not print the price at all");

  /* What is left: the glyph, the private preview, and a hint that names both. */
  assert.match(inbox, /<Ionicons name="lock-closed-outline" size=\{15\} color=\{LOCK_PURPLE\} \/>/);
  assert.match(inbox, /accessibilityLabel=\{locked \? `\$\{body\}\. \$\{lockedRowHint\(name\)\}` : undefined\}/);
  assert.match(inbox, /\{body\}\s*\n\s*<\/Text>/);
});

test("the thread still owns the price the inbox refuses to print", () => {
  /* Guarding the other direction: the banner that refuses the send must keep
     quoting the same constant the database charges. */
  const conversation = read("../app/conversation.tsx");
  assert.match(conversation, /cost=\{UNLOCK_CHAT_COST\}/);
  const coins = read("../lib/coins.ts");
  assert.match(coins, /export const UNLOCK_CHAT_COST = 40;/);
  /* Ten free text sends per sender in a locked chat, then 40 coins; the server
     owns the durable counter, so these constants only mirror what it charges. */
  assert.match(coins, /export const FREE_MESSAGE_COUNT = 10;/);
  /* The allowance is a per-conversation server read (`chat_text_trial_*`), not a
     membership summary recomputed on the device: the durable counter is what
     refuses the eleventh send, and the composer quotes the same cost. */
  assert.match(conversation, /supabase\.rpc\("chat_text_trial_remaining", \{ p_conversation_id: conversationId \}\)/);
  assert.match(conversation, /FREE_MESSAGE_COUNT - sentCountResult\.data/);
  const inbox = read("../app/(tabs)/dms.tsx");
  assert.match(inbox, /supabase\.rpc\("chat_text_trial_states", \{ p_conversation_ids: ids \}\)/);
});

