/**
 * THE ACCOUNT — identity, verification and balance, cached once.
 *
 * THE FLASH THIS FIXES
 *
 * Opening the feed drawer used to reset its verification state to `false`,
 * wait for the entrance animation to finish, and only then ask the database
 * for the profile and the badge. The first thing a signed-in user saw was
 * therefore "unverified, maybe no handle" — invented emptiness — followed by
 * the real values a frame or two later. The same pattern existed in the feed
 * hero and the home window: three components, three copies of the same three
 * queries, each starting from nothing.
 *
 * WHAT THIS IS
 *
 * One session-scoped store, hydrated from the read cache first (so a value we
 * already know is on screen in the first commit after mount), then reconciled
 * with the server in the background. Requests are deduplicated — opening the
 * drawer, the feed and the home window in the same second issues one profile
 * read, one wallet read and one verification read.
 *
 * WHAT IT IS NOT
 *
 * It does not grant verification. `verified` is `true` only after
 * `verified_author_ids` (a SECURITY DEFINER function that checks
 * `is_verified` and a live `verification_expires_at`) says so. Unknown is
 * `null`, and the UI renders no badge for unknown — never a guess, never a
 * client-controlled flag.
 */
import { AppState, type AppStateStatus } from "react-native";
import { useEffect, useSyncExternalStore } from "react";

import { shouldRevalidate } from "./freshness";
import { forgetVerified, rememberVerified } from "./verified";
import { peekCacheSync, readCache, writeCache } from "./offlineCache";
import { fetchProfile } from "./profile";
import { supabase } from "./supabase";
import { fetchWallet } from "./coins";
import type { Profile, Wallet } from "./types";

export type AccountSnapshot = {
  userId: string | null;
  profile: Profile | null;
  /** `true`/`false` from the server (or its cached answer); `null` unknown. */
  verified: boolean | null;
  balance: number | null;
  /** Epoch ms of the last successful server reconciliation, 0 when never. */
  syncedAt: number;
};

const EMPTY: AccountSnapshot = {
  userId: null,
  profile: null,
  verified: null,
  balance: null,
  syncedAt: 0,
};

/** How long a cached answer is trusted without a revalidation on focus. */
export const ACCOUNT_FRESH_MS = 60_000;

let current: AccountSnapshot = EMPTY;
const listeners = new Set<() => void>();
let inFlight: Promise<void> | null = null;
let verificationInFlight: Promise<boolean | null> | null = null;
let lastHydratedUser: string | null = null;
let appStateSubscription: { remove: () => void } | null = null;

function notify() {
  for (const listener of listeners) listener();
}

function update(next: Partial<AccountSnapshot>, userId: string) {
  if (current.userId !== userId) return;
  const merged = { ...current, ...next, userId };
  if (
    merged.profile === current.profile &&
    merged.verified === current.verified &&
    merged.balance === current.balance &&
    merged.syncedAt === current.syncedAt
  ) {
    return;
  }
  current = merged;
  persistAccount(userId);
  notify();
}

