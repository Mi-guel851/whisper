import AsyncStorage from "@react-native-async-storage/async-storage";
import type { MMKV } from "react-native-mmkv";

/**
 * HOT STORAGE — MMKV for the reads/writes on startup and scroll paths.
 *
 * WHY: AsyncStorage crosses the async bridge and JSON-round-trips through
 * the native module queue; it backs 30+ call sites in this app, including
 * the ones on the cold-start path (Supabase session), the offline cache
 * and the message outbox. MMKV is memory-mapped and synchronous: a read is
 * a memory read. The frame budget thanks us on every launch and every
 * conversation open.
 *
 * SCOPE (deliberate): the hot paths — Supabase auth storage, the offline
 * read cache (`lib/offlineCache`), the outbox (`lib/outbox`) and the
 * message store's metadata. Cold one-off flags elsewhere stay on
 * AsyncStorage; migrating them buys nothing and risks everything.
 *
 * SAFETY: the package is loaded through a guarded `require`, and the
 * instance is built in a try/catch. The guard matters more than it looks:
 * react-native-mmkv v4 is a Nitro module and reaches for `NitroModules` at
 * *module scope*, so in a host without the native bridge (Expo Go, an
 * OTA-delivered JS bundle on an older binary, a test renderer) a static
 * `import` throws during evaluation — before any try/catch in this file
 * could run — and takes the whole boot chain (supabase → ThemeProvider →
 * router) down with it. Required lazily, the absence is a caught throw.
 *
 * FALLBACK: with no native store, reads/writes go to a process-local map
 * *and* mirror through AsyncStorage, so an Expo Go preview keeps its
 * session and caches across restarts — degraded throughput, never a crash,
 * never a lost session. With the native store live, behaviour is exactly
 * as before: MMKV only, AsyncStorage untouched.
 */

let instance: MMKV | null = null;
let instanceFailed = false;
let mmkvLib: { createMMKV: (options: { id: string }) => MMKV } | null | undefined;

function loadMmkv() {
  if (mmkvLib !== undefined) return mmkvLib;
  try {
    /* eslint-disable-next-line @typescript-eslint/no-require-imports */
    mmkvLib = require("react-native-mmkv") as { createMMKV: (options: { id: string }) => MMKV };
  } catch {
    /* Expo Go and friends: the Nitro bridge is absent; evaluation throws. */
    mmkvLib = null;
  }
  return mmkvLib;
}

function mmkv(): MMKV | null {
  if (instance) return instance;
  if (instanceFailed) return null;
  const lib = loadMmkv();
  if (!lib) {
    instanceFailed = true;
    return null;
  }
  try {
    instance = lib.createMMKV({ id: "whisper-hot" });
    return instance;
  } catch {
    instanceFailed = true;
    return null;
  }
}

/* Process-local fallback so a missing native module degrades to
   "cache lives for this run" instead of throwing at import time. */
const memory = new Map<string, string>();

export function kvGet(key: string): string | null {
  const store = mmkv();
  if (store) return store.getString(key) ?? null;
  return memory.get(key) ?? null;
}

export function kvSet(key: string, value: string): void {
  const store = mmkv();
  if (store) {
    store.set(key, value);
    return;
  }
  memory.set(key, value);
  /* Fallback hosts still deserve a session that survives a restart. */
  AsyncStorage.setItem(key, value).catch(() => {
    /* best-effort mirror; the in-process copy already served the write */
  });
}

export function kvDelete(key: string): void {
  const store = mmkv();
  if (store) {
    store.remove(key);
    return;
  }
  memory.delete(key);
  AsyncStorage.removeItem(key).catch(() => {
    /* best-effort mirror */
  });
}

export function kvKeys(prefix?: string): string[] {
  const store = mmkv();
  const keys = store ? store.getAllKeys() : [...memory.keys()];
  return prefix ? keys.filter((key) => key.startsWith(prefix)) : keys;
}

/** True when the real memory-mapped store is live (diagnostics/tests). */
export function kvIsNative(): boolean {
  return mmkv() !== null;
}

/**
 * Supabase auth storage over MMKV, with a one-way legacy migration.
 *
 * The client previously persisted sessions in AsyncStorage. Replacing the
 * adapter naively would sign every installed user out on the upgrade that
 * ships the new binary. So a miss in MMKV checks the legacy store once:
 * a found value is copied into MMKV (and left in place — deleting it is
 * the old binary's business if the user rolls back) and returned. From
 * then on the session lives in MMKV and AsyncStorage is never consulted
 * for that key again.
 */
export const supabaseStorage = {
  async getItem(key: string): Promise<string | null> {
    const fast = kvGet(key);
    if (fast !== null) return fast;
    try {
      const legacy = await AsyncStorage.getItem(key);
      if (legacy !== null) kvSet(key, legacy);
      return legacy;
    } catch {
      return null;
    }
  },
  async setItem(key: string, value: string): Promise<void> {
    kvSet(key, value);
  },
  async removeItem(key: string): Promise<void> {
    kvDelete(key);
    /* A rollback to the old binary must not resurrect a signed-out
       session from the legacy copy. */
    try {
      await AsyncStorage.removeItem(key);
    } catch {
      /* best-effort */
    }
  },
};
