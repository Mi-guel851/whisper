import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { useSignInGate } from "@/components/SignInPrompt";
import { LinearGradient } from "expo-linear-gradient";
import * as Clipboard from "expo-clipboard";
import * as Sharing from "expo-sharing";
import { useCallback, useEffect, useRef, useState } from "react";
import { Platform, Pressable, Share, StyleSheet, Text, View } from "react-native";
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
} from "react-native-reanimated";

import { FrostPanel } from "@/components/glass/FrostPanel";
import { apiBase } from "@/lib/feed";
import { vibrate } from "@/lib/haptics";
import { COLORS, GLASS, GRADIENT_COLORS, GRADIENT_END, GRADIENT_START, useStyles } from "@/lib/theme";
import { useToast } from "@/lib/toast";
import { QRCodeSheet } from "./QRCodeSheet";
import { StreakChip } from "./StreakChip";

/**
 * SECTION 1 — THE ANONYMOUS LINK HERO.
 *
 * The first card on Home, above the fold: the one sentence Whisper exists for
 * is "share your link, receive anonymous messages", so the card leads with the
 * link itself rather than with ambient welcome copy.
 *
 *   greeting   "Good evening," — small, muted accent ink, time-of-day aware
 *   name       the signed-in display name, bold, beside a slowly rotating
 *              sparkle — the ⚡'s successor, drawn in the brand violet
 *   sub        "Share your link — get anonymous messages from anyone"
 *   field      `whisper.app/ask/<name>` in monospace + Copy → "Copied!"
 *   actions    "Share link" (brand ramp, native share sheet) and
 *              "QR code" (outlined, opens the QR sheet)
 *
 * SURFACE: frosted liquid glass (`FrostPanel` prominent, chrome-tier blur) over
 * the home scroll — the same Expo blur every other card on this screen now
 * wears — with a purple-tinted hairline and 18px radius. Under Reduce
 * Transparency `GlassSurface` drops to the opaque theme surface, so contrast
 * never depends on the blur alone.
 *
 * The streak chip keeps its home in the hero's top row — the daily check-in
 * must stay one tap from the first screen on both platforms.
 */

const MONO = Platform.select({ ios: "Menlo", android: "monospace", default: "monospace" });

/**
 * The sparkling star beside the name: one brand-violet sparkles glyph turning
 * a full revolution every seven seconds. Reduce-motion users get the same
 * glyph standing still — the sparkle is decoration, never information.
 */
function RotatingSparkle({ size = 18 }: { size?: number }) {
  const progress = useSharedValue(0);
  const reduced = useReducedMotion();

  useEffect(() => {
    if (reduced) return;
    progress.value = withRepeat(withTiming(1, { duration: 7000, easing: Easing.linear }), -1, false);
    return () => {
      progress.value = 0;
    };
  }, [progress, reduced]);

  const spin = useAnimatedStyle(() => ({
    transform: [{ rotate: `${progress.value * 360}deg` }],
  }));

  return (
    <Animated.View style={spin} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Ionicons name="sparkles" size={size} color={COLORS.violet} />
    </Animated.View>
  );
}

/** "Good morning," / "Good afternoon," / "Good evening," — by local hour. */
export function greetingFor(date: Date): string {
  const hour = date.getHours();
  if (hour >= 5 && hour < 12) return "Good morning,";
  if (hour >= 12 && hour < 17) return "Good afternoon,";
  return "Good evening,";
}

