import { cached, cacheKey } from "./offlineCache";
import { supabase } from "./supabase";
import type { CoinTransaction, Wallet } from "./types";

/**
 * Coins: the wallet, the prices, and the transfer rules.
 *
 * Most prices mirror the web app, and both clients now read the deployed
 * `send_voice_note` RPC's 20-coin charge (the web one carried a legacy 5 until
 * 2026-10-18). These are not purely display values: showing a different number
 * than the server bills reads as theft. The coin-purchase rate matters for a
 * different reason: `/api/paystack/verify` recomputes the expected charge
 * from these same constants for the coin QUANTITY the charge claims and
 * refuses an amount that does not match, so these numbers are part of a
 * security check.
 */

export const HINT_UNLOCK_COST = 40;
export const UNLOCK_CHAT_COST = 40;
/** Free messages per conversation before the permanent unlock is required. */
export const FREE_MESSAGE_COUNT = 100;
export const SEND_IMAGE_COST = 10;
/**
 * The price `send_voice_note` charges, which is the only price that exists:
 * the function raises 'You need 20 coins to send a voice note.' below it, and
 * it is not configurable from a client. lib/coins.ts (web) reads 20 for the
 * same reason.
 */
export const SEND_VOICE_COST = 20;
/** Text is free on the Public Feed; photos are the priced act — 20 coins once
 *  per post, at any number of photos. Mirrors lib/coins.ts (web) and the server
 *  that both clients post through (`/api/coins/feed-post` derives the debit from
 *  the same three numbers), so this label and that charge cannot disagree. */
export const FEED_POST_COST = 0;
export const FEED_PHOTO_POST_COST = 20;
export const FEED_REPLY_COST = 0;

/** The composer's price, derived the same way the server derives the debit. */
export function feedPostCost(imageCount: number, isReply = false): number {
  return imageCount > 0 ? FEED_PHOTO_POST_COST : isReply ? FEED_REPLY_COST : FEED_POST_COST;
}

/**
 * Personalization prices (202610180004). The server is the rule — these are
 * the numbers the UI shows, and every purchase RPC also receives the number
 * its screen displayed so the server can refuse a mismatch (WH201). Showing a
 * different number than the server bills reads as theft; sending a different
 * number than was shown is how a mismatch gets caught.
 */
/** One-time unlock for importing your own notification sound. */
export const CUSTOM_SOUND_UNLOCK_COST = 20;
/** First-time price of each additional chat bubble style (aurora is free). */
export const BUBBLE_STYLE_COST = 5;

/** 100 coins = ₦1,000 in the NGN region, or $1 elsewhere. */
export const NGN_PER_100_COINS = 1000;
export const USD_PER_100_COINS = 1;

/**
 * CUSTOM COIN PURCHASING (2026-11-02) — the mirror of web `lib/coins.ts`,
 * pinned equal by tests. No fixed bundles: the buyer types a whole quantity
 * and the price is derived from the central rate below. The server recomputes
 * the expected charge from the same constants, so these numbers are part of
 * the amount-validation security check, not just display.
 *
 *   - NGN region (Africa + India): 100 coins = ₦1,000 → ₦10 per coin.
 *   - USD region: 100 coins = $1, charged to Paystack in NGN at the live rate.
 */
export const MIN_COIN_PURCHASE = 1000;
/** HARD CAP per single payment — technical ceiling (DB guard + Paystack's
    per-transaction limit at ₦10/coin), NOT a product maximum. */
export const HARD_CAP_COIN_PURCHASE = 1000000;
export type ChargeRegion = "ngn" | "usd_via_ngn";

/** True for any whole-number coin quantity at or above the minimum. */
export function isPurchasableCoinAmount(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= MIN_COIN_PURCHASE
  );
}

/** Parses the Enter Coin Amount field; null for empty or non-digit input. */
export function parseCoinAmountInput(raw: string): number | null {
  const cleaned = raw.replace(/[,\s]/g, "");
  if (!/^\d+$/.test(cleaned)) return null;
  const value = Number(cleaned);
  return Number.isSafeInteger(value) ? value : null;
}

