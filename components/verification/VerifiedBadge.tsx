"use client";

import { BadgeCheck } from "lucide-react";

/**
 * The moderator-approved Verified mark.
 *
 * Same contract as OfficialBadge: it takes no self-enabling prop. The caller
 * must have established verification from server-computed state (the feed
 * readers' `author_verified`, `profile_is_verified_by_username`, or
 * `my_verification_status` — each of which re-checks the 7-day expiry), and
 * simply not render the badge otherwise. A badge any component could switch
 * on would be a badge that means nothing.
 *
 * Sizes:
 *   compact  "✓" mark only — tight feed rows and 360px cards ("Mike ✓")
 *   sm       pill "✓ Verified" — post heads, lists
 *   md       pill "✓ Verified" — profile headers ("Mike · ✓ Verified")
 */
export default function VerifiedBadge({
  size = "sm",
  title,
}: {
  size?: "compact" | "sm" | "md";
  /** Accessible description; defaults to the standard one. */
  title?: string;
}) {
  const label = title ?? "Verified by Whisper moderators";

  if (size === "compact") {
    return (
      <span className="verified-badge is-compact" title={label} aria-label={label} role="img">
        <BadgeCheck size={13} strokeWidth={2.8} aria-hidden />
      </span>
    );
  }

  return (
    <span
      className={`verified-badge${size === "md" ? " is-md" : ""}`}
      title={label}
      aria-label={label}
    >
      <BadgeCheck size={size === "md" ? 14 : 12} strokeWidth={2.6} aria-hidden />
      <span>Verified</span>
    </span>
  );
}
