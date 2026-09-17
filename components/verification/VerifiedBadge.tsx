"use client";

import { useId } from "react";

/**
 * The moderator-approved Verified mark.
 *
 * A scalloped rosette seal — the same silhouette the big social platforms use
 * for verified accounts: sixteen rounded points around a filled disc, with a
 * thick white check at the centre. An earlier version was a plain circle with
 * a tick in it, which read as a generic "done" icon next to a name; the wavy
 * edge is what makes a verified mark read as *verified* at a glance, and it
 * stays legible at 15px in a chat row because the scallops are deep enough to
 * survive the downscale.
 *
 * The seal is one SVG path (generated, not hand-drawn: 16 cusps on a radius-10
 * circle in a 24-unit box, each pair joined by an outward arc of radius 2.419),
 * filled with the brand's violet gradient, and the check is a white stroke on
 * top — so both theme modes get the same saturated seal.
 *
 * Sizes:
 * - `compact`: the seal alone. For inline rows where the name already says
 *   everything — feed posts, inbox rows, chat headers, friends lists.
 * - `sm` / `md`: seal plus a "Verified" label. For headers where the feature
 *   itself deserves naming — /profile, the /u share page.
 *
 * Every instance carries its own accessible name, so a screen reader hears
 * "Verified by Whisper Officials" no matter which size rendered it.
 */

/** Sixteen-scallop rosette: cusps at r=10, arcs bulging to ~r=11. */
const SEAL_PATH =
  "M12 2 A2.419 2.419 0 0 1 15.827 2.761 A2.419 2.419 0 0 1 19.071 4.929 " +
  "A2.419 2.419 0 0 1 21.239 8.173 A2.419 2.419 0 0 1 22 12 " +
  "A2.419 2.419 0 0 1 21.239 15.827 A2.419 2.419 0 0 1 19.071 19.071 " +
  "A2.419 2.419 0 0 1 15.827 21.239 A2.419 2.419 0 0 1 12 22 " +
  "A2.419 2.419 0 0 1 8.173 21.239 A2.419 2.419 0 0 1 4.929 19.071 " +
  "A2.419 2.419 0 0 1 2.761 15.827 A2.419 2.419 0 0 1 2 12 " +
  "A2.419 2.419 0 0 1 2.761 8.173 A2.419 2.419 0 0 1 4.929 4.929 " +
  "A2.419 2.419 0 0 1 8.173 2.761 A2.419 2.419 0 0 1 12 2 Z";

export default function VerifiedBadge({
  size = "sm",
  title,
  className = "",
}: {
  size?: "compact" | "sm" | "md";
  title?: string;
  className?: string;
}) {
  const label = title ?? "Verified by Whisper Officials";
  const gradientId = useId();

  return (
    <span
      className={`verified-badge is-${size}${className ? ` ${className}` : ""}`}
      role="img"
      aria-label={label}
      title={label}
    >
      <span className="verified-seal" aria-hidden>
        <svg viewBox="0 0 24 24" aria-hidden focusable="false">
          <defs>
            <linearGradient id={gradientId} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#c084fc" />
              <stop offset="55%" stopColor="#8b5cf6" />
              <stop offset="100%" stopColor="#6d28d9" />
            </linearGradient>
          </defs>
          <path d={SEAL_PATH} fill={`url(#${gradientId})`} />
          <path
            d="M7.6 12.5 10.7 15.6 16.6 9"
            fill="none"
            stroke="#fff"
            strokeWidth={2.6}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </span>
      {size !== "compact" && <span className="verified-label">Verified</span>}
    </span>
  );
}
