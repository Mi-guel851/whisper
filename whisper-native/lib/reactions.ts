/**
 * MESSAGE REACTIONS — one row per (message, user), one chip per emoji.
 *
 * WHAT WAS WRONG
 *
 * The transcript stored reactions as an array and rendered
 * `Object.entries({ emoji: count })`, which looks grouped but is only grouped
 * by accident: the array was appended to from events and from optimistic
 * updates without a key, and the count was derived by *replaying* whatever
 * rows happened to be in memory. Two rows for the same person (a retried
 * insert, a realtime INSERT that raced the optimistic row, a reload merged into
 * the old list) counted as two people. Two people using the same emoji counted
 * correctly only if the array had exactly one row each.
 *
 * The database is right: `message_reactions` has a composite primary key on
 * `(message_id, user_id)`, so a user has at most one active reaction per
 * message. The client state was the thing that lost the key.
 *
 * WHAT THIS MODULE IS
 *
 * Pure functions over that keyed model:
 *
 *   - `upsertReaction` / `removeReaction` are idempotent — applying the same
 *     realtime INSERT twice cannot inflate a count, because the second one
 *     replaces the row instead of appending it.
 *   - `groupMessageReactions` derives each emoji's total from the deduplicated
 *     rows, never from the number of events received.
 *   - `previewReactionToggle` is the optimistic transition the tap applies
 *     before the network, and returns the exact previous row so a refusal can
 *     restore it byte for byte.
 *
 * Ordering is by first appearance, the same order the old `Record` preserved:
 * a chip does not jump around the bubble when someone else reacts.
 */

export type ReactionRow = {
  message_id: string;
  user_id: string;
  emoji: string;
  created_at?: string | null;
};

export type ReactionChip = {
  emoji: string;
  count: number;
  /** The signed-in user is one of the `count`. */
  mine: boolean;
};

/** The database's own key. A single user can only hold one reaction per message. */
export function reactionKey(reaction: Pick<ReactionRow, "message_id" | "user_id">): string {
  return `${reaction.message_id}\u0000${reaction.user_id}`;
}

/** Normalises the emoji identifier the way the picker and the web client do. */
export function normaliseEmoji(emoji: string): string {
  return emoji.trim();
}

/**
 * THE COMPARISON KEY — why one heart can be two hearts.
 *
 * "❤️" is two code points: U+2764 HEAVY BLACK HEART followed by U+FE0F
 * VARIATION SELECTOR-16, which asks for the emoji presentation. The same
 * heart without the selector is a different STRING and renders as a black
 * text glyph. Older clients, a keyboard's own picker and some copy/paste paths
 * emit `❤`, while our picker and the web client emit `❤️`.
 *
 * Grouping on the raw string turned those into two chips that look identical
 * (`❤️ 1` beside `❤️ 1`) — exactly the "it shows my reaction twice" report.
 * The *key* drops the presentation selectors (and normalises composition), so
 * both spellings are one emoji with one count.
 *
 * ZWJ sequences are deliberately untouched: 👨‍👩‍👧 is one emoji precisely
 * because of its joiners, and stripping them would split a family into three
 * people.
 */
export function emojiKey(emoji: string): string {
  return normaliseEmoji(emoji)
    .normalize("NFC")
    .replace(/[\uFE0E\uFE0F]/g, "");
}

/** True when the string asks for the emoji presentation (has U+FE0F). */
function prefersEmojiPresentation(emoji: string): boolean {
  return emoji.includes("\uFE0F");
}

/**
 * Collapses duplicate rows. Later rows win — the server's newest value for a
 * key is the last one a realtime UPDATE delivered.
 */
export function dedupeReactions<T extends ReactionRow>(rows: readonly T[]): T[] {
  const byKey = new Map<string, T>();
  for (const row of rows) {
    if (!row?.message_id || !row?.user_id || !row?.emoji) continue;
    byKey.set(reactionKey(row), { ...row, emoji: normaliseEmoji(row.emoji) });
  }
  return [...byKey.values()];
}

/**
 * Applies one INSERT/UPDATE. Idempotent by construction: the key is the
 * message+user pair, so a duplicate realtime event replaces the row.
 */
export function upsertReaction<T extends ReactionRow>(rows: readonly T[], incoming: T): T[] {
  if (!incoming?.message_id || !incoming?.user_id || !incoming?.emoji) return [...rows];
  const key = reactionKey(incoming);
  const normalised = { ...incoming, emoji: normaliseEmoji(incoming.emoji) };
  const index = rows.findIndex((row) => reactionKey(row) === key);
  if (index < 0) return [...rows, normalised];
  const next = [...rows];
  next[index] = normalised;
  return next;
}

/** Applies one DELETE. Removing a key that is not present is a no-op. */
export function removeReaction<T extends ReactionRow>(
  rows: readonly T[],
  removal: Pick<ReactionRow, "message_id" | "user_id">
): T[] {
  if (!removal?.message_id || !removal?.user_id) return [...rows];
  const key = reactionKey(removal);
  return rows.filter((row) => reactionKey(row) !== key);
}

