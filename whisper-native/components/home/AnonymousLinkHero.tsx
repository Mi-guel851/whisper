import { MotionPresence } from "@/components/SpringModal";
import { WhisperPresenceMark } from "@/components/WhisperPresenceMark";
import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { useSignInGate } from "@/components/SignInPrompt";
import { Image } from "expo-image";
import { LinearGradient } from "expo-linear-gradient";
import * as Clipboard from "expo-clipboard";
import ShareMessageCard from "@/components/ShareMessageCard";
import { useCallback, useEffect, useRef, useState } from "react";
import { Platform, StyleSheet, Text, View } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";

import { FrostPanel } from "@/components/glass/FrostPanel";
import { publicProfileLabel, publicProfileUrl } from "@/lib/publicUrls";
import { vibrate } from "@/lib/haptics";
import { COLORS, GLASS, GRADIENT_COLORS, GRADIENT_END, GRADIENT_START, PALETTE_ID, useStyles } from "@/lib/theme";
import { armForegroundInterval } from "@/lib/foregroundInterval";
import { useToast } from "@/lib/toast";
import { QRCodeSheet } from "./QRCodeSheet";
import { StreakChip } from "./StreakChip";

/**
 * SECTION 1 — THE ANONYMOUS LINK HERO.
 *
 * The first card on Home, ported from the product screenshot's cover hero but
 * wearing Whisper's own skin:
 *
 *   backdrop   the bundled twilight artwork (`assets/hero-backdrop.jpg`) —
 *              the screenshot's mountain cover, repainted in brand violet
 *   surface    frosted liquid glass over that artwork on native (Expo blur),
 *              so the mountains glow through the card in both themes
 *   topRow     "Good evening," · the streak chip
 *   name       the signed-in display name beside a slowly rotating sparkle
 *   tagline    "Different minds. Same world."
 *   linkPanel  "Your anonymous space", the link itself (or "Preparing your
 *              anonymous link…" until it is ready) with an inline QR button,
 *              then the actions: "Share Link" (brand ramp, native share sheet)
 *              and "Copy Anonymous Link" → "Copied!"
 *
 * Under Reduce Transparency `GlassSurface` drops to the opaque theme surface,
 * so contrast never depends on the blur alone. The streak chip keeps its home
 * in the hero's top row — the daily check-in stays one tap from the first
 * screen on both platforms.
 */

const MONO = Platform.select({ ios: "Menlo", android: "monospace", default: "monospace" });

/** The light hero's own surface: clean paper with a breath of brand tint,
 *  never a wash over the night artwork (that wash was the dusty grey film). */
const HERO_LIGHT_SURFACE = ["#ffffff", "#f6f2ff"] as const;
const HERO_LIGHT_ORB = "rgba(124, 58, 237, 0.10)";

/**
 * THE DOTTED STAR FIELD (2026-12-16: "restore the dotted star-like card on the
 * first dashboard card in dark theme").
 *
 * The bundled twilight artwork carries its own specks, but under the night
 * scrim they read as grain, not stars — the dark hero now paints its own field
 * of small dots over the art:
 *
 *  - deterministic: one seeded layout at module scope, so the sky is the same
 *    sky on every render, every mount, every device (never Math.random in
 *    render — the stars must not shuffle when the greeting re-stamps);
 *  - static: no twinkle loop. The card sits under the thumb on Home, and a
 *    per-frame opacity dance there is a cost with no story to tell;
 *  - dark-theme only: light theme owns clean paper, and the home-parity suite
 *    forbids hardcoded night surfaces from leaking the other way.
 */
type PercentString = `${number}%`;
type HeroStar = { left: PercentString; top: PercentString; size: number; opacity: number; color: string };

function buildHeroStars(count: number): HeroStar[] {
  /* Numerical Recipes LCG — tiny, seedable, and stable across JS engines. */
  let seed = 0x5f3759df;
  const next = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
  const percent = (value: number) => `${value.toFixed(2)}%` as PercentString;
  const stars: HeroStar[] = [];
  for (let index = 0; index < count; index += 1) {
    const roll = next();
    stars.push({
      left: percent(next() * 100),
      top: percent(next() * 100),
      size: roll > 0.94 ? 4 : roll > 0.72 ? 3 : 2,
      opacity: 0.35 + next() * 0.55,
      color: roll > 0.86 ? "#C4B5FD" : "#FFFFFF",
    });
  }
  return stars;
}

const HERO_STARS = buildHeroStars(64);

function HeroStarField() {
  return (
    <View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={StyleSheet.absoluteFill}
    >
      {HERO_STARS.map((star, index) => (
        <View
          key={index}
          style={{
            position: "absolute",
            left: star.left,
            top: star.top,
            width: star.size,
            height: star.size,
            borderRadius: star.size / 2,
            backgroundColor: star.color,
            opacity: star.opacity,
          }}
        />
      ))}
    </View>
  );
}

