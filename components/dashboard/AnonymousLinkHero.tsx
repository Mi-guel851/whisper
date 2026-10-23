"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Check, ChevronDown, Copy, QrCode, Share2, Sparkles } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";

import StreakChip from "@/components/StreakChip";
import { useToast } from "@/components/ToastProvider";
import { copyText } from "@/lib/clipboard";
import type { DashboardProfile } from "./types";

/**
 * SECTION 1 — THE ANONYMOUS LINK HERO (web twin of the native card).
 *
 *   backdrop   the bundled twilight artwork (`/hero-backdrop.jpg`) — the
 *              screenshot's mountain cover repainted in brand violet — under
 *              a theme-mixed opaque scrim, so the art whispers through the
 *              card in both themes while every ink stays a theme token
 *   greeting   "Good evening," — time-of-day aware, muted accent ink
 *   topRow     the streak chip · the "Your feed ▾" scope pill
 *   name       the signed-in display name, bold, beside the rotating sparkle
 *   tagline    "Different minds. Same world."
 *   field      `whisper.app/ask/<name>` in monospace + Copy → "Copied!"
 *   actions    "Share link" (brand ramp; navigator.share, clipboard fallback)
 *              and "QR code" (outlined; opens the QR dialog below)
 *
 * The surface is the dashboard's own welcome-card reading — an opaque
 * `--theme-card` with a purple radial wash and a purple-tinted hairline — so
 * the new hero sits in the same family as every other card on the page. No
 * backdrop-filter: the dashboard's cards are solid tinted surfaces, not glass.
 *
 * The streak chip keeps living in the hero's top row, exactly where the daily
 * check-in sat before the redesign, on web as on native.
 */

/** The real share URL is the deployment's; the vanity path is the brand's. */
function vanityPath(username: string) {
  return `whisper.app/ask/${username}`;
}

function realLink(username: string) {
  if (typeof window === "undefined") return `https://whisper.app/u/${username}`;
  return `${window.location.origin}/u/${username}`;
}

/** "Good morning," / "Good afternoon," / "Good evening," — by local hour. */
export function greetingFor(date: Date): string {
  const hour = date.getHours();
  if (hour >= 5 && hour < 12) return "Good morning,";
  if (hour >= 12 && hour < 17) return "Good afternoon,";
  return "Good evening,";
}

