import { privateSnapshotOwner, readPrivateSnapshot, writePrivateSnapshot, deletePrivateSnapshot, dropPrivateSnapshotPrefix, archiveWhispers } from "./privateSnapshotStore";
import { withReadDeadline } from "./readDeadline";
import { createSingleFlight } from "./singleFlight";
const sharedReads = createSingleFlight();
import { kvDeleteAsync, kvGet, kvGetAsync, kvKeysAsync, kvSetAsync } from "./storage";
import { useCallback, useEffect, useRef, useState } from "react";
import { scheduleUiWork, type IdleTaskHandle } from "./uiWork";

import { guardJsonSafety } from "./cacheIds";
import { isOnline, isTransportError, reportReachable, reportUnreachable } from "./net";
import { reportError } from "./errors";

/**
 * THE PERSISTENT CACHE — the local half of the offline-first architecture.
 *
 *   Server → Supabase → native data layer → [ THIS ] → UI
 *
 * WHAT IT IS
 *
 * A namespaced AsyncStorage store with three properties that matter:
 *
 *   1. WRITES ARE VERSIONED, READS ARE SYNCHRONOUS-ISH. Every entry carries
 *      `{ v, at, data }`. A read returns the payload plus its age, so a screen
 *      can decide whether to show it, show it with a subtle "last updated"
 *      hint, or ignore it — rather than the cache deciding for it.
 *
 *   2. A FAILED FETCH NEVER ERASES A GOOD ENTRY. This is the single most
 *      important rule in the file. The old screens did `try { fetch } catch {
 *      setRows([]) }` — a dead radio blanked the feed, the inbox and the
 *      profile, and the app looked empty rather than stale. `cached()` only
 *      writes on success, and hands back the previous value on failure.
 *
 *   3. HYDRATION IS SEPARATE FROM REFRESH. `readCache()` resolves in a frame or
 *      two and is what lets a cold offline launch paint the feed immediately;
 *      the network refresh runs afterwards and updates in place. Screens never
 *      show a spinner over content they already have.
 *
 * SCOPE: this is a read cache for user-facing content — feed pages, the inbox,
 * transcripts, profiles, friend lists, wallets, notification rows. It is NOT an
 * authorisation layer: nothing here grants a permission, and every write still
 * goes through RLS when connectivity returns.
 */

const PREFIX = "whisper-cache:";
// v1 contained public/own profile display_name and feed snapshots. Never read
// those after strict chat-name confidentiality ships. The upgrade removes only
// Whisper read caches; Supabase auth credentials live under different keys.
// v2 added the per-conversation "peer-name" entry, which cached a peer's
// REVEALED display name. Chat anonymity is now global, so that entry has no
// reader and must not survive on disk. v3 wipes it.
const VERSION = 3;
const SCHEMA_MARKER = "whisper-cache-schema";
let schemaReady: Promise<boolean> | null = null;

function ensureCacheSchema(): Promise<boolean> {
  if (!schemaReady) {
    schemaReady = (async () => {
      try {
        if ((await kvGetAsync(SCHEMA_MARKER)) !== String(VERSION)) {
          try {
            const AsyncStorage = (await import("@react-native-async-storage/async-storage")).default;
            const legacyKeys = await AsyncStorage.getAllKeys();
            const legacy = legacyKeys.filter((key) => key.startsWith(PREFIX) || key === SCHEMA_MARKER);
            if (legacy.length) await AsyncStorage.multiRemove(legacy);
          } catch {}
          for (const key of await kvKeysAsync(PREFIX)) await kvDeleteAsync(key);
          clearMemory();
          await kvSetAsync(SCHEMA_MARKER, String(VERSION));
        }
        return true;
      } catch {
        // No unsafe v1 entry may be shown on a failed migration/storage read.
        return false;
      }
    })();
  }
  return schemaReady;
}

type Envelope<T> = {
  v: number;
  at: number;
  data: T;
};

export type CacheEntry<T> = {
  data: T;
  /** Epoch ms the value was written. */
  at: number;
  /** `Date.now() - at`, in ms. */
  age: number;
};

