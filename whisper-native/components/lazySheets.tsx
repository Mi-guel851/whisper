import { lazy } from "react";

/**
 * LAZY SHEETS — the heavy overlays, split out of their host screens.
 *
 * The coins screen statically imported its transfer, receipt and
 * verification sheets (plus the flying-coins flourish), and the profile
 * screen its account-options and verification sheets: every one of those
 * modules evaluated with the host route, on the push transition, for
 * overlays most visits never open. Each dynamic import below defers its
 * module's evaluation to first open — or earlier, to the press-in / idle
 * preloads the hosts wire — never to first paint. (Metro ships one
 * Hermes bundle; the win is deferred evaluation, not a smaller file.)
 *
 * Hosts mount these opened-once (mount on first open, retain for the
 * slide-down exit) inside a `Suspense` with a null fallback: the sheet's
 * own entrance is the loading state, and a chunk that was preloaded on
 * press-in is already evaluated by the time the finger lifts.
 *
 * The preload functions are the same imports the lazy components use, so
 * a preload and a later open join one module load. They swallow failures:
 * a failed preload only means the open pays the load itself.
 */

const loadTransferCoinsSheet = () =>
  import("@/components/TransferCoinsSheet").then((mod) => ({ default: mod.TransferCoinsSheet }));
const loadCoinReceiptSheet = () =>
  import("@/components/CoinReceiptSheet").then((mod) => ({ default: mod.CoinReceiptSheet }));
const loadVerificationSheet = () =>
  import("@/screens/profile/VerificationSheet").then((mod) => ({ default: mod.VerificationSheet }));
const loadAccountOptionsSheet = () =>
  import("@/screens/profile/AccountOptionsSheet").then((mod) => ({ default: mod.AccountOptionsSheet }));
const loadFlyingCoins = () =>
  import("@/components/coins/FlyingCoins").then((mod) => ({ default: mod.FlyingCoins }));

export const LazyTransferCoinsSheet = lazy(loadTransferCoinsSheet);
export const LazyCoinReceiptSheet = lazy(loadCoinReceiptSheet);
export const LazyVerificationSheet = lazy(loadVerificationSheet);
export const LazyAccountOptionsSheet = lazy(loadAccountOptionsSheet);
export const LazyFlyingCoins = lazy(loadFlyingCoins);

export function preloadTransferCoinsSheet(): void {
  void loadTransferCoinsSheet().catch(() => undefined);
}
export function preloadCoinReceiptSheet(): void {
  void loadCoinReceiptSheet().catch(() => undefined);
}
export function preloadVerificationSheet(): void {
  void loadVerificationSheet().catch(() => undefined);
}
export function preloadAccountOptionsSheet(): void {
  void loadAccountOptionsSheet().catch(() => undefined);
}
export function preloadFlyingCoins(): void {
  void loadFlyingCoins().catch(() => undefined);
}
