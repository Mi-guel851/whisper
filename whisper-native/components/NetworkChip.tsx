import React from "react";
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";

import { GlassPill } from "@/components/glass/GlassSurface";
import { useNetworkState } from "@/lib/net";
import { COLORS, RADIUS, useStyles } from "@/lib/theme";

/**
 * THE NETWORK CHIP — one vocabulary for ONLINE / OFFLINE / RECONNECTING /
 * SYNCING, worn by every screen that reads from the cache.
 *
 * It renders nothing while the radio is healthy: a connection indicator on a
 * connected app is noise. When the state is anything else the user gets one
 * small pill that says which of the three situations they are in, in the same
 * words in every screen — so "Offline" on the inbox means the same thing as
 * "Offline" on the home screen, and "Syncing" explains why a message is wearing
 * a clock.
 *
 * Placement is up to the host screen (header, list head, above the composer);
 * the chip only owns its own look and its own accessibility label.
 */
function NetworkChipImpl({
  /** Adds the queue count to the label — used above the composer. */
  pendingCount = 0,
  style,
}: {
  pendingCount?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const styles = useStyles(makeStyles);
  const network = useNetworkState();

  if (network === "online") return null;

  const label =
    network === "offline"
      ? pendingCount > 0
        ? `Offline · ${pendingCount} waiting`
        : "Offline"
      : network === "reconnecting"
        ? "Reconnecting…"
        : "Syncing…";

  return (
    <GlassPill
      style={[styles.chip, style]}
      accessibilityRole="text"
      accessibilityLabel={label}
    >
      <View style={[styles.dot, network === "offline" ? styles.dotOffline : styles.dotBusy]} />
      <Text allowFontScaling={false} style={styles.text}>
        {label}
      </Text>
    </GlassPill>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    chip: {
      flexDirection: "row",
      alignItems: "center",
      gap: 5,
      height: 26,
      paddingHorizontal: 9,
      borderRadius: RADIUS.pill,
    },
    dot: { width: 6, height: 6, borderRadius: 3 },
    dotOffline: { backgroundColor: COLORS.danger },
    dotBusy: { backgroundColor: COLORS.warning },
    text: { color: COLORS.muted, fontSize: 10.5, fontWeight: "800" },
  });

/* MEMOIZED: this component renders on many screens, so a parent state
   tick must not repaint it when its props are unchanged. */
export const NetworkChip = React.memo(NetworkChipImpl);
