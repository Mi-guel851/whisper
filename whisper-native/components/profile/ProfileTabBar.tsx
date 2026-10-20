import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { Image } from "expo-image";
import { Pressable, StyleSheet, Text, View } from "react-native";
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from "react-native-reanimated";

import { FrostPanel } from "@/components/glass/FrostPanel";
import { formatCount } from "@/lib/format";
import { vibrate } from "@/lib/haptics";
import { COLORS, useStyles, SPRINGS } from "@/lib/theme";

/**
 * The profile content chrome: the tab bar and the compact card the tabs render.
 *
 * THE TAB BAR — a single pill with four segments (Whispers / Replies / Saved /
 * Media). Switching is a press, not a navigation, so content swaps in place
 * under the same scroll position root. The active segment is a brand-cyan
 * wash with a brand-cyan hairline and the theme's own ink — the same
 * wash-plus-accent treatment the public profile's tabs wear on the web.
 *
 * THE GRID CARD — the profile's compact rendering of a whisper: the body at
 * four lines maximum, a footer of the two counts that matter (reactions and
 * replies), and two gestures:
 *
 *   tap          → the whisper's thread (`/whisper-detail`)
 *   long-press   → the owner's menu (share, delete) on your own profile
 *
 * Replies render the same card under a reply attribution header with a native
 * return icon, so a reply is recognisable without opening it. Media renders as a three-column cell
 * that opens the same thread, where the photo's claim/unlock flow lives.
 */

export type ProfileTabKey = "whispers" | "replies" | "saved" | "media";

export const PROFILE_TABS: { key: ProfileTabKey; label: string }[] = [
  { key: "whispers", label: "Whispers" },
  { key: "replies", label: "Replies" },
  { key: "saved", label: "Saved" },
  { key: "media", label: "Media" },
];