export default function AnonymousLinkHero({ profile }: { profile: DashboardProfile }) {
  const { showToast } = useToast();
  const [greeting, setGreeting] = useState(() => greetingFor(new Date()));
  const [copied, setCopied] = useState(false);
  const [qrOpen, setQrOpen] = useState(false);
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  /* A tab left open across midnight should not greet the morning with
     "Good evening," — re-stamp on mount and every five minutes. */
  useEffect(() => {
    const timer = setInterval(() => setGreeting(greetingFor(new Date())), 5 * 60_000);
    return () => clearInterval(timer);
  }, []);

  useEffect(
    () => () => {
      if (copiedTimer.current) clearTimeout(copiedTimer.current);
    },
    []
  );

  const name = (profile.display_name || profile.username || "friend").split(/\s+/)[0];
  const link = realLink(profile.username);

  const copyLink = useCallback(async () => {
    const ok = await copyText(link);
    if (!ok) {
      showToast("Couldn't copy that link.", { variant: "error" });
      return;
    }
    setCopied(true);
    if (copiedTimer.current) clearTimeout(copiedTimer.current);
    copiedTimer.current = setTimeout(() => setCopied(false), 1800);
  }, [link, showToast]);

  const shareLink = useCallback(async () => {
    const payload = {
      title: "Whisper",
      text: "Send me an anonymous whisper 👻",
      url: link,
    };
    try {
      if (typeof navigator !== "undefined" && navigator.share) {
        await navigator.share(payload);
        return;
      }
    } catch {
      /* A dismissed sheet is not an error; fall through to the copy below. */
    }
    const ok = await copyText(link);
    showToast(ok ? "Link copied — sharing isn't available here." : "Couldn't share that link.", {
      variant: ok ? "subtle" : "error",
    });
  }, [link, showToast]);

  return (
    <section
      aria-labelledby="dashboard-welcome"
      className="home-hero relative mx-auto w-full max-w-[480px] overflow-hidden rounded-[18px] border border-[color-mix(in_srgb,var(--theme-accent-purple)_28%,var(--theme-border))] shadow-[inset_0_1px_rgba(255,255,255,0.06)]"
    >
      {/* The cover artwork, frosted by the scrim into a violet glow. */}
      <img src="/hero-backdrop.jpg" alt="" aria-hidden className="home-hero-img" />
      <div className="home-hero-scrim" aria-hidden />
      <div className="relative p-[18px]">
      <div className="flex items-center justify-between gap-3">
        <span className="text-[12.5px] font-bold text-[var(--theme-accent-purple)]">{greeting}</span>
        <span className="flex min-w-0 items-center gap-2">
          {/* The daily check-in stays one tap from the first screen. */}
          <StreakChip />
          {/* TODO(feed filters): the screenshot's scope pill; an intentional
              no-op until feed scopes exist — tappable and visibly inert. */}
          <button
            type="button"
            aria-label="Your feed — filtering coming soon"
            className="inline-flex min-h-8 shrink-0 items-center gap-1 rounded-full border border-[color-mix(in_srgb,var(--theme-accent-purple)_35%,var(--theme-border))] bg-[color-mix(in_srgb,var(--theme-accent-purple)_10%,transparent)] px-3 text-[12px] font-bold text-[var(--theme-text)]"
          >
            Your feed <ChevronDown size={12} className="text-[var(--theme-text-muted)]" />
          </button>
        </span>
      </div>

      <h1
        id="dashboard-welcome"
        className="mt-1.5 break-words text-[26px] font-extrabold leading-tight tracking-[-0.02em] text-[var(--theme-text)]"
      >
        {name}{" "}
        <Sparkles
          size={19}
          aria-hidden
          className="sparkle-spin inline-block align-[-3px] text-[var(--theme-accent-purple)]"
        />
      </h1>
      <p className="mt-1.5 text-[13px] font-semibold text-[var(--theme-text-muted)]">
        Different minds. Same world.
      </p>

      <div className="mt-3.5 flex min-h-12 items-center gap-2 rounded-[14px] border border-[color-mix(in_srgb,var(--theme-accent-purple)_28%,var(--theme-border))] bg-[color-mix(in_srgb,var(--theme-accent-purple)_10%,transparent)] py-1.5 pl-3.5 pr-1.5">
        <span className="min-w-0 flex-1 truncate font-mono text-[13px] font-semibold text-[var(--theme-accent-purple)]">
          {vanityPath(profile.username)}
        </span>
        <button
          type="button"
          onClick={() => void copyLink()}
          aria-label="Copy your whisper link"
          className="inline-flex min-h-9 min-w-16 items-center justify-center gap-1.5 rounded-xl bg-[var(--theme-accent-purple)] px-3.5 text-[12.5px] font-extrabold text-[var(--theme-accent-contrast)] transition hover:brightness-110"
        >
          {copied ? <Check size={14} /> : <Copy size={14} />}
          {copied ? "Copied!" : "Copy"}
        </button>
      </div>

      <div className="mt-3.5 flex items-center gap-2.5">
        <button
          type="button"
          onClick={() => void shareLink()}
          className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-[14px] bg-[image:linear-gradient(90deg,var(--theme-accent-from),var(--theme-accent-to))] px-4 text-[13.5px] font-extrabold text-[var(--theme-accent-contrast)] transition hover:brightness-110"
        >
          <Share2 size={16} /> Share link
        </button>
        <button
          type="button"
          onClick={() => setQrOpen(true)}
          aria-haspopup="dialog"
          aria-expanded={qrOpen}
          className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-[14px] border border-[color-mix(in_srgb,var(--theme-accent-purple)_35%,var(--theme-border))] bg-[color-mix(in_srgb,var(--theme-accent-purple)_8%,transparent)] px-4 text-[13.5px] font-bold text-[var(--theme-text)] transition hover:bg-[color-mix(in_srgb,var(--theme-accent-purple)_14%,transparent)]"
        >
          <QrCode size={16} /> QR code
        </button>
      </div>

      {qrOpen ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Your QR code"
          className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-6"
          onClick={() => setQrOpen(false)}
        >
          <div
            className="grid justify-items-center gap-3 rounded-[18px] border border-[var(--theme-border)] bg-[var(--theme-card)] p-6"
            onClick={(event) => event.stopPropagation()}
          >
            <span className="text-sm font-extrabold text-[var(--theme-text)]">Your QR code</span>
            <span className="rounded-[14px] bg-white p-3.5">
              <QRCodeSVG value={link} size={180} bgColor="#ffffff" fgColor="#120722" />
            </span>
            <span className="font-mono text-xs font-semibold text-[var(--theme-text-muted)]">
              {vanityPath(profile.username)}
            </span>
            <button
              type="button"
              onClick={() => setQrOpen(false)}
              className="min-h-10 rounded-xl border border-[var(--theme-border)] px-4 text-xs font-bold text-[var(--theme-text-secondary)] transition hover:bg-[var(--theme-card)]"
            >
              Close
            </button>
          </div>
        </div>
      ) : null}
      </div>
    </section>
  );
}
