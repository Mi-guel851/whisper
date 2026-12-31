import { borderlessPopupStyle } from "@/lib/popupChrome";
import { cancelAnimation } from "react-native-reanimated";
import { MotionPresence } from "@/components/SpringModal";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { ZoomablePhoto } from "./ZoomablePhoto";
import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { Image as ExpoImage } from "expo-image";
import { TimelineImage } from "@/components/TimelineImage";
import { photoBlurhashFor } from "@/lib/blurhashStore";
import { PhotoContextMenu } from "./PhotoContextMenu";
import { LoadingImage } from "@/components/LoadingImage";
import React from "react";
import { StatusBar, StyleSheet, Text, View, type GestureResponderEvent } from "react-native";
import { MOTION } from "@/lib/motion";
import { useReducedMotion } from "@/lib/reducedMotion";
import { isUsableRect, type MorphRect } from "@/lib/sharedMorph";
import { SpringPressable as Pressable } from "@/components/SpringPressable";
import { SpringModal as Modal } from "@/components/SpringModal";
import Animated, {
  Easing,
  interpolate,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSequence,
  withSpring,
  withTiming,
} from "react-native-reanimated";

import { COLORS, FILLS, GLASS, RADIUS, useStyles } from "@/lib/theme";
import type { FeedImageState } from "@/lib/feedState";
import { Spinner } from "@/components/Spinner";
import { useProtectedImage } from "@/lib/useProtectedImage";
import { useIsOnline } from "@/lib/net";
import {
  DOUBLE_TAP_WINDOW_MS,
  LIKE_BURST_MS,
  burstPlacement,
  classifyTap,
  type TapRecord,
} from "@/lib/doubleTapCore";

/**
 * THE PHOTO MORPH (Phase B) — feed row ⇄ fullscreen viewer.
 *
 * The viewer is a native Modal, so the root morph overlay cannot paint
 * over it; the clone lives inside the modal instead. It springs the
 * tapped row's rect to the full window (the viewer's own frame, image
 * `contain` on black) while the real viewer crossfades in beneath it,
 * and reverses on close — inheriting the drag-dismiss velocity when the
 * close came from a throw. No rect (measure failed, recycled row) or
 * reduced motion renders the children plainly: today's fade, unchanged.
 * The clone is pointerEvents="none" and the close path has a hard timer
 * in the parent, so a spring that never reports cannot trap the viewer.
 */
