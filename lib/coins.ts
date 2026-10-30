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