export function subscribeAccount(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function accountSnapshotFor(userId: string | null | undefined): AccountSnapshot {
  if (!userId || current.userId !== userId) return EMPTY;
  return current;
}

export function accountSnapshot(): AccountSnapshot {
  return current;
}

function verifiedCacheKey(userId: string) {
  return `account-verified:${userId}`;
}

/**
 * The whole snapshot, in one entry.
 *
 * The three separate keys below are what earlier builds wrote and are still
 * read (a device upgrading in place keeps its handle and badge on the first
 * launch after the update). This key is what new builds write, because the
 * drawer, the hero and the profile header all want the same three values and
 * three reads gave them three independent chances to arrive a frame apart.
 */
function accountCacheKey(userId: string) {
  return `account:${userId}`;
}

type CachedAccount = Pick<AccountSnapshot, "profile" | "verified" | "balance">;

/** What may be written to disk: identity and balance, never a derived flag. */
function persistAccount(userId: string): void {
  if (current.userId !== userId) return;
  const snapshot: CachedAccount = {
    // Never write the real chat name into a shared or offline snapshot.
    profile: current.profile ? { ...current.profile, display_name: null } : null,
    verified: current.verified,
    balance: current.balance,
  };
  void writeCache(accountCacheKey(userId), snapshot);
}

/**
 * The server's answer for one user, deduplicated. Returns `null` when the
 * deployment or connection could not answer — callers keep the cached value
 * instead of turning an unknown into "not verified".
 */
export function refreshAccountVerification(userId: string): Promise<boolean | null> {
  if (verificationInFlight) return verificationInFlight;
  verificationInFlight = (async () => {
    try {
      const { data, error } = await supabase.rpc("verified_author_ids", { ids: [userId] });
      if (error || !Array.isArray(data)) return null;
      const verified = (data as string[]).includes(userId);
      update({ verified }, userId);
      /* One answer, published to the shared store, so the account's own badge
         is the same value the feed, drawer and composer read. */
      rememberVerified(userId, verified);
      void writeCache(verifiedCacheKey(userId), verified);
      return verified;
    } catch {
      return null;
    } finally {
      verificationInFlight = null;
    }
  })();
  return verificationInFlight;
}

/** The server-confirmed value from an existing verification flow (own status,
 *  an approved application). Never call this with a client-guessed value. */
export function setAccountVerification(userId: string, verified: boolean): void {
  if (current.userId !== userId) return;
  update({ verified }, userId);
  rememberVerified(userId, verified);
  void writeCache(verifiedCacheKey(userId), verified);
}

/** A profile edit has already been saved; reflect it in the shared identity. */
export function patchAccountProfile(userId: string, patch: Partial<Profile>): void {
  if (current.userId !== userId) return;
  update({ profile: current.profile ? { ...current.profile, ...patch } : ({ id: userId, ...patch } as Profile) }, userId);
}

/** An authoritative wallet read (or a confirmed transfer) updated the balance. */
export function setAccountBalance(userId: string, balance: number): void {
  if (current.userId !== userId) return;
  update({ balance }, userId);
}

function hydrateFromCache(userId: string): void {
  /* THE SNAPSHOT FIRST — synchronously. peekCacheSync reads through to
     MMKV, so even a cold process seeds the first paint when an entry is
     there; the key is per-user, so another account's snapshot can never
     seed this one. (Private-snapshot entries live in the encrypted DB and
     miss here by design; the async read below still lands them.) */
  const cached = peekCacheSync<CachedAccount>(accountCacheKey(userId));
  if (cached?.data) seedFromCached(userId, cached.data);

  void readCache<CachedAccount>(accountCacheKey(userId)).then((entry) => {
    if (entry?.data) seedFromCached(userId, entry.data);
  });
  /* Pre-v2 profile caches once contained raw real names. The schema migration
     wipes them; never hydrate that legacy key again, even on an offline launch. */
  void readCache<boolean>(verifiedCacheKey(userId)).then((entry) => {
    if (entry && typeof entry.data === "boolean" && current.userId === userId && current.verified === null) {
      update({ verified: entry.data }, userId);
    }
  });
  void readCache<Wallet>(`wallet:${userId}`).then((entry) => {
    if (entry?.data && typeof entry.data.balance === "number" && current.userId === userId && current.balance === null) {
      update({ balance: entry.data.balance }, userId);
    }
  });
}

/** Fills only the values the store does not already know. A fresher server
 *  answer is never overwritten by a cache entry that resolved after it. */
function seedFromCached(userId: string, cached: CachedAccount): void {
  if (current.userId !== userId) return;
  const next: Partial<AccountSnapshot> = {};
  if (!current.profile && cached.profile) next.profile = { ...cached.profile, display_name: null };
  if (current.verified === null && typeof cached.verified === "boolean") {
    next.verified = cached.verified;
    /* The disk value was written only after the server confirmed it, so it is
       an answer, not a guess. Publishing it to the shared store means the
       composer opens with the right limits and the drawer shows the badge on
       the first frame of an offline launch. */
    if (cached.verified) rememberVerified(userId, true);
  }
  if (current.balance === null && typeof cached.balance === "number") next.balance = cached.balance;
  if (Object.keys(next).length > 0) update(next, userId);
}

async function reconcile(userId: string): Promise<void> {
  const [profile, wallet] = await Promise.all([
    fetchProfile(userId).catch(() => null),
    fetchWallet(userId).catch(() => null),
    refreshAccountVerification(userId),
  ]);
  if (current.userId !== userId) return;
  /* A FAILED READ IS NOT A FRESH ONE. `syncedAt` used to advance even when both
     queries rejected, which told the next focus (and the app-resume path) that
     this account had been reconciled seconds ago — so an offline launch kept
     the empty values for a full minute after the network came back. Only a real
     answer moves the clock; a failure leaves the cached snapshot in place and
     eligible for the next attempt. */
  const answered = profile !== null || wallet !== null;
  update(
    {
      profile: profile ?? current.profile,
      balance: wallet?.balance ?? current.balance,
      ...(answered ? { syncedAt: Date.now() } : {}),
    },
    userId
  );
}

/**
 * Starts (or resumes) the store for a signed-in user. Safe to call from every
 * consumer: the first call hydrates from disk, and concurrent calls share one
 * reconciliation.
 */
export function hydrateAccount(userId: string, options: { force?: boolean } = {}): Promise<void> {
  ensureAppStateListener();
  if (current.userId !== userId) {
    current = { ...EMPTY, userId };
    notify();
    lastHydratedUser = userId;
    hydrateFromCache(userId);
  } else if (lastHydratedUser !== userId) {
    lastHydratedUser = userId;
    hydrateFromCache(userId);
  }

  if (!options.force && current.syncedAt > 0 && !shouldRevalidate(current.syncedAt, ACCOUNT_FRESH_MS)) {
    return Promise.resolve();
  }
  if (inFlight) return inFlight;
  inFlight = reconcile(userId).finally(() => {
    inFlight = null;
  });
  return inFlight;
}

/** Sign-out / account switch: nothing from the previous account survives. */
export function resetAccount(): void {
  lastHydratedUser = null;
  inFlight = null;
  verificationInFlight = null;
  /* The verification store is session-scoped too: the next account on this
     phone must not inherit a badge (or a "not verified" verdict) from the
     previous one. */
  forgetVerified();
  if (current === EMPTY) return;
  current = EMPTY;
  notify();
}

function ensureAppStateListener() {
  if (appStateSubscription) return;
  appStateSubscription = AppState.addEventListener("change", (state: AppStateStatus) => {
    if (state !== "active") return;
    const userId = current.userId;
    if (!userId) return;
    if (!shouldRevalidate(current.syncedAt, ACCOUNT_FRESH_MS)) return;
    void hydrateAccount(userId, { force: true });
  });
}

/**
 * The React binding. Returns the cached snapshot synchronously; hydration and
 * the background refresh run in an effect, so the first paint never waits.
 */
export function useAccount(userId: string | null | undefined): AccountSnapshot {
  useEffect(() => {
    if (userId) void hydrateAccount(userId);
    else resetAccount();
  }, [userId]);

  return useSyncExternalStore(
    subscribeAccount,
    () => accountSnapshotFor(userId),
    () => accountSnapshotFor(userId)
  );
}
