import { Ionicons } from "@expo/vector-icons";
import { BlurView } from "expo-blur";
import { BLUR_METHOD } from "@/lib/blur";
import { LinearGradient } from "expo-linear-gradient";
import { router } from "expo-router";
import React, { useEffect, useState } from "react";
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import Animated, { Easing, runOnJS, useAnimatedStyle, useSharedValue, withSpring, withTiming } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Avatar } from "@/components/Avatar";
import { GhostMark } from "@/components/Logo";
import { checkCreatorAccess } from "@/lib/creator";
import { FEED_PAGE_SIZE, fetchFeedPage } from "@/lib/feed";
import { fetchProfile } from "@/lib/profile";
import { useAnonName } from "@/lib/identity";
import { vibrate } from "@/lib/haptics";
import { useToast } from "@/lib/toast";
import { compactCount } from "@/lib/format";
import { COLORS, GLASS, GLASS_LEVELS, RADIUS, useStyles } from "@/lib/theme";
import type { FeedPost, Profile } from "@/lib/types";
import { fetchWallet } from "@/lib/coins";

/**
 * The feed drawer is intentionally a left-edge surface rather than a centred
 * sheet. It is the native counterpart of the web feed menu: identity first,
 * discovery in one card, composer shortcuts, then navigation and quiet account
 * actions. The drawer owns its data refresh because the wallet and creator role
 * can change while the feed is open.
 */

type NavRow = {
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  route: Parameters<typeof router.push>[0];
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
  { label: "Whisper+", icon: "diamond-outline", route: "/coins" },
  { label: "Settings and privacy", icon: "settings-outline", route: "/settings" },
];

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

  useEffect(() => {
    if (visible) {
      setMounted(true);
      progress.value = withSpring(1, { damping: 20, stiffness: 210 });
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
        Math.floor(Math.random() * 4) * FEED_PAGE_SIZE
      );
      const rows = page.rows.filter((row) => !row.parent_post_id);
      const pick = rows.length > 0 ? rows[Math.floor(Math.random() * rows.length)] : null;

      if (!pick) {
        showToast("Nothing to surprise you with yet.", { variant: "subtle" });
        return;
      }

      onClose();
      requestAnimationFrame(() =>
        router.push({ pathname: "/whisper-detail", params: { postId: pick.id } })
      );
    } catch {
      showToast("Couldn't find a whisper right now.", { variant: "error" });
    } finally {
      setSurprising(false);
    }
  };

  const backdropStyle = useAnimatedStyle(() => ({ opacity: progress.value * 0.98 }));
  const panelStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: (1 - progress.value) * -drawerWidth }],
  }), [drawerWidth]);

  if (!mounted) return null;

  const strong = GLASS_LEVELS.strong;
  const isDark = GLASS.tint === "dark";
  const spotlightHeat = spotlight
    ? (spotlight.like_count ?? 0) + (spotlight.reply_count ?? 0)
    : 0;

  return (
    <Modal transparent visible={mounted} animationType="none" onRequestClose={onClose} statusBarTranslucent>
      <View style={styles.root}>
        <Animated.View style={[styles.backdrop, backdropStyle]}>
          <BlurView intensity={20} tint={GLASS.tint} experimentalBlurMethod={BLUR_METHOD} style={StyleSheet.absoluteFill} />
          <View
            pointerEvents="none"
            style={[
              StyleSheet.absoluteFill,
              isDark ? { backgroundColor: "rgba(2,2,10,0.52)" } : { backgroundColor: "rgba(22,23,44,0.32)" },
            ]}
          />
          <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="Close menu" />
        </Animated.View>

        <Animated.View
          style={[
            styles.panel,
            panelStyle,
            {
              width: drawerWidth,
              paddingTop: insets.top + 12,
              paddingBottom: Math.max(insets.bottom, 14),
              backgroundColor: isDark ? strong.backgroundDark : strong.backgroundLight,
              borderColor: isDark ? strong.borderDark : strong.borderLight,
            },
          ]}
        >
          <BlurView
            intensity={strong.blurIntensity}
            tint={GLASS.tint}
            experimentalBlurMethod={BLUR_METHOD}
            style={StyleSheet.absoluteFill}
          />

          <ScrollView
            style={styles.scroll}
            contentContainerStyle={styles.content}
            showsVerticalScrollIndicator={false}
            bounces={false}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Open your profile"
              onPress={() => go("/profile")}
              style={({ pressed }) => [styles.identity, pressed && styles.pressed]}
            >
              <Avatar
                authorId={userId ?? undefined}
                size={58}
                imageUrl={profile?.avatar_url ?? undefined}
                ring
              />
              <View style={styles.identityText}>
                <View style={styles.nameLine}>
                  <Text style={styles.identityName} numberOfLines={1}>
                    {anonymousName}
                  </Text>
                  {creator ? (
                    <LinearGradient
                      colors={[COLORS.cyan, COLORS.purple]}
                      start={{ x: 0, y: 0.5 }}
                      end={{ x: 1, y: 0.5 }}
                      style={styles.creatorBadge}
                    >
                      <Ionicons name="checkmark-circle-outline" size={13} color={COLORS.contrast} />
                      <Text style={styles.creatorText}>CREATOR</Text>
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
                accessibilityLabel={`${coins} Whisper coins, open the coin store`}
                onPress={() => go("/coins")}
                style={({ pressed }) => [styles.coinRow, pressed && styles.pressed]}
              >
                <LinearGradient colors={["#C084FC", "#8B5CF6"]} style={styles.coinIcon}>
                  <GhostMark size={14} />
                </LinearGradient>
                <Text style={styles.coinValue}>{coins}</Text>
                <Text style={styles.coinLabel}>{coins === 1 ? "coin" : "coins"}</Text>
              </Pressable>
            ) : null}

            <View style={styles.rule} />

            <LinearGradient
              colors={["rgba(48,31,76,0.98)", "rgba(27,27,38,0.98)"]}
              start={{ x: 1, y: 0 }}
              end={{ x: 0, y: 1 }}
              style={styles.discoveryCard}
            >
              <View pointerEvents="none" style={styles.sparkOne}>
                <Ionicons name="flash-outline" size={22} color="rgba(168,85,247,0.9)" />
              </View>
              <View pointerEvents="none" style={styles.sparkTwo}>
                <Ionicons name="sparkles-outline" size={14} color="rgba(236,72,153,0.8)" />
              </View>
              <View pointerEvents="none" style={styles.sparkThree}>
                <Ionicons name="moon-outline" size={15} color="rgba(34,211,238,0.9)" />
              </View>

              <View style={styles.discoveryHead}>
                <Text style={styles.discoveryEyebrow}>TODAY'S QUESTION</Text>
                <View style={styles.liveDot} />
              </View>
              <Text style={styles.discoveryQuestion}>
                {question ?? "Say the first thing."}
              </Text>

              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Answer anonymously"
                onPress={() => {
                  onAnswerQuestion?.();
                  go({
                    pathname: "/create-whisper",
                    params: { prompt: question ?? "", topic: "question" },
                  });
                }}
                style={({ pressed }) => [styles.answerButton, pressed && styles.pressedButton]}
              >
                <LinearGradient colors={[COLORS.cyan, COLORS.purple]} style={StyleSheet.absoluteFill} />
                <Ionicons name="create-outline" size={17} color="#FFFFFF" />
                <Text style={styles.answerText}>Answer anonymously</Text>
              </Pressable>

              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Surprise me with a random whisper"
                onPress={() => void surprise()}
                disabled={surprising}
                style={({ pressed }) => [styles.surpriseButton, pressed && styles.pressedButton, surprising && styles.disabledButton]}
              >
                {surprising ? (
                  <ActivityIndicator size="small" color={COLORS.textSoft} />
                ) : (
                  <Ionicons name="dice-outline" size={17} color={COLORS.textSoft} />
                )}
                <Text style={styles.surpriseText}>{surprising ? "Shuffling…" : "Surprise me"}</Text>
              </Pressable>

              {spotlight ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Open the Whisper of the Day"
                  onPress={() => go({ pathname: "/whisper-detail", params: { postId: spotlight.id } })}
                  style={styles.spotlightRow}
                >
                  <View style={styles.spotlightHeader}>
                    <View style={styles.spotlightTitleRow}>
                      <Ionicons name="ribbon-outline" size={14} color={COLORS.pink} />
                      <Text style={styles.spotlightLabel}>WHISPER OF THE DAY</Text>
                    </View>
                    {spotlightHeat > 0 ? (
                      <Text style={styles.spotlightHeat}>{compactCount(spotlightHeat)} reactions</Text>
                    ) : null}
                  </View>
                  <Text style={styles.spotlightBody} numberOfLines={2}>{spotlight.body}</Text>
                </Pressable>
              ) : null}
            </LinearGradient>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Start a poll"
              onPress={() => go({ pathname: "/create-whisper", params: { poll: "1" } })}
              style={({ pressed }) => [styles.actionRow, pressed && styles.pressedCard]}
            >
              <View style={[styles.actionIcon, styles.pollIcon]}>
                <Ionicons name="bar-chart-outline" size={21} color={COLORS.purple} />
              </View>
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
                style={({ pressed }) => [styles.actionRow, pressed && styles.pressedCard]}
              >
                <View style={[styles.actionIcon, styles.officialIcon]}>
                  <Ionicons name="megaphone-outline" size={20} color={COLORS.cyan} />
                </View>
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
                  style={({ pressed }) => [styles.navRow, pressed && styles.pressed]}
                >
                  <Ionicons name={row.icon} size={20} color={COLORS.textSoft} />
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
                  style={({ pressed }) => [styles.navRow, styles.quietRow, pressed && styles.pressed]}
                >
                  <Ionicons name={row.icon} size={19} color={COLORS.muted} />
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

