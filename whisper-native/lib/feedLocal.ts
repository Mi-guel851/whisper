/**
 * Device-local feed state for native: repost mirrors + dismissed posts.
 *
 * Mirrors `lib/feedLocal.ts` on web but uses `expo-secure-store`/`AsyncStorage`
 * semantics — on native `localStorage` doesn't exist, so we keep an in-memory
 * mirror and best-effort persist to whatever storage is available. Private
 * browsing / cleared storage just means a forgetful feed, never a crash.
 */

const REPOSTS_KEY = "whisper:feed-reposted:v1";
const REPOST_DELTA_KEY = "whisper:feed-repost-delta:v1";
const DISMISSED_KEY = "whisper:feed-dismissed:v1";
const HIDDEN_KEY = "whisper:feed-hidden:v1";

/* In-memory truth; persisted opportunistically below */
const reposted = new Set<string>();
const deltas = new Map<string, number>();
const dismissed = new Set<string>();
const hidden = new Set<string>();

type Listener = () => void;
const listeners = new Set<Listener>();
function notify() {
  for (const l of listeners) l();
}
export function subscribeFeedLocal(listener: Listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/* Try to hydrate/persist via AsyncStorage if present, else no-op */
let storage: { getItem(k: string): Promise<string | null>; setItem(k: string, v: string): Promise<void> } | null = null;
(async () => {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- optional
    const mod: unknown = await import("@react-native-async-storage/async-storage");
    const resolved = (mod as { default?: unknown } & Record<string, unknown>).default ?? mod;
    storage = resolved as unknown as typeof storage;
    if (!storage) return;
    const store = storage as unknown as { getItem(k: string): Promise<string | null> };
    const [a, b, c, d] = await Promise.all([
      store.getItem(REPOSTS_KEY),
      store.getItem(REPOST_DELTA_KEY),
      store.getItem(DISMISSED_KEY),
      store.getItem(HIDDEN_KEY),
    ]);
    if (a) {
      try {
        const arr = JSON.parse(a);
        if (Array.isArray(arr)) for (const x of arr) if (typeof x === "string") reposted.add(x);
      } catch {}
    }
    if (b) {
      try {
        const obj = JSON.parse(b);
        if (obj && typeof obj === "object") for (const [k, v] of Object.entries(obj)) if (typeof v === "number") deltas.set(k, v);
      } catch {}
    }
    if (c) {
      try {
        const arr = JSON.parse(c);
        if (Array.isArray(arr)) for (const x of arr) if (typeof x === "string") dismissed.add(x);
      } catch {}
    }
    if (d) {
      try {
        const arr = JSON.parse(d);
        if (Array.isArray(arr)) for (const x of arr) if (typeof x === "string") hidden.add(x);
      } catch {}
    }
    notify();
  } catch {
    // no storage available — memory only
  }
})();

function persist() {
  if (!storage) return;
  try {
    void storage.setItem(REPOSTS_KEY, JSON.stringify([...reposted].slice(0, 2000)));
    void storage.setItem(REPOST_DELTA_KEY, JSON.stringify(Object.fromEntries(deltas)));
    void storage.setItem(DISMISSED_KEY, JSON.stringify([...dismissed].slice(0, 2000)));
    void storage.setItem(HIDDEN_KEY, JSON.stringify([...hidden].slice(0, 2000)));
  } catch {}
}

export function localReposted(postId: string): boolean {
  return reposted.has(postId);
}
export function localRepostDelta(postId: string): number {
  return deltas.get(postId) ?? 0;
}
export function flipLocalRepost(postId: string): boolean {
  const next = !reposted.has(postId);
  if (next) reposted.add(postId);
  else reposted.delete(postId);
  const delta = (deltas.get(postId) ?? 0) + (next ? 1 : -1);
  if (delta === 0) deltas.delete(postId);
  else deltas.set(postId, delta);
  persist();
  notify();
  return next;
}
export function confirmServerRepost(postId: string, serverReposted: boolean) {
  if (serverReposted) reposted.add(postId);
  else reposted.delete(postId);
  deltas.delete(postId);
  persist();
  notify();
}
export function isPostHidden(postId: string): boolean {
  return hidden.has(postId) || dismissed.has(postId);
}
export function hidePostLocal(postId: string) {
  hidden.add(postId);
  persist();
  notify();
}
export function dismissRepostLocal(postId: string) {
  dismissed.add(postId);
  persist();
  notify();
}
