import { Image, StyleSheet, Text, View } from "react-native";

import { COLORS, useStyles } from "@/lib/theme";

/**
 * The wordmark.
 *
 * The same lockup as the website's `components/Logo.tsx`: the ghost, the word
 * "Whisper" — gradient here rather than solid white, which is the brief's
 * instruction and reads as the same material as every primary button — and the
 * "Anonymous Messaging" line under it.
 *
 * The mark intentionally has no shadow of its own. Icons and logo assets must
 * not pick up a rectangular bitmap shadow; depth belongs to the glass container
 * or CTA that owns the mark, never to the transparent icon itself.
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
        style={{ width: size, height: size }}
        resizeMode="contain"
      />

      <View style={styles.textColumn}>
        <Text style={[styles.wordmark, compact ? { fontSize: 19 } : { fontSize: 30 }]}>
          Whisper
        </Text>

        {showTagline && (
          <Text style={[styles.tagline, compact && { fontSize: 11 }]}>Anonymous Messaging</Text>
        )}
      </View>
    </View>
  );
}

/** The mark on its own — used in the tab bar and by the official avatar.
 *  Core `Image` rather than expo-image: the bundled mark is tiny, and the
 *  core component is the one image surface the launch flow has already
 *  proven on every device before any auth screen mounts. */
export function GhostMark({ size = 26, tintColor }: { size?: number; tintColor?: string }) {
  return (
    <Image
      source={require("../assets/ghost-mark.png")}
      style={{ width: size, height: size, tintColor }}
      resizeMode="contain"
    />
  );
}

/**
 * The auth-screen brand mark: the ghost, plain. All glowing is off app-wide,
 * so the two luminous rings the mark once floated inside are gone; the box
 * geometry is unchanged so headers keep their spacing.
 */
export function GhostGlow({ size = 64 }: { size?: number }) {
  return (
    <View style={{ width: size + 44, height: size + 44, alignItems: "center", justifyContent: "center" }}>
      <GhostMark size={size} />
    </View>
  );
}

const makeStyles = () => StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: 10 },
  textColumn: { justifyContent: "center" },
  /* Theme ink: an uncolored Text is RN default black — invisible on the dark
     theme. The wordmark must read on every surface, both themes. */
  wordmark: { color: COLORS.text, fontWeight: "800", letterSpacing: -0.8 },
  tagline: { color: COLORS.purple, fontSize: 13, fontWeight: "600", marginTop: 1 },
});
