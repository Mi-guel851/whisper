"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useParams } from "next/navigation";
import { motion, type Variants } from "framer-motion";
import { supabase } from "@/lib/supabase/client";
import { safeErrorMessage } from "@/lib/safeErrorMessage";
import { useToast } from "@/components/ToastProvider";
import AmbientFloaters from "@/components/AmbientFloaters";
import PaperPlaneFlight from "@/components/PaperPlaneFlight";
import WhisperWordCloud from "@/components/WhisperWordCloud";
import ExplodingInput from "@/components/ui/ExplodingInput";
import ShimmerButton from "@/components/ui/ShimmerButton";
import { fadeUp, respectMotion, spring, tween } from "@/lib/motion";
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
import { ImagePlus, X, User } from "lucide-react";
import Image from "next/image";
import VerifiedBadge from "@/components/verification/VerifiedBadge";
import { fetchProfileVerified } from "@/lib/verification";
import { ANON_MESSAGE_SUGGESTIONS } from "@/lib/anonMessageSuggestions";

/** The columns this page reads. One list, so the fetch and the realtime
 *  refetch can never drift apart and quietly stop showing a field. */
const PROFILE_COLUMNS = "id, username, avatar_url, display_name, bio";

type PublicProfileRow = {
  id: string;
  username: string;
  avatar_url: string | null;
  display_name: string | null;
  bio: string | null;
};

/**
 * The card's entrance doubles as the stagger parent, so the panel and its
 * contents arrive as one motion rather than two competing ones.
 *
 * Module scope so the object identity is fixed for the life of the module —
 * the textarea below re-renders this component on every keystroke, and a
 * variants object rebuilt each time gives Framer new work to diff for nothing.
 */
const cardIn: Variants = {
  hidden: { opacity: 0, y: 18, scale: 0.985 },
  visible: {
    opacity: 1,
    y: 0,
    scale: 1,
    transition: { ...spring.smooth, staggerChildren: 0.06, delayChildren: 0.04 },
  },
};

