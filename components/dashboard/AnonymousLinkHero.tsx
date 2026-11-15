"use client";
import Modal from "@/components/Modal";

import { useCallback, useEffect, useRef, useState } from "react";
import { Check, Copy, Link2, QrCode, Share2, Sparkles } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";

import StreakChip from "@/components/StreakChip";
import { useWhisperShare } from "@/lib/useWhisperShare";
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
    await sharePrompt("Send me an anonymous whisper 👻");
  }, [sharePrompt]);

  return (
    <section id="whisper-link" aria-labelledby="dashboard-welcome" className="home-hero">
      {/* Scenic artwork is decoration; the actual profile photo remains in the
          existing header, sourced from the authenticated profile. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/native-home-hero.jpg" alt="" aria-hidden className="home-hero-img" />
      <div className="home-hero-scrim" aria-hidden />

      <div className="home-hero-content">
        <div className="home-hero-top">
          <span className="home-hero-greeting">{greeting}</span>
          <span className="home-hero-streak">
            {/* The existing daily check-in stays one tap from the first screen. */}
            <StreakChip />
          </span>
        </div>

        <h1 id="dashboard-welcome" className="home-hero-title">
          {name}{" "}
          <Sparkles size={20} aria-hidden className="sparkle-spin" />
        </h1>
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

      <Modal open={qrOpen && Boolean(link)} onClose={() => setQrOpen(false)} variant="center" size="sm" title="Your QR code">
        <div className="grid justify-items-center gap-3 p-6">
          <span className="rounded-[14px] bg-white p-3.5"><QRCodeSVG value={link || ""} size={180} bgColor="#ffffff" fgColor="#120722" /></span>
          <span className="max-w-64 break-all text-center font-mono text-xs text-[var(--theme-text-muted)]">{link}</span>
        </div>
      </Modal>
    </section>
  );
}