/** In-process mirror so a repeated read inside one screen is free. */
const memory = new Map<string, CacheEntry<unknown>>();
/** De-duplicates concurrent reads of the same key. */
type PendingRead = { cancelled: boolean; promise: Promise<CacheEntry<unknown> | null> };
const inflight = new Map<string, PendingRead>();
function cancelReads(prefix = "", exact = false) {
  for (const [key, task] of inflight) if (exact ? key === prefix : key.startsWith(prefix)) {
    task.cancelled = true; inflight.delete(key);
  }
}
const MAX_MEMORY_ENTRIES = 96;
const MAX_MEMORY_BYTES = 8 * 1024 * 1024;
const sizes = new Map<string, number>();
let memoryBytes = 0;
function forgetMemory(key: string) {
  memory.delete(key);
  memoryBytes -= sizes.get(key) ?? 0;
  sizes.delete(key);
}
function remember(key: string, entry: CacheEntry<unknown>, bytes: number) {
  forgetMemory(key);
  if (bytes > MAX_MEMORY_BYTES) return;
  memory.set(key, entry); sizes.set(key, bytes); memoryBytes += bytes;
  while (memory.size > MAX_MEMORY_ENTRIES || memoryBytes > MAX_MEMORY_BYTES) {
    forgetMemory(memory.keys().next().value!);
  }
}
function clearMemory() { memory.clear(); sizes.clear(); memoryBytes = 0; }

function storageKey(key: string) {
  return `${PREFIX}${key}`;
}

/**
 * Reads one entry. Never throws, never rejects — a corrupt row is a miss.
 */
export async function readCache<T>(key: string): Promise<CacheEntry<T> | null> {
  if (!await ensureCacheSchema()) return null;
  const hit = peekCacheSync<T>(key); if (hit) return hit;
  const existing = inflight.get(key); if (existing) return await existing.promise as CacheEntry<T> | null;
  const pending: PendingRead = { cancelled: false, promise: Promise.resolve(null) };
  pending.promise = (async () => {
    try {
      const owner = privateSnapshotOwner(key);
      let raw = owner ? await withReadDeadline(() => readPrivateSnapshot(owner, key), 3000).catch(() => null) : null;
      if (!raw) {
        raw = await kvGetAsync(storageKey(key));
        if (owner && raw) {
          try {
            const saved = JSON.parse(raw);
            if (key.startsWith("activity:") && Array.isArray(saved.data?.whispers)) await archiveWhispers(owner, saved.data.whispers);
            await writePrivateSnapshot(owner, key, raw); await kvDeleteAsync(storageKey(key));
          } catch {}
        }
      }
      if (pending.cancelled) return peekCache<T>(key);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as Envelope<T>;
      if (!parsed || parsed.v !== VERSION || typeof parsed.at !== "number") return null;
      const entry: CacheEntry<T> = { data: parsed.data, at: parsed.at, age: Math.max(0, Date.now() - parsed.at) };
      remember(key, entry, raw.length * 2); return entry;
    } catch { return null; }
    finally { if (inflight.get(key) === pending) inflight.delete(key); }
  })();
  inflight.set(key, pending);
  return await pending.promise as CacheEntry<T> | null;

}

/**
 * The in-process value for a key, right now.
 *
 * `readCache` is async even when its answer is already in memory, which means a
 * component cannot use it to paint its FIRST frame — the value arrives one
 * microtask later, and that is exactly the frame a cached name, badge or
 * balance used to be missing from. This is the synchronous half: `null` when
 * the key has not been read or written in this process yet, in which case the
 * caller shows nothing rather than inventing a value.
 *
 * It is deliberately not a substitute for `readCache`: nothing here touches
 * disk, so a cold start still returns `null` until the first read resolves.
 */
export function peekCache<T>(key: string): CacheEntry<T> | null {
  const entry = memory.get(key) as CacheEntry<T> | undefined;
  if (!entry) return null;
  memory.delete(key); memory.set(key, entry);
  return { ...entry, age: Math.max(0, Date.now() - entry.at) };
}

/**
 * THE FIRST-FRAME READ.
 *
 * `peekCache` is memory-only, so a cold process still paints one frame of
 * default before hydration lands - which is exactly the flash reported on
 * bubble styles, chat header names, the drawer question and feed likes.
 * MMKV is memory-mapped: a synchronous disk read here costs a memory copy,
 * not a bridge hop, so a `useState` initializer can call this and paint the
 * cached value on frame one, TikTok-style. Without the native store (Expo
 * Go, tests) the kv layer degrades to its process map and this returns null,
 * leaving the async hydration path exactly as it was.
 */
