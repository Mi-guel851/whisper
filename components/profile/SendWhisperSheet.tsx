"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { motion } from "framer-motion";
import { Dices, ImagePlus, ShieldOff, X } from "lucide-react";
import { supabase } from "@/lib/supabase/client";
import { generatedAvatarUrl } from "@/lib/generatedAvatar";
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
 * The anonymous send flow, preserved — on the template the app has always
 * used for it: one floating liquid-glass container holding the whole write.
 *
 * THE TEMPLATE (the screenshot this surface is cut to match)
 *
 *   ┌ glass card ─────────────────────────────────────────────┐
 *   │ (avatar)  Display name                                  │
 *   │           @handle                                       │
 *   │ bio line                                                │
 *   │ Send an anonymous message                               │
 *   │ ┌ textarea ──────────────────────────────────────────┐  │
 *   │ └────────────────────────────────────────────────────┘  │
 *   │ ┄┄ Attach an image (optional) ┄┄                        │
 *   │ [===========  Send Message  ===========]                │
 *   └─────────────────────────────────────────────────────────┘
 *
 * Identity first — avatar with the violet ring, name, handle, then the bio —
 * because "who am I writing to" is a thing you look at, not a line of modal
 * chrome. The label under the bio is the whole instruction. Then the write
 * box, the dashed attach row and the gradient pill, in that order, exactly as
 * the form has always run. Rotating placeholder, dice, paper-plane flight and
 * the success state all survive; only the container they sit in is the point.
 *
 * It floats CENTRED over the profile — a card on every viewport, not a bottom
 * sheet — so the word wall and the drifting ghost stay visible around it,
 * which is what makes the material read as glass instead of a dimmed panel.
 *
 * THE MATERIAL
 *
 * `LIQUID_GLASS_PANEL` below is the recipe: three-quarters-opaque violet film,
 * the widest blur in the app, a specular sheen across the top-left and a bloom
 * behind the top edge. Inline rather than a class because the global
 * `[role="dialog"]` rule paints every dialog with `--theme-surface-solid` and
 * only an inline style outranks it (same constraint as `.call-surface` in
 * globals.css). Modal applies it after its own variant material.
 *
 * State lives in the inner form, which mounts only while the sheet is open
 * (keyed by recipient): closing the sheet unmounts it, so a draft left in a
 * closed sheet can never reappear against a different recipient.
 * ------------------------------------------------------------------------ */

