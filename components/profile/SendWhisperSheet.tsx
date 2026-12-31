"use client";
import { prepareFeedImage } from "@/lib/imagePreview";

import { useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import { Check, Copy, Dices, ImagePlus, Loader2, Lock, Share2, TriangleAlert, X } from "lucide-react";
import { usePublicWhisperSender } from "@/lib/usePublicWhisperSender";
import { supabase } from "@/lib/supabase/client";
import { siteHost } from "@/lib/siteUrl";
import { useToast } from "@/components/ToastProvider";
import ExplodingInput from "@/components/ui/ExplodingInput";
import PaperPlaneFlight from "@/components/PaperPlaneFlight";
import { spring } from "@/lib/motion";
import useSafeReducedMotion from "@/lib/useSafeReducedMotion";
import { PROSE_INPUT_PROPS } from "@/lib/textEntry";
import { ANON_MESSAGE_SUGGESTIONS } from "@/lib/anonMessageSuggestions";
import VerifiedBadge from "@/components/verification/VerifiedBadge";
import type { PublicBadgeType } from "@/shared/membership";

const MAX_MESSAGE_CHARS = 5000;
const NEAR_LIMIT_CHARS = 4500;

type SendError = { message: string; retryable: boolean };

/** Honest, status-specific copy. The draft is never cleared on failure. */
function errorForStatus(status: number, serverError?: string): SendError {
  if (status === 429) return { message: "You’re sending too fast. Wait a few minutes, then try again — your message is saved here.", retryable: true };
  if (status === 403) return { message: "This whisper can’t be delivered. The recipient may not be accepting messages from you.", retryable: false };
  if (status === 404) return { message: "This message link is unavailable right now.", retryable: false };
  if (status === 401) return { message: "Your session expired. Reload the page and try again — your message is saved here.", retryable: true };
  if (status >= 500) return { message: "Sending is unavailable right now. Try again in a moment — your message is saved here.", retryable: true };
  return { message: serverError || "Couldn’t send that message.", retryable: true };
}

export default function PublicWhisperForm({ username, hasAvatar, badge = null }: { username: string; hasAvatar: boolean; badge?: PublicBadgeType | null }) {
  const { showToast } = useToast();
  const reduced = useSafeReducedMotion();
  const { state: senderGate, ownUsername } = usePublicWhisperSender(username);
  const displayName = `@${username}`;
  const avatarUrl = hasAvatar ? `/api/anonymous/${encodeURIComponent(username)}/avatar` : null;
  const signupHref = `/signup?next=${encodeURIComponent(`/u/${username}`)}`;
  const ownLinkHref = ownUsername && senderGate !== "self" ? `/u/${encodeURIComponent(ownUsername)}` : null;

  const [message, setMessage] = useState("");
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [imagePreview, setImagePreview] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [sent, setSent] = useState(false);
  const [sendError, setSendError] = useState<SendError | null>(null);
  const [copied, setCopied] = useState(false);
  const honeypotRef = useRef<HTMLInputElement>(null);
  const inFlightRef = useRef(false);

  useEffect(() => () => { if (imagePreview) URL.revokeObjectURL(imagePreview); }, [imagePreview]);

  const [anonPlaceholderIndex, setAnonPlaceholderIndex] = useState(0);
  const [anonPlaceholderFading, setAnonPlaceholderFading] = useState(false);
  const [diceWiggling, setDiceWiggling] = useState(false);
  const anonTextareaRef = useRef<HTMLTextAreaElement>(null);
  const lastAnonSuggestionRef = useRef<string | null>(null);

  /* The send-button celebration. `flightId` only ever moves after the insert
     comes back clean, so the plane can never fly for a message that failed. */
  const sendButtonRef = useRef<HTMLButtonElement | null>(null);
  const [flightId, setFlightId] = useState(0);
  const [flightOrigin, setFlightOrigin] = useState<{ x: number; y: number } | null>(null);

  // Rotating placeholder: cycles every 3.5s, stops when typing, resumes when cleared
  useEffect(() => {
    if (message.trim().length > 0 || reduced) return;
    const interval = window.setInterval(() => {
      setAnonPlaceholderFading(true);
      window.setTimeout(() => {
        setAnonPlaceholderIndex((prev) => {
          let next = Math.floor(Math.random() * ANON_MESSAGE_SUGGESTIONS.length);
          if (ANON_MESSAGE_SUGGESTIONS.length > 1) {
            let attempts = 0;
            while (next === prev && attempts < 10) {
              next = Math.floor(Math.random() * ANON_MESSAGE_SUGGESTIONS.length);
              attempts++;
            }
          }
          return next;
        });
        setAnonPlaceholderFading(false);
      }, 200);
    }, 3500);
    return () => window.clearInterval(interval);
  }, [message, reduced]);

  // Auto-grow with the draft, capped so Send stays reachable above the keyboard.
  useEffect(() => {
    const el = anonTextareaRef.current;
    if (!el || typeof el.scrollHeight !== "number") return;
    el.style.height = "auto";
    el.style.height = `${Math.min(Math.max(el.scrollHeight, 168), 320)}px`;
  }, [message, sent]);

  function handleImageSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      setSendError({ message: "Please select an image file.", retryable: false });
      return;
    }
    if (file.size > 30 * 1024 * 1024) {
      setSendError({ message: "Choose an image under 30MB; it will be compressed before sending.", retryable: false });
      return;
    }
    setSendError(null);
    setImageFile(file);
    setImagePreview(URL.createObjectURL(file));
  }

  function removeImage() {
    setImageFile(null);
    setImagePreview(null);
  }

  function handleDiceClick() {
    const current = ANON_MESSAGE_SUGGESTIONS[anonPlaceholderIndex];
    const exclude = message || lastAnonSuggestionRef.current || current;
    let next = current;
    let attempts = 0;
    while (next === exclude && attempts < 20) {
      next = ANON_MESSAGE_SUGGESTIONS[Math.floor(Math.random() * ANON_MESSAGE_SUGGESTIONS.length)];
      attempts++;
    }
    if (next === exclude) {
      const filtered = ANON_MESSAGE_SUGGESTIONS.filter((s) => s !== exclude);
      next = filtered.length ? filtered[Math.floor(Math.random() * filtered.length)] : next;
    }
    lastAnonSuggestionRef.current = next;
    setMessage(next);
    setSendError(null);
    setDiceWiggling(true);
    window.setTimeout(() => setDiceWiggling(false), 240);
    window.setTimeout(() => anonTextareaRef.current?.focus(), 0);
  }

  async function sendMessage() {
    if (inFlightRef.current || loading || senderGate !== "ready") return;
    if (!message.trim() && !imageFile) {
      setSendError({ message: "Write a message or attach an image.", retryable: false });
      anonTextareaRef.current?.focus();
      return;
    }
    inFlightRef.current = true;
    setLoading(true);
    setSendError(null);

    const body = new FormData();
    body.set("recipientUsername", username);
    body.set("message", message);
    // Honeypot: always empty for people; the server rejects a filled value.
    body.set("website", honeypotRef.current?.value ?? "");

    // The POST request itself is observed at the trusted edge. Client-provided
    // location or device data is never accepted as an authoritative hint.
    let response: Response;
    try {
      if (imageFile) {
        const prepared = await prepareFeedImage(imageFile);
        if (prepared.upload.size > 1024 * 1024) {
          inFlightRef.current = false;
          setLoading(false);
          setSendError({ message: "That image is too large to send. Try a smaller one — your message is saved here.", retryable: false });
          return;
        }
        body.set("image", prepared.upload, "whisper.jpg");
      }
      const { data: { session } } = await supabase.auth.getSession();
      response = await fetch("/api/whispers/send", {
        method: "POST",
        headers: {
          ...(session ? { Authorization: `Bearer ${session.access_token}` } : {}),
        },
        body,
        signal: AbortSignal.timeout(45_000),
      });
    } catch {
      inFlightRef.current = false;
      setLoading(false);
      const offline = typeof navigator !== "undefined" && navigator.onLine === false;
      setSendError({
        message: offline
          ? "You’re offline. Reconnect and try again — your message is saved here."
          : "Network error — check your connection and try again. Your message is saved here.",
        retryable: true,
      });
      return;
    }

    inFlightRef.current = false;
    setLoading(false);

    if (!response.ok) {
      const result = await response.json().catch(() => ({})) as { error?: string };
      setSendError(errorForStatus(response.status, result.error));
      return;
    }

    /* The paper-plane flight is the confirmation; the toast stays quiet. */
    const origin = sendButtonRef.current?.getBoundingClientRect();
    if (origin) {
      setFlightOrigin({ x: origin.left + origin.width / 2, y: origin.top + origin.height / 2 });
      setFlightId((n) => n + 1);
    }
    showToast("Sent anonymously", { variant: "subtle" });
    setMessage("");
    removeImage();
    setSent(true);
  }

  const ownPublicUrl = () =>
    typeof window !== "undefined" ? `${window.location.origin}/u/${encodeURIComponent(username)}` : `/u/${username}`;

  async function copyOwnLink() {
    try {
      await navigator.clipboard.writeText(ownPublicUrl());
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      showToast("Couldn’t copy — long-press the link to copy it.");
    }
  }

  async function shareOwnLink() {
    const url = ownPublicUrl();
    if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
      try {
        await navigator.share({ title: "Whisper", text: "Send me anonymous messages!", url });
        return;
      } catch { /* dismissed — fall through to copy */ }
    }
    void copyOwnLink();
  }

  const name = displayName;
  const nearLimit = message.length >= NEAR_LIMIT_CHARS;

  const conversionCta = ownLinkHref ? (
    <a
      href={ownLinkHref}
      className="pw-cta-shake block rounded-full p-4 text-center font-bold transition hover:opacity-90"
      style={{ color: "var(--profile-brand-ink)", background: "var(--profile-brand-gradient)", boxShadow: "var(--elev-1)" }}
    >
      Share your link
    </a>
  ) : (
    <a
      href={signupHref}
      className="pw-cta-shake block rounded-full p-4 text-center font-bold transition hover:opacity-90"
      style={{ color: "var(--profile-brand-ink)", background: "var(--profile-brand-gradient)", boxShadow: "var(--elev-1)" }}
    >
      Get your own anonymous messages
    </a>
  );

  return (
    <div className="px-5 pb-6 pt-6 sm:px-7 sm:pb-7">
      {/* ── PROFILE CARD HEADER ─────────────────────────────────────────── */}
      <div className="flex items-center gap-3.5">
        {avatarUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={avatarUrl}
            alt={name}
            className="h-14 w-14 flex-none rounded-full object-cover"
            style={{ border: "2px solid color-mix(in srgb, var(--brand-cyan) 58%, transparent)" }}
          />
        ) : (
          <span
            className="grid h-14 w-14 flex-none place-items-center rounded-full text-lg font-bold"
            style={{ color: "var(--profile-brand-ink)", background: "var(--profile-brand-gradient)" }}
            aria-hidden
          >
            {(username[0] || "W").toUpperCase()}
          </span>
        )}
        <div className="min-w-0">
          <p
            className="flex min-w-0 items-center gap-1.5 font-bold"
            style={{ color: "var(--theme-text)", fontSize: 21, letterSpacing: "-0.01em" }}
          >
            <span className="truncate">{name}</span>
            {badge ? <VerifiedBadge type={badge} size="compact" className="public-whisper-badge" /> : null}
          </p>
          <p style={{ color: "var(--theme-text-secondary)", fontSize: 14 }}>
            send me anonymous messages!
          </p>
        </div>
      </div>

      {senderGate === "self" ? (
        <div className="mt-6 space-y-4">
          <div role="status" className="pw-message-surface rounded-2xl p-5 text-center" style={{ border: "1px solid var(--hairline)" }}>
            <p className="font-semibold" style={{ color: "var(--theme-text)" }}>This is your link</p>
            <p className="mt-1 text-sm leading-relaxed" style={{ color: "var(--theme-text-secondary)" }}>
              This is the page people see when they open it. You can’t send an anonymous message to yourself — share it and watch your inbox.
            </p>
            <p className="mt-3 break-all rounded-full px-4 py-2.5 text-sm font-semibold" style={{ background: "var(--fill-1)", border: "1px solid var(--hairline)", color: "var(--theme-text)" }}>
              {siteHost()}/u/{username}
            </p>
          </div>
          <div className="flex gap-3">
            <button
              type="button"
              onClick={copyOwnLink}
              className="flex flex-1 items-center justify-center gap-2 rounded-full p-3.5 font-semibold transition hover:opacity-90"
              style={{ background: "var(--fill-1)", border: "1px solid var(--hairline)", color: "var(--theme-text)" }}
              aria-live="polite"
            >
              {copied ? <Check size={17} aria-hidden /> : <Copy size={17} aria-hidden />}
              {copied ? "Copied" : "Copy link"}
            </button>
            <button
              type="button"
              onClick={shareOwnLink}
              className="flex flex-1 items-center justify-center gap-2 rounded-full p-3.5 font-bold transition hover:opacity-90"
              style={{ color: "var(--profile-brand-ink)", background: "var(--profile-brand-gradient)", boxShadow: "var(--elev-1)" }}
            >
              <Share2 size={17} aria-hidden />
              Share link
            </button>
          </div>
          <a
            href="/inbox"
            className="block rounded-full p-3.5 text-center font-semibold transition hover:opacity-90"
            style={{ background: "var(--fill-1)", border: "1px solid var(--hairline)", color: "var(--theme-text)" }}
          >
            Open your inbox
          </a>
        </div>
      ) : sent ? (
        <div className="mt-6 space-y-5">
          <div
            className="pw-sent-pop rounded-2xl p-6 text-center"
            style={{
              background: "color-mix(in srgb, var(--brand-blue) 9%, transparent)",
              border: "1px solid color-mix(in srgb, var(--brand-blue) 26%, transparent)",
            }}
            role="status"
          >
            <p className="text-lg font-semibold" style={{ color: "var(--theme-text)" }}>Sent!</p>
            <p className="mt-1 text-sm" style={{ color: "var(--theme-text-secondary)" }}>
              Sent anonymously. Your name and account were not shared with the recipient.
            </p>
          </div>
          <motion.button
            type="button"
            onClick={() => setSent(false)}
            transition={spring.snappy}
            className="w-full rounded-full p-3.5 font-semibold transition hover:opacity-90"
            style={{ background: "var(--fill-1)", border: "1px solid var(--hairline)", color: "var(--theme-text)" }}
          >
            Send another
          </motion.button>
          {conversionCta}
        </div>
      ) : (
        <>
          {/* ── MESSAGE SURFACE ── */}
          <div className="pw-message-surface relative mt-5 rounded-2xl" style={{ border: "1px solid var(--hairline)" }}>
            <ExplodingInput className="rounded-2xl">
              <textarea
                ref={anonTextareaRef}
                {...PROSE_INPUT_PROPS}
                value={message}
                maxLength={MAX_MESSAGE_CHARS}
                onChange={(e) => { setMessage(e.target.value); if (sendError) setSendError(null); }}
                placeholder={ANON_MESSAGE_SUGGESTIONS[anonPlaceholderIndex]}
                aria-label={`Anonymous message for ${name}`}
                className="min-h-[168px] w-full resize-none rounded-2xl bg-transparent p-4 pr-12 text-[16px] leading-relaxed outline-none placeholder:text-transparent"
                style={{ color: "var(--theme-text)" }}
              />
            </ExplodingInput>

            {!message && (
              <div
                aria-hidden
                className={`pw-placeholder pointer-events-none absolute left-4 right-12 top-4 select-none text-[15px] italic leading-relaxed transition-opacity duration-200 ${
                  anonPlaceholderFading ? "opacity-0" : "opacity-100"
                }`}
              >
                {ANON_MESSAGE_SUGGESTIONS[anonPlaceholderIndex]}
              </div>
            )}

            <button
              type="button"
              onClick={handleDiceClick}
              aria-label="Random suggestion"
              className={`absolute bottom-3 right-3 flex h-9 w-9 items-center justify-center rounded-full transition-transform duration-150 hover:scale-110 active:scale-95 ${diceWiggling ? "pw-dice-wiggle" : ""}`}
              style={{
                background: "color-mix(in srgb, var(--brand-cyan) 13%, var(--fill-2))",
                border: "1px solid color-mix(in srgb, var(--brand-cyan) 30%, transparent)",
                color: "var(--profile-brand-blue-ink)",
              }}
            >
              <Dices size={15} strokeWidth={2.2} aria-hidden />
            </button>

            {/* Honeypot — invisible to people, tempting to form-filling bots. */}
            <input
              ref={honeypotRef}
              type="text"
              name="website"
              tabIndex={-1}
              autoComplete="off"
              aria-hidden="true"
              className="pw-honeypot"
            />
          </div>

          <div className="mt-2 flex items-center justify-between gap-3">
            <p className="flex items-center gap-1.5 text-xs" style={{ color: "var(--theme-text-secondary)" }}>
              <Lock size={13} aria-hidden />
              Anonymous — your name and account aren’t shared with the recipient.
            </p>
            <p
              className="flex-none text-xs tabular-nums"
              style={{ color: nearLimit ? "var(--theme-text)" : "var(--theme-text-muted)", fontWeight: nearLimit ? 700 : 400 }}
              aria-live="polite"
            >
              {message.length.toLocaleString()} / {MAX_MESSAGE_CHARS.toLocaleString()}
              {nearLimit ? " · near limit" : ""}
            </p>
          </div>

          {/* ── IMAGE ATTACHMENT ── */}
          {imagePreview ? (
            <div className="relative mt-4">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={imagePreview} alt="Attached" className="max-h-64 w-full rounded-2xl object-cover" />
              <button
                type="button"
                onClick={removeImage}
                className="absolute right-2 top-2 rounded-full bg-black/70 p-1.5 transition hover:bg-black"
                style={{ color: "#ffffff" }}
                aria-label="Remove attached image"
              >
                <X size={16} aria-hidden />
              </button>
            </div>
          ) : (
            <label
              className="mt-4 flex w-full cursor-pointer items-center justify-center gap-2 rounded-2xl p-4 transition"
              style={{ border: "1px dashed var(--hairline)", color: "var(--theme-text-muted)" }}
              onMouseEnter={(e) => {
                e.currentTarget.style.border = "1px dashed color-mix(in srgb, var(--brand-cyan) 52%, transparent)";
                e.currentTarget.style.color = "var(--profile-brand-blue-ink)";
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.border = "1px dashed var(--hairline)";
                e.currentTarget.style.color = "var(--theme-text-muted)";
              }}
            >
              <ImagePlus size={20} aria-hidden />
              Attach an image (optional)
              <input type="file" accept="image/*" onChange={handleImageSelect} className="hidden" />
            </label>
          )}

          {sendError ? (
            <div
              role="alert"
              className="mt-4 flex items-start gap-2.5 rounded-2xl p-4 text-sm leading-relaxed"
              style={{ border: "1px solid var(--pw-error)", background: "var(--fill-1)", color: "var(--theme-text)" }}
            >
              <TriangleAlert size={17} aria-hidden className="mt-0.5 flex-none" style={{ color: "var(--pw-error)" }} />
              <p className="flex-1">{sendError.message}</p>
              {sendError.retryable ? (
                <button type="button" onClick={sendMessage} className="flex-none font-bold underline underline-offset-2">
                  Retry
                </button>
              ) : null}
            </div>
          ) : null}

          {senderGate === "unavailable" ? (
            <div
              role="alert"
              className="mt-4 flex items-start gap-2.5 rounded-2xl p-4 text-sm leading-relaxed"
              style={{ border: "1px solid var(--hairline)", background: "var(--fill-1)", color: "var(--theme-text)" }}
            >
              <TriangleAlert size={17} aria-hidden className="mt-0.5 flex-none" style={{ color: "var(--pw-error)" }} />
              <p className="flex-1">Couldn’t check your account. Reconnect or reload before sending.</p>
              <button type="button" onClick={() => window.location.reload()} className="flex-none font-bold underline underline-offset-2">
                Reload
              </button>
            </div>
          ) : null}

          {/* ── SEND ── */}
          <motion.button
            ref={sendButtonRef}
            type="button"
            onClick={sendMessage}
            disabled={loading || senderGate !== "ready"}
            aria-busy={loading}
            transition={spring.snappy}
            className="mt-4 flex w-full items-center justify-center gap-2 rounded-full p-4 font-bold transition hover:opacity-90 disabled:opacity-50"
            style={{ color: "var(--profile-brand-ink)", background: "var(--profile-brand-gradient)", boxShadow: "var(--elev-1)" }}
          >
            {loading ? <Loader2 size={18} aria-hidden className="pw-spin" /> : null}
            {loading ? "Sending…" : senderGate === "checking" ? "Checking…" : "Send Message"}
          </motion.button>
        </>
      )}

      {/* ── CONVERSION FOOTER ── */}
      {senderGate !== "self" && !sent ? (
        <div className="mt-8">
          <p className="text-center text-sm" style={{ color: "var(--theme-text-secondary)" }}>
            People are sending anonymous messages on Whisper
          </p>
          <div className="mt-3">{conversionCta}</div>
        </div>
      ) : null}

      <p className="mt-6 text-center text-xs" style={{ color: "var(--theme-text-muted)" }}>
        <a href="/terms" className="underline-offset-2 hover:underline">Terms</a>
        {" · "}
        <a href="/privacy" className="underline-offset-2 hover:underline">Privacy</a>
      </p>

      {/* Outside the sent/unsent branch on purpose: the button it launches
          from is unmounted by the time the plane is in the air. */}
      <PaperPlaneFlight flightId={flightId} origin={flightOrigin} />
    </div>
  );
}