export function peekCacheSync<T>(key: string): CacheEntry<T> | null {
  const hit = peekCache<T>(key);
  if (hit) return hit;
  try {
    const raw = kvGet(storageKey(key));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Envelope<T>;
    if (!parsed || parsed.v !== VERSION || typeof parsed.at !== "number") return null;
    const entry: CacheEntry<T> = { data: parsed.data, at: parsed.at, age: Date.now() - parsed.at };
    remember(key, entry, raw.length * 2);
    return entry;
  } catch {
    return null;
  }
}

/**
 * Writes one entry. Fire-and-forget from the caller's point of view.
 *
 * The replacer is load-bearing, not decoration: `JSON.stringify` writes `{}`
 * for a `Set`/`Map` and says nothing, which is how a cached id collection once
 * came back as `{}` and crashed the friends screen on the next launch. It names
 * the offending key the first time it sees one — see `lib/cacheIds.ts`.
 */
export async function writeCache<T>(key: string, data: T): Promise<void> {
  if (!await ensureCacheSchema()) return;
  const at = Date.now();
  const owner = privateSnapshotOwner(key);
  if (owner && key.startsWith("activity:") && data && typeof data === "object" && "whispers" in data) {
    const value = data as T & { whispers: unknown[] };
    if (Array.isArray(value.whispers)) data = { ...value, whispers: value.whispers.slice(0, 300) };
  }
  try {
    cancelReads(key, true);
    const raw = JSON.stringify({ v: VERSION, at, data } satisfies Envelope<T>, guardJsonSafety(key));
    remember(key, { data, at, age: 0 }, raw.length * 2);
    if (owner) {
      try { await writePrivateSnapshot(owner, key, raw); await kvDeleteAsync(storageKey(key)); return; } catch {}
    }
    await kvSetAsync(storageKey(key), raw);
  } catch (error) {
    // A full disk is not a reason to fail the screen that just succeeded.
    console.warn("[cache] write failed:", key, error);
  }
}

/** Coalesce bursty read-snapshot persistence without delaying UI state. */
const pendingWrites = new Map<string, ReturnType<typeof setTimeout>>();
export function writeCacheDeferred<T>(key: string, data: T): void {
  const previous = pendingWrites.get(key);
  if (previous) clearTimeout(previous);
  if (!previous && pendingWrites.size >= 96) {
    const oldest = pendingWrites.keys().next().value!;
    clearTimeout(pendingWrites.get(oldest)); pendingWrites.delete(oldest);
  }
  pendingWrites.set(key, setTimeout(() => {
    pendingWrites.delete(key); void writeCache(key, data);
  }, 400));
}
function cancelWrites(prefix = "") {
  for (const [key, timer] of pendingWrites) if (key.startsWith(prefix)) {
    clearTimeout(timer); pendingWrites.delete(key);
  }
}

export async function dropCache(key: string): Promise<void> {
  const pending = pendingWrites.get(key); if (pending) clearTimeout(pending); pendingWrites.delete(key);
  cancelReads(key, true);
  forgetMemory(key);
  try {
    const owner = privateSnapshotOwner(key);
    if (owner) await deletePrivateSnapshot(owner, key).catch(() => {});
    await kvDeleteAsync(storageKey(key));
  } catch {}
}

/**
 * Drops every cached entry for one namespace prefix.
 *
 * Used on sign-out and on account switch — a second account must never see the
 * first account's inbox out of the cache.
 */
export async function dropCachePrefix(prefix: string): Promise<void> {
  await dropPrivateSnapshotPrefix(prefix).catch(() => {});
  cancelWrites(prefix); cancelReads(prefix);
  for (const key of [...memory.keys()]) {
    if (key.startsWith(prefix)) forgetMemory(key);
  }
  try {
    const keys = await kvKeysAsync();
    const doomed = keys.filter((key) => key.startsWith(`${PREFIX}${prefix}`));
    for (const key of doomed) await kvDeleteAsync(key);
  } catch {}
}

/** Deletes every Whisper cache entry. Called on sign-out. */
export async function dropAllCaches(): Promise<void> {
  await dropPrivateSnapshotPrefix("").catch(() => {});
  cancelWrites(); cancelReads();
  clearMemory();
  try {
    const keys = await kvKeysAsync();
    const doomed = keys.filter((key) => key.startsWith(PREFIX));
    for (const key of doomed) await kvDeleteAsync(key);
  } catch {}
}

