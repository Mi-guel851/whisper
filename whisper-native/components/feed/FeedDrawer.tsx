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
import { GLASS, useStyles } from "@/lib/theme";
import { useToast } from "@/lib/toast";
import type { FeedPost, Profile } from "@/lib/types";
import { Spinner } from "@/components/Spinner";

/**
 * Native copy of the web feed drawer (`components/feed/FeedDrawer.tsx` and
 * `.feed-drawer*` in globals.css). Solid surface, same casing, same alignment.
 * System font scaling is off so a larger phone text size cannot scatter the rows.
 */

type NavRow = {
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  route?: Parameters<typeof router.push>[0];
  home?: boolean;
};

const PRIMARY_ROWS: NavRow[] = [
  { label: "Home", icon: "home-outline", home: true },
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
  onOpenHome,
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
  const isDark = GLASS.tint === "dark";
  const ink = isDark ? DARK : LIGHT;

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
        Math.floor(Math.random() * 4) * FEED_PAGE_SIZE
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
    <Modal transparent visible={mounted} animationType="none" onRequestClose={onClose} statusBarTranslucent>
      <View style={styles.root}>
        <Animated.View style={[styles.backdrop, backdropStyle, { backgroundColor: "rgba(0,0,0,0.5)" }]}>
          <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="Close menu" />
        </Animated.View>

        {/* The web drawer is a *solid* panel — `.feed-drawer { background:
            var(--theme-surface-solid); backdrop-filter: none }` — not glass.
            That matters for everything inside it: the cards and buttons are
            only 4–7% white fills, which read as cards on a solid surface and
            vanish on a blur over the moving feed. */}
        <Animated.View
          style={[
            styles.panel,
            panelStyle,
            {
              width: drawerWidth,
              backgroundColor: ink.surface,
              borderRightColor: ink.borderStrong,
            },
          ]}
        >
          <ScrollView
            style={styles.scroll}
            contentContainerStyle={[
              styles.content,
              {
                paddingTop: insets.top + 18,
                paddingBottom: insets.bottom + 24,
              },
            ]}
            showsVerticalScrollIndicator={false}
            bounces={false}
          >
            <View style={[styles.head, { borderBottomColor: ink.border }]}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Open your profile"
                onPress={() => go("/profile")}
                style={({ pressed }) => [styles.identity, pressed && { backgroundColor: ink.fill2 }]}
              >
                <Avatar
                  authorId={userId ?? undefined}
                  size={48}
                  imageUrl={profile?.avatar_url ?? undefined}
                  ring
                />
                <View style={styles.identityText}>
                  <View style={styles.nameLine}>
                    <Text style={[styles.identityName, { color: ink.text }]} numberOfLines={1}>
                      {anonymousName}
                    </Text>
                    {creator ? (
                      <LinearGradient
                        colors={["#22d3ee", "#a855f7"]}
                        start={{ x: 0, y: 0 }}
                        end={{ x: 1, y: 1 }}
                        style={styles.creatorBadge}
                      >
                        <Ionicons name="checkmark" size={10} color="#05050a" />
                        <Text style={styles.creatorText}>Creator</Text>
                      </LinearGradient>
                    ) : null}
                  </View>
                  <Text style={[styles.identityHandle, { color: ink.muted }]} numberOfLines={1}>
                    {profile?.username ? `@${profile.username}` : "@whisper"}
                  </Text>
                </View>
              </Pressable>

              {coins !== null ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`${coins} Whisper coins, open the coin store`}
                  onPress={() => go("/coins")}
                  style={({ pressed }) => [styles.coinRow, pressed && { backgroundColor: ink.fill2 }]}
                >
                  <View style={styles.coinIcon}>
                    <GhostMark size={10} />
                  </View>
                  <Text style={[styles.coinValue, { color: ink.text }]}>{coins}</Text>
                  <Text style={[styles.coinLabel, { color: ink.muted }]}>{coins === 1 ? "coin" : "coins"}</Text>
                </Pressable>
              ) : null}
            </View>

            <View style={styles.discoveryWrap}>
              <View style={[styles.discoveryCard, { backgroundColor: ink.card, borderColor: ink.discoveryBorder }]}>
                {/* radial-gradient(118% 132% at 100% 0%, purple 22%, transparent 62%) */}
                <LinearGradient
                  pointerEvents="none"
                  colors={isDark ? ["rgba(139,92,246,0.30)", "rgba(139,92,246,0.10)", "rgba(139,92,246,0)"] : ["rgba(109,63,224,0.22)", "rgba(109,63,224,0.06)", "rgba(109,63,224,0)"]}
                  locations={[0, 0.38, 0.66]}
                  start={{ x: 1, y: 0 }}
                  end={{ x: 0.1, y: 1 }}
                  style={StyleSheet.absoluteFill}
                />
                {/* linear-gradient(152deg, pink 9%, transparent 58%) */}
                <LinearGradient
                  pointerEvents="none"
                  colors={isDark ? ["rgba(236,72,153,0.10)", "rgba(236,72,153,0)"] : ["rgba(236,72,153,0.08)", "rgba(236,72,153,0)"]}
                  locations={[0, 0.58]}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 0.7, y: 1 }}
                  style={StyleSheet.absoluteFill}
                />
                <View pointerEvents="none" style={styles.sparkOne}>
                  <Ionicons name="sparkles-outline" size={18} color="#8b5cf6" />
                </View>
                <View pointerEvents="none" style={styles.sparkTwo}>
                  <Ionicons name="heart-outline" size={15} color="#ec4899" />
                </View>

                <View style={styles.discoveryHead}>
                  <Text style={styles.discoveryEyebrow}>Today's question</Text>
                  <View style={styles.liveDot} />
                </View>
                <Text style={[styles.discoveryQuestion, { color: ink.text }]}>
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
                    <LinearGradient
                      colors={["#22d3ee", "#a855f7"]}
                      start={{ x: 0, y: 0 }}
                      end={{ x: 1, y: 1 }}
                      style={StyleSheet.absoluteFill}
                    />
                    <Ionicons name="create-outline" size={14} color="#05050a" />
                    <Text style={styles.answerText}>Answer anonymously</Text>
                  </Pressable>

                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Surprise me"
                    onPress={() => void surprise()}
                    disabled={surprising}
                    style={({ pressed }) => [
                      styles.surpriseButton,
                      { borderColor: ink.hairline, backgroundColor: ink.fill1 },
                      pressed && styles.pressedButton,
                      surprising && styles.disabledButton,
                    ]}
                  >
                    {surprising ? (
                      <Spinner size="small" color={ink.secondary} />
                    ) : (
                      <Ionicons name="dice-outline" size={14} color={ink.secondary} />
                    )}
                    <Text style={[styles.surpriseText, { color: ink.secondary }]}>Surprise me</Text>
                  </Pressable>
                </View>

                {spotlight ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Open the Whisper of the day"
                    onPress={() => go({ pathname: "/whisper-detail", params: { postId: spotlight.id } })}
                    style={[styles.spotlight, { borderColor: ink.hairline, backgroundColor: ink.fill1 }]}
                  >
                    <View style={styles.spotlightBadge}>
                      <CrownIcon size={12} color="#ec4899" />
                      <Text style={styles.spotlightLabel}>Whisper of the day</Text>
                    </View>
                    <Text style={[styles.spotlightBody, { color: ink.secondary }]} numberOfLines={2}>
                      {spotlight.body}
                    </Text>
                    {spotlightHeat > 0 ? (
                      <Text style={[styles.spotlightHeat, { color: ink.muted }]}>
                        {compactCount(spotlightHeat)} reactions
                      </Text>
                    ) : null}
                  </Pressable>
                ) : null}
              </View>
            </View>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Start a poll"
              onPress={() => go({ pathname: "/create-whisper", params: { poll: "1" } })}
              style={({ pressed }) => [
                styles.actionRow,
                { borderColor: ink.hairline, backgroundColor: ink.fill1 },
                pressed && { transform: [{ scale: 0.98 }], backgroundColor: ink.fill2 },
              ]}
            >
              <Ionicons name="bar-chart-outline" size={16} color="#8b5cf6" />
              <View style={styles.actionText}>
                <Text style={[styles.actionTitle, { color: ink.text }]}>Start a poll</Text>
                <Text style={[styles.actionSubtitle, { color: ink.muted }]}>Ask the feed to pick a side</Text>
              </View>
            </Pressable>

            {creator ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Create an official post"
                onPress={() => go("/creator")}
                style={({ pressed }) => [
                  styles.actionRow,
                  { borderColor: ink.hairline, backgroundColor: ink.fill1 },
                  pressed && { transform: [{ scale: 0.98 }], backgroundColor: ink.fill2 },
                ]}
              >
                <Ionicons name="megaphone-outline" size={16} color="#8b5cf6" />
                <View style={styles.actionText}>
                  <Text style={[styles.actionTitle, { color: ink.text }]}>Create official post</Text>
                  <Text style={[styles.actionSubtitle, { color: ink.muted }]}>Publish an announcement as Whisper</Text>
                </View>
              </Pressable>
            ) : null}

            <View style={[styles.navGroup, { borderTopColor: ink.border }]}>
              {PRIMARY_ROWS.map((row) => (
                <Pressable
                  key={row.label}
                  accessibilityRole="button"
                  accessibilityLabel={row.label}
                  onPress={() => {
                    if (row.home) {
                      vibrate("tap");
                      onClose();
                      onOpenHome?.();
                      return;
                    }
                    if (row.route) go(row.route);
                  }}
                  style={({ pressed }) => [styles.navRow, pressed && { backgroundColor: ink.fill2 }]}
                >
                  <Ionicons name={row.icon} size={19} color={ink.secondary} />
                  <Text style={[styles.navLabel, { color: ink.text }]}>{row.label}</Text>
                </Pressable>
              ))}
            </View>

            <View style={[styles.navGroup, styles.footerGroup, { borderTopColor: ink.border }]}>
              {FOOTER_ROWS.map((row) => (
                <Pressable
                  key={row.label}
                  accessibilityRole="button"
                  accessibilityLabel={row.label}
                  onPress={() => row.route && go(row.route)}
                  style={({ pressed }) => [styles.navRow, styles.quietRow, pressed && { backgroundColor: ink.fill2 }]}
                >
                  {row.label === "Whisper+" ? (
                    <CrownIcon size={18} color={ink.muted} />
                  ) : (
                    <Ionicons name={row.icon} size={18} color={ink.muted} />
                  )}
                  <Text style={[styles.quietLabel, { color: ink.secondary }]}>{row.label}</Text>
                </Pressable>
              ))}
            </View>
          </ScrollView>
        </Animated.View>
      </View>
    </Modal>
  );
}

