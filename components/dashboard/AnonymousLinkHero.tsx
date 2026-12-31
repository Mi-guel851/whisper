"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Check, Copy, Link2, QrCode, Share2 } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";

import StreakChip from "@/components/StreakChip";
import { useWhisperShare } from "@/lib/useWhisperShare";
import WhisperPresenceMark from "@/components/WhisperPresenceMark";
import ShareMessageCard from "@/components/ShareMessageCard";
import type { DashboardProfile } from "./types";

/** "Good morning," / "Good afternoon," / "Good evening," — by local hour. */
export function greetingFor(date: Date): string {
  const hour = date.getHours();
  if (hour >= 5 && hour < 12) return "Good morning,";
  if (hour >= 12 && hour < 17) return "Good afternoon,";
  return "Good evening,";
}

/**
 * The scenic welcome card keeps Home focused on Whisper's core action: inviting
 * honest messages through the signed-in user's existing anonymous link. Link
 * creation, clipboard handling, sharing and their fallbacks all live in the
 * shared useWhisperShare hook; there is deliberately no public-post composer.
 */
export default function AnonymousLinkHero({ profile }: { profile: DashboardProfile }) {
  const [greeting, setGreeting] = useState(() => greetingFor(new Date()));
  const [copied, setCopied] = useState(false);
  const [qrOpen, setQrOpen] = useState(false);
  const [qrClosing, setQrClosing] = useState(false);
  const qrCloseRef = useRef<HTMLButtonElement | null>(null);
  const qrTriggerRef = useRef<HTMLButtonElement | null>(null);
  const closeQr = useCallback(() => {
    setQrClosing(true);
    window.setTimeout(() => {
      setQrOpen(false);
      setQrClosing(false);
      qrTriggerRef.current?.focus();
    }, 180);
  }, []);
  /* Esc closes; focus lands on Close and Tab stays inside the popup. */
  useEffect(() => {
    if (!qrOpen) return;
    qrCloseRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeQr();
      if (event.key === "Tab") {
        event.preventDefault();
        qrCloseRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [qrOpen, closeQr]);
  const [shareOpen, setShareOpen] = useState(false);
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const {
    link,
    ready,
    copyLink: copyWhisperLink,
    sharePrompt,
  } = useWhisperShare(profile.username);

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

  const copyLink = useCallback(async () => {
    const ok = await copyWhisperLink();
    if (!ok) return;
    setCopied(true);
    if (copiedTimer.current) clearTimeout(copiedTimer.current);
    copiedTimer.current = setTimeout(() => setCopied(false), 1800);
  }, [copyWhisperLink]);

  const shareLink = useCallback(async () => {
    if (ready) setShareOpen(true);
    else await sharePrompt("Send me an anonymous whisper 👻");
  }, [ready, sharePrompt]);

  return (
    <section id="whisper-link" aria-labelledby="dashboard-welcome" className="home-hero">
      {/* Scenic artwork is decoration; the actual profile photo remains in the
          existing header, sourced from the authenticated profile. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/hero-backdrop.jpg" alt="" aria-hidden className="home-hero-img" />
      <div className="home-hero-scrim" aria-hidden />

      <div className="home-hero-content">
        <div className="home-hero-top">
          <div style={{ display: "flex", flexDirection: "column", gap: 4, minWidth: 0 }}>
            <span className="home-hero-greeting">{greeting}</span>
        <h1 id="dashboard-welcome" className="home-hero-title" style={{ margin: 0 }}>
          {name}{" "}
          <WhisperPresenceMark />
        </h1>
          </div>
          <span className="home-hero-streak">
            {/* The existing daily check-in stays one tap from the first screen. */}
            <StreakChip />
          </span>
        </div>


        <p className="home-hero-tagline">Different minds. Same world.</p>

        <div className="home-hero-link-panel">
          <div className="home-hero-link-heading">
            <Link2 size={16} aria-hidden />
            <h2>Your anonymous space</h2>
          </div>
          <div className="home-hero-url-row">
            <span className="home-hero-url" title={link || undefined}>
              {link || "Preparing your anonymous link…"}
            </span>
            <button
              ref={qrTriggerRef}
              type="button"
              onClick={() => setQrOpen(true)}
              disabled={!ready}
              aria-label="Show anonymous link QR code"
              aria-haspopup="dialog"
              aria-expanded={qrOpen}
              className="home-hero-qr"
            >
              <QrCode size={17} />
            </button>
          </div>

          <div className="home-hero-actions">
            <button
              type="button"
              onClick={() => void shareLink()}
              disabled={!ready}
              className="home-hero-share"
            >
              <Share2 size={16} />
              <span>Share Link</span>
            </button>
            <button
              type="button"
              onClick={() => void copyLink()}
              disabled={!ready}
              aria-label="Copy Anonymous Link"
              className="home-hero-copy"
            >
              {copied ? <Check size={16} /> : <Copy size={16} />}
              <span>{copied ? "Copied!" : "Copy Anonymous Link"}</span>
            </button>
          </div>
        </div>
      </div>

      {/* QR popup, matching the native QRCodeSheet: dark scrim (no
          blur), title + subtitle, white plate, short display path.
          Premium downward exit; Esc/backdrop close; focus trapped. */}
      {qrOpen && link ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Your QR code"
          className="fixed inset-0 z-50 grid place-items-center p-6 transition-opacity duration-200"
          style={{ background: "rgba(0,0,0,0.5)", opacity: qrClosing ? 0 : 1 }}
          onClick={closeQr}
        >
          <div
            className="grid max-w-full justify-items-center gap-3 rounded-[18px] border border-[var(--theme-border)] bg-[var(--theme-surface-solid)] p-6 transition-all duration-200"
            style={{
              opacity: qrClosing ? 0 : 1,
              transform: qrClosing ? "translateY(24px) scale(0.98)" : "translateY(0) scale(1)",
            }}
            onClick={(event) => event.stopPropagation()}
          >
            <span className="text-sm font-extrabold text-[var(--theme-text)]">Your QR code</span>
            <span className="text-xs font-semibold text-[var(--theme-text-muted)]">
              Point a camera here to open your Whisper link.
            </span>
            <span className="rounded-[18px] border border-[var(--theme-border)] bg-white p-3.5">
              <QRCodeSVG value={link} size={180} bgColor="#ffffff" fgColor="#120722" />
            </span>
            <span className="max-w-64 break-all text-center font-mono text-xs font-semibold text-[var(--theme-text-muted)]">
              {link.replace(/^https?:\/\//, "")}
            </span>
            <button
              ref={qrCloseRef}
              type="button"
              onClick={closeQr}
              className="min-h-11 rounded-xl border border-[var(--theme-border)] px-4 text-xs font-bold text-[var(--theme-text-secondary)] transition hover:bg-[var(--theme-card)]"
            >
              Close
            </button>
          </div>
        </div>
      ) : null}
      {shareOpen && <ShareMessageCard message="" template="profile" profileImageUrl={profile.avatar_url} shareUrl={link} onClose={() => setShareOpen(false)} />}
    </section>
  );
}
