import { Ionicons } from "@expo/vector-icons";
import { BlurView } from "expo-blur";
import { BLUR_METHOD } from "@/lib/blur";
import { router } from "expo-router";
import React, { useEffect, useState } from "react";
import { Dimensions, Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import Animated, { Easing, useAnimatedStyle, useSharedValue, withSpring, withTiming } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Avatar } from "@/components/Avatar";
import { checkCreatorAccess } from "@/lib/creator";
import { FEED_PAGE_SIZE, fetchFeedPage, type FeedPost } from "@/lib/feed";
import { fetchProfile } from "@/lib/profile";
import { vibrate } from "@/lib/haptics";
import { useToast } from "@/lib/toast";
import { COLORS, GLASS, GLASS_LEVELS, RADIUS, glow, useStyles } from "@/lib/theme";
import type { Profile } from "@/lib/types";
import { fetchWallet } from "@/lib/coins";

/**
 * FEED DRAWER — the native port of the web app's `components/feed/FeedDrawer.tsx`.
 *
 * The feed header's avatar opens this panel sliding in from the LEFT edge,
 * X-style: identity up top, the discovery block (Daily Question, Whisper of
 * the Day, Surprise Me), the composer shortcuts (poll, official post), and the
 * nav rows the bottom bar has no room for. Every destination is an existing
 * native route.
 *
 *   identity header   avatar + name + @handle → /profile; coins → /coins
 *   discovery         Daily Question / Whisper of the Day / Surprise Me — the
 *                     same data the feed's spotlight card shows, passed in so
 *                     nothing refetches
 *   Start a poll      /create-whisper (the composer owns the poll builder)
 *   Create official   /creator, only when `is_whisper_creator` says yes
 *   nav               Profile / Friends / Discover / Saved / Your stats / Games
 *   footer            Whisper+ → /coins (the native coin store), Settings
 *
 * Why its own Modal instead of `Sheet`: a left drawer is pinned to the left
 * edge, full height, dismissed by pressing away — the opposite of every
 * centered dialog the Sheet hosts. Same call the web makes.
 */

const DRAWER_WIDTH = Math.min(Dimensions.get("window").width * 0.82, 340);

type NavRow = {
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  route: Parameters<typeof router.push>[0];
};

/* The web's PRIMARY_ROWS, mapped onto the native routes that already exist. */
const PRIMARY_ROWS: NavRow[] = [
  { label: "Profile", icon: "person-outline", route: "/profile" },
  { label: "Friends", icon: "people-outline", route: "/friends" },
  { label: "Discover", icon: "compass-outline", route: "/discover" },
  { label: "Saved posts", icon: "bookmark-outline", route: "/saved" },
  { label: "Your stats", icon: "stats-chart-outline", route: "/analytics" },
  { label: "Games", icon: "game-controller-outline", route: "/games" },
];

