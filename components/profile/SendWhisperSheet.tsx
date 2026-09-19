"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { motion } from "framer-motion";
import { Dices, ImagePlus, X } from "lucide-react";
import { supabase } from "@/lib/supabase/client";
import { safeErrorMessage } from "@/lib/safeErrorMessage";
import { useToast } from "@/components/ToastProvider";
import Modal from "@/components/Modal";
import ExplodingInput from "@/components/ui/ExplodingInput";
import ShimmerButton from "@/components/ui/ShimmerButton";
import PaperPlaneFlight from "@/components/PaperPlaneFlight";
import VerifiedBadge from "@/components/verification/VerifiedBadge";
import { spring } from "@/lib/motion";
import useSafeReducedMotion from "@/lib/useSafeReducedMotion";
import { PROSE_INPUT_PROPS } from "@/lib/textEntry";
import {
  CLOUDINARY_FOLDERS,
  CloudinaryUploadError,
  uploadToCloudinary,
} from "@/lib/cloudinary";
import {
  captureSenderContext,
  EMPTY_SENDER_CONTEXT,
  type SenderContext,
} from "@/lib/senderContext";
import { ANON_MESSAGE_SUGGESTIONS } from "@/lib/anonMessageSuggestions";

/* --------------------------------------------------------------------------
 * The anonymous send flow, preserved.
 *
 * This is the form that used to fill the whole /u/[username] page — rotating
 * placeholder, dice, image attachment, sender-context capture, the paper-plane
 * flight and the success state — now opened from the redesigned profile's
 * "✉️ Send anonymous whisper" button, and by `?send=1` on the feed's CTA. The
 * behaviour is the same end to end; only the surface it lives on changed, so a
 * visitor who lands on a profile still reaches every feature the old page had.
 *
 * THE SURFACE
 *
 * It is a sheet, not a full-screen page, and it is glass, not paper: the send
 * form gets back the liquid-glass container it used to sit in, now floating over
 * the profile instead of replacing it. See `LIQUID_GLASS_PANEL` below for the
 * material and why it is built inline.
 *
 * State lives in the inner form, which mounts only while the sheet is open
 * (keyed by recipient): closing the sheet unmounts it, so a draft left in a
 * closed sheet can never reappear against a different recipient.
 * ------------------------------------------------------------------------ */

/**
 * The sheet's material — the liquid glass the whole popup is cut from.
 *
 * Built from the app's own tokens, and denser than the shared `glass` material
 * in Modal, because a writing surface has to hold text while the page keeps
 * moving behind it:
 *
 *   - the film is ~three-quarters opaque in both themes — the density the
 *     `--theme-glass` tokens were tuned to — so the placeholder and the counter
 *     stay legible over whatever the profile is doing back there;
 *   - the blur is the widest in the app, with the saturation lift, so the profile
 *     reads as colour and glow rather than as legible content (which is what
 *     makes it read as glass instead of a dimmed panel);
 *   - a specular sheen across the top-left is the light catching the sheet's
 *     leading edge — the detail that separates "glass" from "translucent box";
 *   - a violet bloom behind the top edge ties it to the brand the way the cover
 *     banner does, and the inset hairline is the polished rim.
 *
 * Inline rather than a CSS class: the global `[role="dialog"]` rule paints every
 * dialog with `--theme-surface-solid`, and only an inline style outranks it —
 * the same constraint documented at `.call-surface` in globals.css. It is passed
 * to `Modal`'s `panelStyle`, which applies it after the variant's own material.
 */
const LIQUID_GLASS_PANEL: CSSProperties = {
  background: [
    /* Specular sheen. */
    "linear-gradient(150deg, color-mix(in srgb, var(--theme-glass-sheen) 90%, transparent) 0%, transparent 42%)",
    /* Violet bloom behind the top edge. */
    "radial-gradient(130% 90% at 50% -25%, color-mix(in srgb, var(--theme-accent-purple) 28%, transparent) 0%, transparent 62%)",
    /* The film itself: dense, violet-tinted, theme-aware. */
    "linear-gradient(165deg, color-mix(in srgb, color-mix(in srgb, var(--theme-accent-purple) 18%, var(--theme-elevated)) 76%, transparent) 0%, color-mix(in srgb, var(--theme-bg) 84%, transparent) 100%)",
  ].join(", "),
  border: "1px solid color-mix(in srgb, var(--theme-text) 14%, transparent)",
  boxShadow:
    "var(--elev-5), 0 0 90px color-mix(in srgb, var(--theme-accent-purple) 20%, transparent), inset 0 1px 0 color-mix(in srgb, var(--theme-glass-sheen) 70%, transparent)",
  backdropFilter: "blur(36px) saturate(190%)",
  WebkitBackdropFilter: "blur(36px) saturate(190%)",
};

