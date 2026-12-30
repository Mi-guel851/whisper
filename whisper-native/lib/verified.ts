import { localAccount } from "./localFirst/account";
import { isOnline } from "./net";
import { loadVerifiedSnapshot, saveVerifiedSnapshot } from "./verifiedSnapshot";
import { reuseSet } from "./stableCollections";
import { armForegroundInterval } from "./foregroundInterval";
/**
 * VERIFICATION — the side-effect half: one shared store, one request per batch.
 *
 * `lib/verifiedCore.ts` holds the cache and the arithmetic; this file binds it
 * to Supabase and React. It is deliberately the same shape as
 * `lib/identity.ts#useAnonName`, which already solved exactly this problem for
 * display names: a module-level store, a coalesced fetch, and a hook that
 * subscribes instead of owning a query.
 *
 * WHAT IT FIXES
 *
 *   - the badge no longer blinks off and back when a screen mounts (nothing
 *     resets to `false` any more — unknown renders as no badge, and the last
 *     known answer is used immediately);
 *   - the same person shows the same badge everywhere, because there is one
 *     answer per id rather than one per component;
 *   - opening the inbox, a chat and the discover rail in the same second makes
 *     one round trip for the union of the ids they need, not three;
 *   - a failed request leaves the previous answer in place and does not mark
 *     anybody unverified.
 *
 * WHAT IT IS NOT
 *
 * It grants nothing. Every value here came from `verified_author_ids`, which
 * checks the row, the flag and a live expiry server-side. There is no optimistic
 * path: a badge is never shown before the server has said so, and none of this
 * can be used to make one appear.
 */
import { useEffect, useState } from "react";

import { supabase } from "./supabase";
import { fetchVerifiedAuthorBadgeRecords, type VerifiedBadgeRecord } from "./verification";
import type { BadgeType } from "../../shared/membership";
import {
  chunkIds,
  trimVerifiedEntries,
  VERIFIED_CACHE_LIMIT,
  createVerifiedCache,
  idsNeedingVerification,
  knownVerifiedIds,
} from "./verifiedCore";

const watchedIds = new Map<string, number>();
const cache = createVerifiedCache(undefined, VERIFIED_CACHE_LIMIT, id => watchedIds.has(id));
const badgeRecords = new Map<string, VerifiedBadgeRecord>();
const listeners = new Set<() => void>();

let snapshotOwner: string | null = null;
let snapshotTask: Promise<void> | null = null;
async function hydrateVerifiedSnapshot() {
 const owner = localAccount();
 if (snapshotOwner !== owner) { snapshotOwner = owner; snapshotTask = null; badgeRecords.clear(); cache.forget(); }
 if (!owner) return;
 if (!snapshotTask) {
  const task = loadVerifiedSnapshot(owner).then(records => {
   if (localAccount() !== owner || snapshotOwner !== owner) return;
   for (const [id, record] of records) if (!badgeRecords.has(id)) { badgeRecords.set(id, record); cache.set(id, true); }
   notify();
  }).catch(() => { if (snapshotTask === task) snapshotTask = null; });
  snapshotTask = task;
 }
 await snapshotTask;
}
function persistVerifiedSnapshot() {
 const owner = localAccount();
 if (owner && owner === snapshotOwner) void saveVerifiedSnapshot(owner, badgeRecords).catch(() => {});
}

/** Ids waiting for the next batch. */
let pending = new Set<string>();
/** The batch currently running, shared by every caller that joined it. */
let inFlight: Promise<void> | null = null;
/* Disarm functions from armForegroundInterval: both clocks below are
   foreground-gated, so a backgrounded app does not wake every 30s to expire
   badges nobody can see or re-ask the server about them. Returning to the
   foreground runs one catch-up tick of each. */
let stopExpiryTimer: (() => void) | null = null;

function notify() {
  for (const listener of listeners) listener();
}