/**
 * The authoritative refresh.
 *
 * `serverRows` replaces every row for the messages it covers. Rows for other
 * messages (a page that was not refetched) survive. `pendingKeys` are optimistic
 * rows whose write has not settled yet: they survive a refresh that predates
 * their commit, then reconcile when the realtime row or the response arrives.
 */
export function mergeAuthoritativeReactions<T extends ReactionRow>(
  serverRows: readonly T[],
  localRows: readonly T[],
  options: { messageIds: readonly string[]; pendingKeys?: ReadonlySet<string> }
): T[] {
  const covered = new Set(options.messageIds);
  const pending = options.pendingKeys ?? new Set<string>();
  const keptLocal = localRows.filter(
    (row) => !covered.has(row.message_id) || pending.has(reactionKey(row))
  );
  return dedupeReactions([...serverRows, ...keptLocal]);
}

/**
 * The chips for one message, in first-appearance order.
 *
 * The total is `count` of deduplicated rows, so two users with ❤️ render one
 * `❤️ 2`, and the same user's duplicate event cannot become `3`.
 */
export function groupMessageReactions(
  rows: readonly ReactionRow[],
  messageId: string,
  viewerId?: string | null
): ReactionChip[] {
  const order: string[] = [];
  const chips = new Map<string, { emoji: string; count: number; mine: boolean }>();

  for (const row of dedupeReactions(rows)) {
    if (row.message_id !== messageId) continue;
    const emoji = normaliseEmoji(row.emoji);
    if (!emoji) continue;
    const key = emojiKey(emoji);
    if (!key) continue;

    const current = chips.get(key);
    if (current) {
      current.count += 1;
      if (viewerId && row.user_id === viewerId) current.mine = true;
      /* Show the emoji-presentation spelling when any row used it, so a chip
         built from a bare `❤` still renders as a red heart. */
      if (!prefersEmojiPresentation(current.emoji) && prefersEmojiPresentation(emoji)) {
        current.emoji = emoji;
      }
    } else {
      chips.set(key, { emoji, count: 1, mine: Boolean(viewerId && row.user_id === viewerId) });
      order.push(key);
    }
  }

  return order.map((key) => {
    const chip = chips.get(key) as { emoji: string; count: number; mine: boolean };
    return { emoji: chip.emoji, count: chip.count, mine: chip.mine };
  });
}

/** Groups every message in one pass — what the transcript render reads.
 *
 *  `previous` is the last grouping, when the caller has one: a message whose
 *  chips are unchanged reuses its previous array (and chip objects), so the
 *  memoized transcript row for that message compares equal and does not
 *  repaint. Without it, one person reacting rebuilt every reacted bubble's
 *  chip array and repainted all of them. */
export function groupReactionsByMessage(
  rows: readonly ReactionRow[],
  viewerId?: string | null,
  previous?: ReadonlyMap<string, ReactionChip[]>
): Map<string, ReactionChip[]> {
  /* ONE PASS, NOT ONE PASS PER MESSAGE.
     This used to call `groupMessageReactions(rows, id)` for every message id
     — which re-deduped the entire reaction list each time. A thread with 2,000
     messages and 300 reactions therefore did 2,000 × 300 scans plus 2,000
     allocations of a fresh dedupe Map, on every tap and every realtime event.
     The output is identical; the cost is now linear in the rows. */
  const grouped = new Map<string, ReactionChip[]>();
  /* Every message that has a row is present, even when the row is malformed —
     the per-message version produced an empty array for those. */
  for (const row of rows) {
    if (row?.message_id && !grouped.has(row.message_id)) {
      const before = previous?.get(row.message_id);
      grouped.set(row.message_id, before && before.length === 0 ? before : []);
    }
  }

  const byKey = new Map<string, ReactionRow>();
  for (const row of rows) {
    if (!row?.message_id || !row?.user_id || !row?.emoji) continue;
    byKey.set(reactionKey(row), row); // last value wins, first position stays
  }

  const perMessage = new Map<string, { order: string[]; chips: Map<string, { emoji: string; count: number; mine: boolean }> }>();
  for (const row of byKey.values()) {
    const emoji = normaliseEmoji(row.emoji);
    if (!emoji) continue;
    const key = emojiKey(emoji);
    if (!key) continue;

    let bucket = perMessage.get(row.message_id);
    if (!bucket) {
      bucket = { order: [], chips: new Map() };
      perMessage.set(row.message_id, bucket);
    }
    const chip = bucket.chips.get(key);
    if (chip) {
      chip.count += 1;
      if (viewerId && row.user_id === viewerId) chip.mine = true;
      if (!prefersEmojiPresentation(chip.emoji) && prefersEmojiPresentation(emoji)) chip.emoji = emoji;
    } else {
      bucket.chips.set(key, { emoji, count: 1, mine: Boolean(viewerId && row.user_id === viewerId) });
      bucket.order.push(key);
    }
  }

  for (const [messageId, bucket] of perMessage) {
    const chips = bucket.order.map((key) => {
      const chip = bucket.chips.get(key) as { emoji: string; count: number; mine: boolean };
      return { emoji: chip.emoji, count: chip.count, mine: chip.mine };
    });
    const before = previous?.get(messageId);
    const unchanged =
      before !== undefined &&
      before.length === chips.length &&
      before.every((chip, index) =>
        chip.emoji === chips[index].emoji && chip.count === chips[index].count && chip.mine === chips[index].mine
      );
    grouped.set(messageId, unchanged ? before : chips);
  }
  return grouped;
}