/** Base price of a coin quantity at the central rate, before any FX. */
export function basePriceForCoins(
  coins: number,
  ngnRegion: boolean
): { amount: number; currency: "NGN" | "USD" } {
  return ngnRegion
    ? { amount: (coins / 100) * NGN_PER_100_COINS, currency: "NGN" }
    : { amount: (coins / 100) * USD_PER_100_COINS, currency: "USD" };
}

/** The kobo amount Paystack is charged — always NGN on this account. */
export function chargeKoboForCoins(coins: number, region: ChargeRegion, ngnPerUsd: number): number {
  const base = basePriceForCoins(coins, region === "ngn");
  if (base.currency === "NGN") return Math.round(base.amount * 100);
  return Math.round(base.amount * ngnPerUsd * 100);
}

/**
 * The email every charge is billed under.
 *
 * This Paystack account bills through one masked address rather than the
 * buyer's. `/api/paystack/verify` checks the gateway's transaction against this
 * exact string and refuses anything else, so it is not a display value either —
 * sending the user's own email here produces a charge the server rejects as
 * "Email mismatch" after the money has moved.
 */
export const MASKED_EMAIL = "whisper.anonymous.app@gmail.com";

/** The user's wallet row. */
export async function fetchWallet(userId: string): Promise<Wallet | null> {
  const result = await cached<Wallet | null>({
    deduplicate: true,
    key: cacheKey("wallet", userId),
    loader: async () => {
      const { data, error } = await supabase
        .from("coins")
        .select("balance, wallet_address")
        .eq("user_id", userId)
        .maybeSingle();

      if (error && error.code !== "PGRST116") throw error;
      return (data as Wallet | null) ?? null;
    },
  });

  if (result.error) {
    const error = result.error as { message?: string };
    console.warn("[coins] wallet fetch failed:", error?.message ?? error);
  }
  return result.data ?? null;
}

/**
 * Creates the wallet if it does not exist.
 *
 * Safe to call on every coin surface: the function inserts and does nothing on
 * conflict, and it also backfills a `wallet_address` when the row has none —
 * which is how every pre-existing user gets an address without a migration.
 */
export async function ensureWallet(userId: string): Promise<void> {
  const { error } = await supabase.rpc("ensure_coin_wallet", { target_user: userId });
  if (error) console.warn("[coins] ensure wallet failed:", error.message);
}

/** Recent ledger rows, newest first. */
export async function fetchTransactions(userId: string, limit = 40, offset = 0): Promise<CoinTransaction[]> {
  const result = await cached<CoinTransaction[]>({
    key: cacheKey("coin-transactions", userId, limit, offset),
    loader: async () => {
      const { data, error } = await supabase
        .from("coin_transactions")
        .select("id,amount,description,transaction_type,created_at,reference")
        .eq("user_id", userId)
        .order("created_at", { ascending: false })
        /* The secondary key matters: two rows written in the same transaction
           share a timestamp, and without a tiebreaker Postgres is free to order
           them differently between requests, which would let a row appear on two
           pages. Mirrors the web premium page's pagination query. */
        .order("id", { ascending: false })
        .range(offset, offset + limit - 1);

      if (error) throw error;
      return (data || []) as CoinTransaction[];
    },
  });

  if (result.error) {
    const error = result.error as { message?: string };
    console.warn("[coins] transaction fetch failed:", error?.message ?? error);
  }
  return result.data ?? [];
}

/* ---------------------------------------------------------------------------
 * Transfers
 * ------------------------------------------------------------------------ */

/**
 * The canonical form of a Whispers address.
 *
 * Mirrors `normalize_wallet_address` in SQL: uppercase, strip separators,
 * translate the Crockford confusions (I/L → 1, O → 0), then re-group into
 * `WHISPERS-XXXX-XXXX-XXXX-XXXX`. A bare 16-character payload is accepted, so
 * somebody who copied only the code half still gets a working paste rather than
 * a format error.
 */
export function normalizeAddress(input: string): string | null {
  if (!input) return null;

  const cleaned = input.toUpperCase().replace(/[^A-Z0-9]/g, "");
  const payload = cleaned.startsWith("WHISPERS") ? cleaned.slice(8) : cleaned;

  /* Applied to the payload only — the "WHISPERS" prefix legitimately contains
     both I and S. */
  const translated = payload.replace(/I/g, "1").replace(/L/g, "1").replace(/O/g, "0");

  if (!/^[0-9ABCDEFGHJKMNPQRSTVWXYZ]{16}$/.test(translated)) return null;

  return [
    "WHISPERS",
    translated.slice(0, 4),
    translated.slice(4, 8),
    translated.slice(8, 12),
    translated.slice(12, 16),
  ].join("-");
}