export function AnonymousLinkHero({
  displayName,
  username,
}: {
  displayName?: string | null;
  username?: string | null;
}) {
  const styles = useStyles(makeStyles);
  const { showToast } = useToast();
  const { gate, prompt } = useSignInGate();
  const [greeting, setGreeting] = useState(() => greetingFor(new Date()));
  const [copied, setCopied] = useState(false);
  const [qrOpen, setQrOpen] = useState(false);
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  /* A Home tab left open across midnight should not greet the morning with
     "Good evening," — re-stamp on mount and every five minutes. */
  useEffect(() => {
    const timer = setInterval(() => setGreeting(greetingFor(new Date())), 5 * 60_000);
    return () => clearInterval(timer);
  }, []);

  useEffect(
    () => () => {
      if (copiedTimer.current) clearTimeout(copiedTimer.current);
    },
    []
  );

  const name = (displayName || username || "friend").split(/\s+/)[0];
  const link = username ? `${apiBase()}/u/${username}` : null;
  const displayPath = username ? `whisper.app/ask/${username}` : null;

  const copyLink = useCallback(async () => {
    if (!link) return;
    vibrate("tap");
    try {
      await Clipboard.setStringAsync(link);
      setCopied(true);
      if (copiedTimer.current) clearTimeout(copiedTimer.current);
      copiedTimer.current = setTimeout(() => setCopied(false), 1800);
    } catch {
      showToast("Couldn't copy that link.", { variant: "error" });
    }
  }, [link, showToast]);

  const shareLink = useCallback(async () => {
    if (!link) return;
    vibrate("tap");
    try {
      /* Expo Sharing owns the sheet when the platform provides it; the RN
         Share API is the fallback for shells without the module. */
      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(link, {
          mimeType: "text/plain",
          dialogTitle: "Share your Whisper link",
        });
        return;
      }
      await Share.share({ message: `Send me an anonymous whisper 👻 ${link}`, url: link });
    } catch {
      /* A dismissed sheet is not an error worth a toast. */
    }
  }, [link]);

  return (
    <FrostPanel
      variant="prominent"
      chrome
      style={[styles.card, { borderColor: GLASS.tint === "dark" ? "#3d1a6e" : "rgba(109, 63, 224, 0.28)" }]}
    >
      <View style={styles.inner}>
        <View style={styles.topRow}>
          <Text style={styles.greeting}>{greeting}</Text>
          <StreakChip />
        </View>

        <View style={styles.titleRow}>
          <Text style={styles.title} numberOfLines={1}>
            {name}
          </Text>
          <RotatingSparkle />
        </View>
        <Text style={styles.sub}>Share your link — get anonymous messages from anyone</Text>

        {displayPath ? (
          <View style={styles.linkRow}>
            <Text style={styles.linkText} numberOfLines={1}>
              {displayPath}
            </Text>
            <Pressable
              style={({ pressed }) => [styles.copyBtn, pressed && styles.pressed]}
              onPress={() => gate("To copy your whisper link", () => void copyLink())}
              accessibilityRole="button"
              accessibilityLabel="Copy your whisper link"
            >
              <Text style={styles.copyText}>{copied ? "Copied!" : "Copy"}</Text>
            </Pressable>
          </View>
        ) : null}

        <View style={styles.actions}>
          <Pressable
            style={({ pressed }) => [styles.primary, pressed && styles.pressed]}
            onPress={() => gate("To share your whisper link", () => void shareLink())}
            accessibilityRole="button"
            accessibilityLabel="Share link"
          >
            <LinearGradient
              colors={GRADIENT_COLORS}
              start={GRADIENT_START}
              end={GRADIENT_END}
              style={StyleSheet.absoluteFill}
            />
            <Ionicons name="share-social-outline" size={16} color={COLORS.contrast} />
            <Text style={styles.primaryText}>Share link</Text>
          </Pressable>

          <Pressable
            style={({ pressed }) => [styles.secondary, pressed && styles.pressed]}
            onPress={() =>
              gate("To show your QR code", () => {
                vibrate("tap");
                setQrOpen(true);
              })
            }
            accessibilityRole="button"
            accessibilityLabel="Show your QR code"
          >
            <Ionicons name="qr-code-outline" size={16} color={COLORS.textSoft} />
            <Text style={styles.secondaryText}>QR code</Text>
          </Pressable>
        </View>
      </View>

      <QRCodeSheet visible={qrOpen} onClose={() => setQrOpen(false)} link={link} displayPath={displayPath} />
      {prompt}
    </FrostPanel>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    card: { borderRadius: 18 },
    inner: { padding: 18 },
    topRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 },
    greeting: { flexShrink: 1, color: COLORS.violet, fontSize: 12.5, fontWeight: "700" },
    titleRow: { flexDirection: "row", alignItems: "center", gap: 7, marginTop: 6 },
    title: { flexShrink: 1, fontSize: 26, fontWeight: "800", letterSpacing: -0.8, color: COLORS.text },
    sub: { marginTop: 8, fontSize: 12.5, fontWeight: "500", lineHeight: 18, color: COLORS.muted },
    linkRow: {
      marginTop: 14,
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: GLASS.tint === "dark" ? "rgba(168, 85, 247, 0.28)" : "rgba(109, 63, 224, 0.18)",
      backgroundColor: GLASS.tint === "dark" ? "rgba(10, 4, 24, 0.55)" : "rgba(109, 63, 224, 0.06)",
      paddingLeft: 14,
      paddingRight: 6,
      paddingVertical: 4,
      minHeight: 56,
    },
    linkText: { flex: 1, minWidth: 0, color: COLORS.violet, fontSize: 13, fontWeight: "600", fontFamily: MONO },
    copyBtn: {
      minHeight: 44,
      minWidth: 64,
      paddingHorizontal: 14,
      borderRadius: 12,
      overflow: "hidden",
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: COLORS.violet,
    },
    copyText: { color: COLORS.contrast, fontSize: 12.5, fontWeight: "800" },
    actions: { flexDirection: "row", alignItems: "center", gap: 10, marginTop: 14 },
    primary: {
      flex: 1,
      minHeight: 46,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      paddingHorizontal: 14,
      borderRadius: 14,
      overflow: "hidden",
    },
    primaryText: { color: COLORS.contrast, fontSize: 13.5, fontWeight: "800" },
    secondary: {
      flex: 1,
      minHeight: 46,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      paddingHorizontal: 14,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: GLASS.tint === "dark" ? "rgba(168, 85, 247, 0.35)" : "rgba(109, 63, 224, 0.25)",
      backgroundColor: GLASS.tint === "dark" ? "rgba(124, 58, 237, 0.10)" : "rgba(109, 63, 224, 0.05)",
    },
    secondaryText: { color: COLORS.text, fontSize: 13.5, fontWeight: "700" },
    pressed: { opacity: 0.85 },
  });
