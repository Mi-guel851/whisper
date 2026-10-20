"use client";

import { useId } from "react";

export type NativeTabName = "home" | "discover" | "inbox" | "whispers" | "profile";

/**
 * The phone app's dock glyphs, drawn for the web.
 *
 * `whisper-native/app/(tabs)/_layout.tsx` renders Ionicons: a filled symbol
 * when the tab is focused, the matching outline when it is not — with one
 * exception, Whispers, whose resting state is the app's own ghost mark and
 * whose focused state is the bell.
 *
 * Porting the dock means porting that contract, not just its spacing, so these
 * are the same five silhouettes at the same 22px with the same two states. The
 * focused state is filled with the brand ramp (the native fill comes from a
 * `MaskedView` over `BRAND_GRADIENT`); the resting state is the outline in the
 * dock's neutral ink. Cut-out details — the compiler's needle, the chat's three
 * dots, the ghost's eyes — are painted in the dock's own surface colour, which
 * is exactly what the native glyphs do with `GLASS.border`/`COLORS` ink.
 *
 * Everything is `currentColor`, and the ramp stops are `--brand-*` tokens, so
 * the dock stays one palette in both themes and nothing here can drift into a
 * second colour story.
 */
export default function NativeTabGlyph({
  name,
  active = false,
  size = 22,
}: {
  name: NativeTabName;
  /** Focused tab: filled with the brand ramp, like the native masked icon. */
  active?: boolean;
  size?: number;
}) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const rampId = `native-tab-ramp-${name}-${uid}`;

  /* The focused fill. Horizontal, like the native dock's own gradient
     (start {0, 0.5} → end {1, 0.5}), so the five icons share one sweep. */
  const fill = active ? `url(#${rampId})` : "none";
  const stroke = active ? "none" : "currentColor";
  const detail = active ? "var(--nav-surface)" : "currentColor";

  return (
    <svg
      className="native-tab-glyph"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
      data-state={active ? "on" : "off"}
    >
      {active && (
        <defs>
          <linearGradient id={rampId} x1="0" y1="0" x2="24" y2="0" gradientUnits="userSpaceOnUse">
            <stop offset="0" style={{ stopColor: "var(--brand-cyan)" }} />
            <stop offset="0.52" style={{ stopColor: "var(--brand-blue)" }} />
            <stop offset="1" style={{ stopColor: "var(--brand-purple)" }} />
          </linearGradient>
        </defs>
      )}

      {name === "home" && (
        <path
          d="M12 3.15 3.06 10.1a.86.86 0 0 0 1.07 1.34l.93-.74v7.49c0 1.5 1.21 2.71 2.71 2.71h2.19v-4.52c0-1.02.83-1.85 1.85-1.85h.38c1.02 0 1.85.83 1.85 1.85v4.52h2.19c1.5 0 2.71-1.21 2.71-2.71v-7.49l.93.74a.86.86 0 0 0 1.07-1.34L12 3.15Z"
          fill={fill}
          stroke={stroke}
          strokeWidth={active ? 0 : 1.7}
          strokeLinejoin="round"
        />
      )}

      {name === "discover" && (
        <>
          <circle
            cx="12"
            cy="12"
            r="9.1"
            fill={active ? fill : "none"}
            stroke={stroke}
            strokeWidth={active ? 0 : 1.7}
          />
          <path
            d="M16.1 7.9 13.4 13.4 7.9 16.1l2.7-5.5Z"
            fill={active ? detail : "none"}
            stroke={active ? "none" : "currentColor"}
            strokeWidth={active ? 0 : 1.5}
            strokeLinejoin="round"
          />
        </>
      )}

      {name === "inbox" && (
        <>
          <path
            d="M12 3.4c-5.08 0-9.2 3.7-9.2 8.28 0 2.13.9 4.05 2.38 5.42-.16 1.2-.72 2.38-1.6 3.33-.25.27-.06.72.3.68 1.74-.16 3.28-.86 4.46-1.86 1.1.35 2.32.55 3.66.55 5.08 0 9.2-3.7 9.2-8.28S17.08 3.4 12 3.4Z"
            fill={fill}
            stroke={stroke}
            strokeWidth={active ? 0 : 1.7}
            strokeLinejoin="round"
          />
          <circle cx="8.2" cy="11.7" r="1.06" fill={detail} />
          <circle cx="12" cy="11.7" r="1.06" fill={detail} />
          <circle cx="15.8" cy="11.7" r="1.06" fill={detail} />
        </>
      )}

      {name === "whispers" &&
        (active ? (
          <>
            <path
              d="M12 2.75c-3.62 0-6.45 2.9-6.45 6.5v4.16l-1.5 2.4c-.42.67.05 1.54.84 1.54h14.22c.79 0 1.26-.87.84-1.54l-1.5-2.4V9.25c0-3.6-2.83-6.5-6.45-6.5Z"
              fill={fill}
            />
            <path d="M9.62 18.55h4.76a2.38 2.38 0 0 1-4.76 0Z" fill={fill} />
          </>
        ) : (
          <>
            <path
              d="M12 2.9c-4.55 0-7.75 3.6-7.75 8.2V21c0 .86.97 1.34 1.67.83l2.03-1.5a.99.99 0 0 1 1.19 0l1.86 1.38a1.6 1.6 0 0 0 1.93 0l1.86-1.38a.99.99 0 0 1 1.19 0l2.03 1.5c.7.51 1.67.03 1.67-.83v-9.9c0-4.6-3.2-8.2-7.68-8.2Z"
              fill="currentColor"
            />
            <ellipse cx="9.35" cy="11.1" rx="0.92" ry="1.32" fill="var(--nav-surface)" />
            <ellipse cx="14.65" cy="11.1" rx="0.92" ry="1.32" fill="var(--nav-surface)" />
          </>
        ))}

      {name === "profile" && (
        <>
          <path
            d="M12 3.35a4.6 4.6 0 1 0 0 9.2 4.6 4.6 0 0 0 0-9.2Z"
            fill={fill}
            stroke={stroke}
            strokeWidth={active ? 0 : 1.7}
          />
          <path
            d="M12 14.1c-4.3 0-7.7 2.45-7.7 5.9 0 .9.72 1.65 1.62 1.65h12.16c.9 0 1.62-.75 1.62-1.65 0-3.45-3.4-5.9-7.7-5.9Z"
            fill={fill}
            stroke={stroke}
            strokeWidth={active ? 0 : 1.7}
            strokeLinejoin="round"
          />
        </>
      )}
    </svg>
  );
}
