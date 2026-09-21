import { BlurView } from "expo-blur";
import { BLUR_METHOD } from "@/lib/blur";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { formatCount } from "@/lib/format";
import { vibrate } from "@/lib/haptics";
import { GLASS, useStyles } from "@/lib/theme";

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
};

export function StatRow({ stats }: { stats: ProfileStat[] }) {
  const styles = useStyles(makeStyles);

  return (
    <View style={styles.wrap}>
      <BlurView intensity={GLASS.blurIntensity} tint={GLASS.tint} experimentalBlurMethod={BLUR_METHOD} style={StyleSheet.absoluteFill} />
      {stats.map((stat, index) => {
        const column = (
          <View style={styles.column} key={stat.key}>
            <Text style={styles.value}>{stat.value === null ? "—" : formatCount(stat.value)}</Text>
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
            {index < stats.length - 1 ? <View style={styles.divider} /> : null}
          </View>
        );
      })}
    </View>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    wrap: {
      flexDirection: "row",
      alignItems: "stretch",
      backgroundColor: "rgba(255,255,255,0.04)",
      borderWidth: 1,
      borderColor: "rgba(255,255,255,0.07)",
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
    divider: {
      width: 1,
      backgroundColor: "rgba(255,255,255,0.07)",
      marginVertical: 2,
    },
    value: {
      color: "#ffffff",
      fontSize: 16,
      fontWeight: "700",
      fontVariant: ["tabular-nums"],
    },
    label: {
      color: "rgba(255,255,255,0.4)",
      fontSize: 10,
      fontWeight: "600",
      letterSpacing: 0.5,
      textTransform: "uppercase",
      marginTop: 3,
    },
  });