/** `WHISPERS-A1B2…X9Y8` — the form receipts and history rows use. */
export function maskAddress(address: string | null | undefined): string {
  if (!address) return "";
  if (address.length <= 18) return address;
  return `${address.slice(0, 13)}…${address.slice(-4)}`;
}

/**
 * Splits a canonical address into its display groups so the wallet card can
 * lay out `WHISPERS` and the four four-character chunks without re-parsing.
 * Returns a single group for anything non-canonical. Mirrors the web
 * `walletAddressGroups` in lib/wallet.ts.
 */
export function walletAddressGroups(address: string | null | undefined): string[] {
  if (!address) return [];
  const parts = address.split("-");
  return parts.length === 5 ? parts.slice(1) : [address];
}

/* ---------------------------------------------------------------------------
 * Transfer receipts — the exact contract of `transfer_whisper_coins` and
 * `get_transfer_receipt`, ported from the web's lib/wallet.ts.
 *
 * The RPC never raises for a *business* failure: an invalid address, a
 * self-transfer, an impossible amount and insufficient funds all come back as
 * a receipt with `status: "failed"` and a `failure_reason`. Only a transport
 * or permission problem surfaces as a PostgREST error. (An earlier reader of
 * this contract checked a `success` key the function never returns, which
 * meant every failed transfer reported as sent.)
 * ------------------------------------------------------------------------- */

export type TransferStatus = "completed" | "failed";

export type TransferReceipt = {
  status: TransferStatus;
  reference: string;
  amount: number;
  fee: number;
  /** Already masked by the database. */
  sender_address: string | null;
  /** Already masked by the database. Null when the address never resolved. */
  recipient_address: string | null;
  created_at: string;
  balance?: number;
  failure_reason: string | null;
  /** Present when an idempotent retry returned the original receipt. */
  replayed?: boolean;
  direction?: "in" | "out";
};

/**
 * A receipt for any wallet movement, not just a transfer — the web's
 * `WalletReceipt` superset. Transfers add a counterparty, a fee and a failure
 * state; every other row is described by the ledger row alone. One shape means
 * one receipt sheet, exactly like the web's one receipt modal.
 */
export type WalletReceipt = TransferReceipt & {
  /** The "Transaction type" row. Defaults to "Coin Transfer" when absent. */
  type_label?: string;
  /** The ledger row's own wording — "Unlock Chat", "7-day streak reward". */
  detail?: string | null;
  /** False for ledger rows: they have no fee, so the row is hidden entirely. */
  has_fee?: boolean;
};

export type TransferResult = {
  ok: boolean;
  balance?: number;
  recipientMasked?: string;
  error?: string;
  /** The raw RPC receipt, for callers that render it (the coins page). */
  receipt?: TransferReceipt;
};

/** The example shown as the address input's placeholder — web lib/wallet.ts. */
export const WALLET_ADDRESS_EXAMPLE = "WHISPERS-XXXX-XXXX-XXXX-XXXX";

/* The web's TRANSFER_FEE: 0 today, debited alongside the amount the day it
   isn't. The "no fee" line on the sheet is conditional on this exact value. */
export const TRANSFER_FEE = 0;

export type AmountValidation = { valid: boolean; error: string | null };

/**
 * Client-side amount check, ported word-for-word from the web's
 * `validateTransferAmount`. Coins are whole numbers everywhere — the messages
 * below are the strings both apps show, so they live in one shape.
 */
export function validateTransferAmount(raw: string, balance: number): AmountValidation {
  const trimmed = raw.trim();
  if (!trimmed) return { valid: false, error: null };

  if (!/^\d+$/.test(trimmed)) {
    return { valid: false, error: "Whole coins only — no decimals." };
  }

  const amount = Number(trimmed);
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    return { valid: false, error: "Enter an amount greater than zero." };
  }
  if (amount > balance) {
    return {
      valid: false,
      error: `You only have ${balance.toLocaleString()} coin${balance === 1 ? "" : "s"}.`,
    };
  }

  return { valid: true, error: null };
}

