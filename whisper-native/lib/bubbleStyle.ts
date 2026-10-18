import { supabase } from "./supabase";
import { BUBBLE_STYLE_COST } from "./coins";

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
  const [prefsResult, ownedResult] = await Promise.all([
    supabase
      .from("user_preferences")
      .select("bubble_style")
      .eq("user_id", userId)
      .maybeSingle(),
    supabase.from("user_bubble_styles").select("style").eq("user_id", userId),
  ]);

  const current = isBubbleStyleKey(prefsResult.data?.bubble_style)
    ? (prefsResult.data!.bubble_style as BubbleStyleKey)
    : "aurora";
  const owned = new Set<BubbleStyleKey>(["aurora"]);
  for (const row of ownedResult.data ?? []) {
    if (isBubbleStyleKey(row?.style)) owned.add(row.style);
  }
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

/**
 * Applies a style through the server RPC. The price this app displayed is
 * sent along, so the server can refuse if its own price changed since the
 * picker was rendered — the user is never billed a number they never saw.
 */
export async function applyBubbleStyle(style: BubbleStyleKey): Promise<ApplyStyleResult> {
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

  const receipt = (data ?? {}) as { charged?: number; balance?: number | null };
  return {
    status: "applied",
    style,
    charged: Number(receipt.charged ?? 0),
    balance: receipt.balance ?? null,
  };
}
