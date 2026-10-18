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
 * a feed that charges for conversation gets none. Pricing the post also puts a
 * cost on spam at the point spam enters.
 *
 * `FEED_REPLY_COST` stays as a named zero rather than being deleted: the charge
 * is derived from it in app/api/coins/feed-post/route.ts, so a future decision to
 * price replies again is one number here, not a re-plumbing.
 */
export const FEED_POST_COST = 5;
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