type SendWhisperSheetProps = {
  open: boolean;
  onClose: () => void;
  receiver: {
    id: string;
    username: string;
    displayName: string | null;
    avatarUrl: string | null;
    verified: boolean;
  } | null;
};

export default function SendWhisperSheet({ open, onClose, receiver }: SendWhisperSheetProps) {
  return (
    <>
      <Modal
        open={open && Boolean(receiver)}
        onClose={onClose}
        /* A sheet on a phone, a centered floating card from `sm` up — the popup
           shape the app's other glass dialogs use, and what lets the profile
           stay visible through the material instead of being covered by it. */
        variant="sheet"
        panelStyle={LIQUID_GLASS_PANEL}
        title="Send an anonymous whisper"
        description={
          receiver
            ? `To ${receiver.displayName || `@${receiver.username}`} · they will never know it was you`
            : undefined
        }
        showClose
      >
        {receiver && <SendWhisperForm key={receiver.id} receiver={receiver} />}
      </Modal>

      <style>{`
        @keyframes dice-wiggle {
          0% { transform: rotate(0deg) scale(1); }
          25% { transform: rotate(-15deg) scale(1.15); }
          50% { transform: rotate(15deg) scale(1.15); }
          75% { transform: rotate(-8deg) scale(1.08); }
          100% { transform: rotate(0deg) scale(1); }
        }
      `}</style>
    </>
  );
}