/**
 * The sparkling star beside the name: one brand-violet sparkles glyph turning
 * a full revolution every seven seconds. Reduce-motion users get the same
 * glyph standing still — the sparkle is decoration, never information.
 */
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
  const [shareOpen, setShareOpen] = useState(false);
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  /* A Home tab left open across midnight should not greet the morning with
     "Good evening," — re-stamp on mount and every five minutes. */
  useEffect(() => {
    /* Foreground-only: "Good morning" is recomputed from the wall clock on the
       way back anyway, so a background tick could only ever produce a stale
       greeting for a screen that is not on. */
    const disarm = armForegroundInterval(() => setGreeting(greetingFor(new Date())), 5 * 60_000);
    return () => disarm();
  }, []);

  useEffect(
    () => () => {
      if (copiedTimer.current) clearTimeout(copiedTimer.current);
    },
    []
  );

  const name = (displayName || username || "friend").split(/\s+/)[0];
  const link = publicProfileUrl(username);
  const displayPath = username ? publicProfileLabel(username) : null;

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
    setShareOpen(true);
  }, [link]);

  return (
    <View style={styles.card}>
      {/* NO STROKE, BACKDROP INSIDE: the outline around this card read as a
          blue wireframe line on light theme, and artwork placed BEHIND the
          frost was painted over by the frost tint. The image now lives
          inside the panel with a theme-matched scrim, so the mountains show
          through the glass on both themes - exactly like the web hero. */}
      <FrostPanel variant="prominent" chrome style={styles.glass}>
        {/* THEME-SPLIT BACKDROP (task 28: "the light hero looks dusty").
            The twilight artwork is a DARK-theme surface: washing it with a
            66%-white scrim never made it light, it made it a grey-lavender
            mid-tone with star specks showing through — the dusty film. So
            light theme gets its own clean paper: a white-to-brand-tint ramp
            with two soft orb washes (the same reading HomeHero carries),
            and the artwork + its night scrim stay exactly where they were
            loved, in dark theme only. */}
        {GLASS.tint === "dark" ? (
          <>
            {/* expo-image, not core `Image`: this is a full-bleed photographic
                backdrop. The core component decodes it on the JS thread at the
                size the layout asks for, on every mount, and keeps no memory
                cache — it re-decoded each time the home tab was re-entered. */}
            <Image
              source={require("../../assets/hero-backdrop.jpg")}
              style={StyleSheet.absoluteFill}
              contentFit="cover"
              cachePolicy="memory-disk"
              transition={0}
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
            />
            <View
              pointerEvents="none"
              style={[StyleSheet.absoluteFill, { backgroundColor: PALETTE_ID === "mono" ? "rgba(0, 0, 0, 0.42)" : "rgba(8, 4, 22, 0.42)" }]}
            />
            {/* Above the scrim, below the copy: the card's own dotted sky. */}
            <HeroStarField />
          </>
        ) : (
          <>
            <LinearGradient
              colors={HERO_LIGHT_SURFACE}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              pointerEvents="none"
              style={StyleSheet.absoluteFill}
            />
            <View style={[styles.orb, styles.orbTop]} pointerEvents="none">
              <LinearGradient colors={[HERO_LIGHT_ORB, "transparent"]} style={StyleSheet.absoluteFill} />
            </View>
          </>
        )}
        <View style={styles.inner}>
          <View style={styles.topRow}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={styles.greeting}>{greeting}</Text>
          <View style={styles.titleRow}>
            <Text style={styles.title} numberOfLines={1}>
              {name}
            </Text>
            <WhisperPresenceMark />
          </View>
            </View>
            <View style={styles.topRowRight}>
              <StreakChip />
            </View>
          </View>


          <Text style={styles.sub}>Different minds. Same world.</Text>

          <View style={styles.linkPanel}>
            <View style={styles.linkPanelHead}>
              <Ionicons name="link-outline" size={14} color={COLORS.purple} />
              <Text style={styles.linkPanelTitle}>Your anonymous space</Text>
            </View>
            <View style={styles.linkRow}>
              <Text style={styles.linkText} numberOfLines={1}>
                {link ?? "Preparing your anonymous link\u2026"}
              </Text>
              <Pressable
                style={({ pressed }) => [styles.qrBtn, pressed && styles.pressed]}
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
              </Pressable>
            </View>

            <View style={styles.actions}>
              <Pressable
                style={({ pressed }) => [styles.primary, pressed && styles.pressed]}
                onPress={() => gate("To share your whisper link", () => void shareLink())}
                accessibilityRole="button"
                accessibilityLabel="Share Link"
              >
                <LinearGradient
                  colors={GRADIENT_COLORS}
                  start={GRADIENT_START}
                  end={GRADIENT_END}
                  style={StyleSheet.absoluteFill}
                />
                <Ionicons name="share-social-outline" size={16} color={COLORS.contrast} />
                <Text style={styles.primaryText}>Share Link</Text>
              </Pressable>

              <Pressable
                style={({ pressed }) => [styles.secondary, pressed && styles.pressed]}
                onPress={() => gate("To copy your whisper link", () => void copyLink())}
                accessibilityRole="button"
                accessibilityLabel="Copy Anonymous Link"
              >
                <Ionicons
                  name={copied ? "checkmark" : "copy-outline"}
                  size={16}
                  color={COLORS.textSoft}
                />
                <Text style={styles.secondaryText}>{copied ? "Copied!" : "Copy Anonymous Link"}</Text>
              </Pressable>
            </View>
          </View>
        </View>

        <QRCodeSheet visible={qrOpen} onClose={() => setQrOpen(false)} link={link} displayPath={displayPath} />
        {prompt}
        <MotionPresence>{shareOpen && link ? <ShareMessageCard message="" template="profile" shareUrl={link} onClose={() => setShareOpen(false)} /> : null}</MotionPresence>
      </FrostPanel>
    </View>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    /* THICKER: the hero is the anchor of the page - a roomier interior, bigger
       type and (light theme) a clean bright wash instead of a dusty film give
       it real presence. Depth stays in the frost itself: the flat-control
       policy bans painted shadows app-wide. */
    card: {
      borderRadius: 20,
      overflow: "hidden",
      marginBottom: 12,
      alignSelf: "stretch",
    },
    glass: { borderRadius: 20, borderWidth: 0, overflow: "hidden" },
    orb: { position: "absolute", width: 240, height: 240, borderRadius: 120, overflow: "hidden" },
    orbTop: { top: -110, right: -80 },
    inner: { padding: 16 },
    topRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 },
    topRowRight: { flexDirection: "row", alignItems: "center", gap: 8, flexShrink: 1 },
    greeting: { flexShrink: 1, color: COLORS.violet, fontSize: 11.5, fontWeight: "800" },
    linkPanel: {
      marginTop: 8,
      borderRadius: 12,
      padding: 8,
      backgroundColor:
        PALETTE_ID === "mono" ? "rgba(22, 24, 28, 0.72)" : GLASS.tint === "dark" ? "rgba(10, 4, 24, 0.38)" : "rgba(255, 255, 255, 0.6)",
    },
    linkPanelHead: { flexDirection: "row", alignItems: "center", gap: 6 },
    linkPanelTitle: { fontSize: 12, fontWeight: "800", color: COLORS.text },
    qrBtn: {
      minHeight: 28,
      minWidth: 28,
      borderRadius: 9,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor:
        PALETTE_ID === "mono" ? "rgba(239, 243, 244, 0.12)" : GLASS.tint === "dark" ? "rgba(168, 85, 247, 0.16)" : "rgba(109, 63, 224, 0.1)",
    },
    titleRow: { flexDirection: "row", alignItems: "center", gap: 7, marginTop: 2 },
    title: { flexShrink: 1, fontSize: 24, fontWeight: "900", letterSpacing: -0.8, color: COLORS.text },
    sub: { marginTop: 3, fontSize: 11.5, fontWeight: "700", lineHeight: 15, color: COLORS.muted },
    linkRow: {
      marginTop: 6,
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: PALETTE_ID === "mono" ? "#2f3336" : GLASS.tint === "dark" ? "rgba(168, 85, 247, 0.28)" : "rgba(109, 63, 224, 0.18)",
      backgroundColor: PALETTE_ID === "mono" ? "rgba(0, 0, 0, 0.72)" : GLASS.tint === "dark" ? "rgba(10, 4, 24, 0.55)" : "rgba(255, 255, 255, 0.72)",
      paddingLeft: 10,
      paddingRight: 4,
      paddingVertical: 3,
      minHeight: 32,
    },
    linkText: { flex: 1, minWidth: 0, color: COLORS.violet, fontSize: 10.5, fontWeight: "600", fontFamily: MONO },
    actions: { flexDirection: "row", alignItems: "center", gap: 7, marginTop: 6 },
    primary: {
      flex: 1,
      minHeight: 34,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 7,
      paddingHorizontal: 10,
      borderRadius: 11,
      overflow: "hidden",
    },
    primaryText: { color: COLORS.contrast, fontSize: 11.5, fontWeight: "800" },
    secondary: {
      flex: 1,
      minHeight: 34,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 7,
      paddingHorizontal: 10,
      borderRadius: 11,
      borderWidth: 1,
      borderColor: PALETTE_ID === "mono" ? "#3e4144" : GLASS.tint === "dark" ? "rgba(168, 85, 247, 0.35)" : "rgba(109, 63, 224, 0.25)",
      backgroundColor: PALETTE_ID === "mono" ? "#202327" : GLASS.tint === "dark" ? "rgba(124, 58, 237, 0.10)" : "rgba(109, 63, 224, 0.05)",
    },
    secondaryText: { color: COLORS.text, fontSize: 11, fontWeight: "700" },
    pressed: { opacity: 0.85 },
  });
