"use client";
import { prepareFeedImage } from "@/lib/imagePreview";

import { useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import { Check, ChevronLeft, Copy, ImagePlus, Loader2, Share2, TriangleAlert, X } from "lucide-react";
import { usePublicWhisperSender } from "@/lib/usePublicWhisperSender";
import { supabase } from "@/lib/supabase/client";
import { getCachedSession } from "@/lib/supabase/session";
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
    window.setTimeout(() => setDiceWiggling(false), 400);
    window.setTimeout(() => anonTextareaRef.current?.focus(), 0);
  }

  async function sendMessage() {
    if (inFlightRef.current || loading || senderGate === "self") return;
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
      const session = await getCachedSession();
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
    <a href={ownLinkHref} className="pw-pill pw-cta-shake">
      Share your link!
    </a>
  ) : (
    <a href={signupHref} className="pw-pill pw-cta-shake">
      Get your own messages!
    </a>
  );

  const header = (
    <div className="pw-card-header">
      {avatarUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={avatarUrl} alt={name} className="pw-avatar" />
      ) : (
        <span className="pw-avatar pw-avatar-fallback" aria-hidden>
          {(username[0] || "W").toUpperCase()}
        </span>
      )}
      <div className="min-w-0">
        <p className="pw-username">
          <span className="truncate">{name}</span>
          {badge ? <VerifiedBadge type={badge} size="compact" className="public-whisper-badge" /> : null}
        </p>
        <p className="pw-prompt-line">send me anonymous messages!</p>
      </div>
    </div>
  );

  const bottomBlock = (
    <div className="pw-bottom">
      <p className="pw-social">👇 People are sending anonymous messages on Whisper 👇</p>
      {conversionCta}
      <p className="pw-legal">
        <a href="/terms" className="underline-offset-2 hover:underline">Terms</a>
        {"  "}
        <a href="/privacy" className="underline-offset-2 hover:underline">Privacy</a>
      </p>
    </div>
  );

  return (
    <div className="pw-column">
      {senderGate === "self" ? (
        <>
          <div className="pw-card">
            {header}
            <div className="pw-message-area pw-status-area" role="status">
              <p className="font-bold">This is your link</p>
              <p className="mt-1 text-sm leading-relaxed" style={{ color: "var(--pw-tint-muted)" }}>
                This is the page people see when they open it. You can’t send an anonymous message to yourself — share it and watch your inbox.
              </p>
              <p className="pw-link-chip">{siteHost()}/u/{username}</p>
            </div>
          </div>
          <div className="pw-owner-actions">
            <button type="button" onClick={copyOwnLink} className="pw-pill" aria-live="polite">
              {copied ? <Check size={17} aria-hidden /> : <Copy size={17} aria-hidden />}
              {copied ? "Copied" : "Copy link"}
            </button>
            <button type="button" onClick={shareOwnLink} className="pw-pill">
              <Share2 size={17} aria-hidden />
              Share link
            </button>
          </div>
          <a href="/inbox" className="pw-pill pw-send">Open your inbox</a>
          {bottomBlock}
        </>
      ) : sent ? (
        <>
          {/* NGL sent hierarchy on the dark-auth ground: back chevron, big
              white circle with the tick inside it, Sent!, social line,
              shaking white CTA, underlined send-another, legal at bottom. */}
          <button
            type="button"
            onClick={() => setSent(false)}
            aria-label="Back to send another message"
            className="pw-back"
          >
            <ChevronLeft size={30} aria-hidden />
          </button>
          <div role="status">
            <div className="pw-tick-circle" aria-hidden>
              <svg viewBox="0 0 24 24" fill="none" className="pw-tick-svg">
                <path
                  d="M4 12.5l5.2 5L20 6.5"
                  stroke="url(#pw-tick-gradient)"
                  strokeWidth={3.4}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="pw-tick-path"
                />
                <defs>
                  <linearGradient id="pw-tick-gradient" x1="0" x2="24" gradientUnits="userSpaceOnUse">
                    <stop offset="0" className="pw-tick-stop-a" />
                    <stop offset="1" className="pw-tick-stop-b" />
                  </linearGradient>
                </defs>
              </svg>
            </div>
            <p className="pw-sent-title">Sent!</p>
            <p className="pw-sr-only">
              Sent anonymously. Your name and account were not shared with the recipient.
            </p>
          </div>
          <p className="pw-social pw-sent-social">👇 People are sending anonymous messages on Whisper 👇</p>
          {conversionCta}
          <button type="button" onClick={() => setSent(false)} className="pw-send-another">
            Send another message
          </button>
          <div className="pw-bottom">
            <p className="pw-legal">
              <a href="/terms" className="underline-offset-2 hover:underline">Terms</a>
              {"  "}
              <a href="/privacy" className="underline-offset-2 hover:underline">Privacy</a>
            </p>
          </div>
        </>
      ) : (
        <>
          <div className="pw-card">
            {header}
            <div className="pw-message-area">
              <ExplodingInput>
                <textarea
                  ref={anonTextareaRef}
                  {...PROSE_INPUT_PROPS}
                  value={message}
                  maxLength={MAX_MESSAGE_CHARS}
                  onChange={(e) => { setMessage(e.target.value); if (sendError) setSendError(null); }}
                  placeholder={ANON_MESSAGE_SUGGESTIONS[anonPlaceholderIndex]}
                  aria-label={`Anonymous message for ${name}`}
                  className="placeholder:text-transparent"
                />
              </ExplodingInput>

              {!message && (
                <div
                  aria-hidden
                  className={`pw-placeholder ${anonPlaceholderFading ? "opacity-0" : "opacity-100"}`}
                >
                  {ANON_MESSAGE_SUGGESTIONS[anonPlaceholderIndex]}
                </div>
              )}

              <label className="pw-attach" aria-label="Attach an image (optional)" title="Attach an image (optional)">
                <ImagePlus size={19} aria-hidden />
                <input type="file" accept="image/*" onChange={handleImageSelect} className="hidden" />
              </label>

              {nearLimit ? (
                <p className="pw-charcount" aria-live="polite">
                  {message.length.toLocaleString()} / {MAX_MESSAGE_CHARS.toLocaleString()}
                </p>
              ) : null}

              <button
                type="button"
                onClick={handleDiceClick}
                aria-label="Random suggestion"
                className={`pw-dice ${diceWiggling ? "pw-dice-wiggle" : ""}`}
              >
                <span aria-hidden>🎲</span>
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
          </div>

          {imagePreview ? (
            <div className="pw-image-preview">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={imagePreview} alt="Attached" />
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
          ) : null}

          <p className="pw-lock-row" title="Anonymous — your name and account aren’t shared with the recipient.">🔒 anonymous q&amp;a</p>

          {sendError ? (
            <div role="alert" className="pw-alert">
              <TriangleAlert size={17} aria-hidden className="mt-0.5 flex-none" />
              <p className="flex-1">{sendError.message}</p>
              {sendError.retryable ? (
                <button type="button" onClick={sendMessage} className="flex-none font-bold underline underline-offset-2">
                  Retry
                </button>
              ) : null}
            </div>
          ) : null}

          {/* Send paints ready immediately: the session check never gates or
              dims it (server rejects self-sends authoritatively). */}
          <motion.button
            ref={sendButtonRef}
            type="button"
            onClick={sendMessage}
            disabled={loading}
            aria-busy={loading}
            transition={spring.snappy}
            className="pw-pill pw-send"
          >
            {loading ? <Loader2 size={18} aria-hidden className="pw-spin" /> : null}
            {loading ? "Sending…" : "Send!"}
          </motion.button>

          {bottomBlock}
        </>
      )}

      {/* Outside the sent/unsent branch on purpose: the button it launches
          from is unmounted by the time the plane is in the air. */}
      <PaperPlaneFlight flightId={flightId} origin={flightOrigin} />
    </div>
  );
}
