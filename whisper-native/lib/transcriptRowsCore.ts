/**
 * STABLE TRANSCRIPT ROWS.
 *
 * The row builder used to mint a fresh `{kind:"message", message}` object for
 * every message on every rebuild. `TranscriptRow` is memoized, but memo
 * compares props by identity — a new row object around the same message
 * defeats it, so ONE arriving message repainted every mounted bubble in the
 * visible transcript. On a long thread that is the JS-thread hitch the user
 * feels as "chat stutters when a message lands".
 *
 * This builder keeps row identity stable for as long as everything the row
 * renders is unchanged:
 *
 *   - message rows are cached in a WeakMap keyed by the message OBJECT, with
 *     a small per-message map keyed by the two derived facts that can change
 *     around an unchanged message: its position in the sender's run (a new
 *     neighbour) and its quoted-reply preview text (the quoted row arriving
 *     or being edited). When either changes, only that row is a new object.
 *   - call rows are cached the same way, keyed by the call entry object.
 *   - divider/unread rows are keyed by their label/count in a Map that is
 *     pruned to the current build, so it cannot grow without bound.
 *
 * WeakMap keys die with their message objects, so a 1,200-row window that
 * evicts old messages evicts their cached rows too — no leak, no manual
 * invalidation. The cache is per-conversation (the screen creates one per
 * conversation id), so rows never leak across threads.
 *
 * Pure and import-free so Node tests can load it directly; the screen passes
 * its day-divider and reply-preview formatters in.
 */

export type TranscriptPosition = "single" | "first" | "middle" | "last";

export type TranscriptRow<M, C> =
  | { kind: "message"; id: string; message: M; position: TranscriptPosition; replyPreview: string | null }
  | { kind: "call"; id: string; call: C }
  | { kind: "divider"; id: string; label: string }
  | { kind: "unread"; id: string; count: number };

export type TranscriptRowCache<M extends object, C extends object> = {
  messages: WeakMap<M, Map<string, TranscriptRow<M, C>>>;
  calls: WeakMap<C, TranscriptRow<M, C>>;
  markers: Map<string, TranscriptRow<M, C>>;
};

export function createTranscriptRowCache<M extends object, C extends object>(): TranscriptRowCache<M, C> {
  return { messages: new WeakMap(), calls: new WeakMap(), markers: new Map() };
}

type MessageLike = {
  id: string;
  sender_id: string;
  created_at: string;
  reply_to_id?: string | null;
};
type CallLike = { id: string; started_at: string };

function positionOf(olderSame: boolean, newerSame: boolean): TranscriptPosition {
  if (!olderSame && !newerSame) return "single";
  if (!olderSame && newerSame) return "first";
  if (olderSame && newerSame) return "middle";
  return "last";
}

export function buildTranscriptRows<M extends MessageLike, C extends CallLike>(
  cache: TranscriptRowCache<M, C>,
  messages: readonly M[],
  calls: readonly C[],
  unreadAnchor: { id: string; count: number } | null,
  dayDivider: (stamp: string) => string,
  replyPreview: (message: M) => string
): TranscriptRow<M, C>[] {
  /* Quoted-reply previews resolve against the loaded window, exactly as the
     screen did inline: a quote of a row outside the window reads as the
     honest "Earlier message", never a blank. */
  const byId = new Map<string, M>();
  for (const message of messages) byId.set(message.id, message);

  /* Messages and call-log entries are one timeline: both carry a timestamp,
     so they merge on clock order — a call sits between the messages it
     interrupted. Sorting entries (not rows) keeps the cached row objects
     themselves untouched. */
  type Entry = { at: number; stamp: string; message?: M; call?: C };
  const entries: Entry[] = [];
  for (const message of messages) {
    entries.push({ at: Date.parse(message.created_at), stamp: message.created_at, message });
  }
  for (const call of calls) {
    entries.push({ at: Date.parse(call.started_at), stamp: call.started_at, call });
  }
  entries.sort((a, b) => a.at - b.at);

  const output: TranscriptRow<M, C>[] = [];
  const liveMarkers = new Set<string>();
  let lastDay = "";

  const marker = (row: TranscriptRow<M, C>): TranscriptRow<M, C> => {
    liveMarkers.add(row.id);
    const cached = cache.markers.get(row.id);
    if (cached && cached.kind === row.kind) {
      if (cached.kind === "divider" && row.kind === "divider" && cached.label === row.label) return cached;
      if (cached.kind === "unread" && row.kind === "unread" && cached.count === row.count) return cached;
    }
    cache.markers.set(row.id, row);
    return row;
  };

  for (let index = 0; index < entries.length; index++) {
    const entry = entries[index];
    const divider = dayDivider(entry.stamp);
    if (divider && divider !== lastDay) {
      output.push(marker({ kind: "divider", id: `divider-${divider}`, label: divider }));
      lastDay = divider;
    }

    if (entry.call) {
      let row = cache.calls.get(entry.call);
      if (!row) {
        row = { kind: "call", id: `call-${entry.call.id}`, call: entry.call };
        cache.calls.set(entry.call, row);
      }
      output.push(row);
      continue;
    }

    const message = entry.message as M;
    if (unreadAnchor && message.id === unreadAnchor.id) {
      output.push(marker({ kind: "unread", id: "unread-divider", count: unreadAnchor.count }));
    }

    /* Sender-run position from chronological neighbours. A divider or call
       row on either side breaks the run: the neighbour entry must be a
       message from the same sender AND in the same day segment. The day
       check compares divider labels, which is what the old renderItem
       neighbour scan effectively saw (a divider row between them). */
    const older = entries[index - 1];
    const newer = entries[index + 1];
    const sameRun = (other: Entry | undefined, side: "older" | "newer"): boolean => {
      if (!other?.message || other.message.sender_id !== message.sender_id) return false;
      /* Same local calendar day — the divider's own rule. Comparing labels
         would group neighbours a year apart under one repeated short date. */
      const a = new Date(other.stamp);
      const b = new Date(entry.stamp);
      if (a.getFullYear() !== b.getFullYear() || a.getMonth() !== b.getMonth() || a.getDate() !== b.getDate()) return false;
      /* The unread divider sits immediately before its anchor message, so it
         breaks the run on both sides of itself. */
      if (unreadAnchor && side === "older" && message.id === unreadAnchor.id) return false;
      if (unreadAnchor && side === "newer" && other.message.id === unreadAnchor.id) return false;
      return true;
    };
    const position = positionOf(sameRun(older, "older"), sameRun(newer, "newer"));

    const preview = message.reply_to_id
      ? byId.has(message.reply_to_id)
        ? replyPreview(byId.get(message.reply_to_id) as M)
        : "Earlier message"
      : null;

    const variantKey = `${position}\n${preview ?? ""}`;
    let variants = cache.messages.get(message);
    if (!variants) {
      variants = new Map();
      cache.messages.set(message, variants);
    }
    let row = variants.get(variantKey);
    if (!row) {
      row = { kind: "message", id: message.id, message, position, replyPreview: preview };
      variants.set(variantKey, row);
    }
    output.push(row);
  }

  /* Markers are the only strongly-held cache: prune to this build so a
     thread scrolled through months of dividers holds only the live set. */
  for (const id of cache.markers.keys()) {
    if (!liveMarkers.has(id)) cache.markers.delete(id);
  }

  return output;
}
