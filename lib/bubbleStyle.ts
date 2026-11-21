"use client";

/**
 * Chat bubble personalization — the client half of the 5-coin style purchase.
 *
 * The SERVER owns the catalogue, the prices and the wallet
 * (supabase/migrations/202610180004_personalization_market.sql):
 *
 *   apply_bubble_style(style, expected_price)
 *     — 5 coins the FIRST time a style is chosen (a new purchase),
 *     — 0 coins for a style already owned (restoring it, on any device),
 *     — 0 coins for the default.
 *
 * This module never trusts a local balance: it shows the server's price, sends
 * the price it displayed so the server can refuse a mismatch, and keeps the
 * purchased styles cached so the UI can label "owned" without a round trip.
 * The live selection (`user_preferences.bubble_style`) is realtime-published,
 * so another device's purchase shows up here without a refresh.
 */

import { useEffect, useState } from "react";

import { supabase } from "./supabase";
import { safeErrorMessage } from "./safeErrorMessage";

export const BUBBLE_STYLE_PRICE = 5;

export type BubbleStyleKey = "aurora" | "midnight" | "violet" | "ember" | "mint" | "glass";

export type BubbleStyle = {
  key: BubbleStyleKey;
  label: string;
  /** One-line description shown in the picker. */
  blurb: string;
  /** The outgoing-bubble colours, as CSS values (dark and light variants).
   *  `hi` is the top of the dark ramp. Omitted, the fill is flat — light mode
   *  stays flat so the page contrast does not change. */
  dark: { bg: string; hi?: string; border: string };
  light: { bg: string; hi?: string; border: string };
};

/**
 * The product-approved catalogue. Must stay in step with `valid_bubble_styles()`
 * in the database: a style missing there is unpurchasable, and a style missing
 * here is unrenderable.
 */
export const BUBBLE_STYLES: BubbleStyle[] = [
  {
    key: "aurora",
    label: "Aurora",
    blurb: "Whisper's classic violet. Free for everyone.",
    dark: { bg: "#4c1d95", hi: "#7c3aed", border: "rgba(196, 181, 253, 0.55)" },
    light: { bg: "#e5ddfb", border: "rgba(109, 63, 224, 0.14)" },
  },
  {
    key: "midnight",
    label: "Midnight",
    blurb: "Deep navy, quiet and low-light friendly.",
    dark: { bg: "#1e3a8a", hi: "#2563eb", border: "rgba(147, 197, 253, 0.55)" },
    light: { bg: "#dbe7fb", border: "rgba(37, 99, 235, 0.16)" },
  },
  {
    key: "violet",
    label: "Violet",
    blurb: "A brighter violet with a cyan edge.",
    dark: { bg: "#3730a3", hi: "#4f46e5", border: "rgba(34, 211, 238, 0.70)" },
    light: { bg: "#e6d9ff", border: "rgba(124, 58, 237, 0.18)" },
  },
  {
    key: "ember",
    label: "Ember",
    blurb: "Warm amber for conversations that run hot.",
    dark: { bg: "#9a3412", hi: "#be3d0a", border: "rgba(254, 215, 170, 0.50)" },
    light: { bg: "#fbe8d3", border: "rgba(234, 122, 22, 0.18)" },
  },
  {
    key: "mint",
    label: "Mint",
    blurb: "Cool green — calm on the eyes at night.",
    dark: { bg: "#065f46", hi: "#047857", border: "rgba(167, 243, 208, 0.50)" },
    light: { bg: "#d8f3e8", border: "rgba(16, 185, 129, 0.16)" },
  },
  {
    key: "glass",
    label: "Glass",
    blurb: "Translucent frost with a fine light edge.",
    dark: { bg: "rgba(255, 255, 255, 0.10)", border: "rgba(255, 255, 255, 0.22)" },
    light: { bg: "rgba(255, 255, 255, 0.55)", border: "rgba(15, 23, 42, 0.10)" },
  },
];

export function isBubbleStyleKey(value: unknown): value is BubbleStyleKey {
  return BUBBLE_STYLES.some((style) => style.key === value);
}

export function bubbleStyleOf(key: string | null | undefined): BubbleStyle {
  return BUBBLE_STYLES.find((style) => style.key === key) ?? BUBBLE_STYLES[0];
}

/* -------------------------------------------------------------------------- */
/* Reading the account's state                                                */
/* -------------------------------------------------------------------------- */

export type BubbleStyleState = {
  /** The live selection. Null while the first read is in flight. */
  current: BubbleStyleKey | null;
  /** Every style this account has ever purchased (plus the default). */
  owned: Set<BubbleStyleKey>;
};

