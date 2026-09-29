import { useId } from "react";
import { Text, View } from "react-native";
import Svg, { Defs, LinearGradient, Path, Stop } from "react-native-svg";

/** Sixteen-scallop seal used by the web app's verified identity badge. */
const SEAL_PATH =
  "M12 2 A2.419 2.419 0 0 1 15.827 2.761 A2.419 2.419 0 0 1 19.071 4.929 " +
  "A2.419 2.419 0 0 1 21.239 8.173 A2.419 2.419 0 0 1 22 12 " +
  "A2.419 2.419 0 0 1 21.239 15.827 A2.419 2.419 0 0 1 19.071 19.071 " +
  "A2.419 2.419 0 0 1 15.827 21.239 A2.419 2.419 0 0 1 12 22 " +
  "A2.419 2.419 0 0 1 8.173 21.239 A2.419 2.419 0 0 1 4.929 19.071 " +
  "A2.419 2.419 0 0 1 2.761 15.827 A2.419 2.419 0 0 1 2 12 " +
  "A2.419 2.419 0 0 1 2.761 8.173 A2.419 2.419 0 0 1 4.929 4.929 " +
  "A2.419 2.419 0 0 1 8.173 2.761 A2.419 2.419 0 0 1 12 2 Z";

/**
 * Server-verified members keep the violet seal. The official Whisper identity
 * uses the separate gold star mark; the caller must identify that identity from
 * trusted profile/feed data rather than an editable display name.
 */
export function VerifiedBadge({
  size = 18,
  label,
  official = false,
}: {
  size?: number;
  label?: string;
  official?: boolean;
}) {
  const gradientId = `whisperVerified${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const badgeSize = official ? Math.max(20, size) : size;

  if (official) {
    return (
      <View
        accessibilityRole="image"
        accessibilityLabel={label ?? "Official Whisper account"}
        style={{
          width: badgeSize,
          height: badgeSize,
          flexShrink: 0,
          borderRadius: badgeSize / 2,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: "rgba(255,215,0,0.15)",
          borderWidth: 1,
          borderColor: "rgba(255,215,0,0.4)",
        }}
      >
        <Text style={{ color: "#FFD700", fontSize: Math.max(11, badgeSize * 0.62), lineHeight: badgeSize, fontWeight: "900" }}>★</Text>
      </View>
    );
  }

  return (
    <View
      accessibilityRole="image"
      accessibilityLabel={label ?? "Verified on Whisper"}
      style={{ width: size, height: size, flexShrink: 0 }}
    >
      <Svg width={size} height={size} viewBox="0 0 24 24">
        <Defs>
          <LinearGradient id={gradientId} x1="0" y1="0" x2="1" y2="1">
            <Stop offset="0" stopColor="#c084fc" />
            <Stop offset="0.55" stopColor="#8b5cf6" />
            <Stop offset="1" stopColor="#6d28d9" />
          </LinearGradient>
        </Defs>
        <Path d={SEAL_PATH} fill={`url(#${gradientId})`} />
        <Path
          d="M7.6 12.5 10.7 15.6 16.6 9"
          fill="none"
          stroke="#ffffff"
          strokeWidth={2.6}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </Svg>
    </View>
  );
}
