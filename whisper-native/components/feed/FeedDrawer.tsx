import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { router } from "expo-router";
import React, { useEffect, useRef, useState } from "react";
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text as RNText,
  View,
  useWindowDimensions,
  type TextProps,
} from "react-native";
import Animated, { Easing, runOnJS, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Path } from "react-native-svg";

import { Avatar } from "@/components/Avatar";
import { GradientText } from "@/components/GradientText";
import { GhostMark } from "@/components/Logo";
import { fetchWallet } from "@/lib/coins";
import { checkCreatorAccess } from "@/lib/creator";
import { FEED_PAGE_SIZE, fetchFeedPage } from "@/lib/feed";
import { compactCount } from "@/lib/format";
import { vibrate } from "@/lib/haptics";
import { useAnonName } from "@/lib/identity";
import { fetchProfile } from "@/lib/profile";
import { COLORS, FILLS, GLASS, GRADIENT_COLORS, RADIUS, useStyles } from "@/lib/theme";
import { useToast } from "@/lib/toast";
import type { FeedPost, Profile } from "@/lib/types";
import { Spinner } from "@/components/Spinner";

/**
 * Native copy of the web feed drawer, restyled to the web panel's target
 * design (see `components/feed/FeedDrawer.tsx` + `.feed-drawer*` in
 * globals.css): lavender gradient question card, full-width answer pill,
 * individual rounded action cards, a flat 52px menu list with no chevrons,
 * and the floating purple sparkle compose FAB bottom-right over the scrim.
 * Theme tokens only — no hardcoded accents that break the other palette.
 */

type NavRow = {
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  route: Parameters<typeof router.push>[0];
  crown?: boolean;
};

const PRIMARY_ROWS: NavRow[] = [
  { label: "Profile", icon: "person-outline", route: "/profile" },
  { label: "Friends", icon: "people-outline", route: "/friends" },
  { label: "Discover", icon: "compass-outline", route: "/discover" },
  { label: "Saved posts", icon: "bookmark-outline", route: "/saved" },
  { label: "Your stats", icon: "stats-chart-outline", route: "/analytics" },
  { label: "Games", icon: "game-controller-outline", route: "/games" },
];

const FOOTER_ROWS: NavRow[] = [
  { label: "Whisper+", icon: "diamond-outline", route: "/premium", crown: true },
  { label: "Settings and privacy", icon: "settings-outline", route: "/settings" },
];

/** Web `.feed-fab` seat: right edge, above the dimmed tab bar. */
const FAB_RIGHT = 18;
const FAB_SIZE = 56;
// Keep the drawer closer to a compact navigation rail than a half-screen page.
const DRAWER_MAX_WIDTH = 232;
// Leave the compose FAB and a real scrim tap target unobstructed on narrow phones.
const DRAWER_EDGE_GAP = FAB_RIGHT + FAB_SIZE + 36;

function Text(props: TextProps) {
  return <RNText allowFontScaling={false} maxFontSizeMultiplier={1} {...props} />;
}

function CrownIcon({ size, color }: { size: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M11.562 3.266a.5.5 0 0 1 .876 0L15.39 8.87a1 1 0 0 0 1.516.294L21.183 5.5a.5.5 0 0 1 .798.519l-2.834 10.246a1 1 0 0 1-.956.734H5.81a1 1 0 0 1-.957-.734L2.02 6.02a.5.5 0 0 1 .798-.519l4.276 3.664a1 1 0 0 0 1.516-.294z"
        stroke={color}
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <Path d="M5 21h14" stroke={color} strokeWidth={2} strokeLinecap="round" />
    </Svg>
  );
}

