/**
 * Where external (Paystack) coin checkout may be offered.
 *
 * Whisper Coins are a virtual currency spent on in-app features, so the
 * store builds are bound by store billing rules: Google Play's Payments
 * policy requires Play Billing for virtual currencies and forbids leading
 * users to another payment method; Apple Guideline 3.1.1 requires IAP for
 * in-game currencies and feature unlocks. A Paystack checkout inside a
 * Play/App Store build is a rejection/removal risk, so external checkout
 * is offered ONLY where no store rule applies:
 *
 *   - the web (browser) — always;
 *   - a directly distributed Android APK (sideload / own download), when
 *     the build explicitly declares distribution "direct";
 *   - the Capacitor shell only under the same explicit direct declaration.
 *
 * iOS is never external-checkout eligible (there is no sideload channel),
 * and an undeclared native build defaults to store rules — fail closed.
 * The server enforces the same boundary (WHISPER_EXTERNAL_COIN_PAYMENTS);
 * this module only decides what the UI may show. In a gated build the UI
 * shows no prices and no link or steering toward buying elsewhere: the
 * balance, history, transfers and spending coins already owned all keep
 * working. See docs/COIN-PURCHASE-STORE-POLICY.md.
 */

export type CoinPurchaseSurface = "web" | "capacitor" | "native";

export interface CoinPurchaseContext {
  surface: CoinPurchaseSurface;
  /** "android" | "ios" | anything else; only meaningful off-web. */
  platform?: string | null;
  /** Build-time declaration: "direct" for own-distribution builds. */
  distribution?: string | null;
}

export function externalCoinPurchaseAllowed(context: CoinPurchaseContext): boolean {
  if (context.surface === "web") return true;
  if (context.distribution !== "direct") return false;
  if (context.surface === "capacitor") return true;
  return context.platform === "android";
}

/** The one neutral sentence a gated build shows. No prices, no steering. */
export const COIN_PURCHASE_UNAVAILABLE_MESSAGE =
  "Coin purchases aren't available in this app version. Your balance, transfers and history still work.";
