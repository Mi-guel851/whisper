import { withWhisperImageName } from "@/lib/namedWhisperExport";
import { borderlessPopupStyle } from "@/lib/popupChrome";
import { AppState } from "react-native";
import { SPRINGS } from "@/lib/springs";
import { useReducedMotion } from "@/lib/reducedMotion";
import { cancelAnimation } from "react-native-reanimated";
import { MotionPresence } from "@/components/SpringModal";
import { cardShareCaption, userShareUrl } from "../../shared/sharePayload";
import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { Image } from "expo-image";
import * as FileSystem from "expo-file-system/legacy";
/* `Asset.create` replaces the deprecated `createAssetAsync` from
   expo-media-library 57: the old export throws at runtime, which made saving a
   shared message fail with a deprecation error. */
import { Asset, requestPermissionsAsync } from "expo-media-library";
import * as Sharing from "expo-sharing";
import * as Clipboard from "expo-clipboard";
import { ProfileShareStory } from "@/components/ProfileShareStory";
import { LinearGradient } from "expo-linear-gradient";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BackHandler, ScrollView, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";
import { SpringModal as Modal } from "@/components/SpringModal";
import { captureRef, releaseCapture } from "react-native-view-shot";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Animated, { Easing, runOnJS, useAnimatedStyle, useSharedValue, withSpring, withTiming } from "react-native-reanimated";

import { LoadingImage } from "@/components/LoadingImage";
import { SOCIAL_LABELS, SocialChip } from "@/components/SocialIcon";
import { POPUP_CLOSE_MS, POPUP_OPEN_MS } from "@/lib/popupAnim";
import { fetchProfile, whisperLink } from "@/lib/profile";
import { shareLayout } from "@/lib/shareLayout";
import { useSession } from "@/lib/session";
import { COLORS, GLASS, RADIUS, useStyles } from "@/lib/theme";
import { useToast } from "@/lib/toast";
import { Spinner } from "@/components/Spinner";

/**
 * Native counterpart of the web `ShareMessageCard`.
 *
 * It is shared by received whispers, Whisper Games, and the Daily Whisper
 * prompt. The two parts of the web card remain the same here: an accent-tinted
 * prompt band and a theme-aware message/photo half. The share/export frame is
 * also rendered off-screen so the native Save share card action captures the
 * same 9:16 story composition rather than a screenshot of the editor controls.
 */

/* THE CARD'S HEADER.
   The band across the top of every shared story is the invitation, and it is
   the one line share cards are recognised by — the NGL-style invitation,
   exactly this string, heavy and tight in the system font (no custom fonts
   ship with the app, so "big and minimal" is weight + size, not a typeface).
   A caller that passes its own `prompt` (the daily question, a game) still
   replaces it — that is the web's contract — but a bare share of a whisper
   now invites people to send one. */
const DEFAULT_PROMPT = "Send me anonymous messages!";
const DEFAULT_ACCENT = ["#38BDF8", "#6366F1", "#8B5CF6"] as const;
const STORY_WIDTH = 1080;
const STORY_HEIGHT = 1920;
const STORY_PREVIEW_WIDTH = 280;
const CANVAS_PAD_X = 108;

type Platform = "instagram" | "snapchat" | "whatsapp" | "x" | "tiktok";

/* Same official brand marks as the follow prompt (components/SocialIcon). */
const PLATFORMS: { id: Platform; label: string }[] = [
  { id: "instagram", label: SOCIAL_LABELS.instagram },
  { id: "snapchat", label: SOCIAL_LABELS.snapchat },
  { id: "whatsapp", label: SOCIAL_LABELS.whatsapp },
  { id: "x", label: SOCIAL_LABELS.x },
  { id: "tiktok", label: SOCIAL_LABELS.tiktok },
];

