import { fetchTransactions, fetchWallet } from "./coins";
import {
  fetchFriendsBundle,
  friendsCacheAgeMs,
  writeFriendsBundleCache,
} from "./friendsBundle";
import { isOnline } from "./net";
import { cacheKey, peekCacheSync, writeCache } from "./offlineCache";
import type { CoinTransaction, Wallet } from "./types";

/**
 * DATA WARMING for the two far routes whose first paint is a network wait:
 * Friends and Coins.
 *
 * Bounded three ways, so a warm can never become a focus storm:
 *   1. TTL — a cache younger than `WARM_TTL_MS` is already warm; the warm
 *      is a no-op. (The screens keep their own revalidation: friends
 *      re-reads on focus after 20s, coins on mount/realtime. The warm only
 *      has to make the FIRST paint real, not keep the data live.)
 *   2. Single-flight — concurrent warms for one account join one promise,
 *      so a press-in racing the background stagger costs one read.
 *   3. Offline is a no-op — a warm must never burn a request the radio
 *      cannot carry, and a failure is invisible: the screen loads exactly
 *      as it did before, and the next warm may retry (the TTL stamp is the
 *      cache's own age, which a failed warm does not move).
 *
 * Both warms write the exact envelopes the screens seed from
 * (`friends` bundle, `coins:wallet` / `coins:history`), through the same
 * fetch functions the screens call — no second copy of a query to drift.
 */
export const WARM_TTL_MS = 45_000;

/** The coins screen's first history page (`FETCH_SIZE` in app/coins.tsx). */
const WALLET_HISTORY_PAGE = 20;

const inflight = new Map<string, Promise<void>>();

function singleFlight(key: string, run: () => Promise<void>): Promise<void> {
  const existing = inflight.get(key);
  if (existing) return existing;
  const promise = run()
    .catch(() => undefined)
    .finally(() => {
      if (inflight.get(key) === promise) inflight.delete(key);
    });
  inflight.set(key, promise);
  return promise;
}

function freshEnough(ageMs: number | null): boolean {
  return ageMs !== null && ageMs < WARM_TTL_MS;
}

/** Warm the friends roster bundle. Resolves when warm (or already warm). */
export function warmFriendsData(userId: string | null | undefined): Promise<void> {
  if (!userId || !isOnline()) return Promise.resolve();
  if (freshEnough(friendsCacheAgeMs(userId))) return Promise.resolve();
  return singleFlight(`friends:${userId}`, async () => {
    /* Re-check inside the flight: a screen refresh may have landed while
       this warm waited behind another one. */
    if (freshEnough(friendsCacheAgeMs(userId))) return;
    const bundle = await fetchFriendsBundle(userId);
    writeFriendsBundleCache(userId, bundle);
  });
}

/**
 * Warm the wallet: balance + first history page, under the coins screen's
 * seed keys. Deliberately no `ensureWallet` — that is an RPC write, and a
 * background warm must not write; a wallet that does not exist yet is
 * created by the coins screen itself, exactly as before. A null wallet
 * never overwrites a cached one.
 */
export function warmWalletData(userId: string | null | undefined): Promise<void> {
  if (!userId || !isOnline()) return Promise.resolve();
  const walletKey = cacheKey("coins:wallet", userId);
  if (freshEnough(peekCacheSync<Wallet>(walletKey)?.age ?? null)) return Promise.resolve();
  return singleFlight(`wallet:${userId}`, async () => {
    if (freshEnough(peekCacheSync<Wallet>(walletKey)?.age ?? null)) return;
    const [wallet, history] = await Promise.all([
      fetchWallet(userId),
      fetchTransactions(userId, WALLET_HISTORY_PAGE, 0),
    ]);
    if (wallet) void writeCache<Wallet>(walletKey, wallet);
    /* fetchTransactions answers [] on a failed read with nothing cached;
       an empty failure must not erase a good cached history. */
    const historyKey = cacheKey("coins:history", userId);
    if (history.length || !peekCacheSync<CoinTransaction[]>(historyKey)?.data?.length) {
      void writeCache<CoinTransaction[]>(historyKey, history);
    }
  });
}
