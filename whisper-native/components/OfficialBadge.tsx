import { StyleSheet, Text, View } from "react-native";

import { OFFICIAL_IDENTITY } from "@/lib/creator";
import { COLORS } from "@/lib/theme";

/** Gold star reserved for the trusted official identity. */
export function OfficialBadge({
  size = "compact",
  label = OFFICIAL_IDENTITY.badge,
}: {
  size?: "compact" | "sm" | "md";
  label?: string;
}) {
  const title = `${OFFICIAL_IDENTITY.name} ${label}`;
  return (
    <View accessibilityRole="image" accessibilityLabel={title} style={styles.row}>
      <View style={styles.seal}>
        <Text style={styles.star}>★</Text>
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
  row: { flexDirection: "row", alignItems: "center", gap: 4, flexShrink: 0 },
  seal: {
    width: 20,
    height: 20,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(255,215,0,0.15)",
    borderWidth: 1,
    borderColor: "rgba(255,215,0,0.4)",
  },
  star: { fontSize: 12, color: "#FFD700", lineHeight: 18 },
  label: { color: COLORS.warning, fontSize: 10, fontWeight: "900", letterSpacing: 0.2, textTransform: "uppercase" },
  labelMd: { fontSize: 11 },
});

export default OfficialBadge;