const makeStyles = () => StyleSheet.create({
  root: { flex: 1 },
  backdrop: { ...StyleSheet.absoluteFillObject, backgroundColor: "rgba(0,0,0,0.52)" },
  panel: {
    position: "absolute",
    left: 0,
    top: 0,
    bottom: 0,
    borderRightWidth: StyleSheet.hairlineWidth,
    overflow: "hidden",
    shadowColor: "#000000",
    shadowOpacity: 0.42,
    shadowRadius: 24,
    shadowOffset: { width: 10, height: 0 },
    elevation: 18,
  },
  scroll: { flex: 1 },
  content: { paddingHorizontal: 18, paddingBottom: 28, gap: 10 },
  identity: {
    minHeight: 72,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingVertical: 3,
  },
  identityText: { flex: 1, minWidth: 0 },
  nameLine: { flexDirection: "row", alignItems: "center", gap: 6, minWidth: 0 },
  identityName: { color: COLORS.text, fontSize: 16, fontWeight: "800", flexShrink: 1 },
  creatorBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    paddingHorizontal: 6,
    paddingVertical: 3,
    borderRadius: RADIUS.pill,
    overflow: "hidden",
  },
  creatorText: { color: COLORS.contrast, fontSize: 9, fontWeight: "900", letterSpacing: 0.3 },
  identityHandle: { color: COLORS.muted, fontSize: 13, fontWeight: "600", marginTop: 4 },
  coinRow: {
    alignSelf: "flex-start",
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    paddingVertical: 3,
    paddingHorizontal: 2,
  },
  coinIcon: {
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: COLORS.purple,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.18)",
  },
  coinValue: { color: COLORS.text, fontSize: 14, fontWeight: "800", fontVariant: ["tabular-nums"] },
  coinLabel: { color: COLORS.muted, fontSize: 13, fontWeight: "600" },
  rule: { height: StyleSheet.hairlineWidth, backgroundColor: COLORS.border, marginTop: 4, marginBottom: 8 },
  discoveryCard: {
    position: "relative",
    overflow: "hidden",
    borderRadius: 27,
    borderWidth: 1,
    borderColor: "rgba(168,85,247,0.28)",
    paddingHorizontal: 18,
    paddingTop: 17,
    paddingBottom: 18,
    backgroundColor: "rgba(31,25,48,0.96)",
  },
  sparkOne: { position: "absolute", right: 18, top: 18, opacity: 0.9 },
  sparkTwo: { position: "absolute", right: 51, top: 46, opacity: 0.8 },
  sparkThree: { position: "absolute", right: 14, top: 70, opacity: 0.75 },
  discoveryHead: { flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 9 },
  discoveryEyebrow: { color: COLORS.purple, fontSize: 11, fontWeight: "900", letterSpacing: 1.1 },
  liveDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: COLORS.pink },
  discoveryQuestion: { color: COLORS.text, fontSize: 17, lineHeight: 23, fontWeight: "800", maxWidth: "88%", marginBottom: 18 },
  answerButton: {
    width: 228,
    minHeight: 52,
    borderRadius: RADIUS.pill,
    overflow: "hidden",
    flexDirection: "row",
    alignItems: "center",
    gap: 9,
    paddingHorizontal: 16,
  },
  answerText: { color: "#FFFFFF", fontSize: 14, fontWeight: "800" },
  surpriseButton: {
    width: 160,
    minHeight: 52,
    borderRadius: RADIUS.pill,
    borderWidth: 1,
    borderColor: GLASS.border,
    backgroundColor: GLASS.buttonSecondary.bg,
    flexDirection: "row",
    alignItems: "center",
    gap: 9,
    paddingHorizontal: 16,
    marginTop: 10,
  },
  surpriseText: { color: COLORS.textSoft, fontSize: 14, fontWeight: "800" },
  spotlightRow: { marginTop: 15, paddingTop: 13, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: COLORS.border },
  spotlightHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  spotlightTitleRow: { flexDirection: "row", alignItems: "center", gap: 6, flexShrink: 1 },
  spotlightLabel: { color: COLORS.pink, fontSize: 10.5, fontWeight: "900", letterSpacing: 0.7 },
  spotlightHeat: { color: COLORS.muted, fontSize: 10.5, fontWeight: "700" },
  spotlightBody: { color: COLORS.muted, fontSize: 13, lineHeight: 18, marginTop: 4 },
  actionRow: {
    minHeight: 92,
    borderRadius: 25,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: GLASS.buttonSecondary.bg,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 16,
  },
  actionIcon: { width: 24, height: 24, alignItems: "center", justifyContent: "center" },
  pollIcon: {},
  officialIcon: {},
  actionText: { flex: 1, minWidth: 0 },
  actionTitle: { color: COLORS.text, fontSize: 15, fontWeight: "800" },
  actionSubtitle: { color: COLORS.muted, fontSize: 12, lineHeight: 17, marginTop: 3 },
  navGroup: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: COLORS.border, paddingTop: 9, marginTop: 3 },
  footerGroup: { marginTop: 5, paddingTop: 9 },
  navRow: { minHeight: 52, flexDirection: "row", alignItems: "center", gap: 15, paddingHorizontal: 2, borderRadius: RADIUS.lg },
  navLabel: { color: COLORS.text, fontSize: 15, fontWeight: "800" },
  quietRow: { minHeight: 50 },
  quietLabel: { color: COLORS.muted, fontSize: 14, fontWeight: "700" },
  pressed: { opacity: 0.68 },
  pressedCard: { opacity: 0.78, transform: [{ scale: 0.985 }] },
  pressedButton: { transform: [{ scale: 0.97 }], opacity: 0.9 },
  disabledButton: { opacity: 0.72 },
});
