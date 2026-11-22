"use client";

import { useState } from "react";
import { motion } from "framer-motion";
import { Check, Loader2, Sparkles } from "lucide-react";

import {
  BUBBLE_STYLES,
  applyBubbleStyle,
  useBubbleStyle,
  type BubbleStyle,
} from "@/lib/bubbleStyle";
import useSafeReducedMotion from "@/lib/useSafeReducedMotion";

/** Choose an included membership style; earlier purchases remain available. */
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
    if (!state?.owned.has(style.key)) { onToast("Chat bubble customization is included with Premium and Gold. Choose a plan above."); return; }
    setBusy(style.key);
    try {
      const result = await applyBubbleStyle(style.key);
      if (result.status === "applied") {
        onToast(`${style.label} applied.`);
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
          Chat Bubble Styles
        </h2>
        <span>Included with Premium and Gold</span>
      </div>

      <div className="coins-bubble-grid">
        {BUBBLE_STYLES.map((style) => {
          const owned = state ? state.owned.has(style.key) : style.key === "aurora";
          const active = current === style.key || (current === null && style.key === "aurora");
          const isBusy = busy === style.key;
          return (
            <motion.button
              key={style.key}
              type="button"
              onClick={() => void choose(style)}
              disabled={!state || isBusy || active}
              whileTap={reduced || active ? undefined : { scale: 0.96 }}
              className={`coins-bubble-card ${active ? "is-popular" : ""}`}
              style={{ textAlign: "left", cursor: active ? "default" : "pointer" }}
              aria-label={
                active
                  ? `${style.label} — your current style`
                  : owned
                  ? `Switch back to ${style.label}`
                  : `${style.label} — included with Premium and Gold`
              }
            >
              {/* A real outgoing bubble in this style — the product is the
                  preview; a palette chip that doesn't look like a bubble sells
                  a colour, not a chat. */}
              <span
                className="coins-bubble-preview"
                style={{
                  background: `linear-gradient(180deg, ${style.dark.hi ?? style.dark.bg}, ${style.dark.bg})`,
                  border: `1px solid ${style.dark.border}`,
                  boxShadow: "0 1px 2px rgba(0,0,0,0.45)",
                }}
                aria-hidden
              >
                <span className="coins-bubble-preview-text">
                  Hey, look at this 👀
                </span>
              </span>

              <p className="coins-bubble-name">
                {style.label}
                {active ? (
                  <span className="coins-bubble-active inline-flex items-center gap-1 rounded-full">
                    <span className="coins-bubble-badge-icon"><Check size={10} /></span> Active
                  </span>
                ) : owned ? (
                  <span className="coins-bubble-owned inline-flex items-center gap-1 rounded-full">
                    Available
                  </span>
                ) : (
                  <span className="coins-bubble-price inline-flex items-center gap-1 rounded-full">
                    <span className="coins-bubble-badge-icon"><Sparkles size={10} /></span> Premium / Gold
                  </span>
                )}
              </p>
              <p className="coins-bubble-description">
                {style.blurb}
              </p>
              <p className="coins-bubble-link">
                {isBusy ? (
                  <Loader2 size={16} className="mx-auto animate-spin" />
                ) : active ? (
                  "In use"
                ) : owned ? (
                  "Switch"
                ) : (
                  "Premium / Gold"
                )}
              </p>
            </motion.button>
          );
        })}
      </div>

      <p className="coins-charge-note">
        All styles are included while Premium or Gold is active. Aurora is free for everyone. Previously purchased styles remain available.
      </p>
    </section>
  );
}