/**
 * THE CORE READ PATH: cache-first, then network, then reconcile.
 *
 *   1. If a cached value exists it is returned via `onCache` — immediately, so
 *      the screen paints real content instead of a spinner.
 *   2. The network is then read. On success the cache is updated and the value
 *      is returned as the resolved result. On failure the *cached* value is
 *      returned instead (wrapped in a result that says the read was stale), and
 *      anything already on screen is left alone.
 *
 * `loader` is expected to throw on failure — `unwrap()` below turns a Supabase
 * `{ data, error }` result into that shape, which is the only way the catch
 * branch can see a Postgrest refusal.
 */
export type CachedResult<T> = {
  data: T | null;
  /** True when this value came from disk because the network did not answer. */
  stale: boolean;
  /** Set when the refresh failed; screens use it for a retry affordance. */
  error: unknown;
  /** Epoch ms the value was written (cached path only). */
  at: number | null;
};

export async function cached<T>(options: {
  /** Opt in only for equivalent reads under the same account-scoped key. */
  deduplicate?: boolean;
  key: string;
  loader: () => Promise<T>;
  /** Skip the network entirely — used by the offline outbox flusher. */
  cacheOnly?: boolean;
  onCache?: (value: T, at: number) => void;
  /** Max age, in ms, for a cached value to be considered usable at all. */
  maxAgeMs?: number;
  /**
   * Veto persisting a loaded value. Some keys treat a cached answer as
   * evidence strong enough to act on offline (profile completion ejects or
   * nudges from it), so a negative load must never be written there: one
   * flaky "false" would poison every later cold start. Affirmative-only
   * persistence keeps the offline path for finished accounts and leaves
   * everyone else to ask the server again.
   */
  shouldWrite?: (value: T) => boolean;
}): Promise<CachedResult<T>> {
  const { key, loader, cacheOnly = false, onCache, maxAgeMs, shouldWrite } = options;

  /* NETWORK IN PARALLEL WITH THE CACHE READ (X model: paint cache, refresh
     behind it). The cache read used to be awaited first, serially gating
     the fetch behind schema checks and disk reads. Online, the loader
     starts now and the cache read races it for the first paint / failure
     fallback. Known-offline keeps the old order: read the cache first and
     never burn a request the radio cannot carry. */
  const startLoad = () => {
    const boundedLoad = () => withReadDeadline(loader);
    const pending = options.deduplicate ? sharedReads(key, boundedLoad) : boundedLoad();
    /* Handled here so a fast failure cannot surface as unhandled while the
       cache read is still in flight; the await below still sees it. */
    void pending.catch(() => undefined);
    return pending;
  };
  const loadPromise = !cacheOnly && isOnline() ? startLoad() : null;

  const before = await readCache<T>(key);
  const usable = before && (maxAgeMs === undefined || before.age <= maxAgeMs) ? before : null;
  if (usable && onCache) onCache(usable.data, usable.at);

  if (cacheOnly) {
    return { data: usable?.data ?? null, stale: Boolean(usable), error: usable ? null : new Error("offline"), at: usable?.at ?? null };
  }

  if (!loadPromise && usable) {
    // Known-offline: do not burn a request we know will fail. The probe in
    // `lib/net.ts` is already watching for the connection to come back, and
    // `onReconnect` will trigger the refresh then.
    return { data: usable.data, stale: true, error: null, at: usable.at };
  }

  try {
    const fresh = await (loadPromise ?? startLoad());
    reportReachable();
    if (!shouldWrite || shouldWrite(fresh)) void writeCache(key, fresh);
    return { data: fresh, stale: false, error: null, at: Date.now() };
  } catch (error) {
    if (isTransportError(error)) reportUnreachable(error);
    else reportReachable();
    return {
      data: usable?.data ?? null,
      stale: Boolean(usable),
      error,
      at: usable?.at ?? null,
    };
  }
}

/**
 * THE ONE-LINE HYDRATION, for screens that own their rows in `useState`.
 *
 * `useCachedResource` is the right shape for a screen built around a single
 * resource. The inbox, the friends page and the activity page were not — they
 * fan out across several queries and settle each into its own state slot, and
 * rewriting three 1,000-line screens around one hook would have changed far more
 * than it fixed. So they hydrate instead: a cache entry lands in the existing
 * setters on mount, and the network refresh lands in the same setters when it
 * arrives. If the refresh fails, the hydrated rows are already on screen — a
 * dead radio no longer blanks the list.
 *
 * `apply` is deliberately NOT a dependency: it is usually an inline closure, and
 * depending on it would re-run the hydration on every render. The current
 * closure is read through a ref, so it always sees fresh setters.
 */