export function FeedDrawer({
  visible,
  onClose,
  userId,
  question,
  spotlight,
  onAnswerQuestion,
}: {
  visible: boolean;
  onClose: () => void;
  userId: string | null;
  question: string | null;
  spotlight: FeedPost | null;
  onAnswerQuestion?: () => void;
  onOpenHome?: () => void;
}) {
  const styles = useStyles(makeStyles);
  const { width: windowWidth } = useWindowDimensions();
  const drawerWidth = Math.max(0, Math.min(DRAWER_MAX_WIDTH, windowWidth - DRAWER_EDGE_GAP));
  const compact = drawerWidth < DRAWER_MAX_WIDTH;
  const insets = useSafeAreaInsets();
  const { showToast } = useToast();
  const progress = useSharedValue(0);
  const openingStarted = useRef(false);
  const [mounted, setMounted] = useState(false);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [coins, setCoins] = useState<number | null>(null);
  const [creator, setCreator] = useState(false);
  const [surprising, setSurprising] = useState(false);
  const anonymousName = useAnonName(userId);
  const accent = GRADIENT_COLORS;

  useEffect(() => {
    if (visible) {
      // Start on the tap, not after Modal.onShow: native window presentation
      // should never add another round trip before the drawer begins sliding.
      if (!openingStarted.current) {
        openingStarted.current = true;
        progress.value = withTiming(1, { duration: 140, easing: Easing.out(Easing.cubic) });
      }
      return;
    }
    openingStarted.current = false;
    if (!mounted) return;
    progress.value = withTiming(0, { duration: 150, easing: Easing.in(Easing.quad) }, (finished) => {
      if (finished) runOnJS(setMounted)(false);
    });
  }, [visible, mounted, progress]);

  useEffect(() => {
    // The panel opens first; account requests must not delay its first frame.
    if (!visible || !mounted || !userId) return;
    let alive = true;
    void fetchProfile(userId).then((row) => {
      if (alive) setProfile(row);
    });
    void fetchWallet(userId).then((wallet) => {
      if (alive) setCoins(wallet?.balance ?? null);
    });
    void checkCreatorAccess().then((access) => {
      if (alive) setCreator(access.state === "yes");
    });
    return () => {
      alive = false;
    };
  }, [visible, mounted, userId]);

  const go = (route: Parameters<typeof router.push>[0]) => {
    vibrate("tap");
    onClose();
    requestAnimationFrame(() => router.push(route));
  };

  const surprise = async () => {
    if (surprising) return;
    vibrate("select");
    setSurprising(true);
    try {
      const page = await fetchFeedPage(
        { sort: "for_you", topic: null, search: "" },
        Math.floor(Math.random() * 4) * FEED_PAGE_SIZE,
      );
      const rows = page.rows.filter((row) => !row.parent_post_id);
      const pick = rows.length > 0 ? rows[Math.floor(Math.random() * rows.length)] : null;
      if (!pick) {
        showToast("Nothing to surprise you with yet.", { variant: "subtle" });
        return;
      }
      onClose();
      requestAnimationFrame(() => router.push({ pathname: "/whisper-detail", params: { postId: pick.id } }));
    } catch {
      showToast("Couldn't find a whisper right now.", { variant: "error" });
    } finally {
      setSurprising(false);
    }
  };

  const backdropStyle = useAnimatedStyle(() => ({ opacity: progress.value }));
  const panelStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: (1 - progress.value) * -drawerWidth }],
  }), [drawerWidth]);

  // Render the modal on the same press that sets `visible`; `mounted` only
  // keeps it around long enough to finish the closing slide.
  if (!visible && !mounted) return null;

  const spotlightHeat = spotlight ? (spotlight.like_count ?? 0) + (spotlight.reply_count ?? 0) : 0;

  return (
    <Modal
      transparent
      visible={visible || mounted}
      animationType="none"
      onShow={() => {
        if (visible) setMounted(true);
      }}
      onRequestClose={onClose}
      statusBarTranslucent
      presentationStyle="overFullScreen"
    >
      <View style={styles.root}>
        <Animated.View style={[styles.backdrop, backdropStyle]}>
          <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="Close menu" />
        </Animated.View>

        <Animated.View style={[styles.panel, panelStyle, { width: drawerWidth }]}>
          <ScrollView
            style={styles.scroll}
            contentContainerStyle={[
              styles.content,
              compact && styles.contentCompact,
              {
                paddingTop: insets.top + 18,
                paddingBottom: Math.max(insets.bottom, 16) + 24,
              },
            ]}
            showsVerticalScrollIndicator={false}
            bounces={false}
          >
            <View style={styles.head}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Open your profile"
                onPress={() => go("/profile")}
                style={({ pressed }) => [styles.identity, compact && styles.identityCompact, pressed && styles.rowPressed]}
              >
                <View style={[styles.avatarWrap, compact && styles.avatarWrapCompact]}>
                  <Avatar
                    authorId={userId ?? undefined}
                    size={compact ? 40 : 48}
                    imageUrl={profile?.avatar_url ?? undefined}
                    ring
                  />
                </View>
                <View style={styles.identityText}>
                  <View style={styles.nameLine}>
                    <Text style={styles.identityName} numberOfLines={1}>
                      {anonymousName}
                    </Text>
                    {creator ? (
                      <LinearGradient colors={accent} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.creatorBadge}>
                        <Ionicons name="checkmark-circle" size={12} color={COLORS.contrast} />
                        <Text style={styles.creatorText}>Creator</Text>
                      </LinearGradient>
                    ) : null}
                  </View>
                  <Text style={styles.identityHandle} numberOfLines={1}>
                    {profile?.username ? `@${profile.username}` : "@whisper"}
                  </Text>
                </View>
              </Pressable>

              {coins !== null ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`${coins} Whisper coins, open Whisper+`}
                  onPress={() => go("/premium")}
                  style={({ pressed }) => [styles.coinRow, pressed && styles.rowPressed]}
                >
                  <View style={styles.coinIcon}>
                    <GhostMark size={10} tintColor="#FFFFFF" />
                  </View>
                  <Text style={styles.coinLine} numberOfLines={1}>
                    <Text style={styles.coinValue}>{coins}</Text>
                    <Text style={styles.coinLabel}>{` ${coins === 1 ? "coin" : "coins"}`}</Text>
                  </Text>
                </Pressable>
              ) : null}
            </View>

            <View style={styles.discoveryWrap}>
              <View style={[styles.discoveryCard, compact && styles.discoveryCardCompact]}>
                {/* Lavender → white wash on light. Dark mode paints nothing
                    extra: the radial glow washes are retired app-wide. */}
                {GLASS.tint === "light" ? (
                  <LinearGradient
                    pointerEvents="none"
                    colors={["#EDE9FF", "#F8F6FF", "#FFFFFF"]}
                    locations={[0, 0.62, 1]}
                    start={{ x: 0, y: 0 }}
                    end={{ x: 0.85, y: 1 }}
                    style={StyleSheet.absoluteFill}
                  />
                ) : null}

                {/* Decorative cluster, top-right: purple sparkle + ghost mark. */}
                <View pointerEvents="none" style={styles.sparkStar}>
                  <Ionicons name="sparkles" size={18} color={GRADIENT_COLORS[1]} />
                </View>
                {!compact ? (
                  <View pointerEvents="none" style={styles.sparkGhost}>
                    <GhostMark size={16} tintColor={COLORS.violet} />
                  </View>
                ) : null}

                <View style={[styles.discoveryHead, compact && styles.discoveryHeadCompact]}>
                  <Text style={styles.discoveryEyebrow}>Today's question</Text>
                  <View style={styles.liveDot} />
                </View>
                <Text style={[styles.discoveryQuestion, compact && styles.discoveryQuestionCompact]}>
                  {question ?? "Say the first thing."}
                </Text>

                <View style={styles.actions}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Answer anonymously"
                    onPress={() => {
                      onAnswerQuestion?.();
                      go({ pathname: "/create-whisper", params: { prompt: question ?? "", topic: "question" } });
                    }}
                    style={({ pressed }) => [styles.answerButton, pressed && styles.pressedButton]}
                  >
                    <LinearGradient colors={accent} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.answerFill}>
                      <Ionicons name="create-outline" size={14} color={COLORS.contrast} />
                      <Text style={styles.answerText}>Answer anonymously</Text>
                    </LinearGradient>
                  </Pressable>

                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Surprise me"
                    onPress={() => void surprise()}
                    disabled={surprising}
                    style={({ pressed }) => [styles.surpriseButton, pressed && styles.pressedButton, surprising && styles.disabledButton]}
                  >
                    {surprising ? (
                      <Spinner size="small" color={COLORS.textSoft} />
                    ) : (
                      <GhostMark size={14} tintColor={COLORS.textSoft} />
                    )}
                    <GradientText style={styles.surpriseText}>Surprise me</GradientText>
                  </Pressable>
                </View>

                {spotlight ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Open the Whisper of the day"
                    onPress={() => go({ pathname: "/whisper-detail", params: { postId: spotlight.id } })}
                    style={styles.spotlight}
                  >
                    <View style={styles.spotlightBadge}>
                      <CrownIcon size={12} color={COLORS.violet} />
                      <GradientText style={styles.spotlightLabel}>Whisper of the day</GradientText>
                    </View>
                    <Text style={styles.spotlightBody} numberOfLines={2}>
                      {spotlight.body}
                    </Text>
                    {spotlightHeat > 0 ? (
                      <Text style={styles.spotlightHeat}>{compactCount(spotlightHeat)} reactions</Text>
                    ) : null}
                  </Pressable>
                ) : null}
              </View>
            </View>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Start a poll"
              onPress={() => go({ pathname: "/create-whisper", params: { poll: "1" } })}
              style={({ pressed }) => [styles.actionCard, compact && styles.actionCardCompact, pressed && styles.actionCardPressed]}
            >
              <Ionicons name="stats-chart" size={20} color={COLORS.violet} />
              <View style={styles.actionText}>
                <GradientText style={styles.actionTitle}>Start a poll</GradientText>
                <Text style={styles.actionSubtitle}>Ask the feed to pick a side</Text>
              </View>
            </Pressable>

            {creator ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Create an official post"
                onPress={() => go("/creator")}
                style={({ pressed }) => [styles.actionCard, compact && styles.actionCardCompact, pressed && styles.actionCardPressed]}
              >
                <Ionicons name="megaphone-outline" size={20} color={COLORS.cyan} />
                <View style={styles.actionText}>
                  <GradientText style={styles.actionTitle}>Create official post</GradientText>
                  <Text style={styles.actionSubtitle}>Publish an announcement as Whisper</Text>
                </View>
              </Pressable>
            ) : null}

            <View style={styles.navGroup}>
              {PRIMARY_ROWS.map((row) => (
                <Pressable
                  key={row.label}
                  accessibilityRole="button"
                  accessibilityLabel={row.label}
                  onPress={() => go(row.route)}
                  style={({ pressed }) => [styles.navRow, pressed && styles.rowPressed]}
                >
                  <Ionicons name={row.icon} size={22} color={COLORS.textSoft} />
                  <GradientText style={styles.navLabel}>{row.label}</GradientText>
                </Pressable>
              ))}
            </View>

            <View style={[styles.navGroup, styles.footerGroup]}>
              {FOOTER_ROWS.map((row) => (
                <Pressable
                  key={row.label}
                  accessibilityRole="button"
                  accessibilityLabel={row.label}
                  onPress={() => go(row.route)}
                  style={({ pressed }) => [styles.navRow, styles.quietRow, pressed && styles.rowPressed]}
                >
                  {row.crown ? (
                    <CrownIcon size={20} color={COLORS.violet} />
                  ) : (
                    <Ionicons name={row.icon} size={20} color={COLORS.muted} />
                  )}
                  <GradientText style={row.crown ? styles.quietLabelTint : styles.quietLabel}>{row.label}</GradientText>
                </Pressable>
              ))}
            </View>
          </ScrollView>
        </Animated.View>

        {/* Web `.feed-fab`, seated over the scrim, with the native blue→purple fill. */}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Write a whisper"
          onPress={() => go("/create-whisper")}
          style={({ pressed }) => [
            styles.fab,
            { bottom: insets.bottom + 84 },
            pressed && styles.fabPressed,
          ]}
        >
          <LinearGradient colors={GRADIENT_COLORS} style={StyleSheet.absoluteFill} pointerEvents="none" />
          <Ionicons name="sparkles" size={26} color={COLORS.contrast} />
        </Pressable>
      </View>
    </Modal>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    root: { flex: 1 },
    backdrop: { ...StyleSheet.absoluteFillObject, backgroundColor: "rgba(0,0,0,0.5)" },
    panel: {
      position: "absolute",
      left: 0,
      top: 0,
      bottom: 0,
      backgroundColor: COLORS.surfaceSolid,
      borderRightWidth: 1,
      borderRightColor: COLORS.border,
      overflow: "hidden",
    },
    scroll: { flex: 1 },
    content: { flexGrow: 1, paddingHorizontal: 16 },
    contentCompact: { paddingHorizontal: 12 },
    head: {
      gap: 8,
      paddingBottom: 16,
      borderBottomWidth: 1,
      borderBottomColor: COLORS.border,
    },
    identity: {
      alignSelf: "stretch",
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      marginHorizontal: -8,
      padding: 8,
      borderRadius: RADIUS.xxl,
    },
    identityCompact: { gap: 8 },
    avatarWrap: { width: 48, height: 48, flexShrink: 0 },
    avatarWrapCompact: { width: 40, height: 40 },
    identityText: { flex: 1, minWidth: 0, gap: 2 },
    nameLine: { flexDirection: "row", alignItems: "center", gap: 6, minWidth: 0 },
    identityName: {
      color: COLORS.text,
      fontSize: 16,
      fontWeight: "700",
      letterSpacing: -0.16,
      flexShrink: 1,
    },
    creatorBadge: {
      flexShrink: 0,
      flexDirection: "row",
      alignItems: "center",
      gap: 3,
      height: 18,
      paddingLeft: 5,
      paddingRight: 7,
      borderRadius: RADIUS.pill,
      overflow: "hidden",
    },
    creatorText: {
      color: COLORS.contrast,
      fontSize: 10,
      fontWeight: "700",
      letterSpacing: 0.2,
      textTransform: "uppercase",
    },
    identityHandle: { color: COLORS.muted, fontSize: 13, fontWeight: "500" },
    coinRow: {
      alignSelf: "flex-start",
      flexDirection: "row",
      flexWrap: "nowrap",
      alignItems: "center",
      gap: 6,
      marginLeft: -6,
      paddingVertical: 5,
      paddingHorizontal: 8,
      borderRadius: RADIUS.pill,
    },
    coinIcon: {
      width: 16,
      height: 16,
      borderRadius: 8,
      flexShrink: 0,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: "#14152B",
    },
    coinLine: { flexShrink: 1 },
    coinValue: { color: COLORS.text, fontSize: 13, fontWeight: "700", fontVariant: ["tabular-nums"] },
    coinLabel: { color: COLORS.muted, fontSize: 13, fontWeight: "500" },
    discoveryWrap: { paddingTop: 12 },
    discoveryCard: {
      position: "relative",
      overflow: "hidden",
      borderRadius: 16,
      borderWidth: 1,
      borderColor: GLASS.tint === "light" ? "rgba(109,63,224,0.22)" : `${COLORS.violet}3D`,
      backgroundColor: COLORS.card,
      padding: 16,
    },
    discoveryCardCompact: { padding: 12 },
    sparkStar: { position: "absolute", right: 10, top: 10 },
    sparkGhost: { position: "absolute", right: 12, top: 34 },
    discoveryHead: { flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 8, paddingRight: 44 },
    discoveryHeadCompact: { paddingRight: 24 },
    discoveryEyebrow: {
      color: COLORS.violet,
      fontSize: 11,
      fontWeight: "700",
      letterSpacing: 0.99,
      textTransform: "uppercase",
    },
    liveDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: GRADIENT_COLORS[0] },
    discoveryQuestion: {
      maxWidth: 270,
      paddingRight: 44,
      marginBottom: 15,
      color: COLORS.text,
      fontSize: 17,
      lineHeight: 22,
      fontWeight: "700",
      letterSpacing: -0.26,
    },
    discoveryQuestionCompact: { paddingRight: 8, fontSize: 16, lineHeight: 21 },
    actions: { width: "100%", flexDirection: "column", gap: 8, alignItems: "flex-start" },
    answerButton: {
      width: "100%",
      borderRadius: 10,
      overflow: "hidden",
    },
    answerFill: {
      minHeight: 44,
      width: "100%",
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 5,
      paddingHorizontal: 8,
      paddingVertical: 10,
    },
    answerText: { color: COLORS.contrast, fontSize: 13, fontWeight: "700" },
    surpriseButton: {
      minHeight: 36,
      borderRadius: RADIUS.pill,
      borderWidth: 1,
      borderColor: COLORS.hairlineStrong,
      backgroundColor: FILLS[1],
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 7,
      paddingHorizontal: 14,
      paddingVertical: 8,
    },
    surpriseText: { color: COLORS.textSoft, fontSize: 13, fontWeight: "700" },
    spotlight: {
      width: "100%",
      marginTop: 15,
      paddingVertical: 12,
      paddingHorizontal: 14,
      borderRadius: RADIUS.xxl,
      borderWidth: 1,
      borderColor: COLORS.hairlineStrong,
      backgroundColor: FILLS[1],
    },
    spotlightBadge: { flexDirection: "row", alignItems: "center", gap: 6, marginBottom: 7 },
    spotlightLabel: {
      fontSize: 11,
      fontWeight: "700",
      letterSpacing: 0.66,
      textTransform: "uppercase",
    },
    spotlightBody: { color: COLORS.textSoft, fontSize: 13, lineHeight: 19 },
    spotlightHeat: { marginTop: 7, color: COLORS.muted, fontSize: 11, fontWeight: "700" },
    actionCard: {
      marginTop: 12,
      minHeight: 56,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: COLORS.hairlineStrong,
      backgroundColor: FILLS[1],
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      padding: 16,
    },
    actionCardCompact: { padding: 12, gap: 8 },
    actionCardPressed: { transform: [{ scale: 0.98 }], backgroundColor: FILLS[2] },
    actionText: { flex: 1, minWidth: 0, gap: 2 },
    actionTitle: { color: COLORS.text, fontSize: 15, fontWeight: "700" },
    actionSubtitle: { color: COLORS.muted, fontSize: 12, fontWeight: "500" },
    navGroup: {
      borderTopWidth: 1,
      borderTopColor: COLORS.border,
      paddingTop: 8,
      marginTop: 12,
    },
    footerGroup: { marginTop: "auto", paddingTop: 8 },
    navRow: {
      minHeight: 52,
      marginHorizontal: -8,
      paddingHorizontal: 8,
      borderRadius: RADIUS.xl,
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
    },
    navLabel: { color: COLORS.text, fontSize: 15, fontWeight: "500" },
    quietRow: { minHeight: 52 },
    quietLabel: { color: COLORS.textSoft, fontSize: 15, fontWeight: "500" },
    quietLabelTint: { color: COLORS.violet, fontSize: 15, fontWeight: "500" },
    rowPressed: { backgroundColor: FILLS[2] },
    pressedButton: { transform: [{ scale: 0.96 }] },
    disabledButton: { opacity: 0.6 },
    fab: {
      position: "absolute",
      right: FAB_RIGHT,
      width: FAB_SIZE,
      height: FAB_SIZE,
      borderRadius: FAB_SIZE / 2,
      overflow: "hidden",
      alignItems: "center",
      justifyContent: "center",
    },
    fabPressed: { transform: [{ scale: 0.94 }] },
  });