/**
 * Human wording for each `transaction_type` the database writes — the same map
 * the web ships. An unrecognised type becomes a missing label shaped from the
 * value ("some_new_type" → "Some New Type"), never a crash: the live table's
 * type list is rebuilt from production data and can hold values no client has
 * heard of.
 */
/**
 * The noun, mirrored from `app/../lib/coins.ts`.
 *
 * The two clients are separate packages with no shared build, so the constants
 * are duplicated on purpose and pinned equal by
 * `tests/native-coin-premium-fintech.test.mjs`. A header pill that says "Coins"
 * here and "Credits" there is the kind of drift a component cannot fix.
 */
export const COIN_NAME = "Whisper Coins";
export const COIN_UNIT = "Coins";

/**
 * Ledger filter buckets — the same four tabs the web store's history toolbar
 * offers, and the same deliberately conservative mapping: an unknown
 * `transaction_type` shows under `all` and under `out` (the debit side), never
 * vanishes from both. `coin_transactions` rebuilds its type check from whatever
 * values the live table already holds, so a type this file has never heard of is
 * possible in production.
 */
export type HistoryFilter = "all" | "in" | "out" | "purchases";

export const HISTORY_FILTERS: Array<{ id: HistoryFilter; label: string }> = [
  { id: "all", label: "All" },
  { id: "in", label: "Received" },
  { id: "out", label: "Spent" },
  { id: "purchases", label: "Purchases" },
];

const CREDIT_TYPES = ["purchase", "refund", "reward", "grant", "transfer_in"];

export function transactionMatchesFilter(
  tx: Pick<CoinTransaction, "transaction_type" | "amount">,
  filter: HistoryFilter
): boolean {
  if (filter === "all") return true;
  const type = (tx.transaction_type ?? "").toLowerCase();
  if (filter === "purchases") return type === "purchase";
  if (filter === "in") return CREDIT_TYPES.includes(type);
  return !CREDIT_TYPES.includes(type);
}

/**
 * What coins buy, as the store's value grid renders it.
 *
 * The costs are read from the constants above at call time rather than baked
 * into a literal array, so this cannot drift when a migration moves a price; the
 * icons are Ionicons names, decided by the screen that draws them.
 */
export type UnlockRow = {
  id: string;
  label: string;
  note: string;
  /** Null for the free tier — the row reads "Free" instead of a number. */
  cost: number | null;
};

export function unlockRows(): UnlockRow[] {
  return [
    {
      id: "free",
      label: `${FREE_MESSAGE_COUNT.toLocaleString()} free messages`,
      note: "per conversation, then it unlocks for good",
      cost: null,
    },
    { id: "chat", label: "Unlock a chat", note: "permanent, unlimited length", cost: UNLOCK_CHAT_COST },
    { id: "hint", label: "Reveal a hint", note: "coarse metadata, not an identity", cost: HINT_UNLOCK_COST },
    { id: "image", label: "Send a photo", note: "in chat", cost: SEND_IMAGE_COST },
    { id: "voice", label: "Send a voice note", note: "recorded in chat", cost: SEND_VOICE_COST },
    {
      id: "feed",
      label: "Post photos to the feed",
      note: `text posts are ${FEED_POST_COST === 0 ? "free" : `${FEED_POST_COST} ${COIN_UNIT}`}`,
      cost: FEED_PHOTO_POST_COST,
    },
  ];
}

export const TRANSACTION_TYPE_LABELS: Record<string, string> = {
  purchase: "Coin Purchase",
  spend: "Coin Spend",
  refund: "Refund",
  reward: "Streak Reward",
  grant: "Coin Grant",
  transfer_in: "Coin Transfer",
  transfer_out: "Coin Transfer",
};

export function transactionTypeLabel(type: string): string {
  return (
    TRANSACTION_TYPE_LABELS[type] ??
    type
      .split("_")
      .filter(Boolean)
      .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
      .join(" ")
  );
}