export function ProfileTabBar({
  active,
  tabs = PROFILE_TABS,
  onChange,
}: {
  active: ProfileTabKey;
  tabs?: { key: ProfileTabKey; label: string }[];
  onChange: (key: ProfileTabKey) => void;
}) {
  const styles = useStyles(makeStyles);

  return (
    <View style={styles.wrap}>
      <FrostPanel variant="subtle" pointerEvents="none" style={StyleSheet.absoluteFill} />
      {tabs.map((tab) => {
        const isActive = tab.key === active;
        return (
          <Pressable
            key={tab.key}
            onPress={() => {
              vibrate("tap");
              onChange(tab.key);
            }}
            style={[styles.tab, isActive && styles.tabActive]}
            accessibilityRole="tab"
            accessibilityState={{ selected: isActive }}
            accessibilityLabel={tab.label}
          >
            <Text style={[styles.tabText, isActive && styles.tabTextActive]} numberOfLines={1}>
              {tab.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/**
 * The compact whisper card. `header` is the reply attribution line; `body` is
 * the whisper itself; the footer is reactions + replies, straight from the
 * same columns the feed card reads.
 */
export function ProfileGridCard({
  body,
  likeCount = 0,
  replyCount = 0,
  hasMedia = false,
  header,
  headerIcon,
  pinned = false,
  onPress,
  onLongPress,
}: {
  body: string;
  likeCount?: number | null;
  replyCount?: number | null;
  hasMedia?: boolean;
  /** Attribution line above the body, paired with a native icon. */
  header?: string | null;
  headerIcon?: keyof typeof Ionicons.glyphMap;
  /** This whisper opens the profile (`lib/pinCore.ts` chose it). Renders its
      own line above any attribution, so a pinned reply keeps both. */
  pinned?: boolean;
  onPress: () => void;
  /** Owner menu on the user's own profile (share / delete). */
  onLongPress?: () => void;
}) {
  const styles = useStyles(makeStyles);
  const scale = useSharedValue(1);
  const animatedStyle = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));

  return (
    <Pressable
      style={styles.card}
      onPress={() => {
        vibrate("tap");
        onPress();
      }}
      onPressIn={() => { scale.value = withSpring(0.95, SPRINGS.snappy); }}
      onPressOut={() => { scale.value = withSpring(1, SPRINGS.snappy); }}
      onLongPress={
        onLongPress
          ? () => {
              vibrate("select");
              onLongPress();
            }
          : undefined
      }
      accessibilityRole="button"
      accessibilityLabel={[pinned ? "Pinned" : null, header, body].filter(Boolean).join(". ")}
    >
      <FrostPanel variant="subtle" pointerEvents="none" style={StyleSheet.absoluteFill} />
      <Animated.View style={[{ flex: 1, gap: 8 }, animatedStyle]}>
        {pinned ? (
          <View style={styles.pinnedRow}>
            <Ionicons name="pin" size={11} color={COLORS.cyan} />
            <Text style={styles.pinnedText} numberOfLines={1}>Pinned</Text>
          </View>
        ) : null}
        {header ? (
          <View style={styles.replyHeaderRow}>
            {headerIcon ? <Ionicons name={headerIcon} size={12} color={COLORS.cyan} /> : null}
            <Text style={styles.replyHeader} numberOfLines={1}>{header}</Text>
          </View>
        ) : null}
        <View style={styles.bodyRow}>
          <Text style={styles.body} numberOfLines={4}>
            {body}
          </Text>
          {hasMedia ? <Ionicons name="image-outline" size={12} color={COLORS.subtle} /> : null}
        </View>
        <View style={styles.footer}>
          <View style={styles.count}>
            <Ionicons name="heart" size={11} color={COLORS.subtle} />
            <Text style={styles.countText}>{formatCount(likeCount)}</Text>
          </View>
          <View style={styles.count}>
            <Ionicons name="chatbubble-ellipses" size={11} color={COLORS.subtle} />
            <Text style={styles.countText}>{formatCount(replyCount)}</Text>
          </View>
        </View>
      </Animated.View>
    </Pressable>
  );
}

/** The media tab's three-column cell. Opens the thread, where the photo's
    view-once claim and unlock flow already live. */
export function MediaCell({ uri, onPress }: { uri: string | null; onPress: () => void }) {
  const styles = useStyles(makeStyles);
  const scale = useSharedValue(1);
  const animatedStyle = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));

  return (
    <Pressable
      style={styles.mediaCell}
      onPress={() => {
        vibrate("tap");
        onPress();
      }}
      onPressIn={() => { scale.value = withSpring(0.95, SPRINGS.snappy); }}
      onPressOut={() => { scale.value = withSpring(1, SPRINGS.snappy); }}
      accessibilityRole="button"
      accessibilityLabel="Open whisper"
    >
      <Animated.View style={[{ flex: 1 }, animatedStyle]}>
        {uri ? (
          <Image source={{ uri }} style={styles.mediaImage} contentFit="cover" transition={140} />
        ) : (
          <View style={styles.mediaFallback}>
            <Ionicons name="image-outline" size={18} color={COLORS.subtle} />
          </View>
        )}
      </Animated.View>
    </Pressable>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    wrap: {
      flexDirection: "row",
      backgroundColor: "transparent",
      borderWidth: 1,
      borderColor: COLORS.border,
      borderRadius: 14,
      overflow: "hidden",
      padding: 4,
    },
    tab: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      paddingVertical: 7,
      paddingHorizontal: 2,
      borderRadius: 9,
      borderWidth: 1,
      borderColor: "transparent",
    },
    tabActive: {
      backgroundColor: COLORS.cyanSoft,
      borderColor: COLORS.cyan,
    },
    tabText: {
      color: COLORS.subtle,
      fontSize: 11,
      fontWeight: "600",
    },
    // The active chip keeps the theme's own ink and only gains weight — the web
    // never paints a tab label with the ramp.
    tabTextActive: {
      fontWeight: "800",
      color: COLORS.text,
    },

    card: {
      flex: 1,
      overflow: "hidden",
      backgroundColor: "transparent",
      borderWidth: 1,
      borderColor: COLORS.border,
      borderRadius: 14,
      padding: 14,
      gap: 8,
    },
    pinnedRow: { flexDirection: "row", alignItems: "center", gap: 4 },
    pinnedText: {
      color: COLORS.cyan,
      opacity: 0.85,
      fontSize: 10.5,
      fontWeight: "700",
      letterSpacing: 0.3,
    },
    replyHeaderRow: { flexDirection: "row", alignItems: "center", gap: 4, minWidth: 0 },
    replyHeader: {
      flex: 1,
      color: COLORS.cyan,
      opacity: 0.75,
      fontSize: 10.5,
      fontWeight: "600",
    },
    bodyRow: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: 6,
    },
    body: {
      flex: 1,
      color: COLORS.textSoft,
      fontSize: 11,
      lineHeight: 16.5,
    },
    footer: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
    },
    count: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
    },
    countText: {
      color: COLORS.subtle,
      fontSize: 10,
      fontWeight: "600",
      fontVariant: ["tabular-nums"],
    },

    mediaCell: {
      flex: 1,
      aspectRatio: 1,
      borderRadius: 12,
      overflow: "hidden",
      backgroundColor: COLORS.card,
      borderWidth: 1,
      borderColor: COLORS.border,
    },
    mediaImage: {
      ...StyleSheet.absoluteFill,
    },
    mediaFallback: {
      ...StyleSheet.absoluteFill,
      alignItems: "center",
      justifyContent: "center",
    },
  });
