import AsyncStorage from "@react-native-async-storage/async-storage";

import {
  drainIntents,
  enqueueIntent,
  intentKey,
  type Intent,
  type IntentQueue,
} from "./intentQueueCore";
import { isOnline, isTransportError, onForeground, onReconnect } from "./net";

/**
 * THE GLOBAL INTENT OUTBOX — the shell around `intentQueueCore`.
 *
 * Every optimistic boolean control in the app (a like today) follows the same
 * rule. The screen flips on the tap. The intent is recorded here, persisted,
 * and sent in the background. A refused intent rolls the screen back to the
 * server state and says so. A transport failure keeps the intent queued, to be
 * sent on reconnect or foreground, so an offline tap is not lost.
 *
 * Each kind registers two things, once, at module load:
 *   - an executor, which performs the desired-state write, and
 *   - a rollback, which restores the screen for one target.
 *
 * Kinds with no executor cannot be queued. That is the guard against a toggle
 * being replayed (see `intentQueueCore.ts`).
 */

const STORAGE_KEY = "whisper-intents-v1";

export type IntentExecutorFn = (targetId: string, desired: boolean, ownerId: string) => Promise<void>;
export type IntentRollbackFn = (targetId: string, restoredValue: boolean) => void;

const executors = new Map<string, IntentExecutorFn>();
/* Kinds whose executor module is not evaluated until first use (chunk B):
   the root layout registers a loader instead of statically importing the
   feed graph for a like executor a logged-out launch cannot run. */
const lazyExecutors = new Map<string, () => void>();
function ensureExecutor(kind: string): void {
  if (executors.has(kind)) return;
  const load = lazyExecutors.get(kind);
  if (load) { lazyExecutors.delete(kind); load(); }
}
const rollbacks = new Map<string, Set<IntentRollbackFn>>();
const listeners = new Set<() => void>();

let queue: IntentQueue = [];
let loaded = false;
let owner: string | null = null;
let seq = 0;
let flushing = false;
let flushAgain = false;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let retryDelay = 2000;
function scheduleRetry() {
  if (retryTimer) clearTimeout(retryTimer);
  retryTimer = null;
  if (!queue.some(intent => intent.ownerId === owner)) { retryDelay = 2000; return; }
  if (!started || !owner || !isOnline()) return;
  retryTimer = setTimeout(() => {
    retryTimer = null;
    void flushIntents();
  }, retryDelay);
  retryDelay = Math.min(retryDelay * 2, 30000);
}

/* Tiny sync wrapper so the core's store is synchronous. Persisting happens behind it. */
const store = {
  get: () => queue,
  set: (next: IntentQueue) => {
    queue = next;
    void persist();
    emit();
  },
};

function emit() {
  for (const listener of [...listeners]) {
    try { listener(); } catch { console.warn("[intents] listener failed"); }
  }
}

async function persist() {
  try {
    await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(queue));
  } catch (error) {
    console.warn("[intents] persist failed:", error);
  }
}

export async function loadIntents(): Promise<void> {
  if (loaded) return;
  loaded = true;
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Intent[];
      if (Array.isArray(parsed)) {
        const stored = parsed.filter((item) => typeof item?.key === "string" && typeof item.desired === "boolean");
        /* A tap recorded before this load finished is newer than anything stored:
           keep it, and let it replace the stored entry for the same key. */
        const liveKeys = new Set(queue.map((item) => item.key));
        queue = [...stored.filter((item) => !liveKeys.has(item.key)), ...queue];
        seq = queue.reduce((max, item) => Math.max(max, item.seq), seq);
      }
    }
  } catch {
    /* A corrupt queue is dropped, not replayed. Nothing in it has been half-applied to a server. */
    queue = [];
  }
  emit();
}

/** Set on sign-in, cleared on sign-out. Only this account's intents are sent. */
export function setIntentOwner(userId: string | null): void {
  owner = userId;
  if (userId) void flushIntents();
}

export function registerIntentKind(kind: string, execute: IntentExecutorFn): void {
  executors.set(kind, execute);
}

/** Registers a kind whose executor registers itself when `load` runs. */
export function registerLazyIntentKind(kind: string, load: () => void): void {
  if (!executors.has(kind)) lazyExecutors.set(kind, load);
}

/** Registers a rollback for a kind. Returns the unregister function. */
export function onIntentRollback(kind: string, rollback: IntentRollbackFn): () => void {
  let set = rollbacks.get(kind);
  if (!set) {
    set = new Set();
    rollbacks.set(kind, set);
  }
  set.add(rollback);
  return () => {
    rollbacks.get(kind)?.delete(rollback);
  };
}

export function subscribeIntents(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getIntents(): IntentQueue {
  return queue;
}

/** Whether a tap on this target is still waiting to reach the server. */
export function hasPendingIntent(kind: string, targetId: string, ownerId: string | null): boolean {
  if (!ownerId) return false;
  const key = intentKey(kind, ownerId, targetId);
  return queue.some((intent) => intent.key === key);
}

/**
 * Records the user's tap and sends it in the background. Synchronous from the
 * caller's view: the screen has already changed by the time this returns.
 */
export function recordIntent(kind: string, targetId: string, desired: boolean, ownerId: string): void {
  ensureExecutor(kind);
  if (!executors.has(kind)) {
    throw new Error(`[intents] no executor registered for "${kind}"; a toggle must not be queued`);
  }
  seq += 1;
  store.set(enqueueIntent(queue, { kind, ownerId, targetId, desired, seq, now: Date.now() }));
  void flushIntents();
}

/**
 * Sends everything queued for the signed-in account. Safe to call at any time;
 * overlapping calls coalesce into one drain plus one re-run.
 */
export async function flushIntents(): Promise<void> {
  if (flushing) {
    flushAgain = true;
    return;
  }
  if (!owner || !isOnline()) return;
  flushing = true;
  try {
    await loadIntents();
    if (!owner || !isOnline() || queue.length === 0) return;
    for (const intent of queue) ensureExecutor(intent.kind);
    do {
      flushAgain = false;
      const result = await drainIntents(
        store,
        async (intent) => {
          const execute = executors.get(intent.kind);
          if (!execute) throw new Error(`no executor for ${intent.kind}`);
          await execute(intent.targetId, intent.desired, intent.ownerId);
        },
        {
          ownerId: owner,
          isOnline,
          isTransport: isTransportError,
          errorMessage: (error) => (error instanceof Error ? error.message : String(error)),
        },
      );

      for (const refusal of result.refused) {
        if (!refusal.rollback) continue;
        const restored = !refusal.intent.desired;
        for (const rollback of rollbacks.get(refusal.intent.kind) ?? []) {
          rollback(refusal.intent.targetId, restored);
        }
        console.warn(`[intents] ${refusal.intent.kind} refused:`, refusal.error);
      }
    } while (flushAgain && isOnline());
  } finally {
    flushing = false;
    scheduleRetry();
  }
}

let started = false;

/** Wires reconnect and foreground to a flush. Call once from the root layout. */
export function startIntentQueue(): () => void {
  if (started) return () => {};
  started = true;
  const offReconnect = onReconnect(() => void flushIntents());
  const offForeground = onForeground(() => void flushIntents());
  return () => {
    started = false;
    if (retryTimer) clearTimeout(retryTimer);
    retryTimer = null;
    offReconnect();
    offForeground();
  };
}