function PhotoMorphLayer({
  rect,
  uri,
  preview,
  closing,
  closeVelocityY,
  onClosed,
  children,
}: {
  rect: MorphRect | null;
  uri: string;
  preview?: string | null;
  closing: boolean;
  closeVelocityY: number;
  onClosed: () => void;
  children: React.ReactNode;
}) {
  /* The layer measures its own container (the modal window) rather than
     reading Dimensions: the target is exactly the frame the viewer
     occupies, rotation included. */
  const [window, setWindow] = React.useState({ width: 0, height: 0 });
  const reduced = useReducedMotion();
  const progress = useSharedValue(0);
  const active = Boolean(rect) && !reduced && window.width > 0 && isUsableRect(rect, window);
  const closedRef = React.useRef(onClosed);
  closedRef.current = onClosed;
  const notifyClosed = React.useCallback(() => closedRef.current(), []);

  React.useEffect(() => {
    if (!active) {
      if (closing) closedRef.current();
      return;
    }
    if (closing) {
      /* Velocity inheritance: the throw that dismissed the viewer seeds
         the shrink, normalised from dp/s into progress/s. */
      const travel = Math.max(1, window.height - (rect?.height ?? 0));
      progress.value = withSpring(0, {
        ...MOTION.spatial.default,
        velocity: -Math.max(-4, Math.min(4, closeVelocityY / travel)),
      }, (finished) => {
        "worklet";
        if (finished) runOnJS(notifyClosed)();
      });
    } else {
      progress.value = withSpring(1, MOTION.spatial.default);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, closing]);

  React.useEffect(() => () => cancelAnimation(progress), [progress]);

  const contentStyle = useAnimatedStyle(() => ({
    opacity: active ? interpolate(progress.value, [0, 0.55], [0, 1], "clamp") : 1,
  }));
  const rectX = rect?.x ?? 0;
  const rectY = rect?.y ?? 0;
  const rectWidth = rect?.width ?? 0;
  const rectHeight = rect?.height ?? 0;
  const cloneStyle = useAnimatedStyle(() => ({
    left: interpolate(progress.value, [0, 1], [rectX, 0]),
    top: interpolate(progress.value, [0, 1], [rectY, 0]),
    width: interpolate(progress.value, [0, 1], [rectWidth, window.width]),
    height: interpolate(progress.value, [0, 1], [rectHeight, window.height]),
    borderRadius: interpolate(progress.value, [0, 1], [RADIUS.lg, 0]),
    opacity: interpolate(progress.value, [0.82, 1], [1, 0], "clamp"),
  }));

  return (
    <View
      style={StyleSheet.absoluteFill}
      onLayout={(event) => {
        const { width, height } = event.nativeEvent.layout;
        setWindow((current) => (current.width === width && current.height === height ? current : { width, height }));
      }}
    >
      <Animated.View style={[StyleSheet.absoluteFill, contentStyle]}>{children}</Animated.View>
      {active ? (
        <Animated.View pointerEvents="none" style={[morphStyles.clone, cloneStyle]}>
          <TimelineImage uri={uri} preview={preview} style={morphStyles.cloneImage} contentFit="cover" cachePolicy="memory-disk" />
        </Animated.View>
      ) : null}
    </View>
  );
}

const morphStyles = StyleSheet.create({
  clone: { position: "absolute", overflow: "hidden", backgroundColor: "#000" },
  cloneImage: { width: "100%", height: "100%" },
});

/**
 * A photo whisper.
 *
 * The feed never ships the photo's bytes — only a ~24px blurred JPEG that rides
 * along in the row as a data URI (`image_preview`). That preview is what this
 * renders behind a frosted plate, so the "locked" state is genuinely the
 * picture and not a decorative stand-in, while being far too small to make out.
 *
 * Opening it spends the viewer's single look. The state machine is the web
 * client's:
 *
 *   locked       one tap from being spent
 *   loading      the claim is in flight
 *   spent        this viewer has had their look; it will not come back
 *   unavailable  expired, removed, or the server refused
 *
 * The author always sees their own photo and never sees a locked plate — they
 * cannot "spend" their own picture, and asking them to would be nonsense.
 *
 * ORDINARY PHOTOS
 *
 * A post can also carry an ordinary photo: no look to spend, no lock, visible to
 * everyone who can see the post. That is the default the composer offers, and it
 * is a different thing on purpose — a view-once whisper is a promise, so it must
 * stay the deliberate choice. When `ordinaryUri` is present this renders the
 * picture plainly and never touches the view-once state machine.
 */
export function PhotoWhisper({
  postId,
  timelineUri,
  timelineUris,
  preview,
  state,
  isAuthor,
  onOpen,
  openUri,
  ordinaryUri,
  ordinaryUris,
  onDoubleTapLike,
}: {
  postId: string;
  timelineUri?: string | null;
  /** Sized timeline variant per gallery index, parallel to ordinaryUris. */
  timelineUris?: string[];
  preview: string | null;
  state: FeedImageState;
  isAuthor: boolean;
  onOpen?: () => void;
  /**
   * Double-tap-to-like, X's shortcut. Its presence is what turns the window on:
   * with it, a single tap waits `DOUBLE_TAP_WINDOW_MS` so a second tap can still
   * mean "like"; without it, the tap is instant, exactly as before. That matters
   * most on a view-once plate — a single tap SPENDS the look, so the delay is
   * what keeps a quick double tap from paying for a picture the person did not
   * mean to open.
   */
  onDoubleTapLike?: () => void;
  /** The claimed photo, once the route has answered. */
  openUri?: string | null;
  /**
   * An ordinary photo's address, when the post has one. Its presence means the
   * photo is not view-once at all, so none of the lock/spend semantics below
   * apply.
   */
  ordinaryUri?: string | null;
  /** Additional normal photos on a verified-user multi-photo post. */
  ordinaryUris?: string[];
}) {
  const styles = useStyles(makeStyles);
  const [gallery, setGallery] = React.useState({ postId, index: 0, open: false });
  const currentPost = React.useRef(postId);
  const postChanged = currentPost.current !== postId; currentPost.current = postId;
  const photoEpoch=React.useRef(0);if(postChanged)photoEpoch.current++;
  const photoOwnerKey=`${postId}:${photoEpoch.current}`;
  const ordinaryIndex = gallery.postId === postId ? gallery.index : 0;
  const viewerOpen = gallery.postId === postId && gallery.open;
  const setOrdinaryIndex = (change: number | ((value: number) => number)) => {
    if (currentPost.current !== postId) return;
    setGallery(previous => ({ postId, open: previous.postId === postId && previous.open,
      index: typeof change === "function" ? change(previous.postId === postId ? previous.index : 0) : change }));
  };
  const setViewerOpen = (open: boolean) => {
    if (currentPost.current !== postId) return;
    setGallery(previous => ({ postId, open, index: previous.postId === postId ? previous.index : 0 }));
  };
  /* Photo morph (Phase B): the row rect captured on press-in, the closing
     phase that shrinks the clone back into it, and the throw velocity a
     drag-dismiss hands over. Owner-keyed like the gallery state, so a
     recycled row never inherits another post's rect. */
  const wrapRef = React.useRef<View>(null);
  const capturedRect = React.useRef<{ owner: string; rect: MorphRect } | null>(null);
  const [morph, setMorph] = React.useState<{ owner: string; rect: MorphRect | null; closing: boolean; velocityY: number } | null>(null);
  const morphState = morph?.owner === photoOwnerKey ? morph : null;
  const captureMorphRect = () => {
    const owner = photoOwnerKey;
    wrapRef.current?.measureInWindow((x, y, width, height) => {
      if (width > 0 && height > 0) capturedRect.current = { owner, rect: { x, y, width, height } };
    });
  };
  const openViewerWithMorph = () => {
    const rect = capturedRect.current?.owner === photoOwnerKey ? capturedRect.current.rect : null;
    setMorph({ owner: photoOwnerKey, rect, closing: false, velocityY: 0 });
    setViewerOpen(true);
  };
  const closeViewerWithMorph = (velocityY = 0) => {
    if (!morphState?.rect) {
      setMorph(null);
      setViewerOpen(false);
      return;
    }
    setMorph({ ...morphState, closing: true, velocityY });
    /* Hard expiry: the reverse spring reports through onClosed, but a
       viewer that cannot close is worse than a morph that cuts short. */
    setTimeout(() => {
      setMorph(current => (current?.owner === photoOwnerKey && current.closing ? null : current));
      setViewerOpen(false);
    }, 650);
  };
  const finishMorphClose = () => {
    setMorph(null);
    setViewerOpen(false);
  };
  const online = useIsOnline();
  const [contextOwner,setContextOwner] = React.useState<string|null>(null);
  const suppressTapUntil=React.useRef(0);
  const [retry, setRetry] = React.useState(0);
  const wasOnline = React.useRef(online);
  const [failedPhoto, setFailedPhoto] = React.useState<string | null>(null);
  const holdingPreview = React.useRef(false);
  const ordinaryGallery = ordinaryUris?.length ? ordinaryUris : ordinaryUri ? [ordinaryUri] : [];
  const selectedOrdinaryUri = ordinaryGallery[Math.min(ordinaryIndex, Math.max(0, ordinaryGallery.length - 1))];
  const isOrdinary = Boolean(ordinaryUri);

  /* The photo's blurhash, if this device has one for it (it uploads its own
     photos, and caches hashes by Cloudinary public id). Read once per URI rather
     than per render: the KV lookup is cheap but it is not free, and this
     component re-renders on every like. */
  const photoBlurhash = React.useMemo(
    () => (ordinaryUri ? photoBlurhashFor(ordinaryUri) : null),
    [ordinaryUri]
  );
  const overlay = useSharedValue(state === "locked" && !isOrdinary ? 1 : 0);

  React.useEffect(() => {
    overlay.value = withTiming(state === "locked" && !isOrdinary ? 1 : 0, {
      duration: 260,
      easing: Easing.out(Easing.cubic),
    });
  
return () => { cancelAnimation(overlay); };
}, [isOrdinary, state, overlay]);

  const overlayStyle = useAnimatedStyle(() => ({ opacity: overlay.value }));

  /* ---------------------------------------------------------------- *
   *  DOUBLE TAP TO LIKE
   *
   *  The gesture the whole file above is careful not to confuse with the
   *  single tap: on a locked plate one tap SPENDS the viewer's look, so a
   *  double tap that liked and also spent would be a bug with a price on it.
   *  The decision itself is pure (`lib/doubleTapCore`); this holds the state,
   *  the pending single tap, and the heart.
   * ---------------------------------------------------------------- */
  const tapRef = React.useRef<TapRecord>(null);
  const pendingOpenRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const burstIdRef = React.useRef(0);
  const [burst, setBurst] = React.useState<{ id: number; postId: string; x: number; y: number } | null>(null);
  const burstProgress = useSharedValue(0);
  const burstTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  if (postChanged) { tapRef.current = null; holdingPreview.current = false; }

  const cancelPendingOpen = React.useCallback(() => {
    if (pendingOpenRef.current) clearTimeout(pendingOpenRef.current);
    pendingOpenRef.current = null;
  }, []);

  React.useEffect(() => () => { cancelPendingOpen(); if (burstTimer.current) clearTimeout(burstTimer.current); }, [cancelPendingOpen]);

  const burstStyle = useAnimatedStyle(() => ({
    opacity: burstProgress.value === 0 ? 0 : 1 - Math.max(0, burstProgress.value - 0.65) / 0.35,
    transform: [{ scale: 0.55 + burstProgress.value * 0.65 }],
  }));

  const showBurst = (x: number, y: number) => {
    const id = ++burstIdRef.current;
    burstProgress.value = 0;
    setBurst({ id, postId, x, y });
    burstProgress.value = withSequence(
      withTiming(1, { duration: LIKE_BURST_MS * 0.5, easing: Easing.out(Easing.back(2.2)) }),
      withDelay(LIKE_BURST_MS * 0.35, withTiming(0, { duration: 1, easing: Easing.linear }))
    );
    /* The heart unmounts after its life, so a card scrolled away and back is not
       still holding a finished animation. */
    if (burstTimer.current) clearTimeout(burstTimer.current);
    burstTimer.current = setTimeout(() => setBurst((current) => (current?.id === id ? null : current)), LIKE_BURST_MS);
  };

  /**
   * One tap. Either half of a double tap decides here, and `open` is whatever
   * that surface's single tap means — the gallery for an ordinary photo, the
   * claim for a view-once plate.
   */
  const handleTap = (event: GestureResponderEvent, open?: () => void) => {
    if (currentPost.current !== postId) return;
    const { locationX, locationY } = event.nativeEvent;

    if (!onDoubleTapLike) {
      open?.();
      return;
    }

    const verdict = classifyTap(tapRef.current, { at: Date.now(), x: locationX, y: locationY });
    tapRef.current = verdict.record;

    if (verdict.double) {
      cancelPendingOpen();
      onDoubleTapLike();
      showBurst(locationX, locationY);
      return;
    }

    /* Half a gesture so far. Wait out the window before doing the single-tap
       action — a like that arrives after the viewer opened would be a like the
       person never sees. */
    if (!open) return;
    cancelPendingOpen();
    pendingOpenRef.current = setTimeout(() => {
      pendingOpenRef.current = null;
      open();
    }, DOUBLE_TAP_WINDOW_MS);
  };

  /** The heart, drawn where the second tap landed and deaf to further taps. */
  const likeBurst = burst?.postId === postId ? (
    <Animated.View
      pointerEvents="none"
      style={[
        styles.burst,
        burstPlacement(burst.x, burst.y),
        burstStyle,
      ]}
    >
      <Ionicons name="heart" size={84} color="#fff" />
    </Animated.View>
  ) : null;

  const authorCanOpen = isAuthor && state !== "loading";
  const showPhoto = !isOrdinary && state === "spent" && Boolean(openUri);
  const protection = useProtectedImage(!isOrdinary && (state === "loading" || showPhoto));
  React.useEffect(() => {
    if (isAuthor && !isOrdinary && state === "spent" && openUri) setGallery(previous => ({ postId, index: previous.postId === postId ? previous.index : 0, open: true }));
  }, [isAuthor, isOrdinary, state, openUri, postId]);

  React.useEffect(() => {
    tapRef.current = null; holdingPreview.current = false;
    return cancelPendingOpen;
  }, [postId, cancelPendingOpen]);
  React.useEffect(() => {
    if (online && !wasOnline.current && failedPhoto && ordinaryGallery.includes(failedPhoto)) setRetry(value => value + 1);
    wasOnline.current = online;
  }, [online, failedPhoto, ordinaryGallery]);

  /* Ordinary photos never spend a view-once claim. They open their own
     fullscreen gallery, including every photo in a verified multi-photo post. */
  if (isOrdinary) {
    const showPrevious = () => setOrdinaryIndex((index) => (index + ordinaryGallery.length - 1) % ordinaryGallery.length);
    const showNext = () => setOrdinaryIndex((index) => (index + 1) % ordinaryGallery.length);
    const image = selectedOrdinaryUri ?? ordinaryUri!;
    /* The sized timeline variant for THIS index, supplied by the caller.
       Appending "&variant=feed" to the full-size address (the old code)
       corrupted local/data URIs on a sending post and assumed every
       ordinary address was a proxy URL with a query string. */
    const thumbnail = timelineUris?.[ordinaryIndex] ?? (ordinaryIndex === 0 ? timelineUri ?? image : image);
    return <MotionPresence>{(
      <>
        <View ref={wrapRef} collapsable={false} style={styles.wrap} accessibilityRole="image" accessibilityLabel="Photo">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={ordinaryGallery.length > 1 ? `Open photo ${ordinaryIndex + 1} of ${ordinaryGallery.length}` : "Open photo"}
            accessibilityHint={onDoubleTapLike ? "Tap twice quickly to like this whisper" : undefined}
            delayLongPress={280}
            onLongPress={() => { if (currentPost.current !== postId) return; cancelPendingOpen(); tapRef.current = null; suppressTapUntil.current=Date.now()+500; setContextOwner(photoOwnerKey); }}
            onPressIn={() => { captureMorphRect(); if (online && !viewerOpen && /^https?:/.test(image)) void ExpoImage.prefetch(image, { cachePolicy: "memory-disk" }).catch(() => {}); }}
            onPress={(event) => { if (Date.now()>=suppressTapUntil.current) handleTap(event, openViewerWithMorph); }}
            style={StyleSheet.absoluteFill}
          >
            <TimelineImage key={`retry-${retry}`} uri={thumbnail} preview={ordinaryIndex === 0 ? preview : null} blurhash={ordinaryIndex === 0 ? photoBlurhash : null} style={styles.preview}
              onError={() => { if (currentPost.current === postId) setFailedPhoto(image); }}
              onLoad={failedPhoto === image ? () => { if (currentPost.current === postId) setFailedPhoto(null); } : undefined} />
            {!online && failedPhoto === image ? <View pointerEvents="none" style={[StyleSheet.absoluteFill, { alignItems: "center", justifyContent: "center", padding: 20 }]}><Text style={{ color: COLORS.muted, textAlign: "center" }}>Connect to load this photo</Text></View> : null}
            {likeBurst}
          </Pressable>
          {ordinaryGallery.length > 1 ? (
            <>
              <Pressable onPress={showPrevious} style={[styles.galleryArrow, styles.galleryArrowLeft]} accessibilityRole="button" accessibilityLabel="Previous photo">
                <Ionicons name="chevron-back" size={20} color="#fff" />
              </Pressable>
              <Pressable onPress={showNext} style={[styles.galleryArrow, styles.galleryArrowRight]} accessibilityRole="button" accessibilityLabel="Next photo">
                <Ionicons name="chevron-forward" size={20} color="#fff" />
              </Pressable>
              <View pointerEvents="none" style={styles.galleryCount}>
                <Text style={styles.galleryCountText}>{ordinaryIndex + 1} / {ordinaryGallery.length}</Text>
              </View>
            </>
          ) : null}
        </View>
        {contextOwner===photoOwnerKey ? <PhotoContextMenu visible postId={postId} index={ordinaryIndex} uri={image} previewUri={thumbnail} onClose={()=>setContextOwner(null)} /> : null}
        <MotionPresence>{viewerOpen ? <Modal visible transparent animationType="fade" motion={morphState?.rect ? "none" : undefined} onRequestClose={() => closeViewerWithMorph()} statusBarTranslucent>
          <GestureHandlerRootView style={styles.viewer}>
            <StatusBar hidden />
            <PhotoMorphLayer rect={morphState?.rect ?? null} uri={image} preview={thumbnail} closing={Boolean(morphState?.closing)} closeVelocityY={morphState?.velocityY ?? 0} onClosed={finishMorphClose}>
            <ZoomablePhoto key={image} onClose={(velocityY) => closeViewerWithMorph(velocityY ?? 0)}>
              <TimelineImage uri={image} preview={thumbnail} style={styles.viewerImage} contentFit="contain" cachePolicy="memory-disk" />
            </ZoomablePhoto>
            </PhotoMorphLayer>
            {ordinaryGallery.length > 1 ? (
              <>
                <Pressable onPress={showPrevious} style={borderlessPopupStyle([styles.viewerArrow, styles.viewerArrowLeft])} accessibilityRole="button" accessibilityLabel="Previous photo">
                  <Ionicons name="chevron-back" size={24} color="#fff" />
                </Pressable>
                <Pressable onPress={showNext} style={borderlessPopupStyle([styles.viewerArrow, styles.viewerArrowRight])} accessibilityRole="button" accessibilityLabel="Next photo">
                  <Ionicons name="chevron-forward" size={24} color="#fff" />
                </Pressable>
                <Text style={styles.viewerCount}>{ordinaryIndex + 1} / {ordinaryGallery.length}</Text>
              </>
            ) : null}
            <Pressable onPress={() => closeViewerWithMorph()} style={borderlessPopupStyle(styles.viewerClose)} accessibilityRole="button" accessibilityLabel="Close photo">
              <Ionicons name="close" size={24} color="#fff" />
            </Pressable>
          </GestureHandlerRootView>
        </Modal> : null}</MotionPresence>
      </>
    )}</MotionPresence>;
  }

  return (
    <>
    <Pressable
      ref={wrapRef}
      onPressIn={captureMorphRect}
      /* A locked plate's tap spends a look, so it goes through the same window:
         two quick taps like the whisper WITHOUT paying for the picture. */
      onPress={
        (state === "locked" || authorCanOpen) && onOpen
          ? (event) => handleTap(event, isAuthor && openUri ? openViewerWithMorph : onOpen)
          : undefined
      }
      disabled={(!authorCanOpen && state !== "locked") || !onOpen}
      style={styles.wrap}
      accessibilityHint={onDoubleTapLike ? "Tap twice quickly to like this whisper" : undefined}
      accessibilityRole={(state === "locked" || authorCanOpen) && onOpen ? "button" : "image"}
      accessibilityLabel={
        state === "locked"
          ? isAuthor
            ? "Your photo whisper"
            : onOpen
              ? "Photo whisper — tap to view once"
              : "Photo whisper"
          : state === "spent"
            ? "Viewed photo whisper"
            : "Photo unavailable"
      }
    >
      {preview ? (
        <TimelineImage uri={preview} style={styles.preview} contentFit="cover" blurRadius={4} cachePolicy="memory" />
      ) : null}

      {showPhoto && protection.ready && (
        <LoadingImage uri={openUri!} style={[styles.preview, StyleSheet.absoluteFill]} contentFit="contain" cachePolicy="memory" />
      )}

      <Animated.View style={[styles.overlay, overlayStyle]} pointerEvents="none">
        <View style={styles.lockBadge}>
          <Ionicons name="lock-closed" size={18} color={COLORS.text} />
        </View>
        <Text style={styles.hint}>{isAuthor ? "Your photo whisper" : "Tap to view once"}</Text>
      </Animated.View>

      {state === "loading" && (
        <View style={styles.statusOverlay}>
          <Spinner color={COLORS.cyan} />
        </View>
      )}

      {state === "spent" && (!openUri || !protection.ready) && (
        <View style={styles.spentBadge}>
          <Ionicons name="eye-off-outline" size={13} color={COLORS.muted} />
          <Text style={styles.spentText}>{openUri && protection.error ? "Cannot protect photo" : openUri ? "Securing photo…" : "Viewed"}</Text>
        </View>
      )}

      {state === "unavailable" && (
        <View style={styles.statusOverlay}>
          <Text style={styles.unavailable}>This photo is no longer available.</Text>
        </View>
      )}

      {likeBurst}
    </Pressable>
      <MotionPresence>{isAuthor && viewerOpen && openUri && protection.ready ? <Modal visible transparent animationType="fade" motion={morphState?.rect ? "none" : undefined} onRequestClose={() => closeViewerWithMorph()} statusBarTranslucent>
        <GestureHandlerRootView style={styles.viewer}>
          <PhotoMorphLayer rect={morphState?.rect ?? null} uri={openUri} closing={Boolean(morphState?.closing)} closeVelocityY={morphState?.velocityY ?? 0} onClosed={finishMorphClose}>
          <ZoomablePhoto onClose={(velocityY) => closeViewerWithMorph(velocityY ?? 0)}>
            <TimelineImage uri={openUri} style={styles.viewerImage} contentFit="contain" cachePolicy="memory" />
          </ZoomablePhoto>
          </PhotoMorphLayer>
          <Pressable onPress={() => closeViewerWithMorph()} style={borderlessPopupStyle(styles.viewerClose)} accessibilityLabel="Close photo" accessibilityRole="button">
            <Ionicons name="close" size={24} color="#fff" />
          </Pressable>
        </GestureHandlerRootView>
      </Modal> : null}</MotionPresence>
    </>
  );
}

const makeStyles = () => StyleSheet.create({
  /* The heart, in the pressed view's own coordinates. Absolute with no zIndex
     games: it is a child of the pressed view and deaf to touches, so the next
     tap lands where it would have landed anyway. */
  burst: {
    position: "absolute",
    width: 84,
    height: 84,
    alignItems: "center",
    justifyContent: "center",
  },
  wrap: {
    marginTop: 10,
    borderRadius: RADIUS.lg,
    overflow: "hidden",
    height: 200,
    backgroundColor: GLASS.card.bg,
    borderWidth: 1,
    borderColor: GLASS.border,
  },
  preview: { width: "100%", height: "100%" },
  galleryArrow: {
    position: "absolute",
    top: "43%",
    zIndex: 2,
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(0,0,0,0.55)",
  },
  galleryArrowLeft: { left: 10 },
  galleryArrowRight: { right: 10 },
  galleryCount: {
    position: "absolute",
    right: 10,
    bottom: 10,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: RADIUS.pill,
    backgroundColor: "rgba(0,0,0,0.62)",
  },
  galleryCountText: { color: "#fff", fontSize: 11, fontWeight: "700" },
  viewer: { flex: 1, backgroundColor: "#000", alignItems: "center", justifyContent: "center" },
  viewerImage: { width: "100%", height: "100%" },
  viewerArrow: {
    position: "absolute",
    top: "48%",
    zIndex: 2,
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(0,0,0,0.55)",
  },
  viewerArrowLeft: { left: 14 },
  viewerArrowRight: { right: 14 },
  viewerCount: { position: "absolute", bottom: 34, color: "#fff", fontSize: 13, fontWeight: "700" },
  viewerClose: { position: "absolute", top: 52, right: 16, zIndex: 3, width: 42, height: 42, borderRadius: 21, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(30,30,30,0.72)" },

  placeholder: { backgroundColor: FILLS[2] },
  overlay: {
    ...StyleSheet.absoluteFill,
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    backgroundColor: "rgba(10,8,20,0.55)",
  },
  lockBadge: {
    width: 46,
    height: 46,
    borderRadius: 23,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(10,8,20,0.72)",
    borderWidth: 1,
    borderColor: GLASS.borderStrong,
  },
  hint: { color: "#FFFFFF", fontSize: 12.5, fontWeight: "700" },
  statusOverlay: {
    ...StyleSheet.absoluteFill,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(10,8,20,0.72)",
  },
  spentBadge: {
    position: "absolute",
    left: 10,
    bottom: 10,
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: RADIUS.pill,
    backgroundColor: "rgba(10,8,20,0.78)",
  },
  spentText: { color: COLORS.muted, fontSize: 11, fontWeight: "700" },
  unavailable: { color: COLORS.muted, fontSize: 13, fontWeight: "600" },
});

