"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import Image from "next/image";
import { Capacitor } from "@capacitor/core";
import { PLAY_STORE_URL, PLAY_STORE_READY } from "@/lib/appConfig";
import { getPlatformChoice, setPlatformChoice, shouldShowPlatformChoice } from "@/lib/platformChoice";
import { Check } from "lucide-react";
import PlayStoreIcon from "@/components/PlayStoreIcon";
import { AuthAtmosphere } from "@/components/auth/AuthShell";

export default function ChoosePlatformPage() {
  const router = useRouter();
  const [ready, setReady] = useState(false);

  // Native OR already-chosen users never see this interstitial — bounce to signup.
  useEffect(() => {
    let isNative = false;
    try {
      isNative = Capacitor.isNativePlatform();
    } catch {}
    if (!shouldShowPlatformChoice(isNative)) {
      // Small delay so the redirect doesn't flash on a deliberate visit.
      // We check again inside to avoid bouncing someone who intentionally
      // navigated to /choose-platform to change their mind.
      const existing = getPlatformChoice();
      if (isNative || existing) {
        router.replace("/signup");
        return;
      }
    }
    queueMicrotask(() => setReady(true));
  }, [router]);

  if (!ready) {
    return (
      <main className="auth-ground min-h-[100dvh]">
        <AuthAtmosphere />
        <div className="relative z-10 grid min-h-[100dvh] place-items-center">
          <div
            className="h-5 w-5 animate-spin rounded-full border-2 border-[var(--auth-field-hairline)] border-t-[var(--auth-ink)]"
            aria-hidden
          />
        </div>
      </main>
    );
  }

  const onContinueWeb = () => {
    setPlatformChoice("web");
    router.push("/signup");
  };

  const onDownloadApp = () => {
    setPlatformChoice("app");
    if (PLAY_STORE_READY) {
      window.open(PLAY_STORE_URL, "_blank", "noopener,noreferrer");
    }
    // Keep them here with the store in a new tab — they can still continue on web.
    // A subtle nudge push to signup after marking choice makes the next
    // "Start whispering" skip this gate as promised.
  };

  /* FITS THE VIEWPORT, NOT THE OTHER WAY ROUND. The rim lights are fixed to
     the window (top wire, bottom wire); this column is sized to live between
     them on a normal browser — compact rhythm, centred in the leftover space
     — so a desktop visit reads as one screen instead of a scroll. Only a
     genuinely short window (landscape phone) falls through to natural
     overflow; nothing is clipped to force the fit. */
  return (
    <main className="auth-ground min-h-[100dvh] selection:bg-[#8b5cf6]/30">
      <AuthAtmosphere />

      <div className="relative z-10 mx-auto flex min-h-[100dvh] w-full max-w-[1080px] flex-col px-4 py-4 sm:px-6 sm:py-5">
        {/* top bar */}
        <div className="flex items-center justify-between">
          <Link href="/" className="flex items-center gap-2.5 text-white/95">
            {/* The app's own icon (the same art app/icon.png serves to the
                browser and the manifest). next/image resizes it per render and
                the optimizer's URL carries the file's hash, so this can never
                show a stale or broken mark the way the old /icon-192.png
                (which 404'd) did. */}
            <Image
              src="/icon.png"
              alt=""
              width={28}
              height={28}
              priority
              className="h-7 w-7 rounded-lg object-cover"
            />
            <span className="text-[15px] font-extrabold tracking-tight">Whisper</span>
            <span className="hidden text-[10px] font-bold tracking-[0.16em] text-white/60 sm:inline">ANONYMOUS</span>
          </Link>
          <Link href="/" className="text-xs font-semibold text-white/60 hover:text-white/95">
            Back to home
          </Link>
        </div>

        <div className="mx-auto flex w-full max-w-[960px] flex-1 flex-col justify-center gap-4 py-5 sm:gap-5">
          <div className="text-center">
            <div className="inline-flex items-center gap-2 rounded-full border border-[var(--auth-card-border)] bg-[var(--auth-card-fill)] px-3.5 py-1.5 backdrop-blur">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.7)]" aria-hidden />
              <span className="text-[11px] font-bold tracking-[0.14em] text-white/70">ONE QUICK CHOICE</span>
            </div>
            <h1 className="mx-auto mt-3 max-w-[22ch] text-balance text-[26px] font-extrabold leading-[1.06] tracking-[-0.03em] sm:mt-4 sm:text-[34px]">
              Continue on this site
              <span className="bg-gradient-to-r from-[#22d3ee] via-[#3b82f6] to-[#a855f7] bg-clip-text text-transparent"> or get the app?</span>
            </h1>
            <p className="mx-auto mt-2.5 max-w-[54ch] text-pretty text-[13px] leading-[1.55] text-white/65 sm:text-[13.5px]">
              Whisper works right in your browser. The Android app adds push, speed, and a home for your whispers on
              your home screen — pick what suits you. You can change anytime.
            </p>
          </div>

          <div className="grid gap-3.5 sm:grid-cols-2 sm:gap-4">
            {/* Continue on Web */}
            <div className="group relative flex flex-col rounded-[20px] border border-[var(--auth-card-border)] bg-[var(--auth-card-fill)] p-4 backdrop-blur-xl sm:p-5">
              <div className="flex items-center gap-3">
                <div className="grid h-9 w-9 place-items-center rounded-xl bg-[var(--auth-tile-fill)] text-[var(--auth-tile-ink)]">
                  <svg width={18} height={18} viewBox="0 0 24 24" fill="none" aria-hidden>
                    <path d="M12 3a9 9 0 100 18 9 9 0 000-18Zm0 0a9 9 0 011.8.18M3 12h18M12 3c1.8 2.3 2.8 5 2.8 9s-1 6.7-2.8 9M12 3C10.2 5.3 9.2 8 9.2 12s1 6.7 2.8 9" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" />
                  </svg>
                </div>
                <div>
                  <h2 className="text-[15px] font-extrabold tracking-tight">Continue on site</h2>
                  <p className="text-xs font-medium text-white/60">No download — you’re in in seconds</p>
                </div>
              </div>
              <ul className="mt-3.5 grid gap-1.5 text-[12.5px] leading-5 text-white/70">
                <li className="flex items-start gap-2"><Check size={14} className="mt-0.5 shrink-0 text-[var(--auth-ok)]" aria-hidden /> Instant access, works on any device</li>
                <li className="flex items-start gap-2"><Check size={14} className="mt-0.5 shrink-0 text-[var(--auth-ok)]" aria-hidden /> Same anonymous whispers, same inbox</li>
                <li className="flex items-start gap-2"><Check size={14} className="mt-0.5 shrink-0 text-[var(--auth-ok)]" aria-hidden /> Remembers your choice — no second interstitial</li>
              </ul>
              <button
                onClick={onContinueWeb}
                className="auth-google mt-4 font-bold"
              >
                Continue on site
                <span aria-hidden>→</span>
              </button>
              <p className="mt-1.5 text-center text-[11px] font-medium text-white/45">Takes you to “Continue with Google”</p>
            </div>

            {/* Download App — the brand card. It stays purple in both themes
                (a deep brand surface with white ink is the accent, not a
                contrast risk), and `on-dark` opts its copy back into white so
                the theme bridge cannot repaint it dark on purple. */}
            <div className="on-dark relative flex flex-col overflow-hidden rounded-[20px] border border-white/10 bg-gradient-to-br from-[#1a1033] via-[#1a1033] to-[#23104c] p-4 sm:p-5">
              <div aria-hidden className="pointer-events-none absolute -right-10 -top-10 h-40 w-40 rounded-full bg-[rgba(139,92,246,0.22)] blur-2xl" />
              <div className="flex items-center gap-3">
                <div className="grid h-9 w-9 place-items-center rounded-xl bg-white text-[#1a1033]">
                  <PlayStoreIcon size={18} />
                </div>
                <div>
                  <h2 className="text-[15px] font-extrabold tracking-tight">Download Android app</h2>
                  <p className="text-xs font-medium text-white/70">Best for daily whispering</p>
                </div>
                <span className="ml-auto hidden rounded-full bg-white px-2.5 py-1 text-[10px] font-extrabold tracking-widest text-[#1a1033] sm:inline-flex">RECOMMENDED</span>
              </div>

              <ul className="mt-3.5 grid gap-1.5 text-[12.5px] leading-5 text-white/80">
                <li className="flex gap-2"><span className="text-[#22d3ee]">✦</span> <span><b className="font-bold text-white">Instant push</b> — never miss a reply</span></li>
                <li className="flex gap-2"><span className="text-[#22d3ee]">✦</span> <span><b className="font-bold text-white">Faster & smoother</b> — no browser chrome</span></li>
                <li className="flex gap-2"><span className="text-[#22d3ee]">✦</span> <span><b className="font-bold text-white">Stays signed in 6h</b> — pick up where you left off</span></li>
                <li className="flex gap-2"><span className="text-[#22d3ee]">✦</span> <span><b className="font-bold text-white">Home-screen icon</b> & system share</span></li>
              </ul>

              <a
                /* Marked for the pre-paint rule in globals.css. Native users are
                   already bounced to /signup by the effect above and never see
                   this card, but the marker means that if the redirect is ever
                   delayed, the store offer is hidden before the first paint
                   rather than mid-redirect. */
                data-download-app="true"
                href={PLAY_STORE_READY ? PLAY_STORE_URL : "#"}
                target={PLAY_STORE_READY ? "_blank" : undefined}
                rel={PLAY_STORE_READY ? "noopener noreferrer" : undefined}
                onClick={(e) => {
                  if (!PLAY_STORE_READY) e.preventDefault();
                  onDownloadApp();
                }}
                className="mt-4 inline-flex h-12 items-center justify-center gap-2.5 rounded-full bg-[linear-gradient(135deg,#22d3ee,#3b82f6,#a855f7)] px-6 text-sm font-bold text-white transition hover:brightness-110 active:scale-[0.99]"
              >
                <PlayStoreIcon />
                Get it on Google Play
              </a>
              {/* User-facing copy only. Whether the store link is configured
                  is settled in code (lib/appConfig.ts); build/deploy notes
                  never appear on this screen. */}
              <p className="mt-1.5 text-center text-[11px] font-medium text-white/55">
                {PLAY_STORE_READY ? "Opens Play Store in a new tab" : "Coming soon on Google Play"}
              </p>
            </div>
          </div>

          <div className="flex flex-col items-center gap-2 pt-0.5 text-center">
            <p className="max-w-[60ch] text-[11.5px] leading-[1.5] text-white/45">
              Whisper remembers your choice — next time <b className="font-semibold text-white/70">“Start whispering”</b> goes
              straight to Continue with Google. Installed the app? You’ll never see this screen again.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-3 text-xs">
              <button onClick={onContinueWeb} className="font-semibold text-white/70 underline decoration-white/20 underline-offset-4 hover:text-white/95 hover:decoration-white/40">
                Skip — continue on site
              </button>
              <span className="hidden text-white/20 sm:inline">·</span>
              <Link href="/login" className="font-semibold text-white/50 hover:text-white/95">
                Already have an account? Log in
              </Link>
            </div>
          </div>
        </div>

        <p className="text-center text-[10.5px] font-medium tracking-wide text-white/25">
          whisper • anonymous whispers, delivered instantly
        </p>
      </div>
    </main>
  );
}
