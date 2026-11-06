/** Inbox send gating. A server trial snapshot takes precedence over legacy
 * relationship hints. Paid/local unlocks win, and unknown trial state does not
 * invent a paywall. The thread/database enforce the actual send permission. */

export type InboxGateRow = {
  /** The conversation's id. */
  id: string;
  /** The other participant, or null when the row could not be read. */
  other: string | null;
};

export type InboxGateInput = {
  rows: readonly InboxGateRow[];
  /** Present only when the current server trial policy has been queried. */
  textTrialRemaining?: Readonly<Record<string, number>>;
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
    if (input.textTrialRemaining) {
      if (!blocked.has(other) && input.textTrialRemaining[row.id] === 0) gated.add(row.id);
      continue;
    }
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
