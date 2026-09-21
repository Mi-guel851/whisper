import { Image } from "expo-image";
import { StyleSheet, Text, View } from "react-native";

import { GradientText } from "./GradientText";
import { COLORS, useStyles } from "@/lib/theme";

/**
 * The wordmark.
 *
 * The same lockup as the website's `components/Logo.tsx`: the ghost, the word
 * "Whisper" — gradient here rather than solid white, which is the brief's
 * instruction and reads as the same material as every primary button — and the
 * "Anonymous Messaging" line under it.
 *
 * The ghost carries a cyan drop shadow, which on native is a tinted shadow on
 * iOS and nothing on Android (the platform has no coloured shadow). The mark is
 * legible either way; the glow is depth, not contrast.
 */
export function Logo({
  compact = false,
  showTagline = true,
}: {
  /** Header variant — smaller mark, tighter type. */
  compact?: boolean;
  showTagline?: boolean;
}) {
  const styles = useStyles(makeStyles);
  const size = compact ? 32 : 48;

  return (
    <View style={styles.row}>
      <Image
        source={require("../assets/ghost-mark.png")}
        style={[
          { width: size, height: size },
          {
            shadowColor: COLORS.cyan,
            shadowOpacity: 0.55,
            shadowRadius: 14,
            shadowOffset: { width: 0, height: 0 },
          },
        ]}
        contentFit="contain"
      />

      <View style={styles.textColumn}>
        <GradientText
          style={[styles.wordmark, compact ? { fontSize: 19 } : { fontSize: 30 }]}
        >
          Whisper
        </GradientText>

        {showTagline && (
          <Text style={[styles.tagline, compact && { fontSize: 11 }]}>Anonymous Messaging</Text>
        )}
      </View>
    </View>
  );
}

/** The mark on its own — used in the tab bar and by the official avatar. */
export function GhostMark({ size = 26, tintColor }: { size?: number; tintColor?: string }) {
  return (
    <Image
      source={require("../assets/ghost-mark.png")}
      style={{ width: size, height: size, tintColor }}
      contentFit="contain"
    />
  );
}

/**
 * The auth-screen brand mark: the ghost floating inside two soft circular
 * glow rings — no filled circle, no gradient plate, no black box. The rings
 * are border-only Views (cyan inner, violet outer) so the gradient background
 * shows straight through and the mark reads as lit, not framed.
 */
export function GhostGlow({ size = 64 }: { size?: number }) {
  return (
    <View style={{ width: size + 44, height: size + 44, alignItems: "center", justifyContent: "center" }}>
      <View
        pointerEvents="none"
        style={{
          position: "absolute",
          width: size + 44,
          height: size + 44,
          borderRadius: (size + 44) / 2,
          borderWidth: 1,
          borderColor: "rgba(168,85,247,0.16)",
        }}
      />
      <View
        pointerEvents="none"
        style={{
          position: "absolute",
          width: size + 22,
          height: size + 22,
          borderRadius: (size + 22) / 2,
          borderWidth: 1,
          borderColor: "rgba(34,211,238,0.20)",
        }}
      />
      <GhostMark size={size} />
    </View>
  );
}

const makeStyles = () => StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: 10 },
  textColumn: { justifyContent: "center" },
  wordmark: { fontWeight: "800", letterSpacing: -0.8 },
  tagline: { color: COLORS.purple, fontSize: 13, fontWeight: "600", marginTop: 1 },
});
