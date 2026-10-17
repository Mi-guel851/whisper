/**
 * WHO ACTUALLY NEEDS COINS, IN THE INBOX.
 *
 * THE BUG THIS FILE EXISTS TO KILL
 *
 * The inbox used to decide a row was "locked" from two facts: the conversation
 * was not in this user's `chat_unlocks` rows, and the other participant was not
 * in this user's `friends` rows. Anything else got `Unlock for 40 coins` printed
 * over its message preview. That rule was written before the free tier existed
 * and is now wrong three ways:
 *
 *   • 202609170001 + 202609190005: the first 100 messages a user SENDS in a
 *     conversation are free. A thread can be perfectly writable, in daily use,
 *     never paid for — and the row still said "Unlock for 40 coins".
 *   • The free tier's relationship arm includes the SENDER of a still-pending
 *     friend request (`can_send_free_message`). That is how every new
 *     conversation starts, so the newest and most active rows were the ones
 *     wearing a paywall they did not need.
 *   • Reading was never gated at all. The thread shows its messages and locks
 *     only the composer (`shouldShowUnlockGate` on the web, `LockedBanner`
 *     natively), so replacing the PRIVATE PREVIEW the user can already read in
 *     the thread with a price was hiding content behind a paywall that does not
 *     exist.
 *
 * It also missed the opposite direction — the row kept claiming a price after
 * the unlock had been bought, when the bulk `chat_unlocks` read was stale or had
 * failed — and it offered to sell a send in conversations where coins buy
 * nothing at all (a block).
 *
 * THE RULE, MATCHED TO THE DB
 *
 * Coins are the only way to send when NONE of these is true:
 *
 *   • the conversation was bought — the server row, or this device's own
 *     cache of it, which `unlockChat` primes the moment the coins are spent;
 *   • the other participant is a friend (100 free messages each, then coins);
 *   • I am the sender of a still-pending friend request (the same 100 free);
 *   • either side has blocked the other — no coins buy that, so no price is
 *     shown.
 *
 * Pure on purpose: the inbox's own data is several async reads, and this is the
 * one part of that decision worth a unit test. An unknown NEVER gates — the
 * database is the enforcer, and a client that is not sure must not invent a
 * paywall (the same rule `chatGate` follows in the thread).
 */

export type InboxGateRow = {
  /** The conversation's id. */
  id: string;
  /** The other participant, or null when the row could not be read. */
  other: string | null;
};

export type InboxGateInput = {
  rows: readonly InboxGateRow[];
  /** `chat_unlocks` rows for this user, as conversation ids. */
  unlockedIds: Iterable<string>;
  /** Conversations this DEVICE knows were bought (the per-conversation cache). */
  locallyUnlockedIds: Iterable<string>;
  /** Accepted friendships, as the other participant's id. */
  friendIds: Iterable<string>;
  /** People I have a still-pending friend request out to. */
  pendingOutgoingIds: Iterable<string>;
  /** People I have blocked, or who have blocked me. */
  blockedIds: Iterable<string>;
};

/** The conversation ids whose next send needs coins. */
export function computeInboxGate(input: InboxGateInput): Set<string> {
  const unlocked = new Set(input.unlockedIds);
  const locallyUnlocked = new Set(input.locallyUnlockedIds);
  const friends = new Set(input.friendIds);
  const pending = new Set(input.pendingOutgoingIds);
  const blocked = new Set(input.blockedIds);

  const gated = new Set<string>();
  for (const row of input.rows) {
    const other = row.other;
    /* A row whose other participant could not be read is not a paywall. */
    if (!other) continue;
    if (unlocked.has(row.id) || locallyUnlocked.has(row.id)) continue;
    if (friends.has(other) || pending.has(other)) continue;
    /* A block is not something coins fix, and neither is a ban. */
    if (blocked.has(other)) continue;
    gated.add(row.id);
  }
  return gated;
}

/**
 * What the row's lock glyph is allowed to say.
 *
 * It is a glyph and a hint, never a price replacing the message: the preview is
 * content the thread itself shows for free, and the price belongs where the
 * send is actually refused.
 */
export function lockedRowHint(name: string): string {
  return `${name}: sending here costs coins. Open the chat to unlock.`;
}
