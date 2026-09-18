"use client";

import Image from "next/image";

/**
 * Wordmark.
 *
 * `animate-pulse` was removed from the ghost: a permanently pulsing logo in a
 * fixed header is motion the user can never scroll away from, and pulsing
 * opacity is the browser's own idiom for "this is loading".
 */
export default function Logo({
  compact = false,
  showTagline = true,
}: {
  /** Header variant — smaller mark, tighter type. */
  compact?: boolean;
  showTagline?: boolean;
}) {
  /* Compact mark: 32px, and the wordmark steps down one size below `sm`. The
     header row is the tightest in the app — on a 320px phone the logo, the
     primary action and the menu button share 320px, and the tagline-free
     wordmark is what decides whether they fit. Below `sm` both halves are
     fluid (clamp against the viewport) so a zoomed browser — which shrinks
     the CSS viewport the same way a smaller phone does — gets a bar that
     scales with it instead of one that collides. */
  const size = compact ? 32 : 48;

  return (
    <div className="flex items-center gap-2.5">
      <Image
        src="/ghost.png"
        alt=""
        width={size}
        height={size}
        priority
        className={`drop-shadow-[0_0_14px_rgba(34,211,238,0.55)]${
          compact ? " h-[clamp(26px,8vw,32px)] w-[clamp(26px,8vw,32px)]" : ""
        }`}
      />

      <div className="leading-none">
        <span
          className={`block ${
            compact ? "text-[clamp(1.05rem,4.2vw,1.25rem)] sm:text-xl" : "text-3xl"
          }`}
          style={{
            color: "var(--bridge-text)",
            fontWeight: 800,
            letterSpacing: "var(--tracking-2xl)",
          }}
        >
          Whisper
        </span>

        {showTagline && (
          <span
            className={`mt-0.5 block ${compact ? "text-[0.6875rem]" : "text-sm"}`}
            style={{ color: "var(--theme-accent-purple)" }}
          >
            Anonymous Messaging
          </span>
        )}
      </div>
    </div>
  );
}
