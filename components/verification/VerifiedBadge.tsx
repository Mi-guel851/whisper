"use client";

/**
 * The moderator-approved Verified mark.
 *
 * A filled purple seal — Facebook style, not an outline. The disc is a solid
 * violet gradient and the check is a thick white stroke, so the mark reads at
 * 15px in a chat row and at 20px on a profile header with no ambiguity about
 * what it is. Deliberately drawn as inline SVG rather than a lucide icon:
 * every lucide badge mark is stroked, and the requirement here is a filled
 * seal.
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

  return (
    <span
      className={`verified-badge is-${size}${className ? ` ${className}` : ""}`}
      role="img"
      aria-label={label}
      title={label}
    >
      <span className="verified-seal" aria-hidden>
        <svg viewBox="0 0 12 12" aria-hidden focusable="false">
          <path
            d="M2.4 6.3 4.9 8.7 9.6 3.4"
            fill="none"
            stroke="#fff"
            strokeWidth={2.5}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </span>
      {size !== "compact" && <span className="verified-label">Verified</span>}
    </span>
  );
}
