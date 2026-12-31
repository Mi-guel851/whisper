/**
 * WHO OPENS A NEW CHAT, AND WHAT THE INBOX IS ALLOWED TO SAY ABOUT IT.
 *
 * Two rules changed together on 2026-11-18 and this file pins both, because the
 * old ones are exactly the kind of thing that gets copy-pasted back in:
 *
 *   1. THE TEN-FREE-TEXT TRIAL IS GONE. A conversation opens on its FIRST
 *      message, out of the day's new-chat allowance (Free 5, Premium 50, Gold
 *      500 — `membership_enforce_chat_access` grants the unlock before admitting
 *      the row). So the composer must not pre-lock, and no client may count
 *      sends against a trial allowance the server no longer has.
 *
 *   2. THE INBOX PRINTS NO PRICE. A row used to wear a lock glyph when its
 *      relationship offered no free tier; but a conversation costs nothing to
 *      OPEN on the day's allowance, so a price in the list would be owed by
 *      nobody. The price is stated in the thread, after the server's own
 *      refusal — never predicted.
 *
 * The files under test import react-native and supabase, which cannot load in
 * plain Node, so this reads them. The pure gate module they used to share was
 * deleted with the trial it described; asserting its absence is part of the
 * test.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";

const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
const inbox = read("../screens/InboxScreen.tsx");
const conversation = read("../app/conversation.tsx");
const coins = read("../lib/coins.ts");
const dms = read("../lib/dms.ts");

/* --------------------------------------------------------------------- *
 * The trial is gone                                                     *
 * --------------------------------------------------------------------- */

test("the thread never asks for a trial counter and never counts sends", () => {
  assert.doesNotMatch(conversation, /chat_text_trial_remaining/, "the trial RPC is retired");
  assert.doesNotMatch(conversation, /chat_text_trial_states/);
  assert.doesNotMatch(conversation, /FREE_MESSAGE_COUNT/, "no client-side trial allowance");
  assert.doesNotMatch(conversation, /sentCount/, "no send counter to compare against one");
  assert.doesNotMatch(coins, /FREE_MESSAGE_COUNT/, "the constant is gone from the coin table too");
});

test("the inbox does not read trial state either", () => {
  assert.doesNotMatch(inbox, /chat_text_trial_states/);
  assert.doesNotMatch(inbox, /trialResult/);
  /* The pure gate module only existed to price those trials. */
  assert.equal(existsSync(new URL("../lib/inboxGate.ts", import.meta.url)), false);
});

test("the inbox gates no row, because opening a chat is free on the allowance", () => {
  assert.match(
    inbox,
    /setLocked\(new Set<string>\(\)\);/,
    "the loaded inbox states an empty gate rather than computing one",
  );
  assert.match(
    inbox,
    /locked: \[\], friendIds: roster \}/,
    "the cached snapshot carries no lock decisions",
  );
  assert.doesNotMatch(inbox, /UNLOCK_CHAT_COST/, "the list does not print a price");
  assert.doesNotMatch(inbox, /Unlock for \$\{/, "and no preview is swapped for one");
  assert.doesNotMatch(inbox, /computeInboxGate/, "the deleted module is not re-imported");
});

/* --------------------------------------------------------------------- *
 * The thread says the true reason                                       *
 * --------------------------------------------------------------------- */

test("the composer stays open until the SERVER refuses the day's allowance", () => {
  assert.match(conversation, /const \[locked, setLocked\] = useState\(false\);/);
  /* The load path no longer decides "locked" from a client-side count. */
  assert.doesNotMatch(conversation, /setLocked\(\s*gate\.unlocked === true/);
  /* The gate is still asked per conversation, but it is raced with the wallet
     and block lists so the composer does not wait on three serial round-trips. */
  assert.match(conversation, /Promise\.all\(\[chatGate\(\{ conversationId, userId, otherId \}\), walletTask, blocksTask\]\)/);
});

test("a refusal names the daily allowance and the coin alternative, in that order", () => {
  assert.match(conversation, /daily_chat_limit\|monthly_chat_limit\|free_text_limit\|WH200/);
  assert.match(conversation, /Today's new chats are used\. Unlock this one for \$\{UNLOCK_CHAT_COST\} coins/);
  const banner = conversation.slice(conversation.indexOf("function LockedBanner("));
  assert.match(banner, /Today&apos;s new chats are used/);
  assert.match(banner, /Free accounts open 5 new chats a day, Premium 50 and Gold 500/);
  assert.doesNotMatch(banner, /freeUsedUp/, "the trial prop is gone from the card");
  assert.match(conversation, /cost=\{UNLOCK_CHAT_COST\}/);
  assert.match(coins, /export const UNLOCK_CHAT_COST = 40;/);
});

test("chatGate answers the unlock, not a trial balance", () => {
  assert.match(dms, /export async function chatGate\(input: \{\s*conversationId: string;\s*userId: string;\s*otherId: string;\s*\}\)/);
  assert.doesNotMatch(dms, /freeMessageCount/);
  assert.match(dms, /const canSendFree = unlocked === null \? null : true;/);
});

/* --------------------------------------------------------------------- *
 * Calls are membership                                                    *
 * --------------------------------------------------------------------- */

test("the call lock offers the membership, not a streak nobody can finish", () => {
  assert.match(conversation, /callGate\.membershipCalls === false/);
  assert.match(conversation, /Voice calls are included with Premium and Gold\./);
  assert.doesNotMatch(
    conversation,
    /accessibilityLabel="Calls need Premium\/Gold or 7 mutual chat days"/,
    "the streak promise must not survive in the accessibility label",
  );
});
