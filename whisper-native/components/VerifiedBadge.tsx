import { useId } from "react";
import { View } from "react-native";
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
 * Premium Whisper verification seal: a scalloped rosette, not a tick in a
 * circle. The violet-magenta ramp follows Whisper's identity rather than the
 * generic blue used by other platforms. Render only from server-verified state.
 */
export function VerifiedBadge({
  size = 18,
  label = "Verified on Whisper",
}: {
  size?: number;
  label?: string;
}) {
  const gradientId = `whisperVerified${useId().replace(/[^a-zA-Z0-9]/g, "")}`;

  return (
    <View
      accessibilityRole="image"
      accessibilityLabel={label}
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