export default function PublicProfile() {
  const params = useParams();
  const username = params.username as string;
  const { showToast } = useToast();
  const reduced = useSafeReducedMotion();

  /* Resolved once per reduced-motion change rather than at each of the six JSX
     call sites. `respectMotion` returns its input untouched when motion is
     allowed, so this only really allocates for users who asked for less. */
  const cardVariants = useMemo(() => respectMotion(cardIn, reduced), [reduced]);
  const itemVariants = useMemo(() => respectMotion(fadeUp, reduced), [reduced]);

  const [profile, setProfile] = useState<PublicProfileRow | null>(null);
  const [checkingProfile, setCheckingProfile] = useState(true);
  /* Server-computed (profile_is_verified_by_username): true only while the
     owner has Whisper Officials–approved verification that hasn't expired. */
  const [ownerVerified, setOwnerVerified] = useState(false);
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
   * own origin. Started on mount, it resolves in the seconds the visitor spends
   * typing, so by the time they press send the value is already sitting in this
   * ref and the insert pays nothing for it. Awaiting the same promise at send
   * time covers the one case that is left — somebody who pastes a message and
   * sends immediately — and `captureSenderContext` carries its own short timeout
   * and never rejects, so a slow or blocked endpoint costs the hint a field
   * rather than costing the user their whisper.
   *
   * A ref rather than state on purpose: nothing renders from it, and putting it
   * in state would re-render a page whose textarea already re-renders on every
   * keystroke.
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

  const receiverId = profile?.id ?? "";
  const avatarUrl = profile?.avatar_url ?? null;
  const displayName = profile?.display_name ?? null;
  const bio = profile?.bio?.trim() || "";

  useEffect(() => {
    let cancelled = false;
    let channel: ReturnType<typeof supabase.channel> | null = null;

    async function loadProfile() {
      const { data } = await supabase
        .from("profiles")
        .select(PROFILE_COLUMNS)
        .eq("username", username)
        .single<PublicProfileRow>();

      if (cancelled) return;

      if (data) {
        setProfile(data);

        /* Fire-and-forget: the badge is one boolean, answered by the server.
           Fails quiet — a fetch error reads as "not verified", never as a
           broken page. */
        fetchProfileVerified(username)
          .then((verified) => {
            if (!cancelled) setOwnerVerified(verified);
          })
          .catch(() => {});

        /* Subscribe by id rather than username, so the filter keeps matching if
           the owner renames themselves mid-visit — and so the row this page is
           actually showing is the only one it listens to.

           Filtered server-side: an unfiltered `profiles` subscription would push
           every profile edit in the app to every open link page.

           Degrades quietly. Until
           202608190001_profiles_realtime_public_fields.sql is applied, profiles
           isn't in the realtime publication and this channel simply never fires
           — the bio still renders from the fetch above, just not live. */
        channel = supabase
          .channel(`public-profile-${data.id}-${Date.now()}`)
          .on(
            "postgres_changes",
            {
              event: "UPDATE",
              schema: "public",
              table: "profiles",
              filter: `id=eq.${data.id}`,
            },
            (payload) => {
              if (cancelled) return;
              /* Merged, not replaced. `payload.new` carries only the columns
                 the publication publishes, which is a deliberately narrow list
                 (see the migration) and could narrow further. Merging means a
                 partial payload updates what it covers instead of blanking the
                 avatar on a bio-only edit. */
              setProfile((current) =>
                current
                  ? { ...current, ...(payload.new as Partial<PublicProfileRow>) }
                  : current
              );
            }
          )
          .subscribe();

        /* Fire-and-forget: a view count is not worth delaying first paint for,
           and awaiting it put a round trip in front of the send form. */
        void supabase.from("profile_views").insert({ profile_id: data.id });
      }

      setCheckingProfile(false);
    }

    loadProfile();

    return () => {
      cancelled = true;
      if (channel) supabase.removeChannel(channel);
    };
  }, [username]);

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

    /* Resolved, not re-fetched: this is the promise started on mount, so on a
       normal send it is already settled and this line costs nothing. The fallback
       is for the case where the ref has somehow not been populated — a send that
       beats the mount effect — and keeps the insert's shape identical either way. */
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

  if (checkingProfile) {
    return (
      <main className="min-h-screen flex items-center justify-center theme-bg-gradient text-white">
        <p className="text-gray-400">Loading...</p>
      </main>
    );
  }

  if (!receiverId) {
    return (
      <main className="min-h-screen flex items-center justify-center theme-bg-gradient text-white text-center px-6">
        <div>
          <h1 className="page-title mb-2">User not found</h1>
          <p className="page-subtitle">@{username} doesn&apos;t exist on Whisper.</p>
        </div>
      </main>
    );
  }

  return (
    <main className="relative min-h-screen flex items-center justify-center theme-bg-gradient text-white px-4 overflow-hidden">

      {/* ── BACKGROUND GLOW ORBS ── */}
      <div className="pointer-events-none absolute -top-32 -left-32 h-[500px] w-[500px] rounded-full bg-purple-600/25 blur-[120px]" />
      <div className="pointer-events-none absolute -bottom-32 -right-32 h-[500px] w-[500px] rounded-full bg-cyan-500/20 blur-[120px]" />
      <div className="pointer-events-none absolute top-1/2 left-1/2 h-72 w-72 -translate-x-1/2 -translate-y-1/2 rounded-full bg-pink-500/10 blur-[100px]" />

      {/* ── DRIFTING REACTION EMOJI ──
          Behind the card, ahead of the orbs. Pure CSS keyframes rather than
          Framer: seven elements looping forever belong on the compositor, not
          in a JS animation loop that has to tick while someone is typing. */}
      <AmbientFloaters />

      {/* ── AMBIENT WORD WALL ──
          Behind the card, so the glass diffuses whatever it overlaps. See the
          component for why there are exactly four lines. */}
      <WhisperWordCloud />

      {/* ── FLOATING WHISPER LOGO IN BACKGROUND ──
          `whisper-logo-float` is the glow plus a slow rise-and-tilt. Two
          separate animations on purpose: folding them into one keyframe set
          would force the 9s float to the glow's 3.5s period, and a logo
          bobbing that fast reads as a nervous tic rather than a drift. */}
      <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
        <Image
          src="/ghost.png"
          alt=""
          width={320}
          height={320}
          className="whisper-logo-float select-none"
          style={{
            filter: "grayscale(1) invert(1)",
          }}
          priority
          aria-hidden
        />
      </div>

      {/* ── GLASS CARD ── */}
      <motion.div
        className="relative z-10 w-full max-w-lg rounded-3xl p-8"
        variants={cardVariants}
        initial="hidden"
        animate="visible"
        style={{
          background:
            "linear-gradient(135deg, rgba(255,255,255,0.10) 0%, rgba(255,255,255,0.04) 100%)",
          backdropFilter: "blur(32px) saturate(180%)",
          WebkitBackdropFilter: "blur(32px) saturate(180%)",
          border: "1px solid rgba(255,255,255,0.12)",
          boxShadow:
            "0 8px 32px rgba(0,0,0,0.4), inset 0 1px 0 rgba(255,255,255,0.15)",
        }}
      >
        {/* ── INNER TOP SHINE ── */}
        <div
          className="pointer-events-none absolute inset-x-0 top-0 h-px rounded-t-3xl"
          style={{
            background:
              "linear-gradient(90deg, transparent, rgba(255,255,255,0.3), transparent)",
          }}
        />

        {/* ── PROFILE HEADER ── */}
        <motion.div
          className="flex items-center gap-4"
          variants={itemVariants}
        >
          {avatarUrl ? (
            <img
              src={avatarUrl}
              alt={username}
              className="h-16 w-16 shrink-0 rounded-full object-cover"
              style={{
                border: "2px solid rgba(255,255,255,0.2)",
                boxShadow: "0 0 0 3px rgba(168,85,247,0.4)",
              }}
            />
          ) : (
            <div
              className="flex h-16 w-16 shrink-0 items-center justify-center rounded-full"
              style={{
                background: "linear-gradient(135deg, #22d3ee, #a855f7)",
                boxShadow: "0 0 0 3px rgba(168,85,247,0.4)",
              }}
            >
              <User size={28} className="text-white" />
            </div>
          )}

          {/* min-w-0 is what lets `truncate` below actually engage — a flex
              child defaults to min-content width and would otherwise push the
              avatar out of the card rather than clip a long display name. */}
          <div className="min-w-0">
            <h1 className="flex items-center gap-2 text-2xl font-bold leading-tight">
              <span className="min-w-0 truncate">{displayName || `@${username}`}</span>
              {ownerVerified && (
                <span className="flex-none">
                  <VerifiedBadge size="sm" title={`${displayName || `@${username}`} · Verified by Whisper Officials`} />
                </span>
              )}
            </h1>
            {displayName && (
              <p className="mt-0.5 truncate text-sm" style={{ color: "#a78bfa" }}>
                @{username}
              </p>
            )}
          </div>
        </motion.div>

        {/* ── BIO ──
            Conditional on the outside, so someone without a bio gets no empty
            gap rather than a blank indent.

            `key={bio}` is what makes the live update read as a change: React
            remounts the paragraph when the text differs, replaying `initial`,
            so an edit made in /profile crossfades in here instead of silently
            swapping under the reader. */}
        {bio && (
          <motion.div className="mt-5" variants={itemVariants}>
            <motion.p
              key={bio}
              initial={reduced ? false : { opacity: 0, y: -4 }}
              animate={{ opacity: 1, y: 0 }}
              transition={tween.base}
              /* `text-white`, not `text-white/75`. Tailwind's opacity modifier
                 compiles to its own class (`.text-white\/75`), and the theme
                 compatibility bridge in globals.css only rewrites the bare
                 `.text-white` — so the bio stayed literally white and was
                 invisible on the light theme's canvas, on the one page a stranger
                 arrives at.

                 Not `opacity-80` to get the fade back either: this element
                 animates its own opacity, and Framer writes that inline, which
                 beats the utility class. Full strength is the better hierarchy
                 anyway — the bio is the profile's own words and belongs a step
                 above the secondary line under it. */
              className="whitespace-pre-line break-words text-[0.9375rem] leading-relaxed text-white"
            >
              {bio}
            </motion.p>
          </motion.div>
        )}

        <motion.p
          className="mt-4 text-sm text-gray-300"
          variants={itemVariants}
        >
          Send an anonymous message
        </motion.p>

        {sent ? (
          <motion.div
            className="mt-8 space-y-6"
            variants={itemVariants}
          >
            <div
              className="rounded-2xl p-6 text-center"
              style={{
                background: "rgba(168,85,247,0.08)",
                border: "1px solid rgba(168,85,247,0.25)",
              }}
            >
              <p className="text-lg font-semibold">Sent! 🎉</p>
              <p className="text-gray-400 text-sm mt-1">
                Completely anonymous — they&apos;ll never know it was you.
              </p>
            </div>

            <div className="flex gap-3">
              <motion.button
                onClick={() => setSent(false)}
                whileTap={reduced ? undefined : { scale: 0.97 }}
                transition={spring.snappy}
                className="flex-1 rounded-2xl p-4 font-semibold text-white transition hover:bg-white/10"
                style={{
                  background: "rgba(255,255,255,0.07)",
                  border: "1px solid rgba(255,255,255,0.1)",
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
                  onClick={() =>
                    window.open("https://whisper-anonymous.vercel.app/signup")
                  }
                  whileTap={reduced ? undefined : { scale: 0.97 }}
                  transition={spring.snappy}
                  className="w-full rounded-2xl p-4 font-bold text-white transition hover:opacity-90"
                  style={{
                    background: "linear-gradient(135deg, #22d3ee, #a855f7)",
                  }}
                >
                  Get your link
                </motion.button>
              </ShimmerButton>
            </div>

            <p className="text-center text-xs text-gray-500">
              👻 Get your own Whisper link and start receiving anonymous messages too.
            </p>
          </motion.div>
        ) : (
          <motion.div
            className="space-y-4 mt-6"
            variants={itemVariants}
          >
            {/* ── TEXTAREA ── */}
            {/* The wrapper is the box only — it matches the textarea's radius so
                the two share one silhouette. The cubes that burst off the caret
                come from the app-wide emitter in the root layout, whose layer is
                fixed to the viewport and so is never clipped by this box. */}
            <div className="relative">
              <ExplodingInput className="rounded-2xl">
                <textarea
                  ref={anonTextareaRef}
                  {...PROSE_INPUT_PROPS}
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  placeholder={ANON_MESSAGE_SUGGESTIONS[anonPlaceholderIndex]}
                  className="h-32 w-full rounded-2xl p-4 pr-12 outline-none resize-none text-white placeholder:text-transparent transition"
                  style={{
                    background: "rgba(0,0,0,0.25)",
                    border: "1px solid rgba(255,255,255,0.08)",
                    backdropFilter: "blur(8px)",
                  }}
                  onFocus={(e) => {
                    e.currentTarget.style.border = "1px solid rgba(168,85,247,0.5)";
                  }}
                  onBlur={(e) => {
                    e.currentTarget.style.border = "1px solid rgba(255,255,255,0.08)";
                  }}
                />
              </ExplodingInput>

              {/* Custom NGL-style fading placeholder — italic faint ~40% brand-tinted */}
              {!message && (
                <div
                  className={`pointer-events-none absolute left-4 top-4 right-12 select-none text-[13px] italic leading-relaxed transition-opacity duration-200 ${
                    anonPlaceholderFading ? "opacity-0" : "opacity-100"
                  }`}
                  style={{ color: "rgba(167,139,250,0.42)" }}
                >
                  {ANON_MESSAGE_SUGGESTIONS[anonPlaceholderIndex]}
                </div>
              )}

              {/* Dice button 🎲 — w-8 h-8 rounded-full semi-transparent dark bg brand gradient border/tint */}
              <button
                type="button"
                onClick={handleDiceClick}
                aria-label="Random suggestion"
                className="absolute bottom-3 right-3 flex h-8 w-8 items-center justify-center rounded-full border border-violet-400/20 bg-black/40 text-[14px] backdrop-blur-md transition-transform duration-150 hover:scale-110 hover:border-violet-300/30 hover:bg-black/50 active:scale-95"
                style={{
                  boxShadow: "0 0 0 1px rgba(168,85,247,0.15), 0 2px 10px rgba(0,0,0,0.2)",
                  animation: diceWiggling ? "dice-wiggle 200ms ease-in-out" : undefined,
                }}
              >
                <span
                  className="bg-gradient-to-br from-cyan-300 to-purple-400 bg-clip-text text-transparent"
                  style={{ filter: "drop-shadow(0 0 6px rgba(168,85,247,0.35))" }}
                >
                  🎲
                </span>
              </button>
            </div>

            {/* ── IMAGE ATTACHMENT ── */}
            {imagePreview ? (
              <div className="relative">
                <img
                  src={imagePreview}
                  alt="Attached"
                  className="w-full max-h-64 rounded-2xl object-cover"
                />
                <button
                  type="button"
                  onClick={removeImage}
                  className="absolute top-2 right-2 rounded-full bg-black/70 p-1.5 hover:bg-black transition"
                >
                  <X size={16} />
                </button>
              </div>
            ) : (
              <label
                className="flex items-center justify-center gap-2 w-full rounded-2xl p-4 text-gray-400 cursor-pointer transition hover:text-purple-400"
                style={{ border: "1px dashed rgba(255,255,255,0.15)" }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.border =
                    "1px dashed rgba(168,85,247,0.5)";
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.border =
                    "1px dashed rgba(255,255,255,0.15)";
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
              className="w-full rounded-2xl p-4 font-bold text-white transition hover:opacity-90 disabled:opacity-50"
              style={{
                background: "linear-gradient(135deg, #22d3ee 0%, #a855f7 100%)",
                boxShadow: "0 4px 24px rgba(168,85,247,0.35)",
              }}
            >
              {loading ? "Sending..." : "Send Message"}
            </motion.button>
          </motion.div>
        )}
      </motion.div>

      {/* Outside the sent/unsent branch on purpose: the button it launches from
          is unmounted by the time the plane is in the air, so anything rendered
          inside that branch would be torn down mid-flight. */}
      <PaperPlaneFlight flightId={flightId} origin={flightOrigin} />

      <style>{`
        @keyframes dice-wiggle {
          0% { transform: rotate(0deg) scale(1); }
          25% { transform: rotate(-15deg) scale(1.15); }
          50% { transform: rotate(15deg) scale(1.15); }
          75% { transform: rotate(-8deg) scale(1.08); }
          100% { transform: rotate(0deg) scale(1); }
        }
      `}</style>
    </main>
  );
}