export function useCacheHydrate<T>(key: string | null, apply: (value: T, at: number) => void) {
  const applyRef = useRef(apply);
  applyRef.current = apply;

  useEffect(() => {
    if (!key) return;
    let alive = true;
    let work: IdleTaskHandle | undefined;
    void readCache<T>(key).then((entry) => {
      if (alive && entry) work = scheduleUiWork(() => {
        if (alive) applyRef.current(entry.data, entry.at);
      });
    });
    return () => {
      alive = false;
      work?.cancel();
    };
  }, [key]);
}

/**
 * Turns a Supabase `{ data, error }` result into a value or a throw.
 *
 * Postgrest reports failure in the payload, not by rejecting, so without this
 * every `cached()` call would treat an error as a successful empty result and
 * cache the emptiness — the mechanism by which a flaky connection wipes a feed.
 */
export async function unwrap<T>(run: () => PromiseLike<{ data: T | null; error: unknown }>): Promise<T> {
  const { data, error } = await run();
  if (error) throw error;
  return (data ?? null) as T;
}

/**
 * THE REACT BINDING.
 *
 * Returns cached content synchronously on mount (via a second render — the
 * disk read is a microtask, not a frame), then refreshes. `loading` is only
 * ever true when there is genuinely nothing to show; a screen with cached rows
 * reports `loading: false` on its very first paint after hydration.
 */
export function useCachedResource<T>(options: {
  key: string | null;
  load: () => Promise<T>;
  /** Dependencies that invalidate the resource, e.g. the feed's sort + topic. */
  deps?: readonly unknown[];
  enabled?: boolean;
  /**
   * Max age for a cached value to paint or serve as the failure fallback.
   * Older entries are ignored entirely (skeleton, then network) instead of
   * painting arbitrarily stale content as if it were current.
   */
  maxAgeMs?: number;
}): {
  data: T | null;
  loading: boolean;
  refreshing: boolean;
  stale: boolean;
  /** The sentence a screen may show. Safe by construction. */
  error: unknown;
  /** The untouched failure, for classification only. Never render this. */
  rawError: unknown;
  refresh: () => Promise<void>;
  /** Writes straight into the cache and the screen — for optimistic updates. */
  setLocal: (next: T) => void;
} {
  const { key, load, deps = [], enabled = true, maxAgeMs } = options;
  const activeKey = key && enabled ? key : null;
  const freshSeed = (seedKey: string | null) => {
    const entry = seedKey ? peekCacheSync<T>(seedKey) : null;
    return entry && (maxAgeMs === undefined || entry.age <= maxAgeMs) ? entry : null;
  };
  /* SYNC SEED: MMKV is memory-mapped, so a warm cache paints on the very
     first frame instead of after the async hydration microtask — the
     skeleton-first-frame on a warm launch. Keyed exactly as the resource
     is (per-user keys stay per-user), and private-snapshot keys simply
     miss here (they live in the encrypted DB, never in MMKV), leaving the
     async path untouched for them. */
  const [seed] = useState(() => freshSeed(activeKey));
  const [stateKey, setStateKey] = useState(activeKey);
  const [data, setData] = useState<T | null>(seed?.data ?? null);
  const [hydrated, setHydrated] = useState(Boolean(seed));
  const [refreshing, setRefreshing] = useState(false);
  const [stale, setStale] = useState(Boolean(seed));
  const [error, setError] = useState<unknown>(null);
  const [rawError, setRawError] = useState<unknown>(null);
  const alive = useRef(true);
  const request = useRef(0);
  const identity = useRef({ key: activeKey, deps });
  const stateKeyRef = useRef(stateKey);
  const dataRef = useRef(data);
  const loadRef = useRef(load);
  stateKeyRef.current = stateKey;
  dataRef.current = data;
  loadRef.current = load;

  // Invalidate before effects run: an old account's request may resolve in
  // the interval between a new render and its effect cleanup. Do not expose
  // the previous key's rows during that interval either.
  const previous = identity.current;
  if (previous.key !== activeKey || previous.deps.length !== deps.length ||
      deps.some((value, index) => !Object.is(value, previous.deps[index]))) {
    const keyChanged = previous.key !== activeKey;
    identity.current = { key: activeKey, deps };
    request.current += 1;
    if (keyChanged) {
      /* Account/key switch: reseed synchronously from the NEW key's cache
         (render-phase adjustment) so the first frame after the switch shows
         the new account's warm rows or an honest empty state — never the
         previous account's rows, and never a skeleton over a warm cache. */
      const nextSeed = freshSeed(activeKey);
      stateKeyRef.current = activeKey;
      dataRef.current = nextSeed?.data ?? null;
      setStateKey(activeKey);
      setData(nextSeed?.data ?? null);
      setHydrated(Boolean(nextSeed));
      setStale(Boolean(nextSeed));
      setError(null);
      setRawError(null);
      setRefreshing(false);
    }
  }

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      request.current += 1;
    };
  }, []);

  const run = useCallback(
    async (mode: "hydrate" | "refresh") => {
      if (!key || !enabled) return;
      const token = ++request.current;
      const current = () => alive.current && request.current === token && identity.current.key === key;
      // Capture the loader for this key. It must not pick up a later account's
      // closure after the asynchronous cache read has completed.
      const loader = loadRef.current;
      if (mode === "hydrate") setRefreshing(false);
      if (mode === "refresh") {
        setRefreshing(true);
        if (dataRef.current === null) {
          setHydrated(false);
          setError(null);
          setRawError(null);
        }
      }
      try {
        const result = await cached<T>({
          key,
          loader,
          maxAgeMs,
          shouldWrite: () => current(),
          onCache: (value) => {
            if (!current() || value === null) return;
            // Refresh never replaces a newer displayed value with its older disk
            // snapshot. Cache hydration is for genuinely empty initial screens.
            if (stateKeyRef.current === key && dataRef.current !== null) return;
            dataRef.current = value;
            setData(value);
            setStale(true);
            setHydrated(true);
          },
        });
        if (!current()) return;
        // cached() returns the disk snapshot again on failure. Do not let it
        // replace fresher content already on screen after a failed refresh.
        if (result.data !== null && !(result.stale && stateKeyRef.current === key && dataRef.current !== null)) {
          dataRef.current = result.data;
          setData(result.data);
        }
        setStale(result.stale);
        setError(result.error ? reportError("cache.load", result.error) : null);
        setRawError(result.error ?? null);
        setRefreshing(false);
        setHydrated(true);
      } catch (cause) {
        if (!current()) return;
        setError(reportError("cache.load", cause));
        setRawError(cause);
        setRefreshing(false);
        setHydrated(true);
      }
    },
    [enabled, key, maxAgeMs]
  );

  useEffect(() => {
    if (!key || !enabled) return;
    if (stateKeyRef.current !== key) {
      stateKeyRef.current = key;
      const nextSeed = freshSeed(key);
      dataRef.current = nextSeed?.data ?? null;
      setStateKey(key);
      setData(nextSeed?.data ?? null);
      setStale(Boolean(nextSeed));
      setError(null);
      setRawError(null);
      setRefreshing(false);
      setHydrated(Boolean(nextSeed));
    } else if (dataRef.current === null) {
      setHydrated(false);
    }
    void run("hydrate");
    // The explicit deps invalidate this resource even when its key is unchanged.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, enabled, ...deps]);

  const refresh = useCallback(() => run("refresh"), [run]);

  const setLocal = useCallback(
    (next: T) => {
      if (!key || !enabled) return;
      // An older network result must not undo an optimistic local update.
      request.current += 1;
      stateKeyRef.current = key;
      dataRef.current = next;
      setStateKey(key);
      setData(next);
      setHydrated(true);
      setRefreshing(false);
      setError(null);
      setRawError(null);
      void writeCache(key, next);
    },
    [enabled, key]
  );

  const currentKey = activeKey !== null && stateKey === activeKey;
  return {
    data: currentKey ? data : null,
    loading: activeKey !== null && (!currentKey || !hydrated),
    refreshing: currentKey && refreshing,
    stale: currentKey && stale,
    error: currentKey ? error : null,
    rawError: currentKey ? rawError : null,
    refresh,
    setLocal,
  };
}

/** A stable cache key for per-user, per-resource data. */
export function cacheKey(...parts: (string | number | null | undefined)[]): string {
  return parts.filter((part) => part !== null && part !== undefined && part !== "").join(":");
}


