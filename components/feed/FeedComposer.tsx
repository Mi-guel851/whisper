"use client";
import { FEED_LIFETIME_TIP } from "@/shared/feedPresentation";

import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import Link from "next/link";
import { EyeOff, Image as ImageIcon, ListOrdered, Loader2, Plus, Send, Sparkles, UserRound, X } from "lucide-react";
import GlassPanel from "@/components/GlassPanel";
import WhisperCoinIcon from "@/components/WhisperCoinIcon";
import { useToast } from "@/components/ToastProvider";
import { FEED_TOPICS, shareExcerpt, stripLinks, type FeedTopic } from "@/lib/feed";
import { useAnonNames } from "@/lib/anonNames";
import { ImagePrepError, prepareFeedImage, type PreparedFeedImage } from "@/lib/imagePreview";
import { PROSE_INPUT_PROPS } from "@/lib/textEntry";
import { vibrate, HAPTIC } from "@/lib/haptics";
import { formatCooldown } from "@/lib/cooldownText";
import { AI_WRITE_SUGGESTIONS } from "@/lib/aiWriteSuggestions";
import {
  FEED_PHOTO_MODE_FORCED_OFF,
  FEED_PHOTO_MODE_FORCED_ON,
  feedPhotoModeKnown,
  feedPhotoModeSupported,
} from "@/lib/feedPhotoMode";
import {
  FEED_GALLERIES_FORCED_OFF,
  FEED_GALLERIES_FORCED_ON,
  feedGalleriesKnown,
  feedGalleriesSupported,
} from "@/lib/feedGallerySupport";
import FeedAvatar from "./FeedAvatar";
import { abuseMessage, analyzeFeedDraft } from "@/shared/feedAbusePolicy";

/**
 * The composer — premium, human, no generic AI filler.
 * Topic, photo, poll — one idea per post.
 */

/**
 * Reply ceiling. Root posts are sized by membership instead: Free writes up to
 * 650 characters, Premium and Gold have no ceiling (`null`). The server owns
 * both numbers (`membership_feed_text_limit` and `/api/coins/feed-post`).
 */
export const STANDARD_BODY_LIMIT = 280;
const MAX_POLL_OPTIONS = 4;
const MAX_POLL_OPTION_CHARS = 60;

export type ComposerDraft = {
  body: string;
  topic: FeedTopic | null;
  poll: string[] | null;
  image: PreparedFeedImage | null;
  /** Full selection for gallery posts; `image` remains the legacy primary. */
  images?: PreparedFeedImage[];
  featured?: boolean;
  isAnonymous: boolean;
  /**
   * The photo's mode, and only ever sent when the deployment can store it.
   * `false` = ordinary photo, `true` = one-look whisper. `undefined` on a
   * database without the migration, which keeps every photo what it is today.
   */
  isViewOnce?: boolean;
  quotePostId?: string | null;
};

type FeedComposerProps = {
  authorId: string;
  ownLink: string;
  postCost: number;
  /** What attaching photos costs, once, whatever their number. The submit
   *  button reads this the moment a photo is in the tray and falls back to
   *  `postCost` (free, since 2026-10-18) the moment the tray is empty — the
   *  label has to move with the draft, because that is exactly when the server
   *  starts charging. */
  photoCost?: number;
  prefillNonce: number;
  prefillBody: string;
  prefillTopic: FeedTopic | null;
  prefillPoll?: boolean;
  variant?: "panel" | "bare";
  fieldRef?: RefObject<HTMLTextAreaElement | null>;
  /** `null` = no character ceiling (Premium and Gold). */
  maxChars?: number | null;
  canFeature?: boolean;
  /**
   * The author's live verification. Multi-photo posts are a badge feature:
   * four photos per post is bought with verification, and the server enforces
   * the same rule (`/api/coins/feed-post`), so this only decides what the
   * picker offers.
   */
  verified?: boolean;
  /** Membership gallery allowance; the server enforces the same limit. */
  maxPhotos?: number;
  cooldownSeconds?: number;
  quote?: { id: string; authorId: string; body: string } | null;
  onRemoveQuote?: () => void;
  onSubmit: (draft: ComposerDraft) => Promise<boolean>;
};

