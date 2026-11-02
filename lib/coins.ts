export const HINT_UNLOCK_COST = 40;
export const UNLOCK_CHAT_COST = 40;
/** Free tier: the length ceiling on a free message. The per-conversation
    unlock (UNLOCK_CHAT_COST) lifts it. Attachments are NOT gated by this — a
    photo or a voice note is free of the unlock inside the allowance and pays
    its own SEND_IMAGE_COST / SEND_VOICE_COST instead, which is what
    202610180001 made the policy say (it used to demand the unlock for any row
    with media_url set, while both clients attach through image_path/audio_path
    and leave media_url null). The database enforces the number in the
    direct_messages insert policy (202609170001 + 202610180001). */
export const FREE_MESSAGE_LIMIT = 500;
/** Free tier: a user may send this many messages per conversation for free.
    From the next one on, the database refuses the insert until they unlock
    the chat permanently for UNLOCK_CHAT_COST (202609190005). */
export const FREE_MESSAGE_COUNT = 100;
export const SEND_IMAGE_COST = 10;
/**
 * The price the server actually charges. `public.send_voice_note`
 * (202608070001) hard-codes `voice_cost := 20` and refuses the send below it,
 * so this constant is not a price we set — it is a copy of the price the
 * database sets, and it has to agree. While it read 5, a user with 5–19 coins
 * was told "5", passed the client's own balance check, and then met
 * "You need 20 coins to send a voice note." from the RPC. whisper-native has
 * carried 20 throughout for exactly that reason (see its lib/coins.ts).
 *
 * If 5 is the price you want, change it in the function — the RPC is the gate,
 * and a client-only discount is a mismatch, not a deal.
 */
export const SEND_VOICE_COST = 20;

/**
 * Public Feed pricing.
 *
 * These two used to be the other way round — posting free, replies 2 coins.
 * Inverted deliberately: a post is the act with reach (it goes to the whole feed
 * and carries the author's Whisper link), while a reply is the conversation, and
 * a feed that charges for conversation gets none.
 *
 * PRICING AS OF 2026-10-18: the words are free, the picture is not.
 * `FEED_POST_COST` was 5 for every root post, which charged a person for typing
 * and made the composer's own "Post · 5" the first thing a new account (0 coins,
 * no signup grant) hit — so the feed read as locked rather than as priced. Now a
 * post or a reply of pure text costs nothing, and the only paid act on the feed
 * is publishing with photos attached: `FEED_PHOTO_POST_COST`, once per post, at
 * any number of photos. Both clients derive the charge from the presence of
 * attachments (app/api/coins/feed-post/route.ts is the single enforcement point
 * both of them call), so the composer's label and the wallet's debit cannot
 * disagree.
 *
 * The trade is stated plainly: pricing the post was also the feed's blunt spam
 * brake, and that job now belongs entirely to the moderation engine, the
 * per-user publish cooldown and the week-long expiry. Photos keep a price because
 * they are the heavy asset and the one that carries other people's faces.
 *
 * `FEED_REPLY_COST` stays as a named zero rather than being deleted: the charge
 * is derived from the shape of the post in app/api/coins/feed-post/route.ts, so a
 * future decision to price text again is one number here, not a re-plumbing.
 */
export const FEED_POST_COST = 0;
export const FEED_PHOTO_POST_COST = 20;
export const FEED_REPLY_COST = 0;

/**
 * The price of publishing on the Public Feed, given what is attached.
 *
 * One function rather than a ternary at each call site, because the number is
 * read by the composer's own button, by the coin debit and by the refund, and a
 * fourth time by the native app: three of those agreeing and the fourth drifting
 * is exactly the "you told me Free and charged me 20" class of bug. The web
 * server route imports it, so even the refusal the client cannot see is derived
 * from the same line.
 */
export function feedPostCost(imageCount: number, isReply = false): number {
  return imageCount > 0 ? FEED_PHOTO_POST_COST : isReply ? FEED_REPLY_COST : FEED_POST_COST;
}

// Base pricing (before local-currency conversion):
//   Africa + India -> priced in NGN, 100 coins = ₦1,000
//   Everywhere else -> priced in USD, 100 coins = $1
export const NGN_PER_100_COINS = 1000;
export const USD_PER_100_COINS = 1;

