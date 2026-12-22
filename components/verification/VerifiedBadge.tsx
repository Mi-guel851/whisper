"use client";

import type { BadgeType } from "@/shared/membership";
import { VERIFIED_BLUE, VERIFIED_WHITE, VERIFIED_MARK_PATH } from "@/shared/verifiedMark";
import { useVerifiedBadgeType } from "@/lib/useVerifiedUsers";

/** One flat, unembellished verification seal on every identity surface. */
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
  const badgeType = userId ? resolvedType : type;
  if (!badgeType) return null;
  const label = title ?? (badgeType === "white" ? "White badge verified by Whisper Officials" : "Blue badge verified by Whisper Officials");

  return (
    <span
      className={`verified-badge is-${size}${className ? ` ${className}` : ""}`}
      role="img"
      aria-label={label}
      title={label}
    >
      <span className="verified-seal" aria-hidden>
        <svg viewBox="0 0 24 24" aria-hidden focusable="false">
          <path
            d={VERIFIED_MARK_PATH}
            fill={badgeType === "white" ? VERIFIED_WHITE : VERIFIED_BLUE}
            fillRule="evenodd"
            clipRule="evenodd"
          />
        </svg>
      </span>
      {size !== "compact" && <span className="verified-label">Verified</span>}
    </span>
  );
}
