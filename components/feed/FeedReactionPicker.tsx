"use client";

import { memo, useEffect, useRef } from "react";
import { FEED_REACTIONS, pickerOrder, type FeedReaction } from "@/shared/feedReactions";
import { HAPTIC, vibrate } from "@/lib/haptics";

/**
 * The reaction tray that opens on a hold of the heart.
 *
 * WHY A HOLD AND NOT A TAP
 *
 * The tap already has a meaning on this row — it is the like, and it is the
 * gesture a million thumbs have learned. Splitting it into "tap = open a menu"
 * (Instagram's old double-tap problem) would cost the fastest action in the
 * feed to make room for a slower one. So the heart keeps the tap and gains a
 * hold: 380 ms, the same order as a keyboard repeat and short enough that a
 * deliberate press does not feel stuck.
 *
 * WHY IT ALSO OPENS ON `contextmenu`
 *
 * A hold cannot be performed with a keyboard, and a right-click is the desktop
 * user's "more options" instinct. Both routes land here, and the tray itself is
 * a real menu (roving focus, Escape, arrow keys) rather than a row of divs, so
 * it is reachable without a pointer at all.
 *
 * PREMIUM IS RESTRAINT
 *
 * The tray carries no label, no count and no title bar — five emoji and a
 * hairline. The chosen reaction is ringed, not filled, so the tray never looks
 * like five buttons with one switched on. The pop uses the same spring the rest
 * of the app uses, and collapses to a plain fade under `prefers-reduced-motion`.
 */

type FeedReactionPickerProps = {
  current: FeedReaction | null;
  reducedMotion: boolean;
  onPick: (reaction: FeedReaction | null) => void;
  onClose: () => void;
  /** Which edge to align to. A post near the right edge flips the tray left. */
  align?: "start" | "end";
};

function FeedReactionPickerBase({
  current,
  reducedMotion,
  onPick,
  onClose,
  align = "start",
}: FeedReactionPickerProps) {
  const trayRef = useRef<HTMLDivElement>(null);
  const order = pickerOrder(current);

  /* Close on outside press and on Escape, and move focus into the tray so a
     keyboard user is not left with a menu they cannot enter. */
  useEffect(() => {
    const tray = trayRef.current;
    tray?.querySelector<HTMLButtonElement>("button")?.focus({ preventScroll: true });

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        onClose();
        return;
      }
      if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
      const buttons = [...(tray?.querySelectorAll<HTMLButtonElement>("button") ?? [])];
      const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
      if (index === -1) return;
      const next = event.key === "ArrowRight" ? index + 1 : index - 1;
      buttons[(next + buttons.length) % buttons.length]?.focus({ preventScroll: true });
      event.preventDefault();
    };

    const onPointerDown = (event: PointerEvent) => {
      if (!tray?.contains(event.target as Node)) onClose();
    };

    document.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => {
      document.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("pointerdown", onPointerDown, true);
    };
  }, [onClose]);

  return (
    <div
      ref={trayRef}
      role="menu"
      aria-label="React to this whisper"
      className={`feed-reaction-tray ${align === "end" ? "is-end" : ""} ${reducedMotion ? "is-static" : ""}`}
      /* The tray sits inside the action row, which sits inside a link-like card.
         Neither the menu nor its buttons may let a press fall through to the
         post's own handlers. */
      onClick={(event) => event.stopPropagation()}
      onPointerDown={(event) => event.stopPropagation()}
    >
      {order.map((kind) => {
        const meta = FEED_REACTIONS.find((reaction) => reaction.kind === kind)!;
        const selected = current === kind;
        return (
          <button
            key={kind}
            type="button"
            role="menuitemradio"
            aria-checked={selected}
            aria-label={selected ? `${meta.label} — selected, press again to remove` : meta.label}
            title={meta.label}
            className={`feed-reaction-option ${selected ? "is-selected" : ""}`}
            onClick={(event) => {
              event.stopPropagation();
              vibrate(HAPTIC.tap);
              onPick(selected ? null : kind);
            }}
          >
            <span aria-hidden="true">{meta.emoji}</span>
          </button>
        );
      })}
    </div>
  );
}

export const FeedReactionPicker = memo(FeedReactionPickerBase);
export default FeedReactionPicker;