/**
 * A receipt built entirely from a ledger row — the web's
 * `receiptFromTransaction`. Used for everything that is not a transfer:
 * nothing is fetched, nothing is invented, and `status` is always "completed"
 * because a row only exists once the balance actually moved.
 */
export function receiptFromTransaction(tx: CoinTransaction): WalletReceipt {
  return {
    status: "completed",
    reference: tx.reference || tx.id,
    amount: tx.amount,
    fee: 0,
    has_fee: false,
    sender_address: null,
    recipient_address: null,
    created_at: tx.created_at,
    failure_reason: null,
    direction: tx.amount >= 0 ? "in" : "out",
    type_label: transactionTypeLabel(tx.transaction_type),
    /* Suppressed when it would just repeat the type label — "Refund / Refund"
       is noise on a receipt. */
    detail:
      tx.description && tx.description !== transactionTypeLabel(tx.transaction_type)
        ? tx.description
        : null,
  };
}

/** True for the rows `get_transfer_receipt` can describe. */
export function isTransferTransaction(tx: CoinTransaction): boolean {
  return (
    (tx.transaction_type === "transfer_in" || tx.transaction_type === "transfer_out") &&
    Boolean(tx.reference)
  );
}

/**
 * The one history row that costs a round trip: a transfer. The masked wallet
 * addresses on its receipt are only ever produced by the database, so
 * `get_transfer_receipt` is the sole source for them — the same call the web's
 * premium page makes.
 */
export async function fetchTransferReceipt(reference: string): Promise<WalletReceipt | null> {
  const { data, error } = await supabase.rpc("get_transfer_receipt", {
    transfer_reference: reference,
  });
  if (error || !data) return null;
  return data as WalletReceipt;
}

/** The web's formatTransferTimestamp — "Sep 25, 2026, 3:45 PM". */
export function formatTransferTimestamp(value: string | null | undefined): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

/**
 * Sends coins to an address.
 *
 * `transfer_whisper_coins` is the whole operation: it validates the address,
 * refuses a self-transfer, refuses an amount above the balance, writes both
 * ledger rows and the `coin_transfers` receipt, and is idempotent on the
 * idempotency key — so a retry after a timeout cannot pay twice. The client
 * does not touch `coins` directly for this; a read-modify-write from a phone is
 * exactly how a balance gets lost.
 */
export async function transferCoins(
  recipientAddress: string,
  coinAmount: number,
  idempotencyKey?: string
): Promise<TransferResult> {
  const address = normalizeAddress(recipientAddress);
  if (!address) return { ok: false, error: "That doesn't look like a Whispers address." };
  if (!Number.isFinite(coinAmount) || coinAmount <= 0) {
    return { ok: false, error: "Enter how many coins to send." };
  }

  const { data, error } = await supabase.rpc("transfer_whisper_coins", {
    recipient_address: address,
    coin_amount: Math.floor(coinAmount),
    idempotency_key: idempotencyKey ?? null,
  });

  if (error) return { ok: false, error: error.message };

  /* The function speaks in receipts: `status`, not a `success` flag. A failed
     validation is a 200 with `status: "failed"` and a `failure_reason` — see
     202608110001_coin_wallet_transfers.sql. */
  const receipt = (data ?? {}) as TransferReceipt;

  if (receipt.status === "failed") {
    return {
      ok: false,
      error: receipt.failure_reason ?? "The transfer didn't go through.",
      balance: typeof receipt.balance === "number" ? receipt.balance : undefined,
      receipt,
    };
  }

  return {
    ok: true,
    balance: Number(receipt.balance ?? 0),
    recipientMasked: receipt.recipient_address ?? maskAddress(address),
    receipt,
  };
}

/* ---------------------------------------------------------------------------
 * Spend paths with their own RPCs
 * ------------------------------------------------------------------------ */

/** Sends the 10-coin photo in a chat. */
export async function spendForImage(conversationId: string): Promise<void> {
  const { error } = await supabase.rpc("spend_coins_for_image", {
    target_conversation_id: conversationId,
  });
  if (error) throw error;
}

/**
 * The PostgREST error codes that mean "this function isn't deployed here",
 * as opposed to "the call failed". The difference decides between telling the
 * user to update the app and asking them to try again.
 */
export const MISSING_FUNCTION_CODES = new Set(["PGRST202", "42883"]);