/**
 * Loads the selection and the purchase history once. Callers get a stable
 * object; `null` current means "still loading", never "default" — the two
 * must not be confused the way a fake zero would.
 */
export async function fetchBubbleStyleState(userId: string): Promise<BubbleStyleState> {
  const [prefsResult, ownedResult] = await Promise.all([
    supabase
      .from("user_preferences")
      .select("bubble_style")
      .eq("user_id", userId)
      .maybeSingle(),
    supabase.from("user_bubble_styles").select("style").eq("user_id", userId),
  ]);

  // A failed read is not evidence that a style is unowned. Do not show a paid
  // choice as purchasable (or the free default as selected) on a network error.
  if (prefsResult.error || ownedResult.error) {
    throw new Error("Could not load your chat styles. Try again.");
  }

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

/** Known RPC refusals get actionable, app-authored copy; unknown errors still
 * pass through the existing display gate so SQL and policy details cannot leak. */
export function bubbleStyleFailureMessage(result: Exclude<ApplyStyleResult, { status: "applied" }>): string {
  if (result.status === "insufficient") return `You need ${BUBBLE_STYLE_PRICE} coins to buy this style.`;
  if (result.status === "price-mismatch") return "The price changed. Refresh your styles before buying.";
  return safeErrorMessage(result.message, "Could not change chat style. Please try again.");
}

/**
 * Applies a style through the server RPC. The price this app displayed is
 * sent along, so the server can refuse if its own price has changed since the
 * screen was rendered — the user is never billed a number they never saw.
 */
export async function applyBubbleStyle(style: BubbleStyleKey): Promise<ApplyStyleResult> {
  const { data, error } = await supabase.rpc("apply_bubble_style", {
    p_style: style,
    p_expected_price: BUBBLE_STYLE_PRICE,
  });

  if (error) {
    const message = error.message ?? "Could not change the style.";
    if (/need 5 coins/i.test(message)) return { status: "insufficient", message };
    if (/price has changed/i.test(message)) return { status: "price-mismatch", message };
    return { status: "error", message };
  }

  // The trusted RPC returns the applied style and charge in its receipt. A
  // missing/mismatched receipt must never mark a failed purchase as owned.
  const receipt = data as { style?: unknown; charged?: unknown; balance?: number | null } | null;
  if (receipt?.style !== style || !Number.isInteger(receipt.charged) || (receipt.charged as number) < 0) {
    return { status: "error", message: "Could not confirm the chat style. Please refresh before trying again." };
  }
  return {
    status: "applied",
    style,
    charged: receipt.charged as number,
    balance: receipt.balance ?? null,
  };
}

/* -------------------------------------------------------------------------- */
/* The hook both surfaces use                                                 */
/* -------------------------------------------------------------------------- */

export function useBubbleStyle(userId: string | null | undefined): {
  state: BubbleStyleState | null;
  error: string | null;
  refresh: () => Promise<void>;
  /** Call ONLY after apply_bubble_style returns a verified receipt. */
  confirmApplied: (style: BubbleStyleKey) => void;
} {
  const [state, setState] = useState<BubbleStyleState | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    // Never carry one account's ownership into another account's first paint.
    // Schedule the reset as a callback: this effect primarily subscribes to
    // realtime, and React disallows a synchronous setState in its body.
    void Promise.resolve().then(() => {
      if (active) { setState(null); setError(null); }
    });
    const load = async () => {
      if (!userId) return;
      try {
        const next = await fetchBubbleStyleState(userId);
        if (active) { setState(next); setError(null); }
      } catch {
        if (active) setError("Could not load your chat styles. Try again.");
      }
    };

    void load();

    /* Realtime: a purchase made on another device updates this one. */
    if (!userId) return () => {};
    const channel = supabase
      .channel(`bubble-style-${userId}`)
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "user_preferences",
          filter: `user_id=eq.${userId}`,
        },
        () => {
          void load();
        }
      )
      .subscribe();

    return () => {
      active = false;
      supabase.removeChannel(channel);
    };
  }, [userId]);

  return {
    state,
    error,
    confirmApplied: (style: BubbleStyleKey) => {
      if (!userId) return;
      // A receipt is the server's commitment, not an optimistic tap. Keep the
      // confirmed style visible even if the subsequent read-back is offline.
      setState((previous) => previous && ({ current: style, owned: new Set([...previous.owned, style]) }));
    },
    refresh: async () => {
      if (!userId) return;
      try {
        setState(await fetchBubbleStyleState(userId));
        setError(null);
      } catch {
        setError("Could not load your chat styles. Try again.");
        throw new Error("Could not load your chat styles. Try again.");
      }
    },
  };
}