/**
 * The noun, in one place.
 *
 * The unit a pill prints, the name an accessible label uses and the title a
 * store page carries were each typed at their own call site, which is how a
 * wallet ends up called "Whisper coins", "Coins" and "Credits" on three screens
 * of one product. `whisper-native/lib/coins.ts` re-declares the same pair: the
 * two clients are separate packages, so the constants are mirrored and pinned by
 * `whisper-native/tests/native-coin-premium-fintech.test.mjs`, not imported.
 */
export const COIN_NAME = "Whisper Coins";
export const COIN_UNIT = "Coins";

/**
 * CUSTOM COIN PURCHASING (2026-11-02).
 *
 * There are no fixed coin bundles any more: the buyer types a whole coin
 * quantity into the "Enter Coin Amount" field, and the price is derived from
 * the one central rate below — never from a package table, never from a
 * client-calculated payment amount. The server recomputes the expected charge
 * from these same constants in `lib/paystack/shared.ts` (validateAmount) and
 * refuses a gateway amount that does not match, so a tampered amount is a
 * rejected payment, not a cheap purchase.
 *
 *   - NGN region (Africa + India): 100 coins = ₦1,000 → ₦10 per coin.
 *   - USD region (everywhere else): 100 coins = $1 → $0.01 per coin, charged
 *     to Paystack in NGN at the live rate (this merchant account only has the
 *     NGN channel active; the card network does the real conversion).
 */

/** Smallest whole-coin purchase. New checkouts below this are refused
    server-side (app/api/paystack/credit.ts); already-settled legacy payments
    keep redeeming at their original amounts. */
export const MIN_COIN_PURCHASE = 1000;
/** HARD CAP per single payment — a technical ceiling, NOT a product maximum.
    The product rule is minimum-only (any whole number >= MIN_COIN_PURCHASE);
    this bound exists because credit_verified_payment's integer-column guard
    rejects coin_amount above it and Paystack's own per-transaction NGN ceiling
    sits at the same place (₦10/coin x 1,000,000 = ₦10M). Enforced server-side
    in app/api/paystack/credit.ts; larger totals are simply multiple payments. */
export const HARD_CAP_COIN_PURCHASE = 1000000;

/** True for any whole-number coin quantity at or above the minimum. */
export function isPurchasableCoinAmount(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= MIN_COIN_PURCHASE
  );
}

/**
 * Parses the "Enter Coin Amount" field. Accepts grouping separators users
 * paste in ("1,500", "1 500"), rejects anything that is not a plain run of
 * digits — decimals, signs, exponents — and returns null for the empty
 * field so the caller can distinguish "nothing typed" from "invalid".
 */
export function parseCoinAmountInput(raw: string): number | null {
  const cleaned = raw.replace(/[,\s]/g, "");
  if (!/^\d+$/.test(cleaned)) return null;
  const value = Number(cleaned);
  return Number.isSafeInteger(value) ? value : null;
}

/**
 * The base price of a coin quantity at the central rate, BEFORE any FX —
 * the NGN figure for the NGN region, the USD figure everywhere else. This is
 * the only place the rate is applied to a quantity; the charge and the
 * display price both derive from it.
 */
export function basePriceForCoins(
  coins: number,
  ngnRegion: boolean
): { amount: number; currency: "NGN" | "USD" } {
  return ngnRegion
    ? { amount: (coins / 100) * NGN_PER_100_COINS, currency: "NGN" }
    : { amount: (coins / 100) * USD_PER_100_COINS, currency: "USD" };
}

/** Which price list a charge was computed from (recorded in the gateway
    metadata; the server validates the amount against the matching list). */
export type ChargeRegion = "ngn" | "usd_via_ngn";

/**
 * The amount Paystack is asked to charge, in KOBO. The charge currency is
 * always NGN (the merchant account's only active channel): NGN-region buyers
 * pay the flat naira price, everyone else's USD price is converted at
 * `ngnPerUsd` — the live rate the server uses for the same computation when it
 * validates the charge. Rounded to whole kobo; the NGN arm is exact because
 * the rate is a whole number of kobo per coin.
 */
export function chargeKoboForCoins(
  coins: number,
  region: ChargeRegion,
  ngnPerUsd: number
): number {
  const base = basePriceForCoins(coins, region === "ngn");
  if (base.currency === "NGN") return Math.round(base.amount * 100);
  return Math.round(base.amount * ngnPerUsd * 100);
}

export function sanitizeGmailName(email?: string | null) {
  if (!email) return null;
  const firstPart = email.toLowerCase().split("@gmail.com")[0] ?? "";
  const lettersOnly = firstPart.replace(/[^a-z]/g, "");
  return lettersOnly || null;
}