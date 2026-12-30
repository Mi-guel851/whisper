"use client";

import Image from "next/image";

type AuthShellProps = {
  children: React.ReactNode;
  /** Tailwind max-width utility for the card, e.g. "max-w-md". */
  width?: string;
};

/**
 * Frameless auth shell shared by every auth screen: an edge-to-edge purple-to-
 * cyan ground, and wire rims whose light travels from one end to the other.
 * Styling lives in globals.css under `.auth-*`.
 *
 * NO WORD WALL AND NO CARD. The drifting vocabulary wall is the public profile
 * page's backdrop (app/u/[username]/ClientPage.tsx); on the auth screens it sat
 * behind the form and made the entry points read as a poster rather than a
 * door. The form is a bare column on the glowing ground.
 *
 * THE SHELL FOLLOWS THE USER'S THEME (2026-12-16), the way the native auth
 * chrome does: no dark-surface pin on this element. The ground and every ink on it
 * are one token set declared on this subtree (`.auth-*` tokens in
 * globals.css), so a theme switch repaints the room and its contents
 * together — the fog that used to hang here was a light veil over a shell
 * that stayed black, and atomic tokens make that pairing impossible. Dark is
 * byte-identical to the room this always was; light is the native
 * LIGHT_CHROME column, contrast-checked there.
 */
/**
 * The glowing ground and travelling wire rims. Fixed to the viewport, so a
 * long form (complete profile, change password) still shows purple at the top
 * edge and cyan at the bottom instead of scrolling into a black middle.
 */
export function AuthAtmosphere() {
  return (
    <>
      <div className="auth-atmosphere" aria-hidden="true">
        <span className="auth-bloom auth-bloom-top" />
        <span className="auth-bloom auth-bloom-bottom" />
        <span className="auth-bloom auth-bloom-side" />
      </div>

      <div className="auth-waves" aria-hidden="true">
        <svg className="auth-wave-top" viewBox="0 0 1440 180" preserveAspectRatio="none" focusable="false">
          <defs>
            <linearGradient id="auth-wave-gradient" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0" stopColor="#22d3ee" />
              <stop offset="0.5" stopColor="#3b82f6" />
              <stop offset="1" stopColor="#a855f7" />
            </linearGradient>
          </defs>
          <path className="auth-wave-halo" d="M0 120 C 240 20, 480 170, 720 90 S 1200 10, 1440 70" stroke="url(#auth-wave-gradient)" strokeWidth="10" opacity="0.28" />
          <path className="auth-wave-line" d="M0 120 C 240 20, 480 170, 720 90 S 1200 10, 1440 70" stroke="url(#auth-wave-gradient)" strokeWidth="1.6" opacity="0.72" />
          <path className="auth-wave-glint" d="M0 120 C 240 20, 480 170, 720 90 S 1200 10, 1440 70" />
        </svg>
        <svg className="auth-wave-bottom" viewBox="0 0 1440 180" preserveAspectRatio="none" focusable="false">
          <path className="auth-wave-halo" d="M0 120 C 240 20, 480 170, 720 90 S 1200 10, 1440 70" stroke="url(#auth-wave-gradient)" strokeWidth="10" opacity="0.28" />
          <path className="auth-wave-line" d="M0 120 C 240 20, 480 170, 720 90 S 1200 10, 1440 70" stroke="url(#auth-wave-gradient)" strokeWidth="1.6" opacity="0.72" />
          <path className="auth-wave-glint" d="M0 120 C 240 20, 480 170, 720 90 S 1200 10, 1440 70" />
        </svg>
      </div>
    </>
  );
}

export default function AuthShell({ children, width = "max-w-md" }: AuthShellProps) {
  return (
    <main className="auth-shell">
      <AuthAtmosphere />

      <div className="auth-layout">
        {/* Desktop brand hero (X/Facebook split layout). Decorative copy only:
            the form column carries every control, heading and legal link, so
            hiding this panel on mobile removes nothing functional. */}
        <aside className="auth-hero" aria-hidden="true">
          <div className="auth-hero-brand">
            <Image
              src="/brand-mark.png"
              alt=""
              width={52}
              height={52}
              priority
              className="auth-hero-mark"
            />
            <span className="auth-hero-word">
              Whis<span className="auth-brand-accent">per</span>
            </span>
          </div>

          <div className="auth-hero-copy">
            <p className="auth-hero-title">
              Say it
              <br />
              anonymously.
            </p>
            <p className="auth-hero-sub">
              Get your own Whisper link. Receive honest messages, share public
              whispers, and chat without the mask slipping.
            </p>
            <ul className="auth-hero-points">
              <li>Anonymous by design — no real name needed</li>
              <li>Your link, your rules, your recovery key</li>
              <li>Chats that expire, whispers that travel</li>
            </ul>
          </div>

          <p className="auth-hero-foot">whi-sper.me</p>
        </aside>

        <div className={`auth-card ${width}`}>
          <div className="auth-card-inner">{children}</div>
        </div>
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
        <path className="auth-wave-line" d="M6 32 C 42 6, 86 46, 140 24 S 228 4, 274 22" stroke="url(#auth-accent-wave)" strokeWidth="2.5" />
        <path className="auth-wave-glint" d="M6 32 C 42 6, 86 46, 140 24 S 228 4, 274 22" />
        <path className="auth-wave-line" d="M6 18 C 52 42, 98 4, 148 26 S 222 44, 274 16" stroke="url(#auth-accent-wave)" strokeWidth="2.5" opacity="0.55" />
        <path className="auth-wave-glint" d="M6 18 C 52 42, 98 4, 148 26 S 222 44, 274 16" />
      </svg>
    </div>
  );
}

/**
 * THE AUTH LOCKUP — the brand mark, plain, then the wordmark.
 *
 * NO TILE (2026-12-28). The mark used to sit inside a 42px gradient-bordered
 * rounded square with a `#0b0716` inner: a container built to give the old
 * illustrated ghost an edge. The new mark is a gradient speech bubble on a
 * transparent field, so the tile was painting a second, competing logo *around*
 * the real one. It stands on the auth ground on its own.
 */
export function AuthBrand() {
  return (
    <div className="auth-brand">
      <Image
        src="/brand-mark.png"
        alt=""
        width={44}
        height={44}
        priority
        aria-hidden="true"
        className="auth-brand-mark"
      />
      <span className="auth-brand-word">
        Whis<span className="auth-brand-accent">per</span>
      </span>
    </div>
  );
}