export const LIQUID_GLASS_PANEL: CSSProperties = {
  borderRadius: 28,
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

export type SendWhisperReceiver = {
  id: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  bio?: string | null;
  verified: boolean;
  /** Internal profile view: keep the recipient anonymous inside the app. */
  anonymousIdentity?: boolean;
};

type SendWhisperSheetProps = {
  open: boolean;
  onClose: () => void;
  receiver: SendWhisperReceiver | null;
  /** A block stands between the visitor and this recipient (either the
      visitor's own block or, on the hub's rows, the pair's). The popup then
      wears the block panel instead of the write box — same glass, same
      radius — because a paused relationship must not offer a compose field. */
  blocked?: boolean;
  onUnblock?: () => void;
  unblockBusy?: boolean;
};

export default function SendWhisperSheet({
  open,
  onClose,
  receiver,
  blocked = false,
  onUnblock,
  unblockBusy = false,
}: SendWhisperSheetProps) {
  return (
    <>
      <Modal
        open={open && Boolean(receiver)}
        onClose={onClose}
        /* Centred floating card on every viewport — the popup shape in the
           template. No modal title: the identity block inside the glass IS
           the header, and a second one above it would say the name twice. */
        variant="center"
        size="lg"
        panelStyle={LIQUID_GLASS_PANEL}
        showClose
        className="mx-4 sm:mx-0"
      >
        {receiver &&
          (blocked && onUnblock ? (
            <SendWhisperBlockedPanel
              receiver={receiver}
              onUnblock={onUnblock}
              busy={unblockBusy}
            />
          ) : (
            <SendWhisperForm key={receiver.id} receiver={receiver} />
          ))}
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

function SendWhisperForm({ receiver }: { receiver: SendWhisperReceiver }) {
  const { showToast } = useToast();
  const reduced = useSafeReducedMotion();
  const receiverId = receiver.id;
  const displayName = receiver.displayName ?? null;
  const avatarUrl = receiver.anonymousIdentity ? generatedAvatarUrl(receiver.id) : receiver.avatarUrl ?? null;
  const bio = receiver.anonymousIdentity ? null : receiver.bio?.trim() || null;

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
     comes back clean, so the plane can never fly for a message that failed. */
  const sendButtonRef = useRef<HTMLButtonElement | null>(null);
  const [flightId, setFlightId] = useState(0);
  const [flightOrigin, setFlightOrigin] = useState<{ x: number; y: number } | null>(null);

  /**
   * The sender's coarse location and device, for the recipient's paid Hint.
   * Started when the sheet opens so it resolves while the visitor types.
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
         logged in at all, so the person who can delete this photo later is
         the recipient — see app/api/cloudinary/destroy/route.ts. */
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

    const context = (await senderContextRef.current) ?? EMPTY_SENDER_CONTEXT;
    const senderColumns = {
      sender_country: context.country,
      sender_state: context.state,
      sender_city: context.city,
      sender_device: context.device,
    };

    /* The sender's username, email-fragment and user id are deliberately NOT
       written. Only the four coarse context columns above ship — the paid
       Hint reads those and nothing else. */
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

  const name = displayName?.trim() || `@${receiver.username}`;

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
              border: "2px solid color-mix(in srgb, var(--theme-accent-purple) 55%, transparent)",
              boxShadow: "0 0 22px color-mix(in srgb, var(--theme-accent-purple) 30%, transparent)",
            }}
          />
        ) : (
          <span
            className="grid h-14 w-14 flex-none place-items-center rounded-full text-lg font-bold"
            style={{
              color: "var(--theme-accent-contrast)",
              background:
                "linear-gradient(135deg, var(--theme-accent-from), var(--theme-accent-purple))",
              boxShadow: "0 0 22px color-mix(in srgb, var(--theme-accent-purple) 30%, transparent)",
            }}
          >
            {(displayName?.trim()[0] || receiver.username[0] || "W").toUpperCase()}
          </span>
        )}
        <div className="min-w-0">
          <p
            className="flex items-center gap-1.5 truncate font-bold"
            style={{ color: "var(--theme-text)", fontSize: 21, letterSpacing: "-0.01em" }}
          >
            <span className="truncate">{name}</span>
            {receiver.verified && <VerifiedBadge size="compact" />}
          </p>
          <p className="truncate" style={{ color: "var(--theme-accent-purple)", fontSize: 13.5 }}>
            {receiver.anonymousIdentity ? "Anonymous identity" : `@${receiver.username}`}
          </p>
        </div>
      </div>

      {bio && (
        <p className="mt-3.5" style={{ color: "var(--theme-text)", fontSize: 14.5 }}>
          {bio}
        </p>
      )}

      {sent ? (
        <div className="mt-5 space-y-5">
          <div
            className="rounded-2xl p-6 text-center"
            style={{
              background: "color-mix(in srgb, var(--theme-accent-purple) 8%, transparent)",
              border: "1px solid color-mix(in srgb, var(--theme-accent-purple) 25%, transparent)",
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
                onClick={() => window.open("https://whisper-anonymous.vercel.app/signup")}
                whileTap={reduced ? undefined : { scale: 0.97 }}
                transition={spring.snappy}
                className="w-full rounded-full p-3.5 font-bold transition hover:opacity-90"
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

          {/* ── SEND — the gradient pill from the template ── */}
          <motion.button
            ref={sendButtonRef}
            type="button"
            onClick={sendMessage}
            disabled={loading}
            whileTap={reduced || loading ? undefined : { scale: 0.98 }}
            transition={spring.snappy}
            className="mt-4 w-full rounded-full p-4 font-bold transition hover:opacity-90 disabled:opacity-50"
            style={{
              color: "var(--theme-accent-contrast)",
              background:
                "linear-gradient(90deg, var(--theme-accent-from) 0%, var(--theme-accent-purple) 100%)",
              boxShadow:
                "0 4px 28px color-mix(in srgb, var(--theme-accent-purple) 40%, transparent)",
            }}
          >
            {loading ? "Sending..." : "Send Message"}
          </motion.button>

          <p className="mt-3 text-center text-xs" style={{ color: "var(--theme-text-muted)" }}>
            They&apos;ll never know it was you.
          </p>
        </>
      )}

      {/* Outside the sent/unsent branch on purpose: the button it launches
          from is unmounted by the time the plane is in the air. */}
      <PaperPlaneFlight flightId={flightId} origin={flightOrigin} />
    </div>
  );
}

/* --------------------------------------------------------------------------
 * The Blocked state of the same popup.
 *
 * A block pauses everything between two people, so the write box must not be
 * the thing a blocked pair sees. This panel sits in the identical glass
 * container — same material, same radius — and says plainly what is off and
 * how to turn it back on. The profile page routes its primary button here
 * instead of to the form while the block stands.
 * ------------------------------------------------------------------------ */
export function SendWhisperBlockedPanel({
  receiver,
  onUnblock,
  busy,
}: {
  receiver: SendWhisperReceiver;
  onUnblock: () => void;
  busy?: boolean;
}) {
  const reduced = useSafeReducedMotion();
  const name = receiver.displayName?.trim() || `@${receiver.username}`;
  return (
    <div className="px-6 pb-6 pt-6 text-center sm:px-8">
      <span
        className="mx-auto grid h-14 w-14 place-items-center rounded-full"
        style={{
          background: "color-mix(in srgb, var(--theme-error) 12%, transparent)",
          border: "1px solid color-mix(in srgb, var(--theme-error) 26%, transparent)",
          color: "var(--theme-error)",
        }}
        aria-hidden
      >
        <ShieldOff size={22} />
      </span>
      <h2 className="mt-4 text-lg font-bold" style={{ color: "var(--theme-text)" }}>
        {name} is blocked
      </h2>
      <p className="mx-auto mt-2 max-w-xs text-sm" style={{ color: "var(--theme-text-secondary)" }}>
        Anonymous messages and calls are off between you while the block stands. Your friendship
        is paused, not ended — unblocking brings it straight back.
      </p>
      <motion.button
        type="button"
        onClick={onUnblock}
        disabled={busy}
        whileTap={reduced ? undefined : { scale: 0.97 }}
        transition={spring.snappy}
        className="mt-5 w-full rounded-full p-3.5 font-semibold transition disabled:opacity-60"
        style={{
          background: "var(--fill-1)",
          border: "1px solid var(--hairline)",
          color: "var(--theme-text)",
        }}
      >
        {busy ? "Unblocking..." : `Unblock ${name}`}
      </motion.button>
    </div>
  );
}
