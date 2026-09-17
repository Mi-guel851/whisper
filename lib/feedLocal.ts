/**
 * Device-local feed state: repost mirrors, dismissed reposts, hidden posts.
 *
 * Three small truths about the feed that live on the device, not the server:
 *
 * - **Repost mirrors.** `toggleRepost` writes through to the server when the
 *   repost table exists — but the migration is applied by hand, and the action
 *   must work the same on the first deploy as the tenth. So the device keeps
 *   its own mirror: reposted ids plus a per-post count delta. The mirror is
 *   what renders; the server is what persists. When the table lands, the two
 *   agree and the mirror becomes invisible.
 * - **Dismissed reposts.** "Not interested in this repost" removes a reposted
 *   post from this device's feed without un-reposting it server-side.
 * - **Hidden posts.** "Not interested in this post" hides an original the same
 *   way. Both are quiet, local, and reversible by clearing site data — the
 *   server never learns what you scrolled past.
 *
 * Everything here degrades to memory when storage is unavailable, so private
 * browsing gets a working (if forgetful) feed rather than an exception.
 */

const REPOSTS_KEY = "whisper:feed-reposted:v1";
const REPOST_DELTA_KEY = "whisper:feed-repost-delta:v1";
const DISMISSED_KEY = "whisper:feed-dismissed:v1";
const HIDDEN_KEY = "whisper:feed-hidden:v1";

function readStringSet(key: string): Set<string> {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return new Set();
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((entry): entry is string => typeof entry === "string"));
  } catch {
    return new Set();
  }
}

function writeStringSet(key: string, value: ReadonlySet<string>) {
  try {
    localStorage.setItem(key, JSON.stringify([...value].slice(0, 2000)));
  } catch {
    /* Private browsing: the in-memory copy still serves this tab. */
  }
}

function readDeltaMap(): Map<string, number> {
  try {
    const raw = localStorage.getItem(REPOST_DELTA_KEY);
    if (!raw) return new Map();
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return new Map();
    const map = new Map<string, number>();
    for (const [id, delta] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof delta === "number" && Number.isFinite(delta) && delta !== 0) map.set(id, delta);
    }
    return map;
  } catch {
    return new Map();
  }
}

function writeDeltaMap(map: ReadonlyMap<string, number>) {
  try {
    localStorage.setItem(REPOST_DELTA_KEY, JSON.stringify(Object.fromEntries(map)));
  } catch {
    /* Memory copy still serves this tab. */
  }
}

const reposted = readStringSet(REPOSTS_KEY);
const deltas = readDeltaMap();
const dismissed = readStringSet(DISMISSED_KEY);
const hidden = readStringSet(HIDDEN_KEY);

type Listener = () => void;
const listeners = new Set<Listener>();

function notify() {
  for (const listener of listeners) listener();
}

/** Subscribe a component to device-local feed changes. Returns unsub. */
export function subscribeFeedLocal(listener: Listener) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/* --- Repost mirror -------------------------------------------------------- */

export function localReposted(postId: string): boolean {
  return reposted.has(postId);
}

export function localRepostDelta(postId: string): number {
  return deltas.get(postId) ?? 0;
}

/**
 * Flip the device mirror and return the new state. The caller writes through
 * to the server separately; the mirror is what renders immediately.
 */
export function flipLocalRepost(postId: string): boolean {
  const next = !reposted.has(postId);
  if (next) reposted.add(postId);
  else reposted.delete(postId);

  /* The delta tracks how far the device has moved from the last server-count
     it saw: +1 while reposted-without-a-server-row, back to 0 on undo. */
  const delta = (deltas.get(postId) ?? 0) + (next ? 1 : -1);
  if (delta === 0) deltas.delete(postId);
  else deltas.set(postId, delta);

  writeStringSet(REPOSTS_KEY, reposted);
  writeDeltaMap(deltas);
  notify();
  return next;
}

/**
 * Reconcile after the server answers: the server count is now authoritative,
 * so the mirror keeps only the membership (for pre-migration servers) and the
 * delta resets — otherwise the +1 would be counted twice.
 */
export function confirmServerRepost(postId: string, serverReposted: boolean) {
  if (serverReposted) reposted.add(postId);
  else reposted.delete(postId);
  deltas.delete(postId);
  writeStringSet(REPOSTS_KEY, reposted);
  writeDeltaMap(deltas);
  notify();
}

/* --- Dismissed reposts + hidden posts ------------------------------------- */

export function isPostHidden(postId: string): boolean {
  return hidden.has(postId) || dismissed.has(postId);
}

/** "Not interested in this post" — hides an original on this device. */
export function hidePostLocal(postId: string) {
  hidden.add(postId);
  writeStringSet(HIDDEN_KEY, hidden);
  notify();
}

/** "Not interested in this repost" — hides a reposted post on this device. */
export function dismissRepostLocal(postId: string) {
  dismissed.add(postId);
  writeStringSet(DISMISSED_KEY, dismissed);
  notify();
}