function SendWhisperForm({
  receiver,
}: {
  receiver: {
    id: string;
    username: string;
    displayName: string | null;
    avatarUrl: string | null;
    verified: boolean;
  };
}) {
  const { showToast } = useToast();
  const reduced = useSafeReducedMotion();
  const receiverId = receiver.id;
  const displayName = receiver.displayName ?? null;
  const avatarUrl = receiver.avatarUrl ?? null;

  const [message, setMessage] = useState("");
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [imagePreview, setImagePreview] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [sent, setSent] = useState(false);

  // NGL-style rotating placeholder + dice
  const [anonPlaceholderIndex, setAnonPlaceholderIndex] = useState(0);
  const [anonPlaceholderFading, setAnonPlaceholderFading] = useState(false);
  const [diceWiggling, setDiceWiggling] = useState(false);
  const anonTextareaRef = useRef<HTMLTextAreaElement>(null);
  const lastAnonSuggestionRef = useRef<string | null>(null);

  /* The send-button celebration. `flightId` only ever moves after the insert
     comes back clean, so the plane can never fly for a message that failed. The
     origin is captured alongside it because the button is gone by the next
     render — see PaperPlaneFlight's `origin` prop. */
  const sendButtonRef = useRef<HTMLButtonElement | null>(null);
  const [flightId, setFlightId] = useState(0);
  const [flightOrigin, setFlightOrigin] = useState<{ x: number; y: number } | null>(null);

  /**
   * The sender's coarse location and device, for the recipient's paid Hint.
   *
   * WHY IT IS STARTED HERE AND NOT INSIDE `sendMessage`
   *
   * Pressing send should feel instantaneous, and this needs one request to our
   * own origin. Started when the sheet opens, it resolves in the seconds the
   * visitor spends typing, so by the time they press send the value is already
   * sitting in this ref and the insert pays nothing for it. Awaiting the same
   * promise at send time covers the one case that is left — somebody who pastes
   * a message and sends immediately — and `captureSenderContext` carries its
   * own short timeout and never rejects, so a slow or blocked endpoint costs
   * the hint a field rather than costing the user their whisper.
   */
  const senderContextRef = useRef<Promise<SenderContext> | null>(null);
  useEffect(() => {
    senderContextRef.current = captureSenderContext();
  }, []);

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

    if (file.size > 1 * 1024 * 1024) {
      showToast("Image must be under 1MB.");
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
      // fallback pick any different
      const filtered = ANON_MESSAGE_SUGGESTIONS.filter((s) => s !== exclude);
      next = filtered.length ? filtered[Math.floor(Math.random() * filtered.length)] : next;
    }
    lastAnonSuggestionRef.current = next;
    setMessage(next);
    setDiceWiggling(true);
    window.setTimeout(() => setDiceWiggling(false), 200);
    // focus textarea after state flush
    window.setTimeout(() => anonTextareaRef.current?.focus(), 0);
  }

  async function sendMessage() {
    if (!receiverId) return;

    if (!message.trim() && !imageFile) {
      showToast("Write a message or attach an image.");
      return;
    }

    setLoading(true);

    let imageUrl: string | null = null;

    if (imageFile) {
      /* Folder is the *recipient's* id, matching the old
         `message-images/<recipientId>/...` object key. The sender may not be
         logged in at all, so the person who can delete this photo later is the
         recipient — see app/api/cloudinary/destroy/route.ts. */
      try {
        const uploaded = await uploadToCloudinary(
          imageFile,
          `${CLOUDINARY_FOLDERS.messageImages}/${receiverId}`
        );
        imageUrl = uploaded.url;
      } catch (error) {
        setLoading(false);
        showToast(
          error instanceof CloudinaryUploadError
            ? `Image upload failed: ${error.message}`
            : "Image upload failed."
        );
        return;
      }
    }

    /* Resolved, not re-fetched: this is the promise started when the sheet
       opened, so on a normal send it is already settled and this line costs
       nothing. The fallback is for the case where the ref has somehow not been
       populated — a send that beats the open effect — and keeps the insert's
       shape identical either way. */
    const context = (await senderContextRef.current) ?? EMPTY_SENDER_CONTEXT;
    const senderColumns = {
      sender_country: context.country,
      sender_state: context.state,
      sender_city: context.city,
      sender_device: context.device,
    };

    /* The sender's username, email-fragment and user id are deliberately NOT
       written any more. They were stored on every logged-in send, never
       rendered by any UI, and readable by the recipient for free — in an
       "anonymous" product `sender_email_name` (a Gmail local part with the
       digits stripped) is frequently enough to identify the sender outright,
       and `sender_user_id` in particular is a client-supplied identity claim
       any sender could set to somebody else's id. The paid Hint reads only the
       four coarse context columns below, so no feature is lost. */
    const { error } = await supabase.from("messages").insert({
      recipient_id: receiverId,
      message: message.trim() ? message : null,
      image_url: imageUrl,
      ...senderColumns,
    });

    setLoading(false);

    if (error) {
      showToast(safeErrorMessage(error, "Couldn't send that message."));
      return;
    }

    /* The paper-plane flight is the confirmation. A full toast on top of it, for
       the most common successful action in the product, was the single loudest
       thing on the screen. */
    showToast("Sent anonymously", { variant: "subtle" });
    setMessage("");
    removeImage();

    /* Measured here, before `setSent` detaches the button on the next render. */
    const box = sendButtonRef.current?.getBoundingClientRect();
    if (box) setFlightOrigin({ x: box.left + box.width / 2, y: box.top + box.height / 2 });
    setFlightId((n) => n + 1);

    setSent(true);
  }

  const name = displayName || `@${receiver.username}`;

  return (
    <div className="feed-sheet-body mx-auto w-full max-w-lg">
      {/* Recipient line, on its own inset glass well — the identity card the
          native send screen opens with, so "who am I writing to" is a thing you
          look at rather than a line of text that happens to be first. */}
      <div className="whisper-glass-well mb-4 flex items-center gap-3 rounded-2xl p-3">
        {avatarUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={avatarUrl}
            alt={name}
            className="h-10 w-10 rounded-full object-cover"
            style={{
              border:
                "1.5px solid color-mix(in srgb, var(--theme-accent-purple) 40%, transparent)",
            }}
          />
        ) : (
          <span
            className="grid h-10 w-10 place-items-center rounded-full text-base font-bold"
            style={{
              color: "var(--theme-accent-contrast)",
              background:
                "linear-gradient(135deg, var(--theme-accent-from), var(--theme-accent-purple))",
            }}
          >
            {(displayName?.trim()[0] || receiver.username[0] || "W").toUpperCase()}
          </span>
        )}
        <div className="min-w-0">
          <p
            className="flex items-center gap-1.5 truncate text-sm font-semibold"
            style={{ color: "var(--theme-text)" }}
          >
            {name}
            {receiver.verified && <VerifiedBadge size="compact" />}
          </p>
          <p className="truncate text-xs" style={{ color: "var(--theme-accent-purple)" }}>
            @{receiver.username}
          </p>
        </div>
      </div>

      {sent ? (
        <div className="space-y-6">
          <div
            className="rounded-2xl p-6 text-center"
            style={{
              background: "color-mix(in srgb, var(--theme-accent-purple) 8%, transparent)",
              border:
                "1px solid color-mix(in srgb, var(--theme-accent-purple) 25%, transparent)",
            }}
          >
            <p className="text-lg font-semibold" style={{ color: "var(--theme-text)" }}>
              Sent!
            </p>
            <p className="mt-1 text-sm" style={{ color: "var(--theme-text-secondary)" }}>
              Completely anonymous — they&apos;ll never know it was you.
            </p>
          </div>

          <div className="flex gap-3">
            <motion.button
              type="button"
              onClick={() => setSent(false)}
              whileTap={reduced ? undefined : { scale: 0.97 }}
              transition={spring.snappy}
              className="flex-1 rounded-2xl p-4 font-semibold transition"
              style={{
                background: "var(--fill-1)",
                border: "1px solid var(--hairline)",
                color: "var(--theme-text)",
              }}
            >
              Send another
            </motion.button>
            {/* The shimmer frame is the flex child now, so it owns the width
                and the button fills it. This is the one CTA a visitor who
                isn't a user yet is meant to notice, so it's the one place on
                the page that keeps moving. */}
            <ShimmerButton className="flex-1">
              <motion.button
                type="button"
                onClick={() =>
                  window.open("https://whisper-anonymous.vercel.app/signup")
                }
                whileTap={reduced ? undefined : { scale: 0.97 }}
                transition={spring.snappy}
                className="w-full rounded-2xl p-4 font-bold transition hover:opacity-90"
                style={{
                  color: "var(--theme-accent-contrast)",
                  background:
                    "linear-gradient(135deg, var(--theme-accent-from), var(--theme-accent-purple))",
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
        <div className="space-y-4">
          {/* ── TEXTAREA ── */}
          <div className="relative">
            <ExplodingInput className="rounded-2xl">
              <textarea
                ref={anonTextareaRef}
                {...PROSE_INPUT_PROPS}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder={ANON_MESSAGE_SUGGESTIONS[anonPlaceholderIndex]}
                className="h-32 w-full rounded-2xl p-4 pr-12 outline-none resize-none placeholder:text-transparent transition"
                style={{
                  background: "var(--fill-1)",
                  border: "1px solid var(--hairline)",
                  color: "var(--theme-text)",
                  backdropFilter: "blur(8px)",
                }}
                onFocus={(e) => {
                  e.currentTarget.style.border =
                    "1px solid color-mix(in srgb, var(--theme-accent-purple) 50%, transparent)";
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
                  color: "color-mix(in srgb, var(--theme-accent-purple) 45%, transparent)",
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
                background: "color-mix(in srgb, var(--theme-accent-purple) 14%, var(--fill-2))",
                border:
                  "1px solid color-mix(in srgb, var(--theme-accent-purple) 28%, transparent)",
                color: "var(--theme-accent-purple)",
                boxShadow:
                  "0 0 0 1px color-mix(in srgb, var(--theme-accent-purple) 15%, transparent)",
                animation: diceWiggling ? "dice-wiggle 200ms ease-in-out" : undefined,
              }}
            >
              <Dices size={14} strokeWidth={2.2} />
            </button>
          </div>

          {/* ── IMAGE ATTACHMENT ── */}
          {imagePreview ? (
            <div className="relative">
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
              >
                <X size={16} />
              </button>
            </div>
          ) : (
            <label
              className="flex items-center justify-center gap-2 w-full rounded-2xl p-4 cursor-pointer transition"
              style={{
                border: "1px dashed var(--hairline)",
                color: "var(--theme-text-muted)",
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.border =
                  "1px dashed color-mix(in srgb, var(--theme-accent-purple) 50%, transparent)";
                e.currentTarget.style.color = "var(--theme-accent-purple)";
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

          {/* ── SEND BUTTON ── */}
          <motion.button
            ref={sendButtonRef}
            type="button"
            onClick={sendMessage}
            disabled={loading}
            whileTap={reduced || loading ? undefined : { scale: 0.98 }}
            transition={spring.snappy}
            className="w-full rounded-2xl p-4 font-bold transition hover:opacity-90 disabled:opacity-50"
            style={{
              color: "var(--theme-accent-contrast)",
              background:
                "linear-gradient(135deg, var(--theme-accent-from) 0%, var(--theme-accent-purple) 100%)",
              boxShadow:
                "0 4px 24px color-mix(in srgb, var(--theme-accent-purple) 35%, transparent)",
            }}
          >
            {loading ? "Sending..." : "Send Message"}
          </motion.button>
        </div>
      )}

      {/* Outside the sent/unsent branch on purpose: the button it launches from
          is unmounted by the time the plane is in the air, so anything rendered
          inside that branch would be torn down mid-flight. */}
      <PaperPlaneFlight flightId={flightId} origin={flightOrigin} />
    </div>
  );
}
