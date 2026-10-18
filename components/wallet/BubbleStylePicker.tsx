"use client";

import { useState } from "react";
import { motion } from "framer-motion";
import { Check, Loader2, Palette, Sparkles } from "lucide-react";

import {
  BUBBLE_STYLES,
  BUBBLE_STYLE_PRICE,
  applyBubbleStyle,
  useBubbleStyle,
  type BubbleStyle,
} from "@/lib/bubbleStyle";
import useSafeReducedMotion from "@/lib/useSafeReducedMotion";

/**
 * The bubble-style shelf on the wallet page — where coins are bought, so
 * where coins are spent.
 *
 * Everything about the purchase is the SERVER's word: the price shown is the
 * price the server quoted (and the server refuses a mismatch), "owned" is the
 * purchase history in `user_bubble_styles`, and "active" is
 * `user_preferences.bubble_style`. This component never optimistically marks
 * a style bought — a style that shows owned but isn't is a lie that costs
 * money the next time it's tapped.
 *
 * Custom notification sounds (the 20-coin unlock) are deliberately NOT here:
 * the imported file lives on the device, so the purchase and the import are
 * one flow in the mobile app. A web shelf that sold a file a browser cannot
 * hold would be selling nothing.
 */
export default function BubbleStylePicker({
  userId,
  balance,
  onBalanceChange,
  onToast,
}: {
  userId: string | null;
  /** The wallet balance as the page currently knows it. */
  balance: number;
  /** Called after a purchase so the header balance moves with the shelf. */
  onBalanceChange: (next: number) => void;
  onToast: (message: string) => void;
}) {
  const reduced = useSafeReducedMotion();
  const { state, refresh } = useBubbleStyle(userId);
  const [busy, setBusy] = useState<string | null>(null);

  const current = state?.current ?? null;

  const choose = async (style: BubbleStyle) => {
    if (busy) return;
    if (current === style.key) return; // already active — nothing to do, nothing to charge
    setBusy(style.key);
    try {
      const result = await applyBubbleStyle(style.key);
      if (result.status === "applied") {
        onToast(
          result.charged > 0
            ? `${style.label} is yours — ${result.charged} coins.`
            : `${style.label} restored — it's already yours.`
        );
        if (typeof result.balance === "number") onBalanceChange(result.balance);
        await refresh();
      } else {
        onToast(result.message);
      }
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="coins-buy" data-bubble-style-picker>
      <div className="coins-section-heading">
        <h2>
          <Palette size={20} /> Chat Bubble Styles
        </h2>
        <span>{BUBBLE_STYLE_PRICE} coins per style · yours forever</span>
      </div>

      <div className="coins-packages">
        {BUBBLE_STYLES.map((style) => {
          const owned = state ? state.owned.has(style.key) : style.key === "aurora";
          const active = current === style.key || (current === null && style.key === "aurora");
          const affordable = balance >= BUBBLE_STYLE_PRICE;
          const isBusy = busy === style.key;
          return (
            <motion.button
              key={style.key}
              type="button"
              onClick={() => void choose(style)}
              disabled={isBusy || active || (!owned && !affordable)}
              whileTap={reduced || active ? undefined : { scale: 0.96 }}
              className={`coins-package ${active ? "is-popular" : ""}`}
              style={{ textAlign: "left", cursor: active ? "default" : "pointer" }}
              aria-label={
                active
                  ? `${style.label} — your current style`
                  : owned
                  ? `Switch back to ${style.label}`
                  : `Buy ${style.label} for ${BUBBLE_STYLE_PRICE} coins`
              }
            >
              {/* A real outgoing bubble in this style — the product is the
                  preview; a palette chip that doesn't look like a bubble sells
                  a colour, not a chat. */}
              <span
                className="mb-2 block max-w-[150px] rounded-2xl px-3 py-2 text-left"
                style={{
                  background: style.dark.bg,
                  border: `1px solid ${style.dark.border}`,
                  boxShadow: "0 1px 2px rgba(0,0,0,0.45)",
                }}
                aria-hidden
              >
                <span className="block text-[13px] font-semibold text-[#f1f1f6]">
                  Hey, look at this 👀
                </span>
              </span>

              <p className="coins-package-amount flex items-center justify-center gap-1.5">
                {style.label}
                {active ? (
                  <span
                    className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-black"
                    style={{ background: "rgba(37, 211, 102, 0.16)", color: "#25D366" }}
                  >
                    <Check size={10} /> Active
                  </span>
                ) : owned ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-white/10 px-2 py-0.5 text-[10px] font-black text-white/70">
                    Owned
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 rounded-full bg-amber-400/15 px-2 py-0.5 text-[10px] font-black text-amber-300">
                    <Sparkles size={10} /> {BUBBLE_STYLE_PRICE} coins
                  </span>
                )}
              </p>
              <p className="coins-package-unit" style={{ fontSize: 11, lineHeight: 1.35 }}>
                {style.blurb}
              </p>
              <p className="coins-price" style={{ minHeight: 24 }}>
                {isBusy ? (
                  <Loader2 size={16} className="mx-auto animate-spin" />
                ) : active ? (
                  "In use"
                ) : owned ? (
                  "Switch"
                ) : affordable ? (
                  "Buy & apply"
                ) : (
                  "Need more coins"
                )}
              </p>
            </motion.button>
          );
        })}
      </div>

      <p className="coins-charge-note">
        Buy once, use on every device — restoring an owned style is free. Aurora, the classic
        look, is free for everyone.
      </p>
    </section>
  );
}