function expireBadgeRecords() {
  let changed = false;
  const now = Date.now();
  for (const id of watchedIds.keys()) {
    const record = badgeRecords.get(id);
    if (!record) continue;
    if (new Date(record.expiresAt).getTime() <= now) {
      badgeRecords.delete(id);
      cache.set(id, false, now);
      changed = true;
    }
  }
  if (changed) { persistVerifiedSnapshot(); notify(); }
}
export function subscribeVerified(listener: () => void): () => void {
  listeners.add(listener);
  // A mounted screen must drop a paid badge at its server expiry, not keep a
  // stale positive until the next navigation. One shared clock, not per badge.
  // 30s, not 1s: the tick iterates every watched id (a full inbox is ~1,800)
  // and Date.parses each record, so a 1s clock was a permanent JS wake-up
  // for an expiry that is measured in days. The 30s refresh below re-asks
  // the server on the same cadence.
  if (!stopExpiryTimer) stopExpiryTimer = armForegroundInterval(expireBadgeRecords, 30_000);
  return () => {
    listeners.delete(listener);
    if (!listeners.size && stopExpiryTimer) { stopExpiryTimer(); stopExpiryTimer = null; }
  };
}
// One refresh clock for all mounted badges/lists. Per-row intervals wake
// frozen scenes and form a burst when many rows cross their TTL together.
let stopRefreshTimer: (() => void) | null = null;
function watchVerified(ids: readonly string[], listener: () => void): () => void {
  const unique = [...new Set(ids)];
  for (const id of unique) watchedIds.set(id, (watchedIds.get(id) ?? 0) + 1);
  const stop = subscribeVerified(listener);
  if (watchedIds.size && !stopRefreshTimer) stopRefreshTimer = armForegroundInterval(() => { void ensureVerified([...watchedIds.keys()]); }, 30_000);
  return () => {
    stop();
    for (const id of unique) {
      const count = (watchedIds.get(id) ?? 1) - 1;
      if (count > 0) watchedIds.set(id, count); else watchedIds.delete(id);
    }
    trimVerifiedEntries(badgeRecords, VERIFIED_CACHE_LIMIT, id => watchedIds.has(id), id => cache.forget(id));
    cache.trim();
    if (!watchedIds.size && stopRefreshTimer) { stopRefreshTimer(); stopRefreshTimer = null; }
  };
}
/** Membership changed/expired: re-ask the live authority for this account. */
export function invalidateVerifiedUser(userId: string): void {
  cache.forget(userId);
  badgeRecords.delete(userId);
  persistVerifiedSnapshot();
  pending.add(userId);
  notify();
  void ensureVerified([userId]);
}

/** `true` / `false` / `null` (never asked). Synchronous, render-safe. */
export function verifiedFor(userId: string | null | undefined): boolean | null {
  if (!userId) return null;
  if (isVerified(userId)) return true;
  if (badgeRecords.has(userId)) return false;
  return cache.readStale(userId);
}

/** What a badge renders from: only a confirmed `true` shows one. */
export function isVerified(userId: string | null | undefined): boolean {
  return cache.readStale(userId) === true && (!badgeRecords.has(userId!) || verifiedBadgeType(userId) !== null);
}

/** Records the signed-in account's own reconciled answer (see lib/account.ts). */
export function rememberVerified(userId: string | null | undefined, verified: boolean): void {
  if (!userId) return;
  const changed = cache.set(userId, verified);
  const badgeRemoved = !verified && badgeRecords.delete(userId);
  if (changed || badgeRemoved) { persistVerifiedSnapshot(); notify(); }
}

/** Clears one id, or everything on sign-out. */
export function forgetVerified(userId?: string): void {
  cache.forget(userId);
  if (userId === undefined) {
    pending = new Set<string>();
    badgeRecords.clear(); snapshotOwner = null; snapshotTask = null;
    notify();
  } else {
    badgeRecords.delete(userId);
    persistVerifiedSnapshot(); notify();
  }
}

async function runBatch(): Promise<void> {
  const batch = [...pending].slice(0, 200);
  for (const id of batch) pending.delete(id);
  if (batch.length === 0) return;
  for (const chunk of chunkIds(batch)) {
    const owner = localAccount();
    let records = new Map<string, VerifiedBadgeRecord>();
    try { records = await fetchVerifiedAuthorBadgeRecords(chunk); } catch { continue; }
    if (localAccount() !== owner) continue;
    const now = Date.now();
    const verified = new Set<string>();
    let badgeChanged = false;
    for (const [id, record] of records) {
      const previous = badgeRecords.get(id);
      if (!previous || previous.type !== record.type || previous.expiresAt !== record.expiresAt) badgeChanged = true;
      badgeRecords.set(id, record);
      if (new Date(record.expiresAt).getTime() > now) verified.add(id);
    }
    for (const id of chunk) if (!records.has(id) && badgeRecords.delete(id)) badgeChanged = true;
    const cacheChanged = cache.apply(chunk, verified);
    trimVerifiedEntries(badgeRecords, VERIFIED_CACHE_LIMIT, id => watchedIds.has(id), id => cache.forget(id));
    if (cacheChanged || badgeChanged) { persistVerifiedSnapshot(); notify(); }
  }
}

/**
 * Fetches any of these ids whose answer is missing or stale.
 *
 * Safe to call from every card and every screen: consecutive calls in the same
 * tick share one request, and a call that arrives while a batch is running
 * joins it. Resolves when the store has been updated; it never throws.
 */
