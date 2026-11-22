"use client";
import { prepareFeedImage } from "@/lib/imagePreview";

import { useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import { Dices, ImagePlus, X } from "lucide-react";
import { usePublicWhisperSender } from "@/lib/usePublicWhisperSender";
import { supabase } from "@/lib/supabase/client";
import { useToast } from "@/components/ToastProvider";
import ExplodingInput from "@/components/ui/ExplodingInput";
import ShimmerButton from "@/components/ui/ShimmerButton";
import PaperPlaneFlight from "@/components/PaperPlaneFlight";
import { spring } from "@/lib/motion";
import useSafeReducedMotion from "@/lib/useSafeReducedMotion";
import { PROSE_INPUT_PROPS } from "@/lib/textEntry";
import { ANON_MESSAGE_SUGGESTIONS } from "@/lib/anonMessageSuggestions";
import VerifiedBadge from "@/components/verification/VerifiedBadge";
import type { BadgeType } from "@/shared/membership";

export default function PublicWhisperForm({ username, hasAvatar, badge = null }: { username: string; hasAvatar: boolean; badge?: BadgeType | null }) {
  const { showToast } = useToast();
  const reduced = useSafeReducedMotion();
  const senderGate = usePublicWhisperSender(username);
  const displayName = `@${username}`;
  const avatarUrl = hasAvatar ? `/api/anonymous/${encodeURIComponent(username)}/avatar` : null;

  const [message, setMessage] = useState("");
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [imagePreview, setImagePreview] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [sent, setSent] = useState(false);

  useEffect(() => () => { if (imagePreview) URL.revokeObjectURL(imagePreview); }, [imagePreview]);

  // NGL-style rotating placeholder + dice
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
    if (message.trim().length > 0) return;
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
  }, [message]);

  function handleImageSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!file.type.startsWith("image/")) {
      showToast("Please select an image file.");
      return;
    }

    if (file.size > 30 * 1024 * 1024) {
      showToast("Choose an image under 30MB; it will be compressed before sending.");
      return;
    }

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
    setDiceWiggling(true);
    window.setTimeout(() => setDiceWiggling(false), 200);
    window.setTimeout(() => anonTextareaRef.current?.focus(), 0);
  }

  async function sendMessage() {
    if (loading || senderGate !== "ready") return;

    if (!message.trim() && !imageFile) {
      showToast("Write a message or attach an image.");
      return;
    }

    setLoading(true);

    const body = new FormData();
    body.set("recipientUsername", username);
    body.set("message", message);


    // The POST request itself is observed at the trusted edge. Client-provided
    // location or device data is never accepted as an authoritative hint.
    let response: Response;
    try {
      if (imageFile) {
        const prepared = await prepareFeedImage(imageFile);
        if (prepared.upload.size > 1024 * 1024) throw new Error("Image too large");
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
      setLoading(false);
      showToast("Network error — check your connection before trying again.");
      return;
    }

    setLoading(false);

    if (!response.ok) {
      const result = await response.json().catch(() => ({})) as { error?: string };
      showToast(result.error || "Couldn't send that message.");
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

  const name = displayName;

  return (
    <div className="px-5 pb-5 pt-5 sm:px-7 sm:pb-7 sm:pt-6">
      {/* ── IDENTITY — the card's header, exactly as in the template ───── */}
      <div className="flex items-center gap-3.5 pr-8">
        {avatarUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={avatarUrl}
            alt={name}
            className="h-14 w-14 flex-none rounded-full object-cover"
            style={{
              border: "2px solid color-mix(in srgb, var(--brand-cyan) 58%, transparent)",
            }}
          />
        ) : (
          <span
            className="grid h-14 w-14 flex-none place-items-center rounded-full text-lg font-bold"
            style={{
              color: "var(--profile-brand-ink)",
              background:
                "var(--profile-brand-gradient)",
            }}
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
          <p className="truncate" style={{ color: "var(--profile-brand-blue-ink)", fontSize: 13.5 }}>
            Anonymous message link
          </p>
        </div>
      </div>

      {senderGate === "self" ? (
        <p role="status" className="mt-5 rounded-2xl p-5 text-center" style={{ color: "var(--theme-text)", background: "var(--fill-1)" }}>This is your link. You can’t send an anonymous message to yourself. Share it with someone else.</p>
      ) : sent ? (
        <div className="mt-5 space-y-5">
          <div
            className="rounded-2xl p-6 text-center"
            style={{
              background: "color-mix(in srgb, var(--brand-blue) 9%, transparent)",
              border: "1px solid color-mix(in srgb, var(--brand-blue) 26%, transparent)",
            }}
          >
            <p className="text-lg font-semibold" style={{ color: "var(--theme-text)" }}>
              Sent!
            </p>
            <p className="mt-1 text-sm" style={{ color: "var(--theme-text-secondary)" }}>
              Sent anonymously. Your name and account were not shared with the recipient.
            </p>
          </div>

          <div className="flex gap-3">
            <motion.button
              type="button"
              onClick={() => setSent(false)}
              whileTap={reduced ? undefined : { scale: 0.97 }}
              transition={spring.snappy}
              className="flex-1 rounded-full p-3.5 font-semibold transition"
              style={{
                background: "var(--fill-1)",
                border: "1px solid var(--hairline)",
                color: "var(--theme-text)",
              }}
            >
              Send another
            </motion.button>
            {/* The shimmer frame owns the width; the button fills it. This is
                the one CTA a visitor who isn't a user yet is meant to notice. */}
            <ShimmerButton className="flex-1">
              <motion.button
                type="button"
                onClick={() => window.location.assign("/signup")}
                whileTap={reduced ? undefined : { scale: 0.97 }}
                transition={spring.snappy}
                className="w-full rounded-full p-3.5 font-bold transition hover:opacity-90"
                style={{
                  color: "var(--profile-brand-ink)",
                  background:
                    "var(--profile-brand-gradient)",
                }}
              >
                Get your link
              </motion.button>
            </ShimmerButton>
          </div>

          <p className="text-center text-xs" style={{ color: "var(--theme-text-muted)" }}>
            Get your own Whisper link and start receiving anonymous messages too.
          </p>
        </div>
      ) : (
        <>
          {/* ── THE LABEL — the whole instruction, as in the template ───── */}
          <p className="mt-3.5" style={{ color: "var(--theme-text-secondary)", fontSize: 14 }}>
            Send an anonymous message
          </p>

          {/* ── TEXTAREA ── */}
          <div className="relative mt-3">
            <ExplodingInput className="rounded-2xl">
              <textarea
                ref={anonTextareaRef}
                {...PROSE_INPUT_PROPS}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder={ANON_MESSAGE_SUGGESTIONS[anonPlaceholderIndex]}
                className="min-h-[168px] w-full rounded-2xl p-4 pr-12 outline-none resize-none placeholder:text-transparent transition"
                style={{
                  background: "var(--fill-1)",
                  border: "1px solid var(--hairline)",
                  color: "var(--theme-text)",
                  backdropFilter: "blur(8px)",
                }}
                onFocus={(e) => {
                  e.currentTarget.style.border =
                    "1px solid color-mix(in srgb, var(--brand-cyan) 52%, transparent)";
                }}
                onBlur={(e) => {
                  e.currentTarget.style.border = "1px solid var(--hairline)";
                }}
              />
            </ExplodingInput>

            {/* Custom NGL-style fading placeholder — italic faint ~40% brand-tinted */}
            {!message && (
              <div
                className={`pointer-events-none absolute left-4 top-4 right-12 select-none text-[13px] italic leading-relaxed transition-opacity duration-200 ${
                  anonPlaceholderFading ? "opacity-0" : "opacity-100"
                }`}
                style={{
                  color: "color-mix(in srgb, var(--brand-cyan) 48%, transparent)",
                }}
              >
                {ANON_MESSAGE_SUGGESTIONS[anonPlaceholderIndex]}
              </div>
            )}

            {/* Dice button */}
            <button
              type="button"
              onClick={handleDiceClick}
              aria-label="Random suggestion"
              className="absolute bottom-3 right-3 flex h-8 w-8 items-center justify-center rounded-full backdrop-blur-md transition-transform duration-150 hover:scale-110 active:scale-95"
              style={{
                background: "color-mix(in srgb, var(--brand-cyan) 13%, var(--fill-2))",
                border:
                  "1px solid color-mix(in srgb, var(--brand-cyan) 30%, transparent)",
                color: "var(--profile-brand-blue-ink)",
                boxShadow:
                  "0 0 0 1px color-mix(in srgb, var(--brand-cyan) 16%, transparent)",
                animation: diceWiggling ? "dice-wiggle 200ms ease-in-out" : undefined,
              }}
            >
              <Dices size={14} strokeWidth={2.2} />
            </button>
          </div>

          {/* ── IMAGE ATTACHMENT — the dashed row from the template ── */}
          {imagePreview ? (
            <div className="relative mt-4">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={imagePreview}
                alt="Attached"
                className="w-full max-h-64 rounded-2xl object-cover"
              />
              <button
                type="button"
                onClick={removeImage}
                className="absolute top-2 right-2 rounded-full bg-black/70 p-1.5 hover:bg-black transition"
                style={{ color: "#ffffff" }}
                aria-label="Remove attached image"
              >
                <X size={16} />
              </button>
            </div>
          ) : (
            <label
              className="mt-4 flex w-full cursor-pointer items-center justify-center gap-2 rounded-2xl p-4 transition"
              style={{
                border: "1px dashed var(--hairline)",
                color: "var(--theme-text-muted)",
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.border =
                  "1px dashed color-mix(in srgb, var(--brand-cyan) 52%, transparent)";
                e.currentTarget.style.color = "var(--profile-brand-blue-ink)";
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.border = "1px dashed var(--hairline)";
                e.currentTarget.style.color = "var(--theme-text-muted)";
              }}
            >
              <ImagePlus size={20} />
              Attach an image (optional)
              <input
                type="file"
                accept="image/*"
                onChange={handleImageSelect}
                className="hidden"
              />
            </label>
          )}

          {/* ── SEND — the gradient pill from the template ── */}
          <motion.button
            ref={sendButtonRef}
            type="button"
            onClick={sendMessage}
            disabled={loading || senderGate !== "ready"}
            whileTap={reduced || loading ? undefined : { scale: 0.98 }}
            transition={spring.snappy}
            className="mt-4 w-full rounded-full p-4 font-bold transition hover:opacity-90 disabled:opacity-50"
            style={{
              color: "var(--profile-brand-ink)",
              background:
                "var(--profile-brand-gradient)",
              boxShadow: "var(--elev-1)",
            }}
          >
            {loading ? "Sending..." : senderGate === "checking" ? "Checking…" : "Send Message"}
          </motion.button>

          {senderGate === "unavailable" ? <p role="status" className="mt-3 text-center text-xs">Couldn’t check your account. Reconnect or reload before sending.</p> : null}
        </>
      )}

      {/* Outside the sent/unsent branch on purpose: the button it launches
          from is unmounted by the time the plane is in the air. */}
      <PaperPlaneFlight flightId={flightId} origin={flightOrigin} />
    </div>
  );
}