/** The signed-in user's own reaction on one message, if any. */
export function myReactionEmoji(
  rows: readonly ReactionRow[],
  messageId: string,
  viewerId?: string | null
): string | null {
  if (!viewerId) return null;
  const row = rows.find((entry) => entry.message_id === messageId && entry.user_id === viewerId);
  return row?.emoji ?? null;
}

export type ReactionTogglePreview<T extends ReactionRow> = {
  rows: T[];
  /** The row that was there before the tap — what a failed write restores. */
  previous: T | null;
  /** The tap removed the user's existing identical reaction. */
  removed: boolean;
};

/**
 * The optimistic transition for one tap.
 *
 * A user has one reaction per message, so reacting with a different emoji
 * replaces the old one (the product's existing rule, and the database's
 * `(message_id, user_id)` key). Reacting with the same emoji removes it.
 */
export function previewReactionToggle<T extends ReactionRow>(
  rows: readonly T[],
  messageId: string,
  userId: string,
  emoji: string
): ReactionTogglePreview<T> {
  const normalised = normaliseEmoji(emoji);
  const previous = rows.find((row) => row.message_id === messageId && row.user_id === userId) ?? null;
  const removed = previous?.emoji === normalised;
  const withoutMine = rows.filter((row) => !(row.message_id === messageId && row.user_id === userId));

  if (removed) return { rows: withoutMine, previous, removed: true };

  const next = {
    message_id: messageId,
    user_id: userId,
    emoji: normalised,
    created_at: new Date().toISOString(),
  } as T;

  return { rows: [...withoutMine, next], previous, removed: false };
}

/**
 * Re-applies the row a failed write displaced. Used by the rollback path so a
 * refusal does not silently turn "❤️" into "no reaction" or lose the previous
 * emoji the user had chosen.
 */
export function restoreReaction<T extends ReactionRow>(rows: readonly T[], previous: T | null): T[] {
  const withoutMine = previous
    ? rows.filter((row) => !(row.message_id === previous.message_id && row.user_id === previous.user_id))
    : [...rows];
  return previous ? [...withoutMine, previous] : withoutMine;
}

/**
 * WHATSAPP-STYLE COMPACTION.
 *
 * One chip per emoji is right for a single reaction and wrong for a busy one: a
 * message with six different reactions used to grow six pills across the width
 * of the bubble, over the wallpaper, until it collided with the timestamp. The
 * chat surface is narrow and the chips sit *on* the bubble's edge, so the row
 * has a hard budget rather than a scroll.
 *
 * This keeps at most `maxVisible` distinct emoji and folds the rest into one
 * "+N" count (N = the number of people behind the hidden emoji, not the number
 * of hidden emoji — the pill is a person count, like WhatsApp's).
 *
 * If the signed-in user's reaction would fall outside the budget it is moved
 * into view, replacing the last visible chip. Without that, someone who reacted
 * with the sixth emoji would see no acknowledgement of their own tap — the one
 * chip that must never be hidden.
 */
export type ReactionSummary = {
  /** The chips to draw, at most `maxVisible`, in first-appearance order. */
  visible: ReactionChip[];
  /** The chips folded into the "+N" pill. */
  hidden: ReactionChip[];
  /** People counted by the hidden chips — the number the pill shows. */
  hiddenCount: number;
  /** Everyone who reacted, all emoji included. */
  total: number;
};

export function summarizeReactionChips(
  chips: readonly ReactionChip[],
  maxVisible = 3
): ReactionSummary {
  const limit = Math.max(1, Math.floor(maxVisible));
  const all = chips.filter((chip) => chip && chip.emoji && chip.count > 0);
  const total = all.reduce((sum, chip) => sum + chip.count, 0);

  if (all.length <= limit) {
    return { visible: [...all], hidden: [], hiddenCount: 0, total };
  }

  const visible = all.slice(0, limit);
  const hidden = all.slice(limit);

  const hiddenMine = hidden.findIndex((chip) => chip.mine);
  if (hiddenMine >= 0) {
    const promoted = hidden[hiddenMine];
    const displaced = visible[visible.length - 1];
    visible[visible.length - 1] = promoted;
    hidden.splice(hiddenMine, 1);
    hidden.push(displaced);
  }

  return {
    visible,
    hidden,
    hiddenCount: hidden.reduce((sum, chip) => sum + chip.count, 0),
    total,
  };
}
