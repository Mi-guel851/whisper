import { AppState } from "react-native";
import { supabase } from "./supabase";
import { safeErrorMessage } from "./errors";
import { bubblePreferenceRevision, readBubblePreferenceSync, saveBubblePreference } from "./bubblePreference";

/** Server-authorized chat appearance, included with Premium and Gold. */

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
  /** Styles currently available through membership or an earlier purchase. */
  owned: Set<BubbleStyleKey>;
  included: boolean;
  expiresAt: string | null;
};

export async function fetchBubbleStyleState(userId: string): Promise<BubbleStyleState> {
  const revision = bubblePreferenceRevision(userId);
  const { data, error } = await supabase.rpc("my_bubble_style_state");
  if (error || !data || !Array.isArray(data.available_styles)) {
    throw new Error("Could not load your chat styles. Try again.");
  }
  const owned = new Set<BubbleStyleKey>(["aurora"]);
  for (const style of data.available_styles) if (isBubbleStyleKey(style)) owned.add(style);
  let current: BubbleStyleKey = isBubbleStyleKey(data.style) && owned.has(data.style) ? data.style : "aurora";
  if (revision !== bubblePreferenceRevision(userId)) {
    const local = readBubblePreferenceSync(userId);
    if (local && owned.has(local)) current = local;
  } else await saveBubblePreference(userId, current).catch(() => {});
  return { current, owned, included: data.included === true,
    expiresAt: typeof data.expires_at === "string" ? data.expires_at : null };
}

/* -------------------------------------------------------------------------- */
/* Applying membership styles                                                        */
/* -------------------------------------------------------------------------- */

export type ApplyStyleResult =
  | { status: "applied"; style: BubbleStyleKey; charged: number; balance: number | null }
  | { status: "insufficient"; message: string }
  | { status: "price-mismatch"; message: string }
  | { status: "error"; message: string };

/** Known RPC refusals get actionable copy; unexpected server details stay
 * behind the existing safe error gate. */
export function bubbleStyleFailureMessage(result: Exclude<ApplyStyleResult, { status: "applied" }>): string {
  if (result.status === "insufficient" || result.status === "price-mismatch") return "Chat bubble customization is included with Premium and Gold.";
  return safeErrorMessage(result.message, "Could not change chat style. Please try again.");
}

/** The expected zero price also prevents new clients buying from an older server. */
export async function applyBubbleStyle(style: BubbleStyleKey, owner?: string | null): Promise<ApplyStyleResult> {
  const { data, error } = await supabase.rpc("apply_bubble_style", {
    p_style: style,
    p_expected_price: 0,
  });

  if (error) {
    const message = error.message ?? "Could not change the style.";
    if (error.code === "WH203") return { status: "error", message: "Chat bubble customization is included with Premium and Gold." };
    if (/need 5 coins/i.test(message)) return { status: "insufficient", message };
    if (/price has changed/i.test(message)) return { status: "price-mismatch", message };
    return { status: "error", message };
  }

  const receipt = data as { style?: unknown; charged?: unknown; balance?: number | null } | null;
  if (receipt?.style !== style || receipt.charged !== 0) {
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


/** Refresh on account changes, foregrounding and plan expiry, without polling. */
export function watchBubbleStyleState(userId: string, receive: (state: BubbleStyleState | null) => void): () => void {
  let alive = true;
  let generation = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const refresh = async () => {
    const request = ++generation;
    try {
      const state = await fetchBubbleStyleState(userId);
      if (!alive || request !== generation) return;
      receive(state);
      clearTimeout(timer);
      const expiry = state.expiresAt ? Date.parse(state.expiresAt) : NaN;
      if (Number.isFinite(expiry) && expiry > Date.now()) {
        timer = setTimeout(() => void refresh(), Math.min(2147000000, expiry - Date.now() + 100));
      }
    } catch { if (alive && request === generation) receive(null); }
  };
  let channel = supabase.channel(`bubble-entitlements-${userId}-${Math.random()}`);
  for (const table of ["user_preferences", "membership_accounts", "membership_subscriptions"]) {
    channel = channel.on("postgres_changes", { event: "*", schema: "public", table, filter: `user_id=eq.${userId}` }, () => void refresh());
  }
  channel.subscribe();
  const appState = AppState.addEventListener("change", status => { if (status === "active") void refresh(); });
  void refresh();
  return () => { alive = false; generation++; clearTimeout(timer); appState.remove(); void supabase.removeChannel(channel); };
}
