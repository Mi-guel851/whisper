import { supabase } from "./supabase";
import { BUBBLE_STYLE_COST } from "./coins";
import { safeErrorMessage } from "./errors";
import { bubblePreferenceRevision, readBubblePreferenceSync, saveBubblePreference } from "./bubblePreference";

/**
 * Chat bubble styles — the client half of the 5-coin purchase
 * (supabase/migrations/202610180004_personalization_market.sql).
 *
 * The SERVER owns the catalogue (`valid_bubble_styles`), the prices and the
 * wallet. This module never trusts a local balance: it shows the server's
 * price, sends the price it displayed so the server can refuse a mismatch
 * (WH201), and reads "owned" from `user_bubble_styles` so the UI can label
 * "owned" without a round trip guessing.
 *
 * The catalogue and the stored-value migration are the PURE core
 * (lib/bubbleStyleCore.ts) — identical to the web app's lib/bubbleStyle.ts,
 * so a purchase means the same product on every platform.
 */

export {
  BUBBLE_STYLES,
  bubbleStyleOf,
  isBubbleStyleKey,
  migrateBubbleStyleKey,
} from "./bubbleStyleCore";
export type { BubbleStyle, BubbleStyleKey } from "./bubbleStyleCore";

/* -------------------------------------------------------------------------- */
/* Reading the account's state                                                */
/* -------------------------------------------------------------------------- */

import { isBubbleStyleKey, type BubbleStyleKey } from "./bubbleStyleCore";

export type BubbleStyleState = {
  /** The live selection. Null while the first read is in flight. */
  current: BubbleStyleKey | null;
  /** Every style this account has ever purchased (plus the default). */
  owned: Set<BubbleStyleKey>;
};

export async function fetchBubbleStyleState(userId: string): Promise<BubbleStyleState> {
  const revision = bubblePreferenceRevision(userId);
  const [prefsResult, ownedResult] = await Promise.all([
    supabase
      .from("user_preferences")
      .select("bubble_style")
      .eq("user_id", userId)
      .maybeSingle(),
    supabase.from("user_bubble_styles").select("style").eq("user_id", userId),
  ]);

  // A failed read cannot be interpreted as "unowned" or "Aurora selected".
  if (prefsResult.error || ownedResult.error) {
    throw new Error("Could not load your chat styles. Try again.");
  }

  let current = isBubbleStyleKey(prefsResult.data?.bubble_style)
    ? (prefsResult.data!.bubble_style as BubbleStyleKey)
    : "aurora";
  const owned = new Set<BubbleStyleKey>(["aurora"]);
  for (const row of ownedResult.data ?? []) {
    if (isBubbleStyleKey(row?.style)) owned.add(row.style);
  }
  if (revision !== bubblePreferenceRevision(userId)) {
    current = readBubblePreferenceSync(userId) ?? current;
    owned.add(current);
  } else void saveBubblePreference(userId, current).catch(() => {});
  return { current, owned };
}

/* -------------------------------------------------------------------------- */
/* Buying and applying                                                        */
/* -------------------------------------------------------------------------- */

export type ApplyStyleResult =
  | { status: "applied"; style: BubbleStyleKey; charged: number; balance: number | null }
  | { status: "insufficient"; message: string }
  | { status: "price-mismatch"; message: string }
  | { status: "error"; message: string };

/** Known RPC refusals get actionable copy; unexpected server details stay
 * behind the existing safe error gate. */
export function bubbleStyleFailureMessage(result: Exclude<ApplyStyleResult, { status: "applied" }>): string {
  if (result.status === "insufficient") return `You need ${BUBBLE_STYLE_COST} coins to buy this style.`;
  if (result.status === "price-mismatch") return "The price changed. Refresh your styles before buying.";
  return safeErrorMessage(result.message, "Could not change chat style. Please try again.");
}

/**
 * Applies a style through the server RPC. The price this app displayed is
 * sent along, so the server can refuse if its own price changed since the
 * picker was rendered — the user is never billed a number they never saw.
 */
export async function applyBubbleStyle(style: BubbleStyleKey, owner?: string | null): Promise<ApplyStyleResult> {
  const { data, error } = await supabase.rpc("apply_bubble_style", {
    p_style: style,
    p_expected_price: BUBBLE_STYLE_COST,
  });

  if (error) {
    const message = error.message ?? "Could not change the style.";
    if (/need 5 coins/i.test(message)) return { status: "insufficient", message };
    if (/price has changed/i.test(message)) return { status: "price-mismatch", message };
    return { status: "error", message };
  }

  const receipt = data as { style?: unknown; charged?: unknown; balance?: number | null } | null;
  if (receipt?.style !== style || !Number.isInteger(receipt.charged) || (receipt.charged as number) < 0) {
    return { status: "error", message: "Could not confirm the chat style. Please refresh before trying again." };
  }
  if (owner) await saveBubblePreference(owner, style).catch(() => {});
  return {
    status: "applied",
    style,
    charged: receipt.charged as number,
    balance: receipt.balance ?? null,
  };
}

