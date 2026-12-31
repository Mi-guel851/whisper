"use client";

/**
 * Recipient context across signup. A guest who taps "Get your own anonymous
 * messages" on /u/<username> lands on /signup?next=/u/<username>; the OAuth
 * round trip returns to /complete-profile with no React state, so the target
 * rides sessionStorage (same pattern as the consent flag in lib/consent.ts)
 * and is consumed once onboarding finishes.
 *
 * The value is validated at every hop and only ever a public whisper link —
 * never an arbitrary path or URL — so this cannot become an open redirect.
 */
const NEXT_KEY = "whisper:signup-next";
const SAFE_NEXT = /^\/u\/[a-z0-9_.]{3,24}$/;

export function safeSignupNext(value: string | null | undefined): string | null {
  return value && SAFE_NEXT.test(value) ? value : null;
}

export function rememberSignupNext(value: string | null | undefined): void {
  const next = safeSignupNext(value);
  if (!next || typeof window === "undefined") return;
  try { window.sessionStorage.setItem(NEXT_KEY, next); } catch { /* private mode: context is a nicety */ }
}

export function consumeSignupNext(): string | null {
  if (typeof window === "undefined") return null;
  try {
    const next = safeSignupNext(window.sessionStorage.getItem(NEXT_KEY));
    window.sessionStorage.removeItem(NEXT_KEY);
    return next;
  } catch { return null; }
}
