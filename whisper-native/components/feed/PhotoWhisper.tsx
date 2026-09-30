import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { Image } from "expo-image";
import React from "react";
import { Modal, Pressable, StatusBar, StyleSheet, Text, View } from "react-native";
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";

import { COLORS, FILLS, GLASS, RADIUS, useStyles } from "@/lib/theme";
import type { FeedImageState } from "@/lib/feedState";
import { Spinner } from "@/components/Spinner";
import { useProtectedImage } from "@/lib/useProtectedImage";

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
  preview,
  state,
  isAuthor,
  onOpen,
  openUri,
  ordinaryUri,
  ordinaryUris,
}: {
  preview: string | null;
  state: FeedImageState;
  isAuthor: boolean;
  onOpen?: () => void;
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
  const [ordinaryIndex, setOrdinaryIndex] = React.useState(0);
  const [viewerOpen, setViewerOpen] = React.useState(false);
  const ordinaryGallery = ordinaryUris?.length ? ordinaryUris : ordinaryUri ? [ordinaryUri] : [];
  const selectedOrdinaryUri = ordinaryGallery[Math.min(ordinaryIndex, Math.max(0, ordinaryGallery.length - 1))];
  const isOrdinary = Boolean(ordinaryUri);
  const overlay = useSharedValue(state === "locked" && !isOrdinary ? 1 : 0);

  React.useEffect(() => {
    overlay.value = withTiming(state === "locked" && !isOrdinary ? 1 : 0, {
      duration: 260,
      easing: Easing.out(Easing.cubic),
    });
  }, [isOrdinary, state, overlay]);

  const overlayStyle = useAnimatedStyle(() => ({ opacity: overlay.value }));

  const showPhoto = !isOrdinary && state === "spent" && Boolean(openUri);
  const protection = useProtectedImage(!isOrdinary && (state === "loading" || showPhoto));

  React.useEffect(() => {
    setOrdinaryIndex(0);
    setViewerOpen(false);
  }, [ordinaryUri, ordinaryGallery.length]);

  /* Ordinary photos never spend a view-once claim. They open their own
     fullscreen gallery, including every photo in a verified multi-photo post. */
  if (isOrdinary) {
    const showPrevious = () => setOrdinaryIndex((index) => (index + ordinaryGallery.length - 1) % ordinaryGallery.length);
    const showNext = () => setOrdinaryIndex((index) => (index + 1) % ordinaryGallery.length);
    const image = selectedOrdinaryUri ?? ordinaryUri!;
    return (
      <>
        <View style={styles.wrap} accessibilityRole="image" accessibilityLabel="Photo">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={ordinaryGallery.length > 1 ? `Open photo ${ordinaryIndex + 1} of ${ordinaryGallery.length}` : "Open photo"}
            onPress={() => setViewerOpen(true)}
            style={StyleSheet.absoluteFill}
          >
            <Image source={{ uri: image }} style={styles.preview} contentFit="cover" />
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
        <Modal visible={viewerOpen} transparent animationType="fade" onRequestClose={() => setViewerOpen(false)} statusBarTranslucent>
          <View style={styles.viewer}>
            <StatusBar hidden />
            <Image source={{ uri: image }} style={styles.viewerImage} contentFit="contain" cachePolicy="memory" />
            {ordinaryGallery.length > 1 ? (
              <>
                <Pressable onPress={showPrevious} style={[styles.viewerArrow, styles.viewerArrowLeft]} accessibilityRole="button" accessibilityLabel="Previous photo">
                  <Ionicons name="chevron-back" size={24} color="#fff" />
                </Pressable>
                <Pressable onPress={showNext} style={[styles.viewerArrow, styles.viewerArrowRight]} accessibilityRole="button" accessibilityLabel="Next photo">
                  <Ionicons name="chevron-forward" size={24} color="#fff" />
                </Pressable>
                <Text style={styles.viewerCount}>{ordinaryIndex + 1} / {ordinaryGallery.length}</Text>
              </>
            ) : null}
            <Pressable onPress={() => setViewerOpen(false)} style={styles.viewerClose} accessibilityRole="button" accessibilityLabel="Close photo">
              <Ionicons name="close" size={24} color="#fff" />
            </Pressable>
          </View>
        </Modal>
      </>
    );
  }

  return (
    <Pressable
      onPress={state === "locked" ? onOpen : undefined}
      disabled={state !== "locked" || !onOpen}
      style={styles.wrap}
      accessibilityRole={state === "locked" && onOpen ? "button" : "image"}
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
        <Image source={{ uri: preview }} style={styles.preview} contentFit="cover" blurRadius={4} />
      ) : null}

      {showPhoto && protection.ready && (
        <Image source={{ uri: openUri! }} style={[styles.preview, StyleSheet.absoluteFill]} contentFit="contain" />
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
    </Pressable>
  );
}

const makeStyles = () => StyleSheet.create({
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
    ...StyleSheet.absoluteFillObject,
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    backgroundColor: GLASS.tint === "dark" ? "rgba(10,8,20,0.55)" : "rgba(255,255,255,0.62)",
  },
  lockBadge: {
    width: 46,
    height: 46,
    borderRadius: 23,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: GLASS.tint === "dark" ? "rgba(10,8,20,0.72)" : "rgba(255,255,255,0.78)",
    borderWidth: 1,
    borderColor: GLASS.borderStrong,
  },
  hint: { color: GLASS.tint === "dark" ? "#FFFFFF" : COLORS.text, fontSize: 12.5, fontWeight: "700" },
  statusOverlay: {
    ...StyleSheet.absoluteFillObject,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: GLASS.tint === "dark" ? "rgba(10,8,20,0.72)" : "rgba(255,255,255,0.78)",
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
    backgroundColor: GLASS.tint === "dark" ? "rgba(10,8,20,0.78)" : "rgba(255,255,255,0.86)",
  },
  spentText: { color: COLORS.muted, fontSize: 11, fontWeight: "700" },
  unavailable: { color: COLORS.muted, fontSize: 13, fontWeight: "600" },
});
