import { useEffect, useState } from "react";
import { AccessibilityInfo } from "react-native";

/**
 * Whether the OS asks for less motion.
 *
 * The website freezes the rim light at a fixed angle under
 * `prefers-reduced-motion` rather than removing it (`globals.css`), and the
 * native kit does the same: the auth screens keep their material — glass, rim,
 * glow — and only stop travelling. A screen that loses its rim under reduced
 * motion looks broken next to the one on the site.
 *
 * Live: the value is re-read when the setting changes, so toggling it in the OS
 * takes effect without a reload.
 */
export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);

  useEffect(() => {
    let alive = true;

    AccessibilityInfo.isReduceMotionEnabled()
      .then((value) => {
        if (alive) setReduced(Boolean(value));
      })
      .catch(() => {
        /* A platform without the query keeps the motion — the effect is a
           nicety, and failing to read the setting must not blank a screen. */
      });

    let subscription: { remove: () => void } | null = null;
    try {
      subscription = AccessibilityInfo.addEventListener("reduceMotionChanged", (value) => {
        setReduced(Boolean(value));
      });
    } catch {
      /* Older Android builds without the listener: the first read still holds. */
    }

    return () => {
      alive = false;
      subscription?.remove();
    };
  }, []);

  return reduced;
}
