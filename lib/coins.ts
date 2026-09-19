export const HINT_UNLOCK_COST = 40;
export const UNLOCK_CHAT_COST = 40;
/** Free tier: text messages up to this length are free; the per-conversation
    unlock (UNLOCK_CHAT_COST) removes the cap and enables media/voice. The
    database enforces the same number in the direct_messages insert policy
    (202609170001_chat_free_tier). */
export const FREE_MESSAGE_LIMIT = 500;
/** Free tier: a user may send this many messages per conversation for free.
    From the next one on, the database refuses the insert until they unlock
    the chat permanently for UNLOCK_CHAT_COST (202609190005). */
export const FREE_MESSAGE_COUNT = 100;
export const SEND_IMAGE_COST = 10;
export const SEND_VOICE_COST = 5;

/**
 * Public Feed pricing.
 *
 * These two used to be the other way round — posting free, replies 2 coins.
 * Inverted deliberately: a post is the act with reach (it goes to the whole feed
 * and carries the author's Whisper link), while a reply is the conversation, and
 * a feed that charges for conversation gets none. Pricing the post also puts a
 * cost on spam at the point spam enters.
 *
 * `FEED_REPLY_COST` stays as a named zero rather than being deleted: the charge
 * is derived from it in app/api/coins/feed-post/route.ts, so a future decision to
 * price replies again is one number here, not a re-plumbing.
 */
export const FEED_POST_COST = 2;
export const FEED_REPLY_COST = 0;

// Base pricing (before local-currency conversion):
//   Africa + India -> priced in NGN, 100 coins = ₦1,000
//   Everywhere else -> priced in USD, 100 coins = $1
export const NGN_PER_100_COINS = 1000;
export const USD_PER_100_COINS = 1;

export type CoinPackage = {
  coins: number;
  label: string;
  ngnAmount: number; // whole naira, charge currency for the NGN region
  usdAmount: number; // whole dollars, charge currency for the USD region
  popular?: boolean;
};

export const COIN_PACKAGES: CoinPackage[] = [
  { coins: 100, label: "Starter Pack", ngnAmount: 1000, usdAmount: 1 },
  { coins: 300, label: "Whisper Bundle", ngnAmount: 3000, usdAmount: 3, popular: true },
  { coins: 500, label: "Whisper Vault", ngnAmount: 5000, usdAmount: 5 },
  { coins: 1000, label: "Whisper Fortune", ngnAmount: 10000, usdAmount: 10 },
];

export function sanitizeGmailName(email?: string | null) {
  if (!email) return null;
  const firstPart = email.toLowerCase().split("@gmail.com")[0] ?? "";
  const lettersOnly = firstPart.replace(/[^a-z]/g, "");
  return lettersOnly || null;
}