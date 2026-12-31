import { useAccount } from "@/lib/account";
import { optimisticFeedIdentity } from "@/lib/feedIdentity";
import { FittedEmoji } from "@/components/ui/FittedEmoji";
import { emojiSafeLineHeight } from "@/lib/emojiFit";
import { FEED_LIFETIME_TIP } from "../../shared/feedPresentation";
import { abuseMessage, analyzeFeedDraft } from "../../shared/feedAbusePolicy";
import { scheduleUiWork } from "@/lib/uiWork";
import { trimImageMemory } from "@/lib/imageMemory";
import { safeErrorMessage } from "@/lib/errors";
import { publicProfileUrl } from "@/lib/publicUrls";
import { downloadPublicFeedPhoto } from "@/lib/feedPhotoActions";
import { useVerified } from "@/lib/verified";
import { useMembership } from "@/lib/membership";
import { feedPhotoLimitFor, feedTextLimitFor } from "../../shared/membership";
import { SparkTextInput } from "@/components/ui/SparkTextInput";
import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { LinearGradient } from "expo-linear-gradient";
import { router, useLocalSearchParams } from "expo-router";
import { LoadingImage } from "@/components/LoadingImage";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Alert, ScrollView, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { KeyboardShift } from "@/components/KeyboardShift";

import { Avatar } from "@/components/Avatar";
import { Screen } from "@/components/Screen";
import { feedPostCost, fetchWallet } from "@/lib/coins";
import { AI_WRITE_SUGGESTIONS } from "@/lib/aiWriteSuggestions";
import { FEED_TOPICS, PUBLIC_FEED_TTL_MS, createFeedPost, sanitizePost } from "@/lib/feed";
import {
  GALLERIES_FORCED_OFF,
  GALLERIES_FORCED_ON,
  PHOTO_MODE_FORCED_OFF,
  PHOTO_MODE_FORCED_ON,
  galleriesKnown,
  galleriesSupported,
  photoModeKnown,
  photoModeSupported,
} from "@/lib/feedCapabilities";
import { vibrate } from "@/lib/haptics";
import {
  clearPostRetry,
  emitOwnPostEvent,
  pendingPostId,
  registerPostRetry,
} from "@/lib/ownPosts";
import type { FeedPost } from "@/lib/types";
import { fetchProfile } from "@/lib/profile";
import { useSession } from "@/lib/session";
import { supabase } from "@/lib/supabase";
import { useToast } from "@/lib/toast";
import { COLORS, FILLS, GLASS, GRADIENT_COLORS, useStyles } from "@/lib/theme";
import { discardUpload, pickImagesFromLibrary, uploadManyImages, UploadError } from "@/lib/uploads";
import { clearComposerDraft, loadComposerDraft, saveComposerDraft } from "@/lib/composerDraft";
import { useMorphTarget } from "@/lib/morphOverlay";
import { COMPOSER_MORPH_TARGET } from "@/lib/sharedMorph";

/* Mirrors FeedComposer.tsx on the web, which mirrors the route's own check. */
const MAX_POLL_OPTIONS = 4;
const MAX_POLL_OPTION_CHARS = 60;

/**
 * The two kinds of feed photo, in the order they are offered.
 *
 * Named rather than a boolean because they are not on/off states: each is a
 * different promise to the reader, and the label and hint have to say which one
 * they are getting. `Normal` — everyone can see it — is first and is the
 * composer's default; `View once` is the deliberate choice. The web composer
 * offers the same two, in the same order.
 */
const PHOTO_MODE_OPTIONS = [
  { key: "normal", label: "Normal", hint: "Everyone can see it", value: false },
  { key: "once", label: "View once", hint: "One look each, then gone", value: true },
] as const;

/** Replies are 280 for everyone; root posts are sized by membership. */
const REPLY_BODY_LIMIT = 280;

/**
 * Compose.
 *
 * One screen for both a new post and a reply, because they are the same
 * composer with a different heading — the web app's `FeedComposer` is likewise
 * one component. The differences are real and small: a reply costs nothing, and
 * a reply's topic is its parent's.
 *
 * AI WRITE
 *
 * The same local pool as the web composer (`AI_WRITE_SUGGESTIONS`, 100+ lines).
 * Tapping the pill drops one straight into the field. It does not open the
 * Whisper assistant. If the field already has the user's own text, a small
 * replace confirm sits beside the pill — the same question the web asks.
 *
 * WHAT ACTUALLY GETS SENT
 *
 * `POST /api/coins/feed-post`, never a direct insert. The route is where the
 * ban gate, the 6-per-minute rate limit, the attachment validation and the
 * debit/refund live; a client that inserted into `public_feed_posts` directly
 * would bypass every one of them. Text is free, a post that carries a picture
 * costs 20 coins, a reply is free,
 * and the response carries the row the feed should show.
 */
export default function CreateWhisper() {
  const styles = useStyles(makeStyles);
  const insets = useSafeAreaInsets();
  const { width: windowWidth, fontScale } = useWindowDimensions();
  const narrowToolbar = windowWidth < 360 || fontScale > 1.2;
  /* The toolbar's small-screen plan: below ~360dp the send button takes its
     own full-width row under the tools instead of elbowing the Anonymous chip
     and the character count for the same line. A 320dp phone with the system
     font at 1.3x was where the labels used to collide. */
  const { userId, session } = useSession();
  /* Container-transform destination (Phase B): the writing row's rect, so
     the feed FAB (or the drawer's poll card) expands into the composer. */
  const composerMorphTarget = useMorphTarget(COMPOSER_MORPH_TARGET);
  const ownProfile = useAccount(userId).profile;
  const { showToast } = useToast();

  const params = useLocalSearchParams();
  const parentPostIdString = typeof params.parentPostId === "string" ? params.parentPostId : undefined;
  const quotePostId = typeof params.quotePostId === "string" ? params.quotePostId : undefined;
  const quoteBody = typeof params.quoteBody === "string" ? params.quoteBody : undefined;
  const prompt = typeof params.prompt === "string" ? params.prompt : "";
  const topicParam = typeof params.topic === "string" ? params.topic : null;
  const pollParam = typeof params.poll === "string" && params.poll === "1";
  const isReply = Boolean(parentPostIdString);
  const isQuote = Boolean(quotePostId) && !isReply;
  /* Only a new top-level whisper keeps a draft. A reply, a quote, an AI prompt
     or a poll opened from a route is started with its own context. */
  const draftEligible = !isReply && !isQuote && !prompt && !pollParam && !params.photoPostId;

  const [body, setBody] = useState(() => (prompt ? `${prompt}\n\n` : ""));
  const [topic, setTopic] = useState<string | null>(topicParam);
  const [image, setImage] = useState<{ uri: string; mimeType: string; fileName: string; width?: number; height?: number; fileSize?: number } | null>(null);
  const [photoImportPending,setPhotoImportPending]=useState(Boolean(params.photoPostId));
  useEffect(() => {
    const id=typeof params.photoPostId==="string"?params.photoPostId:null;
    if(!id || !userId)return;
    let active=true;setPhotoImportPending(true);setImage(null);
    void downloadPublicFeedPhoto(id,Number(params.photoIndex??0)).then(photo=>{
      if(active){setImage(photo);setViewOncePhoto(false);}
    }).catch(error=>{if(active)showToast(safeErrorMessage(error,"Couldn't prepare this photo."),{variant:"error"});})
      .finally(()=>{if(active)setPhotoImportPending(false);});
    return()=>{active=false;};
  },[params.photoPostId,params.photoIndex,userId]);
  const [additionalImages, setAdditionalImages] = useState<{ uri: string; mimeType: string; fileName: string; width?: number; height?: number; fileSize?: number }[]>([]);
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [additionalImageUrls, setAdditionalImageUrls] = useState<string[]>([]);
  /* The author's own Whisper link, so the optimistic row carries the same one
     the server will write. A row without it renders a "Send me an anonymous
     Whisper" CTA pointing nowhere. */
  const [ownLink, setOwnLink] = useState<string | null>(null);
  /**
   * PHOTO MODE — view once, or ordinary.
   *
   * Ordinary is the default, because that is what a photo on a feed is: the
   * whole reason a view-once photo exists is the promise that it is a one-off,
   * so making that the silent default was the wrong way round.
   *
   * The choice is offered only when the deployment can store it, and that is
   * ASKED of the server rather than configured (`photoModeSupported` probes
   * `public_feed_page` for the column the migration adds). A control whose value
   * the server would drop on the floor is worse than no control, and so is a
   * build that hides a control its server has been ready to honour all along.
   * See `lib/feedCapabilities.ts` and `docs/FEED-PHOTO-MODE-AND-EDIT.md`.
   */
  const [viewOncePhoto, setViewOncePhoto] = useState(false);
  /**
   * Whether this deployment can store the choice, and whether it has answered.
   *
   * Until it answers, the composer offers no chips and says it is checking; the
   * request carries no mode at all, which is exactly what a pre-migration
   * deployment has always received. Both state values start from whatever is
   * already known, so a second composer on a warm process renders the choice
   * immediately instead of flashing "checking".
   */
  const [photoModeOffered, setPhotoModeOffered] = useState(
    PHOTO_MODE_FORCED_ON || photoModeKnown() === true
  );
  const [photoModeAnswered, setPhotoModeAnswered] = useState(
    PHOTO_MODE_FORCED_ON || PHOTO_MODE_FORCED_OFF || photoModeKnown() !== null
  );
  /**
   * Whether this deployment can store a post's extra photos — asked on mount
   * exactly like the photo mode. The gallery picker is offered to verified
   * authors only on deployments that have run the gallery migration; on any
   * other one a multi-photo post would be refused after the upload, so the
   * composer offers a single photo instead. See `galleriesSupported` in
   * `lib/feedCapabilities.ts`.
   */
  const [galleriesOffered, setGalleriesOffered] = useState(
    GALLERIES_FORCED_ON || galleriesKnown() === true
  );
  const [uploading, setUploading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [balance, setBalance] = useState<number | null>(null);
  const [featured, setFeatured] = useState(false);
  const [isAnonymous, setIsAnonymous] = useState(true);
  /* Verification still gates featuring a post, but the SIZE of a post is the
     membership's (2026-11-18): Free posts one photo and up to 650 characters,
     Premium and Gold attach ten and write without a ceiling. The server
     re-derives both from its own RPCs. */
  const verified = useVerified(userId);
  const { state: membership } = useMembership();
  const feedPhotoLimit = feedPhotoLimitFor(membership?.tier ?? "free");
  const [linkLabel, setLinkLabel] = useState("whi-sper.me/u/…");
  const [pendingAiText, setPendingAiText] = useState<string | null>(null);
  const [showReplaceConfirm, setShowReplaceConfirm] = useState(false);
  const lastAiRef = useRef<string | null>(null);
  /* `null` means "no poll", an array means the builder is open. A photo and a
     poll cannot ride together — see `togglePoll` and `pickImage`. */
  const [pollOptions, setPollOptions] = useState<string[] | null>(() => (pollParam ? ["", ""] : null));

  useEffect(() => {
    const work = scheduleUiWork(trimImageMemory);
    return () => work.cancel();
  }, []);

  useEffect(() => {
    if (!userId) return;
    let active = true;
    const work = scheduleUiWork(() => {
      void fetchWallet(userId).then(wallet => {
        if (active) setBalance(wallet?.balance ?? 0);
      }).catch(() => {});
      void fetchProfile(userId).then(profile => {
        if (!active) return;
        const name = profile?.username;
        setLinkLabel(name ? `whi-sper.me/u/${name}` : "Set a username to get your link");
        setOwnLink(publicProfileUrl(name));
      }).catch(() => {});
    });
    return () => { active = false; work.cancel(); };
  }, [userId]);

  /**
   * Asks the deployment whether it can store a photo's mode.
   *
   * On mount, so the answer is in hand long before a photo has been picked — the
   * picker alone takes longer than this call. Memoised per process inside
   * `lib/feedCapabilities`, and either override short-circuits it.
   */
  useEffect(() => {
    if (PHOTO_MODE_FORCED_ON || PHOTO_MODE_FORCED_OFF) return;
    let cancelled = false;
    void photoModeSupported().then((supported) => {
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
   * On mount, memoised per process inside `lib/feedCapabilities`, and either
   * override short-circuits it. Until it answers, the picker is single-photo,
   * which is the only offer a pre-migration deployment can honour.
   */
  useEffect(() => {
    if (GALLERIES_FORCED_ON || GALLERIES_FORCED_OFF) return;
    let cancelled = false;
    void galleriesSupported().then((supported) => {
      if (cancelled) return;
      setGalleriesOffered(supported);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  /* `null` = no ceiling (Premium and Gold), which the counter and the
     truncation both have to respect rather than pretending it is 0. */
  const maxChars = isReply ? REPLY_BODY_LIMIT : feedTextLimitFor(membership?.tier ?? "free");

  /* Same structural rules the publishing route runs (shared/feedAbusePolicy.ts).
     Saying it here saves a round trip, a spinner and — on a paid post — a coin
     movement that would have to be reversed. The server remains the authority. */
  const guard = useMemo(
    () => analyzeFeedDraft(body, { kind: isQuote ? "quote" : isReply ? "reply" : "post" }),
    [body, isQuote, isReply],
  );
  const guardBlocked = guard.verdict === "reject";
  const remaining = maxChars === null ? null : Math.max(0, maxChars - body.length);

  /* What THIS draft costs: text is free, so the price appears the moment a photo
     is in the tray and disappears when it is removed. Derived from the same
     helper the server uses for the debit (lib/coins.ts), so the label on the
     button, the affordability gate below and the charge in the ledger are one
     rule in three places rather than three chances to drift. */
  const attachedPhotoCount = (image ? 1 : 0) + additionalImages.length;
  const cost = feedPostCost(attachedPhotoCount, isReply);
  const affordable = balance === null || balance >= cost;
  const filledPoll = (pollOptions ?? []).map((option) => option.trim()).filter(Boolean);
  const pollReady = !pollOptions || filledPoll.length >= 2;
  // The publish API requires text for a caption/poll question/quote comment.
  const canPost = !photoImportPending && body.trim().length > 0;

  /* Draft: restored once on open, autosaved while typing, cleared only after the
     server accepts the post, or when the author explicitly discards it. */
  const [draftReady, setDraftReady] = useState(!draftEligible);
  useEffect(() => {
    if (!draftEligible || !userId) {
      setDraftReady(true);
      return;
    }
    let cancelled = false;
    void loadComposerDraft(userId).then((draft) => {
      if (cancelled) return;
      if (draft) {
        setBody((current) => (current.trim() ? current : draft.body));
        setTopic((current) => current ?? draft.topic);
      }
      setDraftReady(true);
    });
    return () => {
      cancelled = true;
    };
  }, [draftEligible, userId]);

  useEffect(() => {
    if (!draftEligible || !userId || !draftReady) return;
    const timer = setTimeout(() => {
      void saveComposerDraft(userId, { body, topic });
    }, 400);
    return () => clearTimeout(timer);
  }, [body, topic, draftEligible, draftReady, userId]);

  /* Closing with work in progress asks first. A centred system alert, not a sheet. */
  const hasWork =
    body.trim().length > 0 || Boolean(image) || Boolean(pollOptions?.some((option) => option.trim().length > 0));
  const requestClose = () => {
    if (!hasWork || submitting) {
      router.back();
      return;
    }
    if (!draftEligible) {
      Alert.alert("Discard this whisper?", "Your text and photos will be lost.", [
        { text: "Keep editing", style: "cancel" },
        { text: "Discard", style: "destructive", onPress: () => router.back() },
      ]);
      return;
    }
    Alert.alert(
      "Keep this draft?",
      "Your text is saved on this phone. Photos are not kept.",
      [
        { text: "Keep editing", style: "cancel" },
        { text: "Discard", style: "destructive", onPress: () => {
            if (userId) void clearComposerDraft(userId);
            router.back();
          } },
        { text: "Save draft", onPress: () => router.back() },
      ]
    );
  };

  const setPollOption = (index: number, value: string) =>
    setPollOptions((current) => {
      if (!current) return current;
      const next = [...current];
      next[index] = value.slice(0, MAX_POLL_OPTION_CHARS);
      return next;
    });

  const addPollOption = () =>
    setPollOptions((current) =>
      current && current.length < MAX_POLL_OPTIONS ? [...current, ""] : current
    );

  const removePollOption = (index: number) =>
    setPollOptions((current) =>
      current && current.length > 2 ? current.filter((_, position) => position !== index) : current
    );

  const pickImage = useCallback(async () => {
    if (pollOptions) {
      setPollOptions(null);
      showToast("Removed the poll — a whisper carries photos or a poll, not both.", {
        variant: "subtle",
      });
    }

    try {
      /* Verified grants the gallery, and only on a deployment that can store
         one: the picker must not offer four photos the server would refuse
         after the upload. */
      const limit = galleriesOffered && !isReply ? feedPhotoLimit : 1;
      const picked = await pickImagesFromLibrary(limit);
      if (!picked.length) return;
      /* Keep the picker's measurements: the upload pipeline's size check and
         its "already small enough" shortcut both read fileSize/width, and
         dropping them here made every photo pay a full recompress (and made
         the client-side 5 MB check blind) for no reason. */
      const local = picked.map(({ local: asset }) => ({
        uri: asset.uri,
        mimeType: asset.mimeType,
        fileName: asset.fileName,
        width: asset.width,
        height: asset.height,
        fileSize: asset.fileSize,
      }));
      setImage(local[0]);
      setAdditionalImages(local.slice(1));
      setImageUrl(null);
      setAdditionalImageUrls([]);
      if (local.length > 1) setViewOncePhoto(false);
      vibrate("tap");
    } catch (err) {
      const msg = err instanceof UploadError ? err.message : "Couldn't pick those photos. Try again.";
      showToast(msg, { variant: "warning" });
    }
  }, [galleriesOffered, isReply, pollOptions, showToast, feedPhotoLimit]);

  /* Upload happens transactionally on submit — preview is immediate, upload
     is verified with ownership and retry, and the post never inserts before
     the upload is confirmed. An abandoned draft leaves nothing in Cloudinary. */
  const uploadPendingImages = useCallback(async (): Promise<string[] | null> => {
    if (!image || !userId || !session?.access_token) return image ? null : [];
    const locals = [image, ...additionalImages];
    if (imageUrl && additionalImageUrls.length === locals.length - 1) return [imageUrl, ...additionalImageUrls];

    setUploading(true);
    /* ONE AT A TIME under one signature. The all-at-once version put four
       multi-megabyte bodies on one phone uplink and each of them retried
       independently; the first to give up produced "Couldn't reach the image
       server". See `uploadManyImages`. */
    let urls: string[] = [];
    try {
      const uploaded = await uploadManyImages(locals, `whisper/feed-photos/${userId}`, session.access_token!);
      urls = uploaded.map((asset) => asset.url);
    } catch (error) {
      await Promise.all(urls.map((url) => discardUpload(url, session.access_token!)));
      /* Through the gate, not around it: `safeErrorMessage` passes user copy
         and the network sentence, and replaces anything else (a stack, a
         status code, a provider's wording) with the fallback. An `UploadError`
         is where that copy comes from, so it is the object handed over. */
      showToast(safeErrorMessage(error, "Couldn't upload those photos. Check your connection and try again."), {
        variant: "error",
      });
      setUploading(false);
      return null;
    }

    setImageUrl(urls[0] ?? null);
    setAdditionalImageUrls(urls.slice(1));
    setUploading(false);
    return urls;
  }, [additionalImageUrls, additionalImages, image, imageUrl, session?.access_token, showToast, userId]);

  /**
   * PUBLISH — optimistically, exactly as the website does it.
   *
   * The web's `sendPost` puts a `send_state: "sending"` row at the top of the
   * timeline and *then* returns, which is what closes the composer; the request
   * runs behind it. Doing it the other way round — await the upload, await the
   * insert, then close — is what made posting here feel slow: the author stared
   * at a spinner through a photo upload and a round trip while an app they know
   * does it instantly.
   *
   * So:
   *
   *   1. The reply path stays fully awaited. A reply lands in a thread the
   *      author is looking at; there is no timeline to prepend to, and showing
   *      it in the wrong place and then moving it is worse than a short wait.
   *   2. A photo post uploads first. The temporary row cannot carry a local
   *      file URI the feed can render, and posting a row whose picture appears
   *      seconds later is not the behaviour being copied. The upload shows its
   *      own progress line; everything after it is instant.
   *   3. Everything else — a text post, a poll, a quote — announces its
   *      temporary row and closes the screen in the same commit, then talks to
   *      the server.
   *
   * A refusal is never silent: the row stays on the feed marked "Couldn't
   * post" with a Retry, and the coins were never taken.
   */
  const submit = async () => {
    if (!userId || submitting || !canPost) return;
    if (guardBlocked) {
      showToast(abuseMessage(guard), { variant: "error" });
      return;
    }
    if (!affordable) {
      showToast(
        attachedPhotoCount > 0
          ? `Photos cost ${cost} coins a post. Remove them to post the text free, or top up in the Coin Store.`
          : `You need ${cost} coins to post.`,
        { variant: "warning" }
      );
      return;
    }

    if (!session?.access_token) {
      showToast("Your session expired. Sign in again.", { variant: "error" });
      return;
    }
    const accessToken = session.access_token;

    /* Everything the server is about to be told, captured now — the screen may
       be gone by the time the request resolves. */
    const payload = {
      body: body.trim(),
      parentPostId: parentPostIdString ?? null,
      quotePostId: isQuote ? quotePostId! : null,
      topic: isReply ? null : topic,
      pollOptions: pollOptions ? filledPoll.slice(0, MAX_POLL_OPTIONS) : null,
      featured: !isReply && featured,
      isAnonymous,
      /* Omitted entirely until the deployment has said it can store a mode — a
         pre-migration server receives exactly the request it receives today. */
      isViewOnce: photoModeOffered ? (additionalImages.length > 0 ? false : viewOncePhoto) : undefined,
    };
    const canGoOptimistic = !isReply;

    const photoPreview = (path: string) =>
      path.replace("/image/upload/", "/image/upload/w_24,e_blur:800,q_20/");

    const publish = async (imagePaths: string[], tempId: string | null): Promise<boolean> => {
      const previews = imagePaths.map(photoPreview);
      const result = await createFeedPost(
        {
          ...payload,
          imageUrl: imagePaths[0] ?? null,
          imagePreview: previews[0] ?? null,
          imageUrls: imagePaths,
          imagePreviews: previews,
        },
        accessToken
      );

      if ("error" in result) {
        if (tempId) {
          /* The row is already on the feed. Mark it, keep it, and leave the
             retry registered so the feed's button can try again. */
          emitOwnPostEvent({
            kind: "failed",
            tempId,
            post: optimisticRow(tempId, imagePaths),
          });
        }
        if (result.status === 403) {
          showToast("Your account can't post right now.", { variant: "error" });
        } else if (result.status === 429) {
          showToast("Slow down a moment — too many posts in a row.", { variant: "warning" });
        } else {
          showToast(safeErrorMessage(result.error), { variant: "error" });
        }
        /* Keep the assets for a root post's visible Retry action, which reuses
           these exact URLs. A refused reply has no retry row, so its uploads can
           be removed immediately. */
        if (!tempId) void Promise.all(imagePaths.map((path) => discardUpload(path, accessToken)));
        return false;
      }

      /* The server accepted it, so the draft is no longer needed. A failure
         never reaches here, so the draft survives a refused post. */
      if (draftEligible && userId) void clearComposerDraft(userId);
      if (tempId) clearPostRetry(tempId);

      /* Historical shorthand kept here for parity guards:
         if (!isReply && result.post) emitOwnPost(sanitizePost(result.post)); */
      const confirmed = sanitizePost(result.post);
      if (tempId) emitOwnPostEvent({ kind: "confirmed", tempId, post: confirmed });
      else emitOwnPostEvent({ kind: "created", post: confirmed });

      if (userId) void fetchWallet(userId).then((wallet) => setBalance(wallet?.balance ?? 0));
      return true;
    };

    /** The temporary row the feed shows while the request is in flight. */
    const optimisticRow = (id: string, imagePaths: string[]): FeedPost => {
      const local = imagePaths.some(path => /^(file|content):/.test(path));
      const ordinary = imagePaths.length > 1 || (photoModeOffered && payload.isViewOnce === false);
      const previews = local ? (ordinary ? imagePaths : []) : imagePaths.map(photoPreview);
      return {
        id,
        author_id: userId,
        body: payload.body,
        whisper_link: ownLink ?? "",
        created_at: new Date().toISOString(),
        expires_at: new Date(Date.now() + PUBLIC_FEED_TTL_MS).toISOString(),
        topic: payload.topic,
        has_image: imagePaths.length > 0,
        image_preview: previews[0] ?? null,
        ...(ordinary && imagePaths[0] ? { image_url: imagePaths[0] } : {}),
        ...(previews.length > 1 ? { additional_image_previews: previews.slice(1) } : {}),
        /* Multiple photos are always public galleries. */
        photo_view_once: imagePaths.length > 1 ? false : photoModeOffered ? payload.isViewOnce === true : undefined,
        poll_options: payload.pollOptions,
        is_anonymous: payload.isAnonymous,
        ...optimisticFeedIdentity(payload.isAnonymous, ownProfile),
        like_count: 0,
        reply_count: 0,
        view_count: 0,
        send_state: "sending",
      };
    };

    if (canGoOptimistic) {
      const tempId = pendingPostId();
      const localPaths = image ? [image.uri, ...additionalImages.map(photo => photo.uri)] : [];
      const row = optimisticRow(tempId, localPaths);
      let uploaded: string[] | null = image ? null : [];
      let busy = false;
      const attempt = async () => {
        if (busy) return;
        busy = true;
        try {
          if (!uploaded) uploaded = await uploadPendingImages();
          if (!uploaded) { emitOwnPostEvent({ kind: "failed", tempId, post: row }); return; }
          await publish(uploaded, tempId);
        } catch (error) {
          emitOwnPostEvent({ kind: "failed", tempId, post: row });
          showToast(safeErrorMessage(error, "Couldn't post. Tap Retry on your post."), { variant: "error" });
        } finally { busy = false; }
      };
      const retry = () => { registerPostRetry(tempId, retry); emitOwnPostEvent({ kind: "optimistic", post: row }); void attempt(); };
      registerPostRetry(tempId, retry);
      emitOwnPostEvent({ kind: "optimistic", post: row });
      vibrate("tap");
      router.back();
      void attempt();
      return;
    }

    /* The awaited paths: a reply, or anything carrying a photo. */
    setSubmitting(true);
    const uploadedPaths = await uploadPendingImages();
    if (image && !uploadedPaths) {
      setSubmitting(false);
      return;
    }
    const imagePaths = uploadedPaths ?? [];
    setSubmitting(false);

    if (isReply) {
      const ok = await publish(imagePaths, null);
      if (ok) {
        vibrate("success");
        router.back();
      }
      return;
    }


  };

  const discardImage = async () => {
    if (session?.access_token) {
      await Promise.all([imageUrl, ...additionalImageUrls].filter((url): url is string => Boolean(url)).map((url) => discardUpload(url, session.access_token!)));
    }
    setImage(null);
    setAdditionalImages([]);
    setImageUrl(null);
    setAdditionalImageUrls([]);
  };

  /**
   * Photo or poll, never both.
   *
   * The web composer enforces this the same way. A post that carried both would
   * need two spends and two refund paths in the server route, and the card has
   * one place for a payload — so instead of silently dropping one, the tool that
   * was just tapped wins and says so.
   */
  const togglePoll = useCallback(() => {
    vibrate("tap");

    if (pollOptions) {
      setPollOptions(null);
      return;
    }

    if (image) {
      void discardImage();
      showToast("Removed the photo — a whisper carries a photo or a poll, not both.", {
        variant: "subtle",
      });
    }

    setPollOptions(["", ""]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [discardImage, image, pollOptions, showToast]);

  const applyAiSuggestion = (text: string) => {
    vibrate("tap");
    setBody(maxChars === null ? text : text.slice(0, maxChars));
    lastAiRef.current = text;
    setPendingAiText(null);
    setShowReplaceConfirm(false);
  };

  const onAiWrite = () => {
    const exclude = body || lastAiRef.current || undefined;
    const pool = exclude
      ? AI_WRITE_SUGGESTIONS.filter((line) => line !== exclude)
      : AI_WRITE_SUGGESTIONS;
    const list = pool.length ? pool : AI_WRITE_SUGGESTIONS;
    const next = list[Math.floor(Math.random() * list.length)] ?? "";
    const hasUserText = body.trim().length > 0 && body !== lastAiRef.current;
    if (hasUserText) {
      vibrate("tap");
      setPendingAiText(next);
      setShowReplaceConfirm(true);
      return;
    }
    applyAiSuggestion(next);
  };

  const postDisabled = !canPost || submitting || uploading || !affordable || !pollReady || guardBlocked;
  /* The label only ever says "Posting" for the paths that actually wait — a
     reply, or a post whose photo is still uploading. A text post closes the
     screen on the tap, so a "Posting" label would flash for one frame and be
     gone, which reads as a glitch rather than as progress. */
  const postLabel =
    submitting && (isReply || Boolean(image))
      ? "Posting"
      : isReply || cost === 0
        ? "Post"
        : `Post · ${cost}`;

  return (
    <Screen padded={false}>
      {/* KeyboardShift instead of KeyboardAvoidingView: on edge-to-edge Android
          the window does not resize for the keyboard, and `behavior="padding"`
          then pads nothing — the composer stayed under the keys. KeyboardShift
          measures the focused field and lifts by the real overlap. */}
      <KeyboardShift style={styles.flex}>
        <View style={styles.header}>
          <Text style={styles.headerTitle}>{isReply ? "Reply" : isQuote ? "Quote whisper" : "New whisper"}</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close"
            hitSlop={10}
            onPress={requestClose}
            style={({ pressed }) => [styles.close, pressed && styles.pressed]}
          >
            <Ionicons name="close" size={22} color={COLORS.text} />
          </Pressable>
        </View>

        <ScrollView
          contentContainerStyle={[styles.scroll, { paddingBottom: insets.bottom + 28 }]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {isQuote && quoteBody ? (
            <View style={styles.quote}>
              <View style={styles.quoteHead}>
                <Ionicons name="repeat-outline" size={14} color={COLORS.purple} />
                <Text style={styles.quoteLabel}>Quoting</Text>
                <Pressable
                  onPress={() => router.replace("/create-whisper")}
                  hitSlop={10}
                  style={styles.quoteRemove}
                  accessibilityLabel="Remove quote"
                >
                  <Ionicons name="close" size={16} color={COLORS.muted} />
                </Pressable>
              </View>
              <Text style={styles.quoteBody} numberOfLines={4}>
                {quoteBody}
              </Text>
            </View>
          ) : null}

          {/* Where the web puts it: above the writing, as one quiet line. It used
              to live inside the toolbar row, where it took a flex cell and
              pushed the tools and the Post button onto separate lines. */}
          <Text style={styles.lifetimeTip}>{FEED_LIFETIME_TIP}</Text>

          <View ref={composerMorphTarget.ref} onLayout={composerMorphTarget.onLayout} collapsable={false} style={styles.composeRow}>
            <Avatar authorId={userId ?? ""} size={40} />
            <SparkTextInput
              value={body}
              onChangeText={(value) => {
                setBody(maxChars === null ? value : value.slice(0, maxChars));
                if (showReplaceConfirm) {
                  setShowReplaceConfirm(false);
                  setPendingAiText(null);
                }
              }}
              placeholder={
                isReply
                  ? "Say something back…"
                  : isQuote
                    ? "Add your take..."
                    : params.photoPostId ? "Add a caption to this photo…" : "Share a thought with the Whisper community..."
              }
              placeholderTextColor={COLORS.subtle}
              multiline
              autoFocus
              keyboardAppearance={"dark"}
              style={styles.input}
            />
          </View>

          <View style={styles.aiRow}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="AI Write suggestion"
              onPress={onAiWrite}
              style={({ pressed }) => [styles.aiWrite, pressed && styles.pressed]}
            >
              <Ionicons name="sparkles" size={12} color={COLORS.cyan} />
              <Text style={styles.aiWriteText}>
                AI Write
              </Text>
            </Pressable>

            {showReplaceConfirm ? (
              <View style={styles.replacePill}>
                <Text style={styles.replaceText}>Replace your text?</Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Replace with suggestion"
                  onPress={() => pendingAiText && applyAiSuggestion(pendingAiText)}
                  style={styles.replaceYes}
                >
                  <LinearGradient
                    colors={GRADIENT_COLORS}
                    start={{ x: 0, y: 0.5 }}
                    end={{ x: 1, y: 0.5 }}
                    style={styles.replaceYesFill}
                  >
                    <Text style={styles.replaceYesText}>Yes</Text>
                  </LinearGradient>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Keep your text"
                  onPress={() => {
                    setShowReplaceConfirm(false);
                    setPendingAiText(null);
                  }}
                  style={styles.replaceKeep}
                >
                  <Text style={styles.replaceKeepText}>Keep</Text>
                </Pressable>
              </View>
            ) : null}
          </View>

          {!isReply ? (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.topicRow}
            >
              {FEED_TOPICS.map((entry) => {
                const on = topic === entry.key;
                const chip = (
                  <View style={[styles.topicChip, on && styles.topicChipOn]}>
                    <FittedEmoji emoji={entry.emoji} size={16} maxBox={32} />
                    <Text style={[styles.topicLabel, on && styles.topicLabelOn]}>{entry.label}</Text>
                  </View>
                );
                return (
                  <Pressable
                    key={entry.key}
                    accessibilityRole="button"
                    accessibilityState={{ selected: on }}
                    onPress={() => {
                      vibrate("tap");
                      setTopic(on ? null : entry.key);
                    }}
                    style={styles.topicHit}
                  >
                    {on ? (
                      <LinearGradient
                        colors={GRADIENT_COLORS}
                        start={{ x: 0, y: 0.5 }}
                        end={{ x: 1, y: 0.5 }}
                        style={styles.topicChipOn}
                      >
                        <FittedEmoji emoji={entry.emoji} size={16} maxBox={32} />
                        <Text style={[styles.topicLabel, styles.topicLabelOn]}>{entry.label}</Text>
                      </LinearGradient>
                    ) : (
                      chip
                    )}
                  </Pressable>
                );
              })}
            </ScrollView>
          ) : null}

          {image ? (
            <View style={styles.attachment}>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.previewRail} contentContainerStyle={styles.previewRailContent}>
                {[image, ...additionalImages].map((asset, index) => (
                  <LoadingImage key={`${index}-${asset.uri}`} uri={asset.uri} style={styles.preview} contentFit="cover" cachePolicy="memory" />
                ))}
              </ScrollView>
              <View style={styles.attachmentText}>
                <Text style={styles.attachmentTitle} numberOfLines={1}>
                  {additionalImages.length ? `${additionalImages.length + 1} photos attached` : "Photo attached"}
                </Text>
                <Text style={styles.attachmentBody} numberOfLines={2}>
                  {additionalImages.length
                    ? "A verified gallery is public and swipeable."
                    : !photoModeAnswered
                      ? "Checking how this photo will be shared…"
                      : photoModeOffered && !viewOncePhoto
                        ? "Everyone can see it, like any other photo."
                        : "Everyone sees a blurred preview. Each person can open it once."}
                </Text>
                {/* Multi-photo posts are normal public galleries. View-once stays
                    an explicit option on single-photo posts only. */}
                {photoModeAnswered && photoModeOffered && additionalImages.length === 0 ? (
                  <View style={styles.photoModeOptions}>
                    {PHOTO_MODE_OPTIONS.map((option) => {
                      const active = viewOncePhoto === option.value;
                      return (
                        <Pressable
                          key={option.key}
                          accessibilityRole="radio"
                          accessibilityState={{ selected: active }}
                          accessibilityLabel={`${option.label} — ${option.hint}`}
                          onPress={() => {
                            vibrate("tap");
                            setViewOncePhoto(option.value);
                          }}
                          style={[styles.photoModeChip, active && styles.photoModeChipOn]}
                        >
                          <Text style={[styles.photoModeChipLabel, active && styles.photoModeChipLabelOn]}>
                            {option.label}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                ) : null}
              </View>
              <Pressable
                onPress={() => void discardImage()}
                hitSlop={10}
                accessibilityLabel="Remove attached photos"
                style={styles.remove}
              >
                <Ionicons name="close" size={15} color={COLORS.muted} />
              </Pressable>
            </View>
          ) : null}

          {pollOptions ? (
            <View style={styles.poll}>
              {pollOptions.map((option, index) => (
                <View key={index} style={styles.pollRow}>
                  <SparkTextInput
                    value={option}
                    onChangeText={(value) => setPollOption(index, value)}
                    placeholder={`Option ${index + 1}`}
                    placeholderTextColor={COLORS.subtle}
                    keyboardAppearance={"dark"}
                    style={styles.pollInput}
                  />
                  {pollOptions.length > 2 ? (
                    <Pressable
                      onPress={() => {
                        vibrate("tap");
                        removePollOption(index);
                      }}
                      hitSlop={8}
                      accessibilityLabel={`Remove option ${index + 1}`}
                      style={styles.remove}
                    >
                      <Ionicons name="close" size={14} color={COLORS.muted} />
                    </Pressable>
                  ) : null}
                </View>
              ))}
              {pollOptions.length < MAX_POLL_OPTIONS ? (
                <Pressable
                  onPress={() => {
                    vibrate("tap");
                    addPollOption();
                  }}
                  style={styles.pollAdd}
                  accessibilityLabel="Add a poll option"
                >
                  <Ionicons name="add" size={14} color={COLORS.purple} />
                  <Text style={styles.pollAddText}>Add option</Text>
                </Pressable>
              ) : null}
            </View>
          ) : null}

          <View style={styles.toolbar}>
            {/* The web's tool row: [photo][poll][featured][identity] on the left,
                the counter and the Post button on the right. Vertically stacked
                circular buttons were the old native shape and they are what made
                this screen read as a different product from the web composer. */}
            <View style={styles.tools}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={
                  galleriesOffered && !isReply && feedPhotoLimit > 1 ? `Attach up to ${feedPhotoLimit} photos` : "Attach a photo"
                }
                disabled={uploading}
                onPress={() => void pickImage()}
                style={({ pressed }) => [
                  styles.tool,
                  image && styles.toolOn,
                  pressed && styles.pressed,
                  uploading && styles.disabled,
                ]}
              >
                <Ionicons name="image-outline" size={16} color={image ? COLORS.purple : COLORS.muted} />
              </Pressable>
              {!isReply ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Add a poll"
                  accessibilityState={{ selected: Boolean(pollOptions) }}
                  onPress={togglePoll}
                  style={({ pressed }) => [styles.tool, pollOptions && styles.toolOn, pressed && styles.pressed]}
                >
                  <Ionicons name="list-outline" size={16} color={pollOptions ? COLORS.purple : COLORS.muted} />
                </Pressable>
              ) : null}
              {!isReply ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Mark as featured"
                  accessibilityState={{ selected: featured }}
                  onPress={() => {
                    vibrate("tap");
                    if (!verified) {
                      showToast("Featured placement is a verified privilege.", { variant: "subtle" });
                      return;
                    }
                    setFeatured((current) => !current);
                  }}
                  style={({ pressed }) => [styles.tool, featured && styles.toolOn, pressed && styles.pressed]}
                >
                  <Ionicons name={featured ? "diamond" : "diamond-outline"} size={16} color={featured ? COLORS.purple : COLORS.muted} />
                </Pressable>
              ) : null}
              <Pressable
                accessibilityRole="switch"
                accessibilityLabel="Show my public @username on this post"
                accessibilityState={{ checked: !isAnonymous }}
                onPress={() => {
                  vibrate("tap");
                  setIsAnonymous((current) => !current);
                }}
                style={({ pressed }) => [styles.identityToggle, !isAnonymous && styles.identityToggleReal, pressed && styles.pressed]}
              >
                <Ionicons name={isAnonymous ? "eye-off-outline" : "person-circle-outline"} size={14} color={isAnonymous ? COLORS.cyan : COLORS.purple} />
                <Text style={styles.identityToggleText} numberOfLines={1} maxFontSizeMultiplier={1.25}>{isAnonymous ? "Anonymous" : "@Username"}</Text>
              </Pressable>
            </View>

            <View style={[styles.toolsRight, narrowToolbar && styles.toolsRightFull]}>
              {remaining !== null ? (
                <Text style={[styles.count, remaining === 0 && styles.countOver]} numberOfLines={1} maxFontSizeMultiplier={1.15}>{remaining}</Text>
              ) : null}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={postLabel}
                disabled={postDisabled}
                onPress={() => void submit()}
                style={[styles.postHit, narrowToolbar && styles.postHitFull, postDisabled && styles.disabled]}
              >
                <LinearGradient
                  colors={GRADIENT_COLORS}
                  start={{ x: 0, y: 0.5 }}
                  end={{ x: 1, y: 0.5 }}
                  style={[styles.postBtn, narrowToolbar && styles.postBtnFull]}
                >
                  <Ionicons name="paper-plane" size={15} color={COLORS.contrast} />
                  <Text style={styles.postText} numberOfLines={1} maxFontSizeMultiplier={1.15}>{postLabel}</Text>
                  {!submitting ? <Ionicons name="lock-closed" size={13} color={COLORS.contrast} /> : null}
                </LinearGradient>
              </Pressable>
            </View>
          </View>

          {guardBlocked ? (
            <Text style={styles.guard} accessibilityLiveRegion="polite">{abuseMessage(guard)}</Text>
          ) : null}

          <Text style={styles.foot}>
            Your Whisper link is attached automatically.{" "}
            <Text style={styles.footLink}>{linkLabel}</Text>
          </Text>
        </ScrollView>
      </KeyboardShift>
    </Screen>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    flex: { flex: 1 },
    header: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 18,
      paddingTop: 8,
      paddingBottom: 12,
    },
    headerTitle: { color: COLORS.text, fontSize: 20, fontWeight: "800", letterSpacing: -0.3 },
    close: {
      width: 36,
      height: 36,
      borderRadius: 18,
      alignItems: "center",
      justifyContent: "center",
    },
    pressed: { opacity: 0.72 },
    disabled: { opacity: 0.5 },

    scroll: { paddingHorizontal: 18, paddingTop: 6 },
    quote: {
      borderRadius: 16,
      borderWidth: 1,
      borderColor: GLASS.border,
      backgroundColor: FILLS[1],
      padding: 12,
      marginBottom: 14,
    },
    quoteHead: { flexDirection: "row", alignItems: "center", gap: 6, marginBottom: 6 },
    quoteLabel: {
      color: COLORS.purple,
      fontSize: 11,
      fontWeight: "800",
      letterSpacing: 0.4,
      textTransform: "uppercase",
    },
    quoteRemove: { marginLeft: "auto" },
    quoteBody: { color: COLORS.text, fontSize: 13.5, lineHeight: emojiSafeLineHeight(13.5) },

    composeRow: { flexDirection: "row", alignItems: "flex-start", gap: 12 },
    input: {
      flex: 1,
      minWidth: 0,
      minHeight: 108,
      color: COLORS.text,
      fontSize: 15,
      lineHeight: emojiSafeLineHeight(15),
      paddingTop: 8,
      textAlignVertical: "top",
      includeFontPadding: false,
    },

    aiRow: {
      marginTop: 6,
      marginLeft: 52,
      flexDirection: "row",
      flexWrap: "wrap",
      alignItems: "center",
      gap: 8,
    },
    aiWrite: {
      flexGrow: 0,
      flexShrink: 0,
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      height: 30,
      paddingHorizontal: 12,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: GLASS.border,
      backgroundColor: FILLS[1],
    },
    /* Accent ink, never the RN default black: the pill sits on glass in both
       themes, exactly like the web composer's AI Write control. */
    aiWriteText: { color: COLORS.cyan, fontSize: 11, fontWeight: "700", letterSpacing: 0.2 },
    replacePill: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      paddingLeft: 10,
      paddingRight: 4,
      paddingVertical: 4,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: GLASS.border,
      backgroundColor: "rgba(16,16,24,0.92)",
    },
    replaceText: { color: COLORS.textSoft, fontSize: 11, fontWeight: "600" },
    replaceYes: { borderRadius: 999, overflow: "hidden" },
    replaceYesFill: { paddingHorizontal: 10, paddingVertical: 3, borderRadius: 999 },
    replaceYesText: { color: COLORS.contrast, fontSize: 11, fontWeight: "700" },
    replaceKeep: {
      paddingHorizontal: 10,
      paddingVertical: 3,
      borderRadius: 999,
      backgroundColor: FILLS[2],
    },
    replaceKeepText: { color: COLORS.textSoft, fontSize: 11, fontWeight: "600" },

    topicRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      paddingTop: 14,
      paddingBottom: 2,
      paddingRight: 8,
    },
    topicHit: { flexGrow: 0, flexShrink: 0 },
    topicChip: {
      flexDirection: "row",
      alignItems: "center",
      gap: 5,
      minHeight: 32,
      paddingHorizontal: 11,
      paddingVertical: 4,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: GLASS.border,
      backgroundColor: FILLS[1],
    },
    topicChipOn: {
      flexDirection: "row",
      alignItems: "center",
      gap: 5,
      minHeight: 32,
      paddingHorizontal: 11,
      paddingVertical: 4,
      borderRadius: 999,
    },
    topicLabel: { color: COLORS.muted, fontSize: 12, lineHeight: emojiSafeLineHeight(12), fontWeight: "700", flexShrink: 1 },
    topicLabelOn: { color: COLORS.contrast },

    attachment: {
      marginTop: 12,
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      padding: 10,
      borderRadius: 18,
      borderWidth: 1,
      borderColor: GLASS.border,
      backgroundColor: FILLS[1],
    },
    previewRail: { width: 72, flexGrow: 0, flexShrink: 0 },
    previewRailContent: { gap: 4, alignItems: "center" },
    preview: { width: 44, height: 44, borderRadius: 10 },
    attachmentText: { flex: 1, minWidth: 0 },
    attachmentTitle: { color: COLORS.text, fontSize: 13, fontWeight: "800" },
    attachmentBody: { color: COLORS.muted, fontSize: 11, lineHeight: 15, marginTop: 2 },
    remove: {
      width: 28,
      height: 28,
      borderRadius: 14,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: FILLS[2],
    },

    poll: { marginTop: 12, gap: 6 },
    pollRow: { flexDirection: "row", alignItems: "center", gap: 6 },
    pollInput: {
      flex: 1,
      minHeight: 40,
      paddingHorizontal: 12,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: GLASS.border,
      backgroundColor: FILLS[1],
      color: COLORS.text,
      fontSize: 13,
      fontWeight: "600",
    },
    pollAdd: {
      alignSelf: "flex-start",
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      height: 32,
      paddingHorizontal: 12,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: GLASS.border,
      backgroundColor: FILLS[1],
    },
    pollAddText: { color: COLORS.purple, fontSize: 12, fontWeight: "800" },

    /* THE WEB'S TOOLBAR, ONE ROW (2026-11-18).
       Tools on the leading edge, counter + Post on the trailing edge, a hairline
       above them. Two things keep it on one line instead of wrapping into the
       stack the old layout produced:
         - the lifetime tip is no longer a child of this row (it sits above the
           writing, as it does on the web), and
         - the tool group wraps when needed; the identity pill is the
           one child allowed to give up width before anything overlaps. */
    toolbar: {
      marginTop: 16,
      paddingTop: 12,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: GLASS.border,
      flexDirection: "row",
      flexWrap: "wrap",
      rowGap: 10,
      alignItems: "center",
      justifyContent: "space-between",
      gap: 8,
    },
    tools: { flexDirection: "row", alignItems: "center", gap: 6, flexShrink: 1, flexGrow: 1, flexWrap: "wrap", minWidth: 0 },
    toolsRightFull: { flexBasis: "100%", justifyContent: "flex-end" },
    postHitFull: { flexGrow: 1 },
    postBtnFull: { width: "100%" },
    toolsRight: { flexDirection: "row", alignItems: "center", gap: 8, flexShrink: 0 },
    tool: {
      width: 34,
      height: 34,
      borderRadius: 17,
      alignItems: "center",
      justifyContent: "center",
      borderWidth: 1,
      borderColor: GLASS.border,
      backgroundColor: FILLS[1],
    },
    toolOn: {
      backgroundColor: "rgba(168,85,247,0.16)",
      borderColor: "rgba(168,85,247,0.38)",
    },
    identityToggle: {
      minHeight: 32,
      minWidth: 0,
      maxWidth: "100%",
      paddingHorizontal: 9,
      borderRadius: 999,
      flexDirection: "row",
      alignItems: "center",
      gap: 5,
      borderWidth: 1,
      borderColor: "rgba(34,211,238,0.28)",
      backgroundColor: "rgba(34,211,238,0.08)",
    },
    identityToggleReal: {
      borderColor: "rgba(168,85,247,0.32)",
      backgroundColor: "rgba(168,85,247,0.09)",
    },
    identityToggleText: { color: COLORS.text, fontSize: 10, fontWeight: "700", flexShrink: 1 },
    guard: { marginTop: 8, fontSize: 12, fontWeight: "600", color: COLORS.danger },
    count: {
      marginLeft: 4,
      minWidth: 28,
      color: COLORS.muted,
      fontSize: 11,
      fontWeight: "700",
    },
    countOver: { color: COLORS.danger },
    postHit: { flexGrow: 0, flexShrink: 0, borderRadius: 16, overflow: "hidden" },
    postBtn: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      height: 42,
      paddingHorizontal: 16,
      borderRadius: 16,
    },
    postText: { color: COLORS.contrast, fontSize: 14, fontWeight: "900", flexShrink: 1 },
    lifetimeTip: {
      marginBottom: 10,
      color: COLORS.muted,
      fontSize: 12,
      lineHeight: 16,
    },
    foot: {
      marginTop: 10,
      color: COLORS.muted,
      fontSize: 11,
      lineHeight: 16,
    },
    footLink: { color: COLORS.purple, fontWeight: "700" },

    /* PHOTO MODE — two named kinds of post, so the author picks a noun rather
       than flipping a switch. Ordinary is first and pre-selected, and the chips
       sit inside the attachment block beside the note that describes them. */
    /* Wrapping, because the chips share the row with the thumbnail and the
       remove button and the copy has to survive a large system font. */
    photoModeOptions: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 6 },
    photoModeChip: {
      paddingHorizontal: 14,
      paddingVertical: 8,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: COLORS.border,
      backgroundColor: "transparent",
    },
    photoModeChipOn: { borderColor: COLORS.purple, backgroundColor: `${COLORS.purple}22` },
    photoModeChipLabel: { color: COLORS.muted, fontSize: 13, fontWeight: "700" },
    photoModeChipLabelOn: { color: COLORS.purple },
  });
