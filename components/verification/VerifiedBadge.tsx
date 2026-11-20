"use client";

import type { BadgeType } from "@/shared/membership";
import { useVerifiedBadgeType } from "@/lib/useVerifiedUsers";

/**
 * The moderator-approved Verified mark.
 *
 * The real platform verified badge: a filled disc with a solid check cut out
 * of it. An earlier version was a sixteen-scallop SVG seal, which read as a
 * drawn rosette rather than the badge people already know. This mark is the
 * CSS disc plus the check glyph — not an SVG path — so it stays a badge at
 * every size, including 15px beside a name.
 *
 * Blue is the Premium / Gold track. White is the Gold track: a light disc
 * with a dark check so it still reads as a badge on a dark surface.
 *
 * Sizes:
 * - `compact`: the disc alone. For inline rows where the name already says
 *   everything — feed posts, inbox rows, chat headers, friends lists.
 * - `sm` / `md`: disc plus a "Verified" label. For headers where the feature
 *   itself deserves naming — /profile, the /u share page.
 *
 * Every instance carries its own accessible name, so a screen reader hears
 * "Verified by Whisper Officials" no matter which size rendered it.
 */

export default function VerifiedBadge({
  size = "sm",
  title,
  className = "",
  type,
  userId,
}: {
  size?: "compact" | "sm" | "md";
  title?: string;
  className?: string;
  type?: BadgeType;
  userId?: string | null;
}) {
  const resolvedType = useVerifiedBadgeType(userId);
  const badgeType = resolvedType ?? type ?? "blue";
  if (userId && !resolvedType) return null;
  const label = title ?? (badgeType === "white" ? "White badge verified by Whisper Officials" : "Blue badge verified by Whisper Officials");

  return (
    <span
      className={`verified-badge is-${size} is-${badgeType}${className ? ` ${className}` : ""}`}
      role="img"
      aria-label={label}
      title={label}
    >
      <span className="verified-mark" aria-hidden>
        <span className="verified-mark-check">✓</span>
      </span>
      {size !== "compact" && <span className="verified-label">Verified</span>}
    </span>
  );
}
