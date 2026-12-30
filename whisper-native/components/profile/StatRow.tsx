import { ProfileSurface } from "@/components/profile/ProfileSurface";
import { StyleSheet, Text, View } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";

import { formatCount } from "@/lib/format";
import { vibrate } from "@/lib/haptics";
import { COLORS, GLASS, useStyles, withAlpha } from "@/lib/theme";

/**
 * The profile stats strip.
 *
 * One full-width glass pill, three equal columns, and hairline dividers.
 * Numbers use the app's shared `formatCount` so a count here matches the feed.
 *
 * The social graph is the mutual `friends` table — there are no follower rows.
 * The three columns answer the profile questions the product exposes:
 * Whispers, Friends, and Reactions. The Friends column is tappable on the
 * owner's profile; the remaining columns render as plain numbers.
 * A `null` value means the count is still loading and renders as an em dash —
 * never as a fake zero.
 */

export type ProfileStat = {
  key: string;
  label: string;
  /** `null` = unknown/loading. `0` is a real answer and is shown as such. */
  value: number | null;
  onPress?: () => void;
  onPressIn?: () => void;
};

export function StatRow({ stats, appearance = "default" }: { stats: ProfileStat[]; appearance?: "own" | "default" }) {
  const styles = useStyles(makeStyles);

  return (
    <ProfileSurface radius={18} enabled={appearance === "own"}>
    <View style={[styles.wrap, appearance === "own" && { borderRadius: 18, paddingVertical: 0, borderWidth: 0, backgroundColor: COLORS.surfaceSolid }]}>
      {stats.map((stat, index) => {
        const column = (
          <View style={[styles.column, appearance === "own" && { paddingVertical: 14 }]} key={stat.key}>
            <Text style={[styles.value, appearance === "own" && { fontSize: 19 }]}>{stat.value === null ? "—" : formatCount(stat.value)}</Text>
            <Text style={styles.label} numberOfLines={1}>
              {stat.label}
            </Text>
          </View>
        );

        return (
          <View style={styles.slot} key={stat.key}>
            {stat.onPress ? (
              <Pressable
                style={styles.press}
                onPressIn={stat.onPressIn}
                onPress={() => {
                  vibrate("tap");
                  stat.onPress?.();
                }}
                accessibilityRole="button"
                accessibilityLabel={`${stat.label}: ${stat.value ?? 0}`}
              >
                {column}
              </Pressable>
            ) : (
              column
            )}
            {index < stats.length - 1 ? <View style={[styles.divider, appearance === "own" && { marginVertical: 0 }]} /> : null}
          </View>
        );
      })}
    </View>
    </ProfileSurface>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    wrap: {
      flexDirection: "row",
      alignItems: "stretch",
      backgroundColor: GLASS.card.bg,
      borderWidth: 1,
      borderColor: GLASS.card.border,
      borderRadius: 16,
      overflow: "hidden",
      paddingVertical: 12,
    },
    slot: {
      flex: 1,
      flexDirection: "row",
      alignItems: "stretch",
    },
    press: {
      flex: 1,
    },
    column: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: 2,
    },
    /* The web's stat strip separates its columns with a brand-blue hairline
       (`var(--brand-blue)` at 16%), not a neutral one — the strip is the one
       place the numbers are framed, so it carries the accent. Derived from the
       ramp, since RN has no `color-mix()`. */
    divider: {
      width: 1,
      backgroundColor: withAlpha(COLORS.cyan, 0.16),
      marginVertical: 2,
    },
    value: {
      color: COLORS.text,
      fontSize: 17,
      fontWeight: "700",
      fontVariant: ["tabular-nums"],
    },
    label: {
      color: COLORS.muted,
      fontSize: 11,
      fontWeight: "600",
      letterSpacing: 0.5,
      textTransform: "uppercase",
      marginTop: 3,
    },
  });
