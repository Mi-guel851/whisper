import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { router } from "expo-router";
import React, { useEffect, useState } from "react";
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
import Animated, { Easing, runOnJS, useAnimatedStyle, useSharedValue, withSpring, withTiming } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Path } from "react-native-svg";

import { Avatar } from "@/components/Avatar";
import { GhostMark } from "@/components/Logo";
import { fetchWallet } from "@/lib/coins";
import { checkCreatorAccess } from "@/lib/creator";
import { FEED_PAGE_SIZE, fetchFeedPage } from "@/lib/feed";
import { compactCount } from "@/lib/format";
import { vibrate } from "@/lib/haptics";
import { useAnonName } from "@/lib/identity";
import { fetchProfile } from "@/lib/profile";
import { COLORS, FILLS, RADIUS, useStyles } from "@/lib/theme";
import { useToast } from "@/lib/toast";
import type { FeedPost, Profile } from "@/lib/types";
import { Spinner } from "@/components/Spinner";

/**
 * Native copy of the web feed drawer. Same identity row, official badge,
 * discovery card, poll/official cards, and nav routes as
 * `components/feed/FeedDrawer.tsx`. Theme tokens only — no hardcoded dark
 * accents on the light panel.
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
  const drawerWidth = Math.min(Math.max(windowWidth - 12, 0), 352);
  const insets = useSafeAreaInsets();
  const { showToast } = useToast();
  const progress = useSharedValue(0);
  const [mounted, setMounted] = useState(visible);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [coins, setCoins] = useState<number | null>(null);
  const [creator, setCreator] = useState(false);
  const [surprising, setSurprising] = useState(false);
  const anonymousName = useAnonName(userId);
  const accent = [COLORS.cyan, COLORS.purple] as const;

  useEffect(() => {
    if (visible) {
      setMounted(true);
      progress.value = withSpring(1, { damping: 22, stiffness: 220 });
      return;
    }
    progress.value = withTiming(0, { duration: 190, easing: Easing.in(Easing.quad) }, (finished) => {
      if (finished) runOnJS(setMounted)(false);
    });
  }, [visible, progress]);

  useEffect(() => {
    if (!visible || !userId) return;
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
  }, [visible, userId]);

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

  if (!mounted) return null;

  const spotlightHeat = spotlight ? (spotlight.like_count ?? 0) + (spotlight.reply_count ?? 0) : 0;

  return (
    <Modal
      transparent
      visible={mounted}
      animationType="none"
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
                style={({ pressed }) => [styles.identity, pressed && styles.rowPressed]}
              >
                <View style={styles.avatarWrap}>
                  <Avatar
                    authorId={userId ?? undefined}
                    size={48}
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
                    <GhostMark size={10} />
                  </View>
                  <Text style={styles.coinLine} numberOfLines={1}>
                    <Text style={styles.coinValue}>{coins}</Text>
                    <Text style={styles.coinLabel}>{` ${coins === 1 ? "coin" : "coins"}`}</Text>
                  </Text>
                </Pressable>
              ) : null}
            </View>

            <View style={styles.discoveryWrap}>
              <View style={styles.discoveryCard}>
                <LinearGradient
                  pointerEvents="none"
                  colors={[`${COLORS.purple}38`, `${COLORS.purple}14`, `${COLORS.purple}00`]}
                  locations={[0, 0.38, 0.66]}
                  start={{ x: 1, y: 0 }}
                  end={{ x: 0.1, y: 1 }}
                  style={StyleSheet.absoluteFill}
                />
                <LinearGradient
                  pointerEvents="none"
                  colors={[`${COLORS.pink}1A`, `${COLORS.pink}00`]}
                  locations={[0, 0.58]}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 0.7, y: 1 }}
                  style={StyleSheet.absoluteFill}
                />
                <View pointerEvents="none" style={styles.sparkOne}>
                  <Ionicons name="sparkles-outline" size={18} color={COLORS.purple} />
                </View>
                <View pointerEvents="none" style={styles.sparkTwo}>
                  <Ionicons name="heart-outline" size={13} color={COLORS.pink} />
                </View>
                <View pointerEvents="none" style={styles.sparkThree}>
                  <Ionicons name="moon-outline" size={15} color={COLORS.cyan} />
                </View>

                <View style={styles.discoveryHead}>
                  <Text style={styles.discoveryEyebrow}>Today's question</Text>
                  <View style={styles.liveDot} />
                </View>
                <Text style={styles.discoveryQuestion}>{question ?? "Say the first thing."}</Text>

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
                      <Ionicons name="dice-outline" size={14} color={COLORS.textSoft} />
                    )}
                    <Text style={styles.surpriseText}>Surprise me</Text>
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
                      <CrownIcon size={12} color={COLORS.pink} />
                      <Text style={styles.spotlightLabel}>Whisper of the day</Text>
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
              style={({ pressed }) => [styles.actionCard, pressed && styles.actionCardPressed]}
            >
              <Ionicons name="bar-chart-outline" size={16} color={COLORS.purple} />
              <View style={styles.actionText}>
                <Text style={styles.actionTitle}>Start a poll</Text>
                <Text style={styles.actionSubtitle}>Ask the feed to pick a side</Text>
              </View>
            </Pressable>

            {creator ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Create an official post"
                onPress={() => go("/creator")}
                style={({ pressed }) => [styles.actionCard, pressed && styles.actionCardPressed]}
              >
                <Ionicons name="megaphone-outline" size={16} color={COLORS.cyan} />
                <View style={styles.actionText}>
                  <Text style={styles.actionTitle}>Create official post</Text>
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
                  <Ionicons name={row.icon} size={19} color={COLORS.textSoft} />
                  <Text style={styles.navLabel}>{row.label}</Text>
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
                    <CrownIcon size={18} color={COLORS.muted} />
                  ) : (
                    <Ionicons name={row.icon} size={18} color={COLORS.muted} />
                  )}
                  <Text style={styles.quietLabel}>{row.label}</Text>
                </Pressable>
              ))}
            </View>
          </ScrollView>
        </Animated.View>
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
      shadowColor: "#000000",
      shadowOpacity: 0.28,
      shadowRadius: 24,
      shadowOffset: { width: 8, height: 0 },
      elevation: 24,
    },
    scroll: { flex: 1 },
    content: { flexGrow: 1, paddingHorizontal: 14 },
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
    avatarWrap: { width: 48, height: 48, flexShrink: 0 },
    identityText: { flex: 1, minWidth: 0, gap: 2 },
    nameLine: { flexDirection: "row", alignItems: "center", gap: 6, minWidth: 0 },
    identityName: {
      color: COLORS.text,
      fontSize: 16,
      fontWeight: "800",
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
      fontWeight: "800",
      letterSpacing: 0.2,
      textTransform: "uppercase",
    },
    identityHandle: { color: COLORS.muted, fontSize: 13, fontWeight: "600" },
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
      width: 14,
      height: 14,
      borderRadius: 7,
      flexShrink: 0,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: COLORS.purple,
    },
    coinLine: { flexShrink: 1 },
    coinValue: { color: COLORS.text, fontSize: 13, fontWeight: "800", fontVariant: ["tabular-nums"] },
    coinLabel: { color: COLORS.muted, fontSize: 13, fontWeight: "600" },
    discoveryWrap: { paddingTop: 16 },
    discoveryCard: {
      position: "relative",
      overflow: "hidden",
      borderRadius: 32,
      borderWidth: 1,
      borderColor: `${COLORS.purple}3D`,
      backgroundColor: COLORS.card,
      paddingHorizontal: 17,
      paddingTop: 16,
      paddingBottom: 17,
    },
    sparkOne: { position: "absolute", right: 4, top: 6 },
    sparkTwo: { position: "absolute", right: 34, top: 30 },
    sparkThree: { position: "absolute", right: 11, top: 44 },
    discoveryHead: { flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 8, paddingRight: 44 },
    discoveryEyebrow: {
      color: COLORS.purple,
      fontSize: 11,
      fontWeight: "800",
      letterSpacing: 0.99,
      textTransform: "uppercase",
    },
    liveDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: COLORS.pink },
    discoveryQuestion: {
      maxWidth: 270,
      paddingRight: 44,
      marginBottom: 15,
      color: COLORS.text,
      fontSize: 17,
      lineHeight: 22,
      fontWeight: "800",
      letterSpacing: -0.26,
    },
    actions: { width: "100%", flexDirection: "column", gap: 8 },
    answerButton: {
      width: "100%",
      borderRadius: RADIUS.pill,
      overflow: "hidden",
    },
    answerFill: {
      minHeight: 44,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 7,
      paddingHorizontal: 14,
      paddingVertical: 10,
    },
    answerText: { color: COLORS.contrast, fontSize: 13, fontWeight: "800" },
    surpriseButton: {
      width: "100%",
      minHeight: 44,
      borderRadius: RADIUS.pill,
      borderWidth: 1,
      borderColor: COLORS.hairlineStrong,
      backgroundColor: FILLS[1],
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 7,
      paddingHorizontal: 14,
      paddingVertical: 10,
    },
    surpriseText: { color: COLORS.textSoft, fontSize: 13, fontWeight: "800" },
    spotlight: {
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
      color: COLORS.pink,
      fontSize: 11,
      fontWeight: "800",
      letterSpacing: 0.66,
      textTransform: "uppercase",
    },
    spotlightBody: { color: COLORS.textSoft, fontSize: 13, lineHeight: 19 },
    spotlightHeat: { marginTop: 7, color: COLORS.muted, fontSize: 11, fontWeight: "700" },
    actionCard: {
      marginTop: 10,
      minHeight: 46,
      borderRadius: RADIUS.xxl,
      borderWidth: 1,
      borderColor: COLORS.hairlineStrong,
      backgroundColor: FILLS[1],
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      paddingVertical: 12,
      paddingHorizontal: 14,
    },
    actionCardPressed: { transform: [{ scale: 0.98 }], backgroundColor: FILLS[2] },
    actionText: { flex: 1, minWidth: 0, gap: 1 },
    actionTitle: { color: COLORS.text, fontSize: 14, fontWeight: "800" },
    actionSubtitle: { color: COLORS.muted, fontSize: 12, fontWeight: "600" },
    navGroup: {
      borderTopWidth: 1,
      borderTopColor: COLORS.border,
      paddingTop: 12,
      marginTop: 12,
    },
    footerGroup: { marginTop: "auto", paddingTop: 12 },
    navRow: {
      minHeight: 46,
      marginHorizontal: -8,
      paddingHorizontal: 8,
      borderRadius: RADIUS.xl,
      flexDirection: "row",
      alignItems: "center",
      gap: 15,
    },
    navLabel: { color: COLORS.text, fontSize: 15, fontWeight: "800" },
    quietRow: { minHeight: 42 },
    quietLabel: { color: COLORS.textSoft, fontSize: 14, fontWeight: "700" },
    rowPressed: { backgroundColor: FILLS[2] },
    pressedButton: { transform: [{ scale: 0.96 }] },
    disabledButton: { opacity: 0.6 },
  });