export default function FeedComposer({
  authorId,
  ownLink,
  postCost,
  photoCost = 0,
  prefillNonce,
  prefillBody,
  prefillTopic,
  prefillPoll = false,
  variant = "panel",
  fieldRef,
  maxChars = 650,
  canFeature = false,
  maxPhotos = 1,
  cooldownSeconds = 0,
  quote = null,
  onRemoveQuote,
  onSubmit,
}: FeedComposerProps) {
  const { showToast } = useToast();
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const setFieldRef = useCallback(
    (element: HTMLTextAreaElement | null) => {
      textareaRef.current = element;
      if (fieldRef) fieldRef.current = element;
    },
    [fieldRef],
  );

  const [body, setBody] = useState("");
  const [topic, setTopic] = useState<FeedTopic | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [pollOptions, setPollOptions] = useState<string[] | null>(null);
  const [images, setImages] = useState<PreparedFeedImage[]>([]);
  const image = images[0] ?? null;

  /* The price of THIS draft: photos are the only thing the feed charges for, so
     the button quotes what the debit will be rather than a constant that stops
     being true the moment a photo is picked. */
  const effectiveCost = images.length > 0 ? photoCost : postCost;
  /**
   * ORDINARY BY DEFAULT.
   *
   * A photo on a feed is a photo: everyone can see it, it stays, and it is not a
   * secret anyone has to spend. View-once is the deliberate choice, so it is the
   * one that takes a tap — making secrecy the silent default was the wrong way
   * round.
   */
  const [viewOncePhoto, setViewOncePhoto] = useState(false);
  /**
   * Whether this deployment can store that choice — asked on mount, never
   * assumed. Until it answers, the composer offers nothing and says so; the
   * request omits the mode, which is the behaviour every pre-migration
   * deployment has always had. See lib/feedPhotoMode.ts for why this is a
   * question rather than a build-time flag.
   */
  const [photoModeOffered, setPhotoModeOffered] = useState(
    FEED_PHOTO_MODE_FORCED_ON || feedPhotoModeKnown() === true
  );
  const [photoModeAnswered, setPhotoModeAnswered] = useState(
    FEED_PHOTO_MODE_FORCED_ON || FEED_PHOTO_MODE_FORCED_OFF || feedPhotoModeKnown() !== null
  );
  /**
   * Whether this deployment can store a post's extra photos — asked on mount
   * exactly like the photo mode, and for the same reason: an author on a
   * deployment without the gallery migration gets the single-photo composer
   * rather than a refusal after the upload. See lib/feedGallerySupport.ts;
   * the answer no longer depends on verification (20261020).
   */
  const [galleriesOffered, setGalleriesOffered] = useState(
    FEED_GALLERIES_FORCED_ON || feedGalleriesKnown() === true
  );
  const [imageUrls, setImageUrls] = useState<string[]>([]);
  const [preparingImage, setPreparingImage] = useState(false);
  const [featured, setFeatured] = useState(false);
  const [isAnonymous, setIsAnonymous] = useState(true);

  // AI Write
  const [aiFading, setAiFading] = useState(false);
  const [showReplaceConfirm, setShowReplaceConfirm] = useState(false);
  const [pendingAiText, setPendingAiText] = useState<string | null>(null);
  const lastAiRef = useRef<string | null>(null);
  const confirmRef = useRef<HTMLDivElement>(null);
  const aiButtonRef = useRef<HTMLButtonElement>(null);

  const cleanBody = stripLinks(body);
  const unlimited = maxChars === null;
  const overLimit = !unlimited && cleanBody.length > maxChars;
  const coolingDown = cooldownSeconds > 0;

  useEffect(() => {
    if (prefillNonce === 0) return;
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      setBody(prefillBody);
      setTopic(prefillTopic);
      if (prefillPoll) {
        setImages([]);
        setImageUrls([]);
        setPollOptions((current) => current ?? ["", ""]);
      }
      const field = textareaRef.current;
      field?.focus();
      field?.scrollIntoView({ behavior: "smooth", block: "center" });
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefillNonce]);

  useEffect(() => {
    if (imageUrls.length === 0) return;
    return () => imageUrls.forEach((url) => URL.revokeObjectURL(url));
  }, [imageUrls]);

  /**
   * Asks the deployment whether it can store a photo's mode.
   *
   * Asked on mount so the answer is normally in hand long before a photo has
   * been picked — the file dialog alone takes longer than this call. The
   * answer is memoised per page load inside lib/feedPhotoMode, and the two
   * overrides short-circuit the question entirely.
   */
  useEffect(() => {
    if (FEED_PHOTO_MODE_FORCED_ON || FEED_PHOTO_MODE_FORCED_OFF) return;
    let cancelled = false;
    void feedPhotoModeSupported().then((supported) => {
      if (cancelled) return;
      setPhotoModeOffered(supported);
      setPhotoModeAnswered(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  /**
   * Asks the deployment whether it can store a gallery's extra photos.
   *
   * Asked on mount so the answer is in hand before the file dialog opens;
   * memoised per page load inside lib/feedGallerySupport, and the two
   * overrides short-circuit the question entirely.
   */
  useEffect(() => {
    if (FEED_GALLERIES_FORCED_ON || FEED_GALLERIES_FORCED_OFF) return;
    let cancelled = false;
    void feedGalleriesSupported().then((supported) => {
      if (cancelled) return;
      setGalleriesOffered(supported);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Dismiss replace confirm when clicking outside
  useEffect(() => {
    if (!showReplaceConfirm) return;
    function handleOutside(e: MouseEvent) {
      const target = e.target as Node;
      if (
        confirmRef.current &&
        !confirmRef.current.contains(target) &&
        aiButtonRef.current &&
        !aiButtonRef.current.contains(target)
      ) {
        setShowReplaceConfirm(false);
        setPendingAiText(null);
      }
    }
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, [showReplaceConfirm]);

  function getRandomAiSuggestion(exclude?: string) {
    const pool = exclude
      ? AI_WRITE_SUGGESTIONS.filter((s) => s !== exclude)
      : AI_WRITE_SUGGESTIONS;
    const list = pool.length ? pool : AI_WRITE_SUGGESTIONS;
    return list[Math.floor(Math.random() * list.length)];
  }

  function applyAiSuggestion(text: string) {
    vibrate(HAPTIC.tap);
    setAiFading(true);
    window.setTimeout(() => {
      setBody(text);
      lastAiRef.current = text;
      setAiFading(false);
      textareaRef.current?.focus();
    }, 100);
  }

  function handleAiWriteClick() {
    const next = getRandomAiSuggestion(body || lastAiRef.current || undefined);
    const hasUserText = body.trim().length > 0 && body !== lastAiRef.current;
    if (hasUserText) {
      setPendingAiText(next);
      setShowReplaceConfirm(true);
    } else {
      applyAiSuggestion(next);
    }
  }

  function clearImage() {
    setImages([]);
    setImageUrls([]);
    if (fileRef.current) fileRef.current.value = "";
  }

  /* The gallery needs BOTH things, and they answer different questions.
   *
   *   `verified`          — may this author post four photos at all? Paid with
   *                         the badge, checked again by the route, because a
   *                         client-side gate is a courtesy and not a rule.
   *   `galleriesOffered`  — can this deployment store them? The migration is
   *                         applied by hand, so a database without it would
   *                         accept the upload and drop three photos.
   *
   * Offering four photos to an unverified author, or on a server that cannot
   * hold them, is the two ways this feature has already failed: silently, after
   * the bytes were spent. */
  const canGallery = galleriesOffered && maxPhotos > 1;

  async function pickImages(files: File[]) {
    if (!files.length) return;
    const limit = canGallery ? maxPhotos : 1;
    if (files.length > limit)
      showToast(
        canGallery
          ? `Choose up to ${maxPhotos} photos.`
          : maxPhotos > 1
              ? "Multiple photos aren't available on this server yet."
              : "Your plan includes one photo per post. Upgrade membership for a larger gallery."
      );
    setPreparingImage(true);
    try {
      const prepared: PreparedFeedImage[] = [];
      for (const file of files.slice(0, limit)) prepared.push(await prepareFeedImage(file));
      setImages(prepared);
      setImageUrls(prepared.map((photo) => URL.createObjectURL(photo.upload)));
      if (prepared.length > 1) setViewOncePhoto(false);
      if (pollOptions) {
        setPollOptions(null);
        showToast("Removed the poll — a whisper carries photos or a poll, not both.");
      }
    } catch (error) {
      const message =
        error instanceof ImagePrepError ? error.message : "Couldn't read those images.";
      showToast(message);
      clearImage();
    } finally {
      setPreparingImage(false);
    }
  }

  function togglePoll() {
    vibrate(HAPTIC.tap);
    if (pollOptions) {
      setPollOptions(null);
      return;
    }
    if (image) {
      showToast("Remove the photo first — a whisper carries a photo or a poll, not both.");
      return;
    }
    setPollOptions(["", ""]);
  }

  function setPollOption(index: number, value: string) {
    setPollOptions((current) => {
      if (!current) return current;
      const next = [...current];
      next[index] = value.slice(0, MAX_POLL_OPTION_CHARS);
      return next;
    });
  }

  const filledPollOptions = (pollOptions ?? []).map((option) => option.trim()).filter(Boolean);
  const pollReady = !pollOptions || filledPollOptions.length >= 2;

  /* The server refuses these drafts (lib/moderation/feedAbuse.ts), so say it
     here, while the author is still typing, instead of after a submit and a
     round trip. The same shared rules run on both sides; this is the courtesy,
     the server is the authority. */
  const abuse = useMemo(
    () => analyzeFeedDraft(body, { kind: quote ? "quote" : "post" }),
    [body, quote],
  );
  const abuseBlocked = abuse.verdict === "reject";

  const canSubmit =
    Boolean(cleanBody) &&
    Boolean(ownLink) &&
    pollReady &&
    !overLimit &&
    !submitting &&
    !preparingImage &&
    !coolingDown &&
    !abuseBlocked;

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!canSubmit) {
      if (pollOptions && !pollReady) showToast("A poll needs at least two options.");
      return;
    }

    setSubmitting(true);
    try {
      const posted = await onSubmit({
        body: cleanBody,
        topic,
        poll: pollOptions ? filledPollOptions.slice(0, MAX_POLL_OPTIONS) : null,
        image,
        images,
        ...(photoModeOffered ? { isViewOnce: images.length > 1 ? false : viewOncePhoto } : {}),
        featured: canFeature ? featured : false,
        isAnonymous,
        quotePostId: quote?.id ?? null,
      });

      if (posted) {
        setBody("");
        setTopic(null);
        setPollOptions(null);
        setFeatured(false);
        setIsAnonymous(true);
        /* Back to the default for the next photo. A choice belongs to the post
           it was made for; carrying "view once" into the following one is how a
           default quietly stops being the default. */
        setViewOncePhoto(false);
        clearImage();
      }
    } finally {
      setSubmitting(false);
    }
  }

  const form = (
    <form onSubmit={submit}>
      <p className="mb-3 text-xs theme-text-subtle">{FEED_LIFETIME_TIP}</p>
        {coolingDown && (
          <div
            role="status"
            className="mb-3 flex items-center gap-2 rounded-xl border border-amber-400/25 bg-amber-500/10 px-3 py-2.5 text-xs font-medium text-amber-200"
          >
            <Loader2 size={13} aria-hidden />
            <span>
              Slow down! You&apos;re posting too quickly. Try again in{" "}
              {formatCooldown(cooldownSeconds)}.
            </span>
          </div>
        )}
        {overLimit && !coolingDown && (
          <div
            role="status"
            className="mb-3 rounded-xl border border-rose-400/25 bg-rose-500/10 px-3 py-2.5 text-xs font-medium text-rose-200"
          >
            {unlimited
              ? null
              : `Keep posts under ${maxChars} characters. Premium and Gold write without a limit.`}
          </div>
        )}
        <div className="flex gap-3">
          <div className="shrink-0 pt-0.5">
            <FeedAvatar authorId={authorId} size={40} />
          </div>

          <div className="min-w-0 flex-1">
            <textarea
              ref={setFieldRef}
              {...PROSE_INPUT_PROPS}
              value={body}
              onChange={(event) => {
                setBody(event.target.value);
              }}
              maxLength={unlimited ? undefined : maxChars + 40}
              rows={3}
              placeholder={quote ? "Add your take..." : "Share a thought with the Whisper community..."}
              className={`min-w-0 w-full resize-none bg-transparent pt-1.5 text-sm outline-none transition-opacity duration-100 ${aiFading ? "opacity-0" : "opacity-100"}`}
              style={{ color: "var(--theme-text)" }}
            />
            <div className="mt-1.5 flex flex-wrap items-center gap-2">
              <button
                ref={aiButtonRef}
                type="button"
                onClick={handleAiWriteClick}
                className="glass-button group inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[11px] font-semibold tracking-wide"
                aria-label="AI Write suggestion"
              >
                {/* A real SVG spark, not a typed emoji standing in for one:
                    the gradient label keeps the brand ramp, the icon inherits
                    the accent so it reads in both themes. */}
                <Sparkles size={12} style={{ color: "var(--theme-accent-from)" }} aria-hidden />
                <span className="bg-gradient-to-r from-cyan-400 to-purple-500 bg-clip-text text-transparent group-hover:from-cyan-300 group-hover:to-purple-400">
                  AI Write
                </span>
              </button>

              {showReplaceConfirm && (
                <div
                  ref={confirmRef}
                  className="flex items-center gap-1.5 rounded-full px-2.5 py-1"
                  style={{
                    /* The pill used to be a hardcoded zinc-900 slab with white
                       text — an unthemed hole on the light canvas. It's the
                       solid popover surface now, which is exactly what a
                       question floating over a composer is. */
                    background: "var(--theme-surface-solid)",
                    border: "1px solid var(--theme-glass-border)",
                    boxShadow: "var(--elev-3), var(--elev-rim)",
                  }}
                >
                  <span className="text-[11px]" style={{ color: "var(--theme-text-secondary)" }}>
                    Replace your text?
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      if (pendingAiText) applyAiSuggestion(pendingAiText);
                      setShowReplaceConfirm(false);
                      setPendingAiText(null);
                    }}
                    className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold transition hover:opacity-90"
                    style={{
                      background: "linear-gradient(135deg, var(--theme-accent-from), var(--theme-accent-purple))",
                      color: "var(--profile-brand-ink)",
                    }}
                  >
                    <Sparkles size={11} aria-hidden /> Yes
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowReplaceConfirm(false);
                      setPendingAiText(null);
                    }}
                    className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium transition hover:opacity-80"
                    style={{ background: "var(--fill-2)", color: "var(--theme-text-secondary)" }}
                  >
                    <X size={11} aria-hidden /> Keep
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        {quote && (
          <QuoteAttachment quote={quote} onRemove={onRemoveQuote} />
        )}

        <div className="feed-composer-topics" role="group" aria-label="Topic">
          {FEED_TOPICS.map((entry) => (
            <button
              key={entry.key}
              type="button"
              aria-pressed={topic === entry.key}
              onClick={() => {
                vibrate(HAPTIC.tap);
                setTopic((current) => (current === entry.key ? null : entry.key));
              }}
              className={`feed-composer-topic ${topic === entry.key ? "is-active" : ""}`}
            >
              <span aria-hidden>{entry.emoji}</span>
              {entry.label}
            </button>
          ))}
        </div>

        {imageUrls.length > 0 && (
          <div className="feed-composer-attachment">
            <div className="feed-composer-gallery" aria-label={`${imageUrls.length} selected photos`}>
              {imageUrls.map((url, index) => (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img key={`${index}-${url}`} src={url} alt={`Selected photo ${index + 1}`} className="feed-composer-thumb" />
              ))}
            </div>
            <div className="feed-composer-attachment-copy">
              <p className="feed-composer-attachment-title">{images.length === 1 ? "Photo attached" : `${images.length} photos attached`}</p>
              <p className="feed-composer-attachment-note">
                {images.length > 1
                  ? "A gallery is public and swipeable."
                  : !photoModeAnswered
                    ? "Checking how this photo will be shared…"
                    : photoModeOffered && !viewOncePhoto
                      ? "Everyone can see it, like any other photo."
                      : "Everyone sees a blurred preview. Each person can open it once."}
              </p>
              {photoModeOffered && images.length === 1 && (
                /* Two named kinds of post rather than a switch: the reader's
                   experience is what differs, so the choice is described from
                   the reader's side. Ordinary is first and pre-selected. */
                <div className="feed-composer-photomode" role="radiogroup" aria-label="Who can see this photo">
                  <button
                    type="button"
                    role="radio"
                    aria-checked={!viewOncePhoto}
                    onClick={() => {
                      vibrate(HAPTIC.tap);
                      setViewOncePhoto(false);
                    }}
                    className={`feed-composer-photomode-option${!viewOncePhoto ? " is-active" : ""}`}
                  >
                    Normal
                  </button>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={viewOncePhoto}
                    onClick={() => {
                      vibrate(HAPTIC.tap);
                      setViewOncePhoto(true);
                    }}
                    className={`feed-composer-photomode-option${viewOncePhoto ? " is-active" : ""}`}
                  >
                    View once
                  </button>
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={() => {
                vibrate(HAPTIC.tap);
                clearImage();
              }}
              aria-label="Remove attached photos"
              className="feed-composer-attachment-remove"
            >
              <X size={15} />
            </button>
          </div>
        )}

        {pollOptions && (
          <div className="feed-composer-poll">
            {pollOptions.map((option, index) => (
              <div key={index} className="feed-composer-poll-row">
                <input
                  value={option}
                  onChange={(event) => setPollOption(index, event.target.value)}
                  maxLength={MAX_POLL_OPTION_CHARS}
                  placeholder={`Option ${index + 1}`}
                  aria-label={`Poll option ${index + 1}`}
                  className="feed-composer-poll-input"
                />
                {pollOptions.length > 2 && (
                  <button
                    type="button"
                    onClick={() =>
                      setPollOptions((current) =>
                        current ? current.filter((_, i) => i !== index) : current
                      )
                    }
                    aria-label={`Remove option ${index + 1}`}
                    className="feed-composer-poll-remove"
                  >
                    <X size={14} />
                  </button>
                )}
              </div>
            ))}

            {pollOptions.length < MAX_POLL_OPTIONS && (
              <button
                type="button"
                onClick={() => setPollOptions((current) => (current ? [...current, ""] : current))}
                className="feed-composer-poll-add"
              >
                <Plus size={14} />
                Add option
              </button>
            )}
          </div>
        )}

        <div
          className="mt-3 flex items-center justify-between gap-3 border-t pt-3"
          style={{ borderColor: "var(--theme-border)" }}
        >
          <div className="feed-composer-tools">
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              multiple={canGallery}
              className="sr-only"
              onChange={(event) => {
                const files = Array.from(event.target.files ?? []);
                void pickImages(files);
              }}
            />
            <button
              type="button"
              onClick={() => {
                vibrate(HAPTIC.tap);
                fileRef.current?.click();
              }}
              disabled={preparingImage}
              aria-label={canGallery ? "Attach up to four photos" : "Attach a photo"}
              title={
                canGallery
                  ? "Attach up to four photos"
                  : "One photo per post; multiple photos aren't available on this server yet"
              }
              className={`feed-composer-tool ${image ? "is-active" : ""}`}
            >
              {preparingImage ? (
                <Loader2 size={16} className="animate-spin" />
              ) : (
                <ImageIcon size={16} />
              )}
            </button>
            <button
              type="button"
              onClick={togglePoll}
              aria-label="Add a poll"
              aria-pressed={Boolean(pollOptions)}
              className={`feed-composer-tool ${pollOptions ? "is-active" : ""}`}
            >
              <ListOrdered size={16} />
            </button>
            {canFeature && (
              <button
                type="button"
                onClick={() => {
                  vibrate(HAPTIC.tap);
                  setFeatured((current) => !current);
                }}
                aria-label="Mark as featured"
                aria-pressed={featured}
                title="Verified privilege: flag this post for featured placement"
                className={`feed-composer-tool ${featured ? "is-active" : ""}`}
              >
                ✦
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                vibrate(HAPTIC.tap);
                setIsAnonymous((current) => !current);
              }}
              aria-label="Show my public @username on this post"
              aria-pressed={!isAnonymous}
              title={isAnonymous ? "Anonymous name and generated avatar" : "Your public @username and profile picture"}
              className={`feed-composer-identity ${isAnonymous ? "is-anonymous" : "is-real"}`}
            >
              {isAnonymous ? <EyeOff size={14} aria-hidden /> : <UserRound size={14} aria-hidden />}
              <span>{isAnonymous ? "Anonymous" : "@Username"}</span>
            </button>
            {unlimited ? null : (
              <span
                className={`feed-composer-count tabular-nums${overLimit ? " is-over" : ""}`}
                style={overLimit ? { color: "var(--theme-error, #f87171)" } : undefined}
                aria-live="polite"
              >
                {maxChars - body.length}
              </span>
            )}
          </div>

          <button
            type="submit"
            disabled={!canSubmit}
            className="premium-button premium-button-primary flex shrink-0 items-center gap-2 rounded-2xl px-4 py-2.5 text-sm font-black disabled:opacity-50"
          >
            {submitting ? <Loader2 size={15} className="animate-spin" /> : <Send size={15} />}
            {submitting
              ? "Posting"
              : effectiveCost > 0
                ? `Post · ${effectiveCost}`
                : "Post · Free"}
            {!submitting && effectiveCost > 0 && <WhisperCoinIcon size={14} />}
          </button>
        </div>

        {abuseBlocked && (
          <p className="feed-composer-foot feed-composer-guard" role="status" aria-live="polite">
            {abuseMessage(abuse)}
          </p>
        )}

        <p className="feed-composer-foot">
          Your Whisper link is attached automatically.{" "}
          {ownLink && (
            <Link href={ownLink} className="theme-accent-text">
              whi-sper.me{ownLink}
            </Link>
          )}
        </p>
      </form>
  );

  if (variant === "bare") return form;

  return (
    <GlassPanel strong className="mb-6 rounded-3xl p-5">
      {form}
    </GlassPanel>
  );
}

function QuoteAttachment({
  quote,
  onRemove,
}: {
  quote: { id: string; authorId: string; body: string };
  onRemove?: () => void;
}) {
  const nameOf = useAnonNames([quote.authorId]);
  return (
    <div className="feed-quote is-composer">
      <span className="feed-quote-head">
        <span className="feed-quote-author truncate">{nameOf(quote.authorId)}</span>
      </span>
      <span className="feed-quote-body">{shareExcerpt(quote.body, 160)}</span>
      {onRemove && (
        <button
          type="button"
          onClick={onRemove}
          aria-label="Remove quote"
          className="feed-quote-remove"
        >
          <X size={14} />
        </button>
      )}
    </div>
  );
}
