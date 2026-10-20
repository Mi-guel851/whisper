"use client";

import Image from "next/image";

import AuthWordWall from "@/components/auth/AuthWordWall";

type AuthShellProps = {
  children: React.ReactNode;
  /** Tailwind max-width utility for the card, e.g. "max-w-md". */
  width?: string;
};

/**
 * Edge-lit glass shell shared by every auth screen: aurora backdrop, the
 * drifting word wall, and the rotating rim-light card. Styling lives in globals.css under `.auth-*`.
 *
 * `data-surface="dark"` is not decoration. It re-declares the full dark token
 * set on this subtree (`globals.css` §2), so the word wall, the fade and every
 * `--theme-*` read inside the card resolve to dark-ground values even when the
 * page's theme is light. Without it the shell painted #050208 while its own
 * children painted light-theme colours — a white veil over a black screen,
 * which is the fog that used to hang across this page after a logout from a
 * light-theme account.
 */
export default function AuthShell({ children, width = "max-w-md" }: AuthShellProps) {
  return (
    <main className="auth-shell" data-surface="dark">
      <div className="auth-aurora" aria-hidden="true">
        <span className="aurora-1" />
        <span className="aurora-2" />
        <span className="aurora-3" />
        <span className="aurora-4" />
      </div>

      {/* The drifting word wall behind the card — the native auth shell paints
          the same rows (same words, speeds, directions) with Reanimated. */}
      <AuthWordWall />

      <div className={`auth-card ${width}`}>
        <div className="auth-card-inner">{children}</div>
      </div>
    </main>
  );
}

export function AuthBrand() {
  return (
    <div className="auth-brand">
      <Image src="/ghost.png" alt="" width={26} height={26} priority aria-hidden="true" />
      <span>Whisper</span>
    </div>
  );
}