/* The web's FOOTER_ROWS. `/premium` has no native screen — the coin store is
   where Whisper+ money moves on the phone, so it lands there. */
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
}: {
  visible: boolean;
  onClose: () => void;
  userId: string | null;
  /** The feed's own daily question — same string the spotlight card shows. */
  question: string | null;
  /** The feed's own Whisper of the Day. */
  spotlight: FeedPost | null;
}) {
  const styles = useStyles(makeStyles);
  const insets = useSafeAreaInsets();
  const { showToast } = useToast();
  const progress = useSharedValue(0);
  const [mounted, setMounted] = useState(visible);

  const [profile, setProfile] = useState<Profile | null>(null);
  const [coins, setCoins] = useState<number | null>(null);
  const [creator, setCreator] = useState(false);
  const [surprising, setSurprising] = useState(false);

  useEffect(() => {
    if (visible) {
      setMounted(true);
      progress.value = withSpring(1, { damping: 20, stiffness: 210 });
      return;
    }
    progress.value = withTiming(0, { duration: 190, easing: Easing.in(Easing.quad) }, (finished) => {
      if (finished) setMounted(false);
    });
  }, [visible, progress]);

  /* The web re-reads the wallet, identity and the creator flag on every open. */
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
    /* Let the close animation own the frame before the push transitions. */
    requestAnimationFrame(() => router.push(route));
  };

  /* Surprise Me — a random post from a random page of the feed, opened in the
     detail screen. The same trick the web's surprise button plays. */
  const surprise = async () => {
    if (surprising) return;
    vibrate("select");
    setSurprising(true);
    const page = await fetchFeedPage(
      { sort: "for_you", topic: null, search: "" },
      Math.floor(Math.random() * 4) * FEED_PAGE_SIZE
    );
    const rows = page.rows.filter((row) => !row.parent_post_id);
    const pick = rows.length > 0 ? rows[Math.floor(Math.random() * rows.length)] : null;
    setSurprising(false);
    if (!pick) {
      showToast("Nothing to surprise you with yet.", { variant: "subtle" });
      return;
    }
    onClose();
    requestAnimationFrame(() =>
      router.push({ pathname: "/whisper-detail", params: { postId: pick.id } })
    );
  };

  const backdropStyle = useAnimatedStyle(() => ({ opacity: progress.value * 0.98 }));
  const panelStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: (1 - progress.value) * -DRAWER_WIDTH }],
  }));

  if (!mounted) return null;

  const strong = GLASS_LEVELS.strong;
  const isDark = GLASS.tint === "dark";

  return (
    <Modal transparent visible animationType="none" onRequestClose={onClose} statusBarTranslucent>
      <View style={styles.root}>
        <Animated.View style={[styles.backdrop, backdropStyle]}>
          <BlurView intensity={20} tint={GLASS.tint} experimentalBlurMethod={BLUR_METHOD} style={StyleSheet.absoluteFill} />
          <View
            style={[
              StyleSheet.absoluteFill,
              isDark ? { backgroundColor: "rgba(2,2,10,0.44)" } : { backgroundColor: "rgba(22,23,44,0.32)" },
            ]}
          />
          <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="Close menu" />
        </Animated.View>

        <Animated.View
          style={[
            styles.panel,
            panelStyle,
            {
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

          <ScrollView style={styles.scroll} contentContainerStyle={styles.content} showsVerticalScrollIndicator={false} bounces={false}>
            {/* ── IDENTITY ─────────────────────────────────────────── */}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Open your profile"
              onPress={() => go("/profile")}
              style={({ pressed }) => [styles.identity, pressed && { opacity: 0.75 }]}
            >
              <Avatar authorId={userId ?? undefined} size={48} imageUrl={profile?.avatar_url ?? undefined} ring={false} />
              <View style={styles.identityText}>
                <Text style={styles.identityName} numberOfLines={1}>
                  {profile?.display_name || "Your profile"}
                </Text>
                <Text style={styles.identityHandle} numberOfLines={1}>
                  {profile?.username ? `@${profile.username}` : "Whisper"}
                </Text>
              </View>
              <Ionicons name="chevron-forward" size={15} color={COLORS.subtle} />
            </Pressable>

            {coins !== null ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${coins} Whisper coins, open the coin store`}
                onPress={() => go("/coins")}
                style={({ pressed }) => [styles.coinRow, pressed && { opacity: 0.75 }]}
              >
                <Ionicons name="diamond" size={14} color={COLORS.cyan} />
                <Text style={styles.coinValue}>{coins.toLocaleString()}</Text>
                <Text style={styles.coinLabel}>{coins === 1 ? "coin" : "coins"}</Text>
              </Pressable>
            ) : null}

            {/* ── DISCOVERY ────────────────────────────────────────── */}
            {question ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Answer the daily question"
                onPress={() => go("/create-whisper")}
                style={({ pressed }) => [styles.discoveryCard, pressed && styles.pressedCard]}
              >
                <View style={styles.discoveryHead}>
                  <Ionicons name="sparkles-outline" size={13} color={COLORS.purple} />
                  <Text style={styles.discoveryEyebrow}>DAILY QUESTION</Text>
                </View>
                <Text style={styles.discoveryQuestion} numberOfLines={3}>
                  {question}
                </Text>
                <Text style={styles.discoveryAction}>Whisper your answer →</Text>
              </Pressable>
            ) : null}

            {spotlight ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Open the Whisper of the Day"
                onPress={() => go({ pathname: "/whisper-detail", params: { postId: spotlight.id } })}
                style={({ pressed }) => [styles.discoveryCard, pressed && styles.pressedCard]}
              >
                <View style={styles.discoveryHead}>
                  <Ionicons name="sunny-outline" size={13} color={COLORS.cyan} />
                  <Text style={styles.discoveryEyebrow}>WHISPER OF THE DAY</Text>
                </View>
                <Text style={styles.discoveryBody} numberOfLines={3}>
                  {spotlight.body}
                </Text>
                <Text style={styles.discoveryAction}>Read it →</Text>
              </Pressable>
            ) : null}

            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Surprise me with a random whisper"
              onPress={() => void surprise()}
              style={({ pressed }) => [styles.discoveryCard, pressed && styles.pressedCard]}
            >
              <View style={styles.discoveryHead}>
                <Ionicons name="dice-outline" size={13} color={COLORS.pink} />
                <Text style={styles.discoveryEyebrow}>SURPRISE ME</Text>
              </View>
              <Text style={styles.discoveryBody}>
                {surprising ? "Shuffling the deck…" : "A random whisper, straight from the feed."}
              </Text>
              <Text style={styles.discoveryAction}>{surprising ? "…" : "Roll the dice →"}</Text>
            </Pressable>

            {/* ── COMPOSER SHORTCUTS ───────────────────────────────── */}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Start a poll"
              onPress={() => go("/create-whisper")}
              style={({ pressed }) => [styles.actionRow, pressed && styles.pressedCard]}
            >
              <View style={[styles.actionIcon, { backgroundColor: "rgba(34,211,238,0.12)", borderColor: "rgba(34,211,238,0.24)" }]}>
                <Ionicons name="bar-chart-outline" size={16} color={COLORS.cyan} />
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
                <View style={[styles.actionIcon, { backgroundColor: "rgba(168,85,247,0.12)", borderColor: "rgba(168,85,247,0.24)" }]}>
                  <Ionicons name="megaphone-outline" size={16} color={COLORS.purple} />
                </View>
                <View style={styles.actionText}>
                  <Text style={styles.actionTitle}>Create official post</Text>
                  <Text style={styles.actionSubtitle}>Publish an announcement as Whisper</Text>
                </View>
              </Pressable>
            ) : null}

            {/* ── NAV ──────────────────────────────────────────────── */}
            <View style={styles.navGroup}>
              {PRIMARY_ROWS.map((row) => (
                <Pressable
                  key={row.label}
                  accessibilityRole="button"
                  accessibilityLabel={row.label}
                  onPress={() => go(row.route)}
                  style={({ pressed }) => [styles.navRow, pressed && styles.pressedCard]}
                >
                  <Ionicons name={row.icon} size={19} color={COLORS.textSoft} />
                  <Text style={styles.navLabel}>{row.label}</Text>
                </Pressable>
              ))}
            </View>

            <View style={[styles.navGroup, styles.navGroupFooter]}>
              {FOOTER_ROWS.map((row) => (
                <Pressable
                  key={row.label}
                  accessibilityRole="button"
                  accessibilityLabel={row.label}
                  onPress={() => go(row.route)}
                  style={({ pressed }) => [styles.navRow, pressed && styles.pressedCard]}
                >
                  <Ionicons name={row.icon} size={17} color={COLORS.muted} />
                  <Text style={styles.navLabelQuiet}>{row.label}</Text>
                </Pressable>
              ))}
            </View>
          </ScrollView>
        </Animated.View>
      </View>
    </Modal>
  );
}