"use client";

import type { PublicBadgeType } from "@/shared/membership";
import { VERIFIED_BLUE, VERIFIED_GOLD, VERIFIED_WHITE, VERIFIED_MARK_PATH } from "@/shared/verifiedMark";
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
  type?: PublicBadgeType;
  userId?: string | null;
}) {
  const resolvedType = useVerifiedBadgeType(userId);
  const badgeType = userId ? resolvedType : type;
  if (!badgeType) return null;
  /* The tier alone decides the seal: blue, white, or gold for `official`.
     No name, handle or avatar is attached to any tier. */
  const label = title ?? (badgeType === "official"
    ? "Official account badge"
    : badgeType === "white"
      ? "White badge verified by Whisper Officials"
      : "Blue badge verified by Whisper Officials");

  return (
    <span
      className={`verified-badge is-${size}${badgeType === "official" ? " is-official" : ""}${className ? ` ${className}` : ""}`}
      role="img"
      aria-label={label}
      title={label}
    >
      <span className="verified-seal" aria-hidden>
        <svg viewBox="0 0 24 24" aria-hidden focusable="false">
          <path
            d={VERIFIED_MARK_PATH}
            fill={badgeType === "official" ? VERIFIED_GOLD : badgeType === "white" ? VERIFIED_WHITE : VERIFIED_BLUE}
            fillRule="evenodd"
            clipRule="evenodd"
          />
        </svg>
      </span>
      {size !== "compact" && <span className="verified-label">{badgeType === "official" ? "Official" : "Verified"}</span>}
    </span>
  );
}
