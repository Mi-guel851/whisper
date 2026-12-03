"use client";

/** Server-authorized chat appearance, included with Premium and Gold. */

import { useEffect, useState } from "react";

import { supabase } from "./supabase";
import { safeErrorMessage } from "./safeErrorMessage";

export const BUBBLE_STYLE_PRICE = 0;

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
  /** Styles currently available through membership or an earlier purchase. */
  owned: Set<BubbleStyleKey>;
  included: boolean;
  expiresAt: string | null;
};

/**
 * Loads the selection and the purchase history once. Callers get a stable
 * object; `null` current means "still loading", never "default" — the two
 * must not be confused the way a fake zero would.
 */
export async function fetchBubbleStyleState(userId: string): Promise<BubbleStyleState> {
  void userId; // Identity is taken from auth.uid() by the RPC.
  const { data, error } = await supabase.rpc("my_bubble_style_state");
  if (error || !data || !Array.isArray(data.available_styles)) {
    throw new Error("Could not load your chat styles. Try again.");
  }
  const owned = new Set<BubbleStyleKey>(["aurora"]);
  for (const style of data.available_styles) if (isBubbleStyleKey(style)) owned.add(style);
  const current: BubbleStyleKey = isBubbleStyleKey(data.style) && owned.has(data.style) ? data.style : "aurora";
  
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

/** Known RPC refusals get actionable, app-authored copy; unknown errors still
 * pass through the existing display gate so SQL and policy details cannot leak. */
export function bubbleStyleFailureMessage(result: Exclude<ApplyStyleResult, { status: "applied" }>): string {
  if (result.status === "insufficient" || result.status === "price-mismatch") return "Chat bubble customization is included with Premium and Gold.";
  return safeErrorMessage(result.message, "Could not change chat style. Please try again.");
}

/** The expected zero price also prevents new clients buying from an older server. */
export async function applyBubbleStyle(style: BubbleStyleKey): Promise<ApplyStyleResult> {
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

  // The trusted RPC returns the applied style and charge in its receipt. A
  // missing/mismatched receipt must never mark a failed purchase as owned.
  const receipt = data as { style?: unknown; charged?: unknown; balance?: number | null } | null;
  if (receipt?.style !== style || receipt.charged !== 0) {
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
    let generation = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // Never carry one account's ownership into another account's first paint.
    // Schedule the reset as a callback: this effect primarily subscribes to
    // realtime, and React disallows a synchronous setState in its body.
    void Promise.resolve().then(() => {
      if (active) { setState(null); setError(null); }
    });
    const load = async () => {
      if (!userId) return;
      const request = ++generation;
      try {
        const next = await fetchBubbleStyleState(userId);
        if (active && request === generation) {
          setState(next); setError(null);
          clearTimeout(timer);
          const expiry = next.expiresAt ? Date.parse(next.expiresAt) : NaN;
          if (Number.isFinite(expiry) && expiry > Date.now()) timer = setTimeout(() => void load(), Math.min(2147000000, expiry - Date.now() + 100));
        }
      } catch {
        if (active) setError("Could not load your chat styles. Try again.");
      }
    };

    void load();

    /* Realtime: preferences and membership changes refresh available styles. */
    if (!userId) return () => {};
    let channel = supabase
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
      );

    for (const table of ["membership_accounts", "membership_subscriptions"]) {
      channel = channel.on("postgres_changes", { event: "*", schema: "public", table, filter: `user_id=eq.${userId}` }, () => void load());
    }
    channel.subscribe();
    const resume = () => { if (document.visibilityState === "visible") void load(); };
    document.addEventListener("visibilitychange", resume);
    return () => {
      active = false;
      generation++;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", resume);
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
      setState((previous) => previous && ({ ...previous, current: style, owned: new Set([...previous.owned, style]) }));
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