export async function ensureVerified(ids: readonly (string | null | undefined)[]): Promise<void> {
  await hydrateVerifiedSnapshot();
  if (!isOnline()) return;
  const missing = [...new Set([...idsNeedingVerification(ids, cache), ...ids.filter((id): id is string => Boolean(id && cache.read(id) === true && !badgeRecords.has(id)))])];
  for (const id of missing) pending.add(id);
  if (pending.size === 0) return inFlight ?? Promise.resolve();

  if (!inFlight) {
    /* Deferred by one macrotask so the screens that mount together (a thread
       header, its inbox row, the discover rail) land in the same batch. */
    inFlight = new Promise<void>((resolve) => setTimeout(resolve, 0))
      .then(async () => {
        try {
          while (pending.size > 0) await runBatch();
        } catch {
          /* Offline: nothing is recorded, so the next mount asks again. */
        } finally {
          inFlight = null;
        }
      });
  }
  return inFlight;
}

/* ------------------------------------------------------------------ */
/* React bindings                                                      */
/* ------------------------------------------------------------------ */

/**
 * The badge state for one user, kept current across every surface.
 *
 * The first render already answers from the cache, so a person verified a
 * minute ago is verified in the first frame — no reset, no flicker.
 */
export function useVerified(userId: string | null | undefined): boolean {
  const [verified, setVerified] = useState(() => isVerified(userId));

  useEffect(() => {
    if (!userId) {
      setVerified(false);
      return;
    }
    setVerified(isVerified(userId));
    const unsubscribe = watchVerified([userId], () => setVerified(isVerified(userId)));
    void ensureVerified([userId]);
    /* Re-ask at the TTL rather than waiting for the screen to be remounted:
       the answer stays on screen, it is just no longer taken on trust. */
    return () => {
      unsubscribe();
    };
  }, [userId]);

  return verified;
}

/**
 * The badge state for one user, WITH "we don't know yet" preserved.
 *
 * `useVerified` collapses the three answers (verified / not / unknown) into
 * `false`, which is right for a badge — an unknown person simply gets no badge.
 * It is wrong for a *preference*: the settings screen now shows the
 * verified-only-messages row to everyone, enabled for a verified account and
 * locked for everyone else, and painting the locked state on someone whose
 * badge answer has not arrived yet would flash "you are not verified" at a
 * verified account for a round trip. `null` lets that screen wait one frame
 * instead of lying for one frame.
 */
export function useVerifiedState(userId: string | null | undefined): boolean | null {
  const [state, setState] = useState<boolean | null>(() => verifiedFor(userId));

  useEffect(() => {
    if (!userId) {
      setState(null);
      return;
    }
    setState(verifiedFor(userId));
    const unsubscribe = watchVerified([userId], () => setState(verifiedFor(userId)));
    void ensureVerified([userId]);
    return () => {
      unsubscribe();
    };
  }, [userId]);

  return state;
}

/**
 * The verified subset of a list, for screens that render many people.
 *
 * Returns a stable Set (only replaced when the store actually changes), so a
 * `useMemo` downstream is not invalidated by an unrelated notify.
 */
export function useVerifiedSet(ids: readonly (string | null | undefined)[]): Set<string> {
  /* The list identity changes every render; its membership usually does not. */
  const key = [...new Set(ids.filter((id): id is string => Boolean(id)))].sort().join("\u0000");
  const [set, setSet] = useState<Set<string>>(() => knownVerifiedIds(ids, cache));

  useEffect(() => {
    const wanted = key ? key.split("\u0000") : [];
    setSet(previous => reuseSet(previous, knownVerifiedIds(wanted, cache)));
    const unsubscribe = watchVerified(wanted, () => setSet(previous => reuseSet(previous, knownVerifiedIds(wanted, cache))));
    void ensureVerified(wanted);
    return () => {
      unsubscribe();
    };
    /* `key` is the membership of `ids`; depending on the array itself would
       re-run this effect on every parent render. */
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  return set;
}

export function verifiedBadgeType(userId: string | null | undefined): BadgeType | null {
  if (!userId) return null;
  const record = badgeRecords.get(userId);
  return record && new Date(record.expiresAt).getTime() > Date.now() ? record.type : null;
}
export function useVerifiedBadgeType(userId: string | null | undefined): BadgeType | null {
  const [snapshot, setSnapshot] = useState(() => ({ userId, type: verifiedBadgeType(userId) }));
  useEffect(() => {
    const update = () => setSnapshot(current => {
      const type = verifiedBadgeType(userId);
      return current.userId === userId && current.type === type ? current : { userId, type };
    });
    update();
    if (!userId) return;
    const unsubscribe = watchVerified([userId], update);
    void ensureVerified([userId]);
    return unsubscribe;
  }, [userId]);
  // Recycled rows must never paint the preceding identity's badge.
  return snapshot.userId === userId ? snapshot.type : verifiedBadgeType(userId);
}
