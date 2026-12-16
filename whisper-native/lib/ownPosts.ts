import type { FeedPost } from "./types";

/**
 * THE PUBLISH BUS — how a whisper reaches the timeline the instant the author
 * taps Post, and how a failed one stays honest.
 *
 * MIRROR OF THE WEB, DELIBERATELY
 *
 * The website's composer is a sheet over the feed and its `sendPost` does two
 * things in order: it puts an optimistic row with `send_state: "sending"` at the
 * top of the timeline, and *then* it returns `true` — which is what closes the
 * sheet. The network call runs behind it, unawaited. The row is not a claim that
 * the post is live; it says the post is on its way, and if the server refuses,
 * the row becomes `failed` with a Retry and the coins were never taken.
 *
 * The native composer is a full screen rather than a sheet, but the experience
 * it is imitating is the same one: the author should land back on their feed
 * with their post already there, and should not spend a round trip staring at a
 * spinner. So the same four events drive it:
 *
 *   optimistic   a temporary row, id `pending-…`, `send_state: "sending"`
 *   confirmed    the server's row, replacing the temporary one by id
 *   failed       the server refused; the row stays, marked, with a Retry
 *   created      a post that was published without a temporary row (retry path)
 *
 * THE TEMPORARY ID IS PREFIXED so it can never collide with a real uuid. That is
 * what makes "is this row still in flight?" a safe test everywhere downstream —
 * the same rule the web's `tempId()` follows, and the same one the chat's
 * optimistic bubbles already use (`pending-`).
 *
 * THE RETRY REGISTRY exists because the composer screen unmounts. A failed row
 * on the feed has to be able to re-run its own publish, and the only thing that
 * can is a closure holding the draft — so the composer registers one at submit
 * time, keyed by the temporary id, and it survives the unmount.
 */

const listeners = new Set<(event: OwnPostEvent) => void>();

/* A published row is already on screen. A focus-triggered feed refresh that
   starts immediately afterwards can replace it with a server page that has not
   caught up yet, so the surfaces that read this bus hold their automatic
   refresh for a short window and let the author see the post they just made. */
let lastOwnPostAt = 0;
const OWN_POST_GRACE_MS = 20_000;

export type OwnPostEvent =
  /** A confirmed row with no temporary row to replace (the retry path). */
  | { kind: "created"; post: FeedPost }
  /** A temporary row, on screen and in flight. */
  | { kind: "optimistic"; post: FeedPost }
  /** The server's row, replacing `tempId`. */
  | { kind: "confirmed"; tempId: string; post: FeedPost }
  /** The server refused. `post` is the temporary row, still worth showing. */
  | { kind: "failed"; tempId: string; post: FeedPost };

export function subscribeOwnPosts(listener: (event: OwnPostEvent) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function emit(event: OwnPostEvent): void {
  if (event.kind === "optimistic" || event.kind === "created" || event.kind === "confirmed") {
    lastOwnPostAt = Date.now();
  }
  for (const listener of [...listeners]) listener(event);
}

/** True while a just-published row deserves to stay put on its feed. */
export function hasRecentOwnPost(maxAgeMs = OWN_POST_GRACE_MS): boolean {
  return lastOwnPostAt > 0 && Date.now() - lastOwnPostAt < maxAgeMs;
}

export function resetOwnPostRecencyForTests(): void {
  lastOwnPostAt = 0;
}

/**
 * Announces a whisper the signed-in user just published.
 *
 * Kept in its original single-post form for the callers that have a confirmed
 * row and no temporary one.
 */
export function emitOwnPost(post: FeedPost): void {
  emit({ kind: "created", post });
}

export function emitOwnPostEvent(event: OwnPostEvent): void {
  emit(event);
}

/* ---------------------------------------------------------------------------
 * Retry
 * ------------------------------------------------------------------------ */

const retries = new Map<string, () => void>();

/**
 * Registers the publish attempt for a temporary row, so a failed row on the
 * feed can try again after the composer has unmounted.
 *
 * One retry per row: `retryOwnPost` deletes it before running, so a double tap
 * cannot publish twice. A callback that succeeds re-registers itself through a
 * fresh `optimistic` event and therefore a fresh id; one that fails calls
 * `failed` again, and the feed offers Retry again.
 */
export function registerPostRetry(tempId: string, retry: () => void): void {
  if (!retries.has(tempId) && retries.size >= 30) retries.delete(retries.keys().next().value!);
  retries.set(tempId, retry);
}

/** Forgets a retry — called once a row is confirmed or abandoned. */
export function clearPostRetry(tempId: string): void {
  retries.delete(tempId);
}

export function retryOwnPost(tempId: string): boolean {
  const retry = retries.get(tempId);
  if (!retry) return false;
  retries.delete(tempId);
  retry();
  return true;
}

export function hasPostRetry(tempId: string): boolean {
  return retries.has(tempId);
}

/* ---------------------------------------------------------------------------
 * Temporary ids
 * ------------------------------------------------------------------------ */

/**
 * A client-side id for a row that has not been inserted yet.
 *
 * `pending-` is the prefix the chat's optimistic bubbles already use, and the
 * suffixes are the same ones `lib/outbox.ts` mints for queued messages, so the
 * whole app spells "this is not a server row" one way.
 */
export function pendingPostId(): string {
  return `pending-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function isPendingPostId(id: string): boolean {
  return id.startsWith("pending-");
}
