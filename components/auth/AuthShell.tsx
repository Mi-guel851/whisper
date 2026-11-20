"use client";

import Image from "next/image";

type AuthShellProps = {
  children: React.ReactNode;
  /** Tailwind max-width utility for the card, e.g. "max-w-md". */
  width?: string;
};

/**
 * Frameless auth shell shared by every auth screen: brand-tinted dark ground
 * and the reference wave ribbons. Styling lives in globals.css under `.auth-*`.
 *
 * NO WORD WALL AND NO CARD. The drifting vocabulary wall is the public profile
 * page's backdrop (app/u/[username]/ClientPage.tsx); on the auth screens it sat
 * behind the form and made the entry points read as a poster rather than a
 * door. The form is a bare column on the ground — no panel, no rim, no edge
 * lighting — so the fields themselves are the only surfaces on screen.
 *
 * `data-surface="dark"` is not decoration. It re-declares the full dark token
 * set on this subtree (`globals.css` §2), so every `--theme-*` read inside the
 * column resolves to dark-ground values even when the page's theme is light. Without it the shell painted #050208 while its own
 * children painted light-theme colours — a white veil over a black screen,
 * which is the fog that used to hang across this page after a logout from a
 * light-theme account.
 */
export default function AuthShell({ children, width = "max-w-md" }: AuthShellProps) {
  return (
    <main className="auth-shell" data-surface="dark">
      {/* The reference screens' wave ribbons: one gradient stroke along the
          top edge, one along the bottom. Brand stops only, no bloom. */}
      <div className="auth-waves" aria-hidden="true">
        <svg className="auth-wave-top" viewBox="0 0 1440 180" preserveAspectRatio="none" focusable="false">
          <defs>
            <linearGradient id="auth-wave-gradient" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0" stopColor="#22d3ee" />
              <stop offset="0.5" stopColor="#3b82f6" />
              <stop offset="1" stopColor="#a855f7" />
            </linearGradient>
          </defs>
          <path
            d="M0 120 C 240 20, 480 170, 720 90 S 1200 10, 1440 70"
            fill="none"
            stroke="url(#auth-wave-gradient)"
            strokeWidth="2"
            strokeLinecap="round"
            opacity="0.55"
          />
        </svg>
        <svg className="auth-wave-bottom" viewBox="0 0 1440 180" preserveAspectRatio="none" focusable="false">
          <path
            d="M0 120 C 240 20, 480 170, 720 90 S 1200 10, 1440 70"
            fill="none"
            stroke="url(#auth-wave-gradient)"
            strokeWidth="2"
            strokeLinecap="round"
            opacity="0.55"
          />
        </svg>
      </div>

      <div className={`auth-card ${width}`}>
        <div className="auth-card-inner">{children}</div>
      </div>
    </main>
  );
}

/** The reset screen's crossed ribbon. Brand stops only, no bloom. */
export function AuthWaveAccent() {
  return (
    <div className="auth-wave-accent" aria-hidden="true">
      <svg viewBox="0 0 280 52" fill="none" focusable="false">
        <defs>
          <linearGradient id="auth-accent-wave" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor="#a855f7" />
            <stop offset="0.55" stopColor="#3b82f6" />
            <stop offset="1" stopColor="#22d3ee" />
          </linearGradient>
        </defs>
        <path
          d="M6 32 C 42 6, 86 46, 140 24 S 228 4, 274 22"
          stroke="url(#auth-accent-wave)"
          strokeWidth="2.5"
          strokeLinecap="round"
        />
        <path
          d="M6 18 C 52 42, 98 4, 148 26 S 222 44, 274 16"
          stroke="url(#auth-accent-wave)"
          strokeWidth="2.5"
          strokeLinecap="round"
          opacity="0.55"
        />
      </svg>
    </div>
  );
}

export function AuthBrand() {
  return (
    <div className="auth-brand">
      <span className="auth-brand-mark" aria-hidden="true">
        <span className="auth-brand-mark-inner">
          <Image src="/ghost.png" alt="" width={24} height={24} priority aria-hidden="true" />
        </span>
      </span>
      <span className="auth-brand-word">
        Whis<span className="auth-brand-accent">per</span>
      </span>
    </div>
  );
}
