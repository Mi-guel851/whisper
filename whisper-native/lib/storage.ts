import { readSecureSession,writeSecureSession,deleteSecureSession } from "./localFirst/secureSession";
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

/* A native MMKV call can throw after creation (corrupt file, ABI mismatch
   in a split APK, Nitro bridge half-registered). Latch the failure and
   degrade to the memory+AsyncStorage fallback instead of crashing startup:
   kvGet runs at module scope (app lock) and in render (theme). */
const NATIVE_FAILED = Symbol("mmkv-failed");
function nativeOp<T>(op: (store: MMKV) => T): T | typeof NATIVE_FAILED {
  const store = mmkv();
  if (!store) return NATIVE_FAILED;
  try { return op(store); } catch { instance = null; instanceFailed = true; return NATIVE_FAILED; }
}

/* Process-local fallback so a missing native module degrades to
   "cache lives for this run" instead of throwing at import time. */
const memory = new Map<string, string>();
// Track only pending disk reads; writes/removals cannot be undone by a late hydration.
const pendingReads = new Map<string, Set<{ invalidated: boolean }>>();
function invalidateReads(key: string) { for (const task of pendingReads.get(key) ?? []) task.invalidated = true; }

export function kvGet(key: string): string | null {
  const value = nativeOp((store) => store.getString(key) ?? null);
  if (value !== NATIVE_FAILED) return value;
  return memory.get(key) ?? null;
}

/** Durable fallback read: the synchronous API cannot hydrate AsyncStorage after a restart. */
export async function kvGetAsync(key: string): Promise<string | null> {
  const current = kvGet(key);
  if (current !== null || kvIsNative()) return current;
  const task = { invalidated: false };
  const reads = pendingReads.get(key) ?? new Set<{ invalidated: boolean }>(); reads.add(task); pendingReads.set(key, reads);
  try {
    const saved = await AsyncStorage.getItem(key);
    if (task.invalidated) return kvGet(key);
    if (saved !== null && !memory.has(key)) memory.set(key, saved);
    return memory.get(key) ?? null;
  } catch {
    return memory.get(key) ?? null;
  } finally { reads.delete(task); if (!reads.size) pendingReads.delete(key); }
}

/** Await the fallback write when data must survive process termination. */
export async function kvSetAsync(key: string, value: string): Promise<void> {
  invalidateReads(key);
  if (nativeOp((store) => store.set(key, value)) !== NATIVE_FAILED) return;
  memory.set(key, value);
  await AsyncStorage.setItem(key, value).catch(() => {});
}

/** Enumerate persisted fallback keys, not just keys written this process. */
export async function kvKeysAsync(prefix?: string): Promise<string[]> {
  const nativeKeys = nativeOp((store) => store.getAllKeys());
  const keys = nativeKeys === NATIVE_FAILED ? await AsyncStorage.getAllKeys().catch(() => [...memory.keys()]) : nativeKeys;
  return prefix ? keys.filter((key) => key.startsWith(prefix)) : [...keys];
}

/** Await durable removal in fallback mode. */
export async function kvDeleteAsync(key: string): Promise<void> {
  invalidateReads(key);
  if (nativeOp((store) => store.remove(key)) !== NATIVE_FAILED) return;
  memory.delete(key);
  await AsyncStorage.removeItem(key).catch(() => {});
}

export function kvSet(key: string, value: string): void {
  invalidateReads(key);
  if (nativeOp((store) => store.set(key, value)) !== NATIVE_FAILED) return;
  memory.set(key, value);
  /* Fallback hosts still deserve a session that survives a restart. */
  AsyncStorage.setItem(key, value).catch(() => {
    /* best-effort mirror; the in-process copy already served the write */
  });
}

export function kvDelete(key: string): void {
  invalidateReads(key);
  if (nativeOp((store) => store.remove(key)) !== NATIVE_FAILED) return;
  memory.delete(key);
  AsyncStorage.removeItem(key).catch(() => {
    /* best-effort mirror */
  });
}

export function kvKeys(prefix?: string): string[] {
  const nativeKeyList = nativeOp((store) => store.getAllKeys());
  const keys = nativeKeyList === NATIVE_FAILED ? [...memory.keys()] : nativeKeyList;
  return prefix ? keys.filter((key) => key.startsWith(prefix)) : [...keys];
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
  async getItem(key:string):Promise<string|null>{
    try{
      const secure=await readSecureSession(key);if(secure!==null)return secure;
      const legacy=kvGet(key)??await AsyncStorage.getItem(key).catch(()=>null);
      if(legacy!==null){await writeSecureSession(key,legacy).catch(()=>{});await kvDeleteAsync(key);await AsyncStorage.removeItem(key).catch(()=>{});}
      return legacy;
    }catch{ return kvGet(key); }
  },
  async setItem(key:string,value:string){try{await writeSecureSession(key,value);}catch{kvSet(key,value);return;}await kvDeleteAsync(key);await AsyncStorage.removeItem(key).catch(()=>{})},
  async removeItem(key:string){await deleteSecureSession(key).catch(()=>{});await kvDeleteAsync(key);await AsyncStorage.removeItem(key).catch(()=>{})},
};
