import { useId } from "react";
import { StyleSheet, Text, View } from "react-native";
import Svg, { Defs, LinearGradient, Path, Stop } from "react-native-svg";

import { OFFICIAL_IDENTITY } from "@/lib/creator";
import { COLORS } from "@/lib/theme";

const SEAL_PATH =
  "M12 2 A2.419 2.419 0 0 1 15.827 2.761 A2.419 2.419 0 0 1 19.071 4.929 " +
  "A2.419 2.419 0 0 1 21.239 8.173 A2.419 2.419 0 0 1 22 12 " +
  "A2.419 2.419 0 0 1 21.239 15.827 A2.419 2.419 0 0 1 19.071 19.071 " +
  "A2.419 2.419 0 0 1 15.827 21.239 A2.419 2.419 0 0 1 12 22 " +
  "A2.419 2.419 0 0 1 8.173 21.239 A2.419 2.419 0 0 1 4.929 19.071 " +
  "A2.419 2.419 0 0 1 2.761 15.827 A2.419 2.419 0 0 1 2 12 " +
  "A2.419 2.419 0 0 1 2.761 8.173 A2.419 2.419 0 0 1 4.929 4.929 " +
  "A2.419 2.419 0 0 1 8.173 2.761 A2.419 2.419 0 0 1 12 2 Z";

export function OfficialBadge({
  size = "compact",
  label = OFFICIAL_IDENTITY.badge,
}: {
  size?: "compact" | "sm" | "md";
  label?: string;
}) {
  const gradientId = `whisperOfficial${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const sealSize = size === "md" ? 20 : size === "sm" ? 16 : 14;
  const title = `${OFFICIAL_IDENTITY.name} ${label}`;

  return (
    <View accessibilityRole="image" accessibilityLabel={title} style={styles.row}>
      <View style={[styles.seal, { width: sealSize, height: sealSize }]}>
        <Svg width={sealSize} height={sealSize} viewBox="0 0 24 24">
          <Defs>
            <LinearGradient id={gradientId} x1="0" y1="0" x2="1" y2="1">
              <Stop offset="0" stopColor="#FEF3C7" />
              <Stop offset="0.34" stopColor="#FCD34D" />
              <Stop offset="0.68" stopColor="#F59E0B" />
              <Stop offset="1" stopColor="#B45309" />
            </LinearGradient>
          </Defs>
          <Path d={SEAL_PATH} fill={`url(#${gradientId})`} />
          <Path
            d="M7.6 12.5 10.7 15.6 16.6 9"
            fill="none"
            stroke="#fffdf7"
            strokeWidth={2.5}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </Svg>
      </View>
      {size !== "compact" ? (
        <Text style={[styles.label, size === "md" && styles.labelMd]} numberOfLines={1}>
          {label}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    flexShrink: 0,
  },
  seal: {
    alignItems: "center",
    justifyContent: "center",
  },
  label: {
    color: COLORS.warning,
    fontSize: 10,
    fontWeight: "900",
    letterSpacing: 0.2,
    textTransform: "uppercase",
  },
  labelMd: {
    fontSize: 11,
  },
});

export default OfficialBadge;