export type ShareMessageCardProps = {
  message: string;
  imageUrl?: string | null;
  onClose: () => void;
  /** The invitation across the colour band. */
  prompt?: string;
  /** Two or three colour stops. Games pass the tapped game's gradient. */
  accent?: readonly string[];
  /** The recipient's public Whisper link. If omitted, it is resolved from the signed-in profile. */
  shareUrl?: string;
  /** Overrides the share caption headline, matching the web card's shareText prop. */
  shareText?: string;
  template?: "message" | "profile";
  profileImageUrl?: string | null;
};

export default function ShareMessageCard({
  message,
  imageUrl,
  onClose,
  prompt = DEFAULT_PROMPT,
  accent = DEFAULT_ACCENT,
  shareUrl,
  shareText,
  template = "message",
  profileImageUrl,
}: ShareMessageCardProps) {
  const styles = useStyles(makeStyles);
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const { userId } = useSession();
  const { showToast } = useToast();
  const captureTarget = useRef<View>(null);
  const [resolvedUrl, setResolvedUrl] = useState(shareUrl ?? "");
  const [ownAvatar, setOwnAvatar] = useState<string | null>(null);
  const [profileResolved, setProfileResolved] = useState(Boolean(profileImageUrl) || !userId);
  const [profileReady, setProfileReady] = useState(false);
  const avatarUrl = profileImageUrl || ownAvatar;
  useEffect(() => { setProfileReady(!avatarUrl); }, [avatarUrl]);
  const [busy, setBusy] = useState<"card" | "photo" | "share" | null>(null);
  const [status, setStatus] = useState("");
  const [mountedImage, setMountedImage] = useState(!imageUrl);

  const colors = useMemo<[string, string, string]>(() => {
    const stops = accent.length > 0 ? [...accent] : [...DEFAULT_ACCENT];
    return [stops[0] ?? DEFAULT_ACCENT[0], stops[Math.floor(stops.length / 2)] ?? DEFAULT_ACCENT[1], stops[stops.length - 1] ?? DEFAULT_ACCENT[2]];
  }, [accent]);

  const dark = GLASS.tint === "dark";
  /* Keep the complete card and its native actions in the sheet on short phones.
     The web card solves this with a flex-sized preview; this height cap is the
     native equivalent, while the width cap preserves the comfortable desktop and
     tablet size. */
  const fixedControlsHeight = imageUrl ? 272 : 210;
  const { frameWidth, iconSize } = shareLayout(
    width,
    height - insets.top - insets.bottom - 42 - fixedControlsHeight
  );
  const frameHeight = Math.round((frameWidth * STORY_HEIGHT) / STORY_WIDTH);
  const shareHeadline = shareText || prompt;
  const destination = userShareUrl(shareUrl || resolvedUrl);
  const caption = destination ? cardShareCaption(shareHeadline, destination) : "";

  useEffect(() => {
    let alive = true;
    if (shareUrl) {
      setResolvedUrl(shareUrl);
    }
    if (!userId) return undefined;
    setProfileResolved(Boolean(profileImageUrl));

    void fetchProfile(userId).then((profile) => {
      if (!alive) return;
      setOwnAvatar(profile?.avatar_url ?? null);
      setProfileResolved(true);
      if (!shareUrl && profile?.username) setResolvedUrl(whisperLink(profile.username));
    }).catch(() => { if (alive) { setProfileResolved(true); if (!shareUrl) setResolvedUrl(""); } });
    return () => {
      alive = false;
    };
  }, [shareUrl, userId, profileImageUrl]);

  useEffect(() => {
    if (!imageUrl) {
      setMountedImage(true);
      return;
    }
    setMountedImage(false);
    let alive = true;
    void Image.prefetch(imageUrl).catch(() => false).finally(() => { if (alive) setMountedImage(true); });
    return () => { alive = false; };
  }, [imageUrl]);

  const cardFrame = useCallback(async () => {
    if (!destination) throw new Error("Your Whisper link is not ready. Set a username on your profile and try again.");
    if (template === "profile" && (!profileResolved || !profileReady)) throw new Error("Your profile photo is still preparing. Try again in a moment.");
    if (!captureTarget.current) throw new Error("The share card is not ready yet.");
    if (imageUrl) {
      await Image.prefetch(imageUrl);
    }
    /* Give expo-image one layout frame after prefetch, so the captured card never
       contains an empty photo rectangle. */
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    return captureRef(captureTarget, {
      format: "jpg",
      quality: 0.9,
      result: "tmpfile",
      fileName: `Whispers-${Date.now()}`,
      width: STORY_WIDTH,
      height: STORY_HEIGHT,
    });
  }, [imageUrl, destination, template, profileReady, profileResolved]);

  const saveToPhotos = useCallback(
    async (uri: string, successMessage: string) => {
      const permission = await requestPermissionsAsync(true);
      if (!permission.granted) {
        throw new Error("Photo access is off. Turn it on in your settings to save this image.");
      }
      await withWhisperImageName(uri, namedUri => Asset.create(namedUri));
      setStatus(successMessage);
      showToast(successMessage, { variant: "success" });
    },
    [showToast]
  );

  const handleDownloadCard = async () => {
    if (busy) return;
    if (!destination) { setStatus("Your Whisper link is not ready. Set a username on your profile and try again."); return; }
    setBusy("card");
    setStatus("");
    let uri: string | null = null;
    try {
      uri = await cardFrame();
      await saveToPhotos(uri, "Share card saved to your photos.");
    } catch (error) {
      const message = error instanceof Error ? error.message : "Couldn't save the share card.";
      setStatus(message);
      showToast(message, { variant: "error" });
    } finally {
      if (uri) releaseCapture(uri);
      if (aliveRef.current) setBusy(null);
    }
  };

  const handleDownloadPhoto = async () => {
    if (!imageUrl || busy) return;
    setBusy("photo");
    setStatus("");
    try {
      if (!FileSystem.cacheDirectory) throw new Error("Local photo storage is unavailable.");
      const target = `${FileSystem.cacheDirectory}whisper-photo-${Date.now()}.jpg`;
      const result = await FileSystem.downloadAsync(imageUrl, target);
      await saveToPhotos(result.uri, "Original photo saved to your photos.");
    } catch (error) {
      const message = error instanceof Error ? error.message : "Couldn't save the original photo.";
      setStatus(message);
      showToast(message, { variant: "error" });
    } finally {
      if (aliveRef.current) setBusy(null);
    }
  };

  const handlePlatformShare = async (platform: Platform) => {
    if (busy) return;
    if (!destination) { setStatus("Your Whisper link is not ready. Set a username on your profile and try again."); return; }
    setBusy("share");
    setStatus("");
    let uri: string | null = null;
    try {
      uri = await cardFrame();
      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(uri, {
          dialogTitle: `Share to ${SOCIAL_LABELS[platform]}`,
          mimeType: "image/jpeg",
          UTI: "public.jpeg",
          text: caption,
          targetApp: platform,
        } as Sharing.SharingOptions & { text: string; targetApp: Platform });
      } else {
        throw new Error("Image sharing is unavailable on this device. Save the card and share it with your Whisper link.");
      }
    } catch (error) {
      /* A dismissed native share sheet is not an error to the person using it. */
      if (error instanceof Error && !/cancel|dismiss/i.test(error.message)) {
        setStatus("Couldn't open the share sheet. Try saving the card instead.");
      }
    } finally {
      if (uri) releaseCapture(uri);
      if (aliveRef.current) setBusy(null);
    }
  };

  /* Mount-driven (parents render this conditionally), so the fade-out runs
     inside: every close path funnels through `requestClose`, which plays the
     shared spring exit and only then tells the parent to unmount. */
  const progress = useSharedValue(0);
  const reduced = useReducedMotion();
  const [closing, setClosing] = useState(false);
  const closingRef = useRef(false);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  /* Completion is idempotent and inert after unmount. Backgrounding while
     closing settles the presentation immediately; no animation timeout can
     fire later and remove a newly opened surface. */
  const aliveRef = useRef(true);
  const closeAnnounced = useRef(false);
  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);
  const announceClose = useCallback(() => {
    if (!aliveRef.current || closeAnnounced.current) return;
    closeAnnounced.current = true;
    onCloseRef.current();
  }, []);

  useEffect(() => {
    if (!aliveRef.current) return;
    progress.value = reduced ? withTiming(1, { duration: 120 }) : withSpring(1, SPRINGS.gentle);
  
return () => { cancelAnimation(progress); };
}, [progress]);

  const requestClose = useCallback(() => {
    if (closingRef.current) return;
    closingRef.current = true;
    setClosing(true);
    const done = (finished?: boolean) => { "worklet"; if (finished) runOnJS(announceClose)(); };
    progress.value = reduced ? withTiming(0, { duration: 120 }, done) : withSpring(0, SPRINGS.gentle, done);
  }, [announceClose, progress, reduced]);

  useEffect(() => { const listener = AppState.addEventListener("change", state => { if (state !== "active" && closingRef.current) announceClose(); }); return () => listener.remove(); }, [announceClose]);

  /* The card owns the screen while it is up; the hardware back button must
     dismiss it rather than popping the screen underneath. */
  useEffect(() => {
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      requestClose();
      return true;
    });
    return () => subscription.remove();
  }, [requestClose]);
  const popStyle = useAnimatedStyle(() => ({
    opacity: progress.value,
    transform: reduced ? [] : [{ translateY: (1 - progress.value) * 16 }],
  }));

  return <MotionPresence>{(
    <Modal motion="none" visible presentationStyle="fullScreen" animationType="none" onRequestClose={requestClose} statusBarTranslucent>
      <Animated.View pointerEvents={closing ? "none" : "auto"} accessibilityElementsHidden={closing} importantForAccessibility={closing ? "no-hide-descendants" : "auto"} style={borderlessPopupStyle([styles.modalRoot, popStyle, { paddingTop: Math.max(insets.top, 12), paddingBottom: Math.max(insets.bottom, 12) }])}>
        <View style={borderlessPopupStyle(styles.modalColumn)}>
          <View style={borderlessPopupStyle(styles.closeRow)}>
            <Pressable onPress={requestClose} hitSlop={12} style={borderlessPopupStyle(styles.closeButton)} accessibilityRole="button" accessibilityLabel="Close share message card">
              <Ionicons name="close" size={19} color={COLORS.text} />
            </Pressable>
          </View>

          <View style={borderlessPopupStyle([styles.glassShell, {
            backgroundColor: "#08080c",
            borderColor: "transparent",
          }])}>
            <ScrollView contentContainerStyle={styles.modalContent} showsVerticalScrollIndicator={false}>
              <View style={borderlessPopupStyle([styles.previewFrame, { width: frameWidth, height: frameHeight }])}>
                <ShareFrame
                  destination={destination}
                  message={message}
                  imageUrl={imageUrl}
                  prompt={prompt}
                  colors={colors}
                  dark={dark}
                  exportMode
                  template={template}
                  avatarUrl={avatarUrl}
                  layoutWidth={frameWidth}
                  onImageLoad={() => setMountedImage(true)}
                />
              </View>

              <View style={borderlessPopupStyle(styles.platformRow)}>
                {PLATFORMS.map((platform) => (
                  <Pressable
                    key={platform.id}
                    onPress={() => void handlePlatformShare(platform.id)}
                    disabled={Boolean(busy) || !mountedImage || (template === "profile" && (!profileReady || !profileResolved))}
                    style={borderlessPopupStyle(({ pressed }) => [styles.platformButton, pressed && styles.platformPressed, Boolean(busy) && styles.disabled])}
                    accessibilityRole="button"
                    accessibilityLabel={`Share to ${platform.label}`}
                  >
                    <SocialChip platform={platform.id} size={iconSize} radius={iconSize / 2} iconSize={Math.round(iconSize * 0.46)} />
                    <Text style={styles.platformLabel} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7} maxFontSizeMultiplier={1.2}>{platform.label}</Text>
                  </Pressable>
                ))}
              </View>

              <Pressable onPress={() => void handleDownloadCard()} disabled={Boolean(busy) || !mountedImage || (template === "profile" && (!profileReady || !profileResolved))} style={borderlessPopupStyle([styles.downloadButton, Boolean(busy) && styles.disabled])} accessibilityRole="button">
                {busy === "card" ? <Spinner color={COLORS.text} /> : <Ionicons name="download-outline" size={18} color={COLORS.text} />}
                <Text style={styles.downloadText}>{busy === "card" ? "Generating..." : "Save share card"}</Text>
              </Pressable>

              {imageUrl ? (
                <Pressable onPress={() => void handleDownloadPhoto()} disabled={Boolean(busy) || !mountedImage} style={borderlessPopupStyle([styles.photoButton, Boolean(busy) && styles.disabled])} accessibilityRole="button">
                  {busy === "photo" ? <Spinner color={COLORS.cyan} /> : <Ionicons name="image-outline" size={18} color={COLORS.cyan} />}
                  <Text style={styles.photoText}>{busy === "photo" ? "Processing..." : "Save original photo"}</Text>
                </Pressable>
              ) : null}

              {status ? <Text style={styles.status} accessibilityLiveRegion="polite">{status}</Text> : null}
              <Pressable accessibilityRole="button" onPress={() => {
                if (!destination) return;
                void Clipboard.setStringAsync(destination).then(() => setStatus("Link copied. Add it to your story as a link sticker.")).catch(() => setStatus("Couldn't copy the link. Try again."));
              }} style={borderlessPopupStyle({ padding: 10 })}>
                <Text style={{ color: "#B8ADF3", fontSize: 12 }}>Copy link for a story sticker</Text>
              </Pressable>
            </ScrollView>
          </View>
        </View>

        {/* This is the complete story file: profile invitation or prompt/message
            composition. Its URL travels in the caption, never in these pixels. It
            stays mounted outside the modal viewport so captureRef receives the
            same 1080 by 1920 composition every time. */}
        <View pointerEvents="none" style={borderlessPopupStyle(styles.captureHost)}>
          <View ref={captureTarget} collapsable={false} style={borderlessPopupStyle(styles.captureFrame)}>
            <ShareFrame
              destination={destination}
              message={message}
              imageUrl={imageUrl}
              prompt={prompt}
              colors={colors}
              dark={dark}
              exportMode
              template={template}
              avatarUrl={avatarUrl}
              layoutWidth={STORY_PREVIEW_WIDTH}
              onImageLoad={() => { setMountedImage(true); if (template === "profile") setProfileReady(true); }}
            />
          </View>
        </View>
      </Animated.View>
    </Modal>
  )}</MotionPresence>;
}