/* The web's tokens for this surface, verbatim from globals.css:
   `--theme-surface-solid`, `--theme-border(-strong)`, `--theme-card`,
   `--theme-text(-secondary|-muted)`, `--fill-1/2`, `--hairline`, and the
   `.feed-discovery` border (accent purple at 24% over the border). */
const DARK = {
  surface: "#17171e",
  border: "#242429",
  borderStrong: "#33333a",
  card: "#111114",
  discoveryBorder: "#3d3350",
  text: "#ffffff",
  secondary: "#b3b3c0",
  muted: "#7a7a8a",
  fill1: "rgba(255,255,255,0.05)",
  fill2: "rgba(255,255,255,0.09)",
  hairline: "rgba(255,255,255,0.12)",
};

const LIGHT = {
  surface: "#ffffff",
  border: "#e3e6f2",
  borderStrong: "#cfd4e8",
  card: "#ffffff",
  discoveryBorder: "#d6ccf5",
  text: "#16172c",
  secondary: "#4b5273",
  muted: "#767d9d",
  fill1: "rgba(22,23,44,0.035)",
  fill2: "rgba(22,23,44,0.06)",
  hairline: "rgba(22,23,44,0.1)",
};

const makeStyles = () =>
  StyleSheet.create({
    root: { flex: 1 },
    backdrop: { ...StyleSheet.absoluteFillObject },
    panel: {
      position: "absolute",
      left: 0,
      top: 0,
      bottom: 0,
      borderRightWidth: 1,
      overflow: "hidden",
      shadowColor: "#000000",
      shadowOpacity: 0.28,
      shadowRadius: 24,
      shadowOffset: { width: 8, height: 0 },
      elevation: 16,
    },
    scroll: { flex: 1 },
    content: { flexGrow: 1, paddingHorizontal: 14 },
    head: {
      gap: 8,
      paddingBottom: 16,
      borderBottomWidth: 1,
    },
    identity: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      marginHorizontal: -8,
      padding: 8,
      borderRadius: 24,
    },
    identityText: { flex: 1, minWidth: 0, gap: 2 },
    nameLine: { flexDirection: "row", alignItems: "center", gap: 6, minWidth: 0 },
    identityName: { fontSize: 16, fontWeight: "800", letterSpacing: -0.16, flexShrink: 1, textTransform: "none" },
    creatorBadge: {
      flexDirection: "row",
      alignItems: "center",
      gap: 3,
      height: 18,
      paddingLeft: 6,
      paddingRight: 7,
      borderRadius: 999,
      overflow: "hidden",
    },
    creatorText: {
      color: "#05050a",
      fontSize: 10,
      fontWeight: "800",
      letterSpacing: 0.2,
      textTransform: "uppercase",
    },
    identityHandle: { fontSize: 13, fontWeight: "600", textTransform: "none" },
    coinRow: {
      alignSelf: "flex-start",
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      marginLeft: -6,
      paddingVertical: 5,
      paddingHorizontal: 8,
      borderRadius: 999,
    },
    coinIcon: {
      width: 14,
      height: 14,
      borderRadius: 7,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: "#8b5cf6",
    },
    coinValue: { fontSize: 13, fontWeight: "800", fontVariant: ["tabular-nums"], textTransform: "none" },
    coinLabel: { fontSize: 13, fontWeight: "600", textTransform: "none" },
    discoveryWrap: { paddingTop: 16 },
    discoveryCard: {
      position: "relative",
      overflow: "hidden",
      borderRadius: 32,
      borderWidth: 1,
      paddingHorizontal: 17,
      paddingTop: 16,
      paddingBottom: 17,
    },
    /* Both ornaments live in the card's top-right corner; the eyebrow row and
       the question reserve that corner (`paddingRight`) so no text ever runs
       under them, however long the question is. */
    sparkOne: { position: "absolute", right: 16, top: 14 },
    sparkTwo: { position: "absolute", right: 22, top: 40 },
    discoveryHead: { flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 8, paddingRight: 44 },
    discoveryEyebrow: {
      color: "#8b5cf6",
      fontSize: 11,
      fontWeight: "800",
      letterSpacing: 0.99,
      textTransform: "uppercase",
    },
    liveDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: "#ec4899" },
    discoveryQuestion: {
      maxWidth: 270,
      paddingRight: 44,
      marginBottom: 15,
      fontSize: 17,
      lineHeight: 22,
      fontWeight: "800",
      letterSpacing: -0.26,
      textTransform: "none",
    },
    actions: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
    answerButton: {
      height: 36,
      borderRadius: 999,
      overflow: "hidden",
      flexDirection: "row",
      alignItems: "center",
      gap: 7,
      paddingHorizontal: 14,
    },
    answerText: { color: "#05050a", fontSize: 13, fontWeight: "800", textTransform: "none" },
    surpriseButton: {
      height: 36,
      borderRadius: 999,
      borderWidth: 1,
      flexDirection: "row",
      alignItems: "center",
      gap: 7,
      paddingHorizontal: 14,
    },
    surpriseText: { fontSize: 13, fontWeight: "800", textTransform: "none" },
    spotlight: {
      marginTop: 15,
      paddingVertical: 12,
      paddingHorizontal: 14,
      borderRadius: 24,
      borderWidth: 1,
    },
    spotlightBadge: { flexDirection: "row", alignItems: "center", gap: 6, marginBottom: 7 },
    spotlightLabel: {
      color: "#ec4899",
      fontSize: 11,
      fontWeight: "800",
      letterSpacing: 0.66,
      textTransform: "uppercase",
    },
    spotlightBody: { fontSize: 13, lineHeight: 19, textTransform: "none" },
    spotlightHeat: { marginTop: 7, fontSize: 11, fontWeight: "700", textTransform: "none" },
    actionRow: {
      marginTop: 10,
      minHeight: 46,
      borderRadius: 24,
      borderWidth: 1,
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      paddingVertical: 12,
      paddingHorizontal: 14,
    },
    actionText: { flex: 1, minWidth: 0, gap: 1 },
    actionTitle: { fontSize: 14, fontWeight: "800", textTransform: "none" },
    actionSubtitle: { fontSize: 12, fontWeight: "600", textTransform: "none" },
    navGroup: {
      borderTopWidth: 1,
      paddingTop: 12,
      marginTop: 12,
    },
    footerGroup: { marginTop: "auto", paddingTop: 12 },
    navRow: {
      minHeight: 46,
      marginHorizontal: -8,
      paddingHorizontal: 8,
      borderRadius: 20,
      flexDirection: "row",
      alignItems: "center",
      gap: 15,
    },
    navLabel: { fontSize: 15, fontWeight: "800", textTransform: "none" },
    quietRow: { minHeight: 42 },
    quietLabel: { fontSize: 14, fontWeight: "700", textTransform: "none" },
    pressedButton: { transform: [{ scale: 0.96 }] },
    disabledButton: { opacity: 0.6 },
  });
