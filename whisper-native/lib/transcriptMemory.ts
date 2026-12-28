/**
 * THE RAM SNAPSHOT OF A CONVERSATION — why a chat can open with no wait at all.
 *
 * WHAT WAS SLOW
 *
 * Opening a thread used to start from nothing: the screen mounted with an empty
 * transcript, then asked SQLCipher for the newest page, then (if the database
 * was still opening) the legacy JSON cache, then reconciled against the server.
 * Every one of those reads is fast *once warm* — but the first paint still
 * waited for the first one, and when the network was slow the skeleton sat
 * there until the 4-second open budget expired. That is the "it still waits for
 * the network" feeling: the thread was fetching to decide what to draw.
 *
 * WHAT THIS IS
 *
 * The last transcript a screen painted, kept in JS memory, scoped to the signed
 * in account, capped and evicted least-recently-used. It is written every time
 * a thread paints (and by the inbox's idle prefetch, which warms the newest
 * conversations before anyone taps them), and read *synchronously* by the chat
 * screen's first render. So a re-open paints real messages on the first frame
 * — the network and the disk then reconcile behind a usable thread instead of
 * in front of an empty one.
 *
 * WHAT IT IS NOT
 *
 * It is not a cache of record and must never be treated as one:
 *
 *   - it is per-process, so it dies with the app (the SQLite database is the
 *     durable offline copy — see lib/localFirst/*);
 *   - it is never written to disk and never read from disk;
 *   - it is cleared the instant the account changes, because a snapshot of
 *     someone else's thread on the next account's screen would be a privacy
 *     bug, not a performance one;
 *   - a screen still awaits hydration and the server and replaces these rows
 *     with whatever those say (including deletions), so a stale snapshot costs
 *     a repaint, never a wrong history.
 */
import type { CallEntryInfo } from "@/lib/calls/callFormat";
import type { ConversationRow, DirectMessage } from "@/lib/types";

/** Conversations kept warm at once. More than this is memory without a user. */
export const TRANSCRIPT_MEMORY_CONVERSATIONS = 8;
/** Newest rows kept per conversation — the window a screen opens with. */
export const TRANSCRIPT_MEMORY_ROWS = 160;
/** Call-log rows kept per conversation (the screen's own page size is 200). */
export const CALL_MEMORY_ENTRIES = 200;

type Snapshot = {
  conversation: ConversationRow | null;
  rows: DirectMessage[];
  calls: CallEntryInfo[];
};

let owner: string | null = null;
const snapshots = new Map<string, Snapshot>();

/** Owner switches and sign-outs invalidate every snapshot: never leak a thread
 *  across accounts, and never let a signed-out screen show the last account's
 *  messages. */
function bind(next: string | null | undefined): string | null {
  const value = next ?? null;
  if (value !== owner) {
    owner = value;
    snapshots.clear();
  }
  return value;
}

function read(ownerId: string | null | undefined, conversationId: string): Snapshot | null {
  const bound = bind(ownerId);
  if (!bound || !conversationId) return null;
  const snapshot = snapshots.get(conversationId);
  if (!snapshot) return null;
  /* Least-recently-used ordering: re-inserting moves it to the back of the Map. */
  snapshots.delete(conversationId);
  snapshots.set(conversationId, snapshot);
  return snapshot;
}

function touch(ownerId: string | null | undefined, conversationId: string, patch: Partial<Snapshot>) {
  const bound = bind(ownerId);
  if (!bound || !conversationId) return;
  const current = snapshots.get(conversationId) ?? { conversation: null, rows: [], calls: [] };
  snapshots.delete(conversationId);
  snapshots.set(conversationId, { ...current, ...patch });
  while (snapshots.size > TRANSCRIPT_MEMORY_CONVERSATIONS) {
    const oldest = snapshots.keys().next().value;
    if (oldest === undefined) break;
    snapshots.delete(oldest);
  }
}

/** The rows a thread can paint right now, or null when nothing is warm. */
export function peekTranscript(ownerId: string | null | undefined, conversationId: string): DirectMessage[] | null {
  const snapshot = read(ownerId, conversationId);
  return snapshot && snapshot.rows.length ? snapshot.rows : null;
}

/** The conversation row (participants, last activity) for an instant header. */
export function peekConversation(ownerId: string | null | undefined, conversationId: string): ConversationRow | null {
  return read(ownerId, conversationId)?.conversation ?? null;
}

/** The call cards that belong between those messages. */
export function peekCallEntries(ownerId: string | null | undefined, conversationId: string): CallEntryInfo[] | null {
  const snapshot = read(ownerId, conversationId);
  return snapshot && snapshot.calls.length ? snapshot.calls : null;
}

/** Called by every screen that has just painted a transcript page. */
export function rememberTranscript(
  ownerId: string | null | undefined,
  conversationId: string,
  rows: readonly DirectMessage[]
) {
  if (!conversationId || !rows.length) return;
  touch(ownerId, conversationId, { rows: rows.slice(-TRANSCRIPT_MEMORY_ROWS) });
}

export function rememberConversation(
  ownerId: string | null | undefined,
  conversationId: string,
  conversation: ConversationRow | null
) {
  if (!conversationId || !conversation) return;
  touch(ownerId, conversationId, { conversation });
}

export function rememberCallEntries(
  ownerId: string | null | undefined,
  conversationId: string,
  entries: readonly CallEntryInfo[]
) {
  if (!conversationId) return;
  touch(ownerId, conversationId, { calls: entries.slice(0, CALL_MEMORY_ENTRIES) });
}

/**
 * Drop one conversation — used when a purge, a block or an account-level clear
 * proves the snapshot must not be shown again.
 */
export function forgetConversation(ownerId: string | null | undefined, conversationId: string) {
  const bound = bind(ownerId);
  if (!bound) return;
  snapshots.delete(conversationId);
}

/**
 * Remove only the rows a purge just deleted from storage, keeping the row and
 * the call cards. Used by the 24-hour expiry sweep: the RAM snapshot mirrors
 * the database, so anything the sweep removed must not paint again on the way
 * back into the thread.
 */
export function forgetTranscriptWhere(
  ownerId: string | null | undefined,
  conversationId: string,
  doomed: (row: DirectMessage) => boolean
) {
  const snapshot = read(ownerId, conversationId);
  if (!snapshot || !snapshot.rows.length) return;
  const kept = snapshot.rows.filter((row) => !doomed(row));
  if (kept.length === snapshot.rows.length) return;
  touch(ownerId, conversationId, { rows: kept });
}

/** Remove only the expired call cards, keeping messages and the row itself. */
export function forgetCallEntriesWhere(
  ownerId: string | null | undefined,
  conversationId: string,
  doomed: (entry: CallEntryInfo) => boolean
) {
  const snapshot = read(ownerId, conversationId);
  if (!snapshot) return;
  const kept = snapshot.calls.filter((entry) => !doomed(entry));
  if (kept.length === snapshot.calls.length) return;
  touch(ownerId, conversationId, { calls: kept });
}

/** Sign-out, account switch and tests. */
export function clearTranscriptMemory() {
  owner = null;
  snapshots.clear();
}

/** Diagnostics: how many conversations are warm (never their contents). */
export function transcriptMemorySize(): number {
  return snapshots.size;
}

/** Test/diagnostic view of the bound owner. */
export function transcriptMemoryOwner(): string | null {
  return owner;
}
