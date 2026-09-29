"use client";

import { useId } from "react";
import { OFFICIAL_IDENTITY } from "@/lib/creator";

const SEAL_PATH =
  "M12 2 A2.419 2.419 0 0 1 15.827 2.761 A2.419 2.419 0 0 1 19.071 4.929 " +
  "A2.419 2.419 0 0 1 21.239 8.173 A2.419 2.419 0 0 1 22 12 " +
  "A2.419 2.419 0 0 1 21.239 15.827 A2.419 2.419 0 0 1 19.071 19.071 " +
  "A2.419 2.419 0 0 1 15.827 21.239 A2.419 2.419 0 0 1 12 22 " +
  "A2.419 2.419 0 0 1 8.173 21.239 A2.419 2.419 0 0 1 4.929 19.071 " +
  "A2.419 2.419 0 0 1 2.761 15.827 A2.419 2.419 0 0 1 2 12 " +
  "A2.419 2.419 0 0 1 2.761 8.173 A2.419 2.419 0 0 1 4.929 4.929 " +
  "A2.419 2.419 0 0 1 8.173 2.761 A2.419 2.419 0 0 1 12 2 Z";

/**
 * The official Whisper mark for creator-authored posts.
 *
 * This is deliberately premium and gold-toned, per product direction: not a
 * gradient capsule with a generic check, but a proper seal that reads as a
 * platform-owned identity mark at a glance.
 */
export default function OfficialBadge({
  size = "sm",
  label = OFFICIAL_IDENTITY.badge,
}: {
  size?: "compact" | "sm" | "md";
  label?: string;
}) {
  const gradientId = useId();

  return (
    <span
      className={`official-badge ${size === "compact" ? "is-compact" : ""} ${size === "md" ? "is-md" : ""}`}
      role="img"
      aria-label={`${OFFICIAL_IDENTITY.name} ${label}`}
      title={`${OFFICIAL_IDENTITY.name} · ${label}`}
    >
      <span className="official-seal" aria-hidden>
        <svg viewBox="0 0 24 24" aria-hidden focusable="false">
          <defs>
            <linearGradient id={gradientId} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#FEF3C7" />
              <stop offset="34%" stopColor="#FCD34D" />
              <stop offset="68%" stopColor="#F59E0B" />
              <stop offset="100%" stopColor="#B45309" />
            </linearGradient>
          </defs>
          <path d={SEAL_PATH} fill={`url(#${gradientId})`} />
          <path
            d="M7.6 12.5 10.7 15.6 16.6 9"
            fill="none"
            stroke="#fffdf7"
            strokeWidth={2.5}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </span>
      {size !== "compact" && <span className="official-label">{label}</span>}
    </span>
  );
}
