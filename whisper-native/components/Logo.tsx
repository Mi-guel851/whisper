import { Image, StyleSheet, Text, View, type ImageStyle, type StyleProp } from "react-native";

import { COLORS, useStyles } from "@/lib/theme";

/**
 * The wordmark.
 *
 * The same lockup as the website's `components/Logo.tsx`: the brand mark, the
 * word "Whisper" — gradient here rather than solid white, which is the brief's
 * instruction and reads as the same material as every primary button — and the
 * "Anonymous Messaging" line under it.
 *
 * THE MARK IS `assets/brand-mark.png` (2026-12-28). The illustrated ghost it
 * replaces read as a toy next to the product it now sits on; the new mark is the
 * gradient speech-bubble ghost, drawn on a transparent field so it can be placed
 * on any surface — black chrome, white card, the auth ground — without the
 * gradient tile that used to be needed to hold the old bitmap.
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
      <BrandMark size={size} />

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

/**
 * THE BRAND MARK ON ITS OWN — the gradient speech-bubble ghost.
 *
 * Core `Image` rather than expo-image: the bundled mark is tiny, and the core
 * component is the one image surface the launch flow has already proven on every
 * device before any auth screen mounts.
 *
 * IT CANNOT BE TINTED, and that is deliberate. The mark is a two-colour gradient
 * inside a transparent field; a `tintColor` over it produces a flat silhouette of
 * the *bubble*, which is not the brand. Places that genuinely need a monochrome
 * glyph at status-bar sizes (notification rows, tiny in-button spinners) use the
 * vector `components/NotificationGhost`, which is the same ghost drawn as
 * geometry and tints cleanly.
 */
export function BrandMark({
  size = 26,
  style,
}: {
  size?: number;
  style?: StyleProp<ImageStyle>;
}) {
  return (
    <Image
      source={require("../assets/brand-mark.png")}
      style={[{ width: size, height: size }, style]}
      resizeMode="contain"
      accessibilityIgnoresInvertColors
    />
  );
}

/** @deprecated Use `BrandMark`. Kept so older imports keep compiling. */
export const GhostMark = BrandMark;

/**
 * The auth-screen brand mark: the mark, plain, with the breathing room the old
 * glow envelope used to provide. No tile, no ring, no gradient behind it — the
 * mark is the thing (see `components/ui/AuthBrand.tsx`).
 */
export function BrandGlow({ size = 64 }: { size?: number }) {
  return (
    <View style={{ width: size + 44, height: size + 44, alignItems: "center", justifyContent: "center" }}>
      <BrandMark size={size} />
    </View>
  );
}

/** @deprecated Use `BrandGlow`. */
export const GhostGlow = BrandGlow;

const makeStyles = () => StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: 10 },
  textColumn: { justifyContent: "center" },
  /* Theme ink: an uncolored Text is RN default black — invisible on the dark
     theme. The wordmark must read on every surface, both themes. */
  wordmark: { color: COLORS.text, fontWeight: "800", letterSpacing: -0.8 },
  tagline: { color: COLORS.purple, fontSize: 13, fontWeight: "600", marginTop: 1 },
});
