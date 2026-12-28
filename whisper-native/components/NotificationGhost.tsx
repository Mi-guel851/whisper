import React, { useId } from "react";
import Svg, { Defs, LinearGradient, Path, Stop } from "react-native-svg";

import { GRADIENT_COLORS, GRADIENT_END, GRADIENT_START } from "@/lib/theme";

/**
 * THE NOTIFICATION GHOST — the app's mark, in the app's colours, as vector art.
 *
 * WHY THIS EXISTS
 *
 * Android's status-bar icon is a monochrome stencil: it is drawn white (or
 * tinted) by the system and the system picks that tint, so a colour gradient
 * can never appear there. That is a platform rule and it is why
 * `assets/notification-icon.png` is a flat white ghost silhouette — correct, and
 * unchanged by this file.
 *
 * Everything *else* that shows a notification is ours, and there the mark can be
 * the real thing: the whisper ghost filled with the same cyan → blue → violet
 * ramp as every primary button in the app. The Activity page's rows, the
 * notification previews we render ourselves and the notification cards in
 * `ShareMessageCard` all use this component rather than an Ionicon per type, so
 * a notification always looks like it came from Whisper.
 *
 * Vector rather than a bitmap on purpose: the illustrated ghost this replaced was
 * a downscale of a 3D render, and at 16–20pt its blurred edge, baked-in
 * highlights and photographic face turned to mush. This is the same ghost —
 * dome, scalloped hem, two eyes, a smile — drawn as geometry, so it is crisp at
 * every size and on every density.
 *
 * IT IS ALSO THE ONLY PLACE A TINTABLE GHOST EXISTS (2026-12-28). The brand mark
 * is now a two-colour gradient bitmap (`assets/brand-mark.png`), which cannot be
 * recoloured; anywhere the ghost has to inherit an ink — activity medallions,
 * the tab bar, an in-button spinner — passes a `color` and gets this glyph.
 * Pass nothing and it draws the brand ramp.
 *
 * The face is cut out with `fillRule="evenodd"` rather than masked: one path,
 * one fill, no offscreen pass — which matters because this renders inside list
 * rows.
 */

/** Dome, torso and the three-scallop hem, in a 24×24 box. */
const BODY =
  "M12 2.1C7.05 2.1 3.05 5.95 3.05 10.75V19.05c0 1.52 0.92 2.42 2.03 2.42c1.06 0 1.63 -1.12 2.53 -1.12c0.9 0 1.47 1.12 2.53 1.12c1.06 0 1.63 -1.12 2.53 -1.12c0.9 0 1.47 1.12 2.53 1.12c1.11 0 2.03 -0.9 2.03 -2.42V10.75C20.95 5.95 16.95 2.1 12 2.1Z";

/** Left eye, right eye, then the smile as a crescent — all counter-wound. */
const FACE =
  "M8.03 9.85a1.02 1.3 0 1 0 2.04 0a1.02 1.3 0 1 0 -2.04 0Z" +
  "M13.93 9.85a1.02 1.3 0 1 0 2.04 0a1.02 1.3 0 1 0 -2.04 0Z" +
  "M9.87 13.14A2.35 2.35 0 0 0 14.13 13.14L13.77 12.97A1.95 1.95 0 0 1 10.23 12.97Z";

const GHOST_PATH = `${BODY}${FACE}`;

function NotificationGhostImpl({
  size = 20,
  color,
}: {
  size?: number;
  /**
   * Flat fill for contexts that must inherit an ink — an in-button spinner tinted
   * with the button's own label colour, a status-bar-sized glyph. Omit for the
   * brand ramp.
   */
  color?: string;
}) {
  /* React Native's `useId` can contain characters SVG ids may not use in some
     renderers, so the gradient is namespaced per instance from a stable base.
     Without a unique id, two of these on one screen share the first definition —
     which is harmless here (same colours) but is exactly the class of bug that
     bites once one caller wants a different ramp. */
  const raw = useId();
  const gradientId = `whisper-notif-ghost-${raw.replace(/[^a-zA-Z0-9_-]/g, "")}`;

  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" accessible={false}>
      <Defs>
        <LinearGradient
          id={gradientId}
          x1={`${GRADIENT_START.x * 100}%`}
          y1={`${GRADIENT_START.y * 100}%`}
          x2={`${GRADIENT_END.x * 100}%`}
          y2={`${GRADIENT_END.y * 100}%`}
        >
          <Stop offset="0%" stopColor={GRADIENT_COLORS[0]} />
          <Stop offset="50%" stopColor={GRADIENT_COLORS[1]} />
          <Stop offset="100%" stopColor={GRADIENT_COLORS[1]} />
        </LinearGradient>
      </Defs>
      <Path d={GHOST_PATH} fill={color ?? `url(#${gradientId})`} fillRule="evenodd" />
    </Svg>
  );
}

/* MEMOIZED: this component renders on many screens, so a parent state
   tick must not repaint it when its props are unchanged. */
export const NotificationGhost = React.memo(NotificationGhostImpl);

export default NotificationGhost;