function ShareFrame({
  destination,
  template = "message",
  avatarUrl,
  message,
  imageUrl,
  prompt,
  colors,
  dark,
  exportMode,
  layoutWidth,
  onImageLoad,
}: {
  message: string;
  imageUrl?: string | null;
  prompt: string;
  colors: [string, string, string];
  dark: boolean;
  exportMode: boolean;
  layoutWidth: number;
  onImageLoad: () => void;
  destination: string | null;
  template?: "message" | "profile";
  avatarUrl?: string | null;
}) {
  const styles = useStyles(makeStyles);
  const [imageRatio, setImageRatio] = useState<number | null>(null);
  const scale = layoutWidth / STORY_WIDTH;
  const u = (value: number) => value * scale;
  const baseMessageFontSize = message.length <= 40 ? 70 : message.length <= 80 ? 58 : message.length <= 140 ? 47 : message.length <= 220 ? 39 : message.length <= 400 ? 31 : 26;
  const messageFontSize = imageUrl ? Math.round(baseMessageFontSize * 0.78) : baseMessageFontSize;
  const promptFontSize = prompt.length > 64 ? 36 : prompt.length > 42 ? 41 : 46;
  const imageMaxHeight = u(message ? 620 : 900);
  const imageContentWidth = Math.max(1, layoutWidth - u(CANVAS_PAD_X * 2 + 56 * 2));
  const fittedImageWidth = imageRatio ? Math.min(imageContentWidth, imageMaxHeight * imageRatio) : imageContentWidth;
  const fittedImageHeight = imageRatio ? fittedImageWidth / imageRatio : imageMaxHeight;

  useEffect(() => {
    setImageRatio(null);
  }, [imageUrl]);

  if (template === "profile") return <ProfileShareStory width={layoutWidth} avatarUrl={avatarUrl} onReady={onImageLoad} />;

  return (
    <View style={[styles.storyFrame, exportMode ? styles.storyExport : styles.storyPreview]}>
      {exportMode ? (
        <>
          <LinearGradient colors={["#15161b", "#050507"]} style={StyleSheet.absoluteFill} />
          <LinearGradient
            colors={[`${colors[0]}24`, "transparent", `${colors[2]}20`]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={StyleSheet.absoluteFill}
          />
        </>
      ) : null}

      <View
        style={[
          styles.storyContent,
          exportMode ? styles.storyContentExport : styles.storyContentPreview,
          {
            paddingHorizontal: u(CANVAS_PAD_X),
            ...(exportMode ? { paddingTop: u(72), paddingBottom: 0 } : { paddingVertical: u(24) }),
          },
        ]}
      >
        {exportMode ? <View style={styles.exportSpacerTop} /> : null}
        <View style={[styles.messageCard, { borderRadius: u(48), borderWidth: u(2) }]}>
          <LinearGradient
            colors={colors}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={[
              styles.promptBand,
              {
                minHeight: u(248),
                paddingHorizontal: u(56),
                paddingVertical: u(52),
              },
            ]}
          >
            <Text
              style={[
                styles.promptText,
                {
                  fontSize: u(promptFontSize),
                  lineHeight: u(promptFontSize * 1.18),
                  letterSpacing: u(-0.7),
                },
              ]}
            >
              {prompt}
            </Text>
          </LinearGradient>
          <View
            style={[
              styles.messageHalf,
              { backgroundColor: dark ? COLORS.surfaceSolid : "#ffffff" },
              {
                minHeight: u(330),
                gap: u(38),
                paddingHorizontal: u(56),
                paddingVertical: u(64),
              },
            ]}
          >
            {message ? (
              <Text
                style={[
                  styles.messageText,
                  {
                    color: dark ? "#ffffff" : "#0b0c14",
                    fontSize: u(messageFontSize),
                    lineHeight: u(messageFontSize * 1.32),
                    letterSpacing: u(-0.5),
                  },
                ]}
              >
                {message}
              </Text>
            ) : null}
            {!message && !imageUrl ? (
              <Text style={[styles.emptyMessage, { color: dark ? "rgba(255,255,255,0.55)" : "rgba(11,12,20,0.42)", fontSize: u(38) }]}>
                No message text
              </Text>
            ) : null}
            {imageUrl ? (
              // Keep the off-screen export canvas free of skeletons. The
              // visible preview separately waits for decode and its pulse.
              exportMode ? (
                <Image
                  source={{ uri: imageUrl }}
                  style={[
                    styles.receivedImage,
                    imageRatio
                      ? { width: fittedImageWidth, height: fittedImageHeight }
                      : { width: "100%", height: imageMaxHeight },
                    { borderRadius: u(32), borderWidth: u(2) },
                  ]}
                  contentFit="contain"
                  cachePolicy="memory-disk"
                  onLoad={(event) => {
                    const { width: sourceWidth, height: sourceHeight } = event.source;
                    if (sourceWidth > 0 && sourceHeight > 0) setImageRatio(sourceWidth / sourceHeight);
                    onImageLoad();
                  }}
                  accessibilityLabel="Anonymous attachment"
                />
              ) : (
                <LoadingImage
                  uri={imageUrl}
                  style={[
                    styles.receivedImage,
                    imageRatio
                      ? { width: fittedImageWidth, height: fittedImageHeight }
                      : { width: "100%", height: imageMaxHeight },
                    { borderRadius: u(32), borderWidth: u(2) },
                  ]}
                  contentFit="contain"
                  cachePolicy="memory-disk"
                  onLoad={(event) => {
                    const { width: sourceWidth, height: sourceHeight } = event.source;
                    if (sourceWidth > 0 && sourceHeight > 0) setImageRatio(sourceWidth / sourceHeight);
                    onImageLoad();
                  }}
                  accessibilityLabel="Anonymous attachment"
                />
              )
            ) : null}
          </View>
        </View>
        {exportMode ? <View style={styles.exportSpacerBottom} /> : null}
      </View>

      {exportMode ? (
        <View style={[styles.watermarkBlock, { gap: u(20), paddingTop: u(56), paddingBottom: u(104) }]}>
          <View style={[styles.watermark, { gap: 0 }]}>
            <Image
              source={require("../assets/share-card-ghost.webp")}
              style={[styles.watermarkGhost, { width: u(92), height: u(92), borderRadius: u(26), borderWidth: u(1.5) }]}
              contentFit="cover"
            />
            <Image
              source={require("../assets/share-card-wordmark.png")}
              style={[
                styles.watermarkWordmark,
                {
                  width: u(384),
                  height: u(128),
                  marginLeft: u(-(128 * 2.98 * 0.23) + 26),
                  marginRight: u(-(128 * 2.98 * 0.23)),
                },
              ]}
              contentFit="contain"
            />
          </View>
          <Text
            style={[
              styles.watermarkSub,
              {
                fontSize: u(30),
                letterSpacing: u(.6),
                textTransform: "none",
                marginTop: 0,
              },
            ]}
          >
            whisper
          </Text>
        </View>
      ) : null}
    </View>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    modalRoot: { flex: 1, backgroundColor: "#08080c" },
    backdrop: { ...StyleSheet.absoluteFill, backgroundColor: "rgba(0,0,0,0.65)" },
    scrimGlow: { position: "absolute", top: -110, left: -80, width: 330, height: 330, borderRadius: 180, backgroundColor: "transparent" },
    modalColumn: { flex: 1, width: "100%", maxWidth: 560, alignSelf: "center", paddingHorizontal: 12 },
    closeRow: { height: 42, alignItems: "flex-end", justifyContent: "center" },
    closeButton: { width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center", backgroundColor: GLASS.buttonSecondary.bg, borderWidth: 1, borderColor: GLASS.buttonSecondary.border },
    glassShell: {
      flex: 1,
      minHeight: 0,
      borderRadius: 0,
      overflow: "hidden",
      borderWidth: 0,
      borderColor: GLASS.border,
      backgroundColor: GLASS.tint === "dark" ? COLORS.surfaceSolid : "#ffffff",
    },
    modalContent: { alignItems: "center", padding: 12, paddingBottom: 16 },
    previewFrame: { overflow: "hidden", borderRadius: 25 },
    platformRow: { alignSelf: "stretch", width: "100%", flexDirection: "row", alignItems: "flex-start", justifyContent: "center", gap: 0, marginTop: 15, paddingVertical: 16, backgroundColor: "#08080c", borderBottomLeftRadius: 20, borderBottomRightRadius: 20 },
    platformButton: { flex: 1, minWidth: 0, alignItems: "center", justifyContent: "center", gap: 6, minHeight: 62 },
    platformPressed: { opacity: 0.85 },
    /* Web chip labels sit on the dark share chrome; mirror that on dark glass,
       and keep the same weight on light glass where pure white would vanish. */
    platformLabel: {
      color: "rgba(255,255,255,0.72)",
      fontSize: 10,
      fontWeight: "700",
      textAlign: "center",
      width: "100%",
      paddingHorizontal: 1,
    },
    downloadButton: { width: "100%", minHeight: 52, marginTop: 14, borderRadius: RADIUS.lg, backgroundColor: GLASS.tint === "dark" ? "#1f1535" : "#ffffff", borderWidth: 1, borderColor: GLASS.buttonSecondary.border, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 },
    downloadText: { color: GLASS.tint === "dark" ? "#ffffff" : COLORS.text, fontSize: 14, fontWeight: "900" },
    photoButton: { width: "100%", minHeight: 52, marginTop: 10, borderRadius: RADIUS.lg, backgroundColor: COLORS.cyanSoft, borderWidth: 1, borderColor: GLASS.buttonSecondary.border, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 },
    photoText: { color: COLORS.cyan, fontSize: 14, fontWeight: "900" },
    status: { color: "#C2B9D4", fontSize: 11.5, textAlign: "center", lineHeight: 16, marginTop: 10 },
    disabled: { opacity: 0.55 },
    captureHost: { position: "absolute", left: -10000, top: 0, width: STORY_PREVIEW_WIDTH, height: Math.round((STORY_PREVIEW_WIDTH * STORY_HEIGHT) / STORY_WIDTH) },
    captureFrame: { width: STORY_PREVIEW_WIDTH, height: Math.round((STORY_PREVIEW_WIDTH * STORY_HEIGHT) / STORY_WIDTH) },
    storyFrame: { width: "100%", height: "100%", overflow: "hidden" },
    storyPreview: { backgroundColor: GLASS.tint === "dark" ? COLORS.surfaceSolid : "#ffffff" },
    storyExport: { backgroundColor: "#050507" },
    storyContent: { flex: 1, width: "100%", alignItems: "center", justifyContent: "center" },
    storyContentPreview: { justifyContent: "center" },
    storyContentExport: { justifyContent: "flex-start", paddingTop: 0, paddingBottom: 0 },
    exportSpacerTop: { flex: 1, minHeight: 0 },
    exportSpacerBottom: { flex: 2.4, minHeight: 0 },
    messageCard: { width: "100%", overflow: "hidden", backgroundColor: GLASS.tint === "dark" ? COLORS.surfaceSolid : "#ffffff", borderRadius: 13, borderWidth: 1, borderColor: "rgba(255,255,255,0.12)" },
    promptBand: { minHeight: 64, paddingHorizontal: 15, paddingVertical: 14, alignItems: "center", justifyContent: "center" },
    promptText: { color: "#ffffff", lineHeight: 14, fontWeight: "900", textAlign: "center" },
    messageHalf: { minHeight: 86, paddingHorizontal: 15, paddingVertical: 16, alignItems: "center", justifyContent: "center", gap: 10 },
    messageText: { fontSize: 18, lineHeight: 24, fontWeight: "800", textAlign: "center" },
    emptyMessage: { fontSize: 10, fontStyle: "italic", fontWeight: "700", textAlign: "center" },
    receivedImage: { width: "100%", borderRadius: 8, borderWidth: 1, borderColor: "rgba(255,255,255,0.18)" },
    watermarkBlock: { alignItems: "center", paddingTop: 12 },
    watermark: { flexDirection: "row", alignItems: "center", gap: 2 },
    watermarkGhost: { width: 25, height: 25, borderRadius: 7, borderWidth: 0.5, borderColor: "rgba(255,255,255,0.16)" },
    watermarkWordmark: { width: 82, height: 28, marginLeft: -4, marginRight: -10 },
    watermarkSub: { color: "rgba(255,255,255,0.52)", fontSize: 5.5, fontWeight: "700", letterSpacing: 1.3, textTransform: "uppercase", textAlign: "center", marginTop: 4 },
  });
