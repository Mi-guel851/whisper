import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { useSignInGate } from "@/components/SignInPrompt";
import { useUserId } from "@/lib/session";
import { VerifiedBadge } from "@/components/VerifiedBadge";
import { WordWall } from "@/components/WordWall";
import { LinearGradient } from "expo-linear-gradient";
import { router, usePathname } from "expo-router";
import { openTab } from "@/lib/navigationActions";
import { StyleSheet, Share, Text, View } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";

import { ROUTES } from "@/constants/routes";
import { apiBase } from "@/lib/feed";
import { vibrate } from "@/lib/haptics";
import { useToast } from "@/lib/toast";
import { COLORS, GLASS, GRADIENT_COLORS, GRADIENT_END, GRADIENT_START, PALETTE_ID, useStyles } from "@/lib/theme";
import { StreakChip } from "./StreakChip";

/**
 * THE WELCOME CARD — the web dashboard's hero, ported whole.
 *
 * Source: `components/dashboard/DashboardHero.tsx` +
 * `components/DashboardHeader.tsx`'s .dashboard-welcome-card styles.
 *
 *   eyebrow    "YOUR LITTLE CORNER OF WHISPER", uppercase, letter-spaced
 *   streak     the daily check-in chip, top-right, clear of the word wall
 *   title      "Hey, {name} ✦" with the verified seal
 *   copy       "Your inbox is open. Let the honest thoughts in."
 *   actions    "Open whispers →" (brand ramp) and "Share my link" (bare)
 *   backdrop   the drifting word wall (`.dashboard-hero`'s WordWall), inert,
 *              behind the copy — it thins to fewer, smaller words on a phone
 *              rather than disappearing
 *
 * The web greets a fixed demo profile; here the name is the signed-in display
 * name and the two actions do real work: whispers opens the Whispers tab and
 * "Share my link" opens the native share sheet with the user's own link.
 */
/* The welcome card's surface, per theme.
 *
 * The web paints this card with `var(--theme-card)` and an accent wash over it
 * (`.dashboard-welcome-card`), so it flips with the theme there. Native keeps
 * the same two readings: the deep violet card in dark, and a white card with a
 * violet cast in light. The orbs are washes of the brand, dialled back in light
 * so they read as tint on paper rather than as glow. */
const HERO_SURFACE = {
  dark: ["#170a2c", "#120722"] as const,
  light: ["#ffffff", "#f7f3ff"] as const,
  mono: ["#16181C", "#16181C"] as const,
};
const HERO_ORB_TOP = { dark: "transparent", light: "transparent", mono: "transparent" } as const;
const HERO_ORB_BOTTOM = { dark: "transparent", light: "transparent", mono: "transparent" } as const;

export function HomeHero({ displayName, username, verified = false }: { displayName?: string | null; username?: string | null; verified?: boolean }) {
  const pathname = usePathname();
  const styles = useStyles(makeStyles);
  const userId = useUserId();
  const tint = GLASS.paletteId;
  const { showToast } = useToast();
  const { gate, prompt } = useSignInGate();
  const name = (displayName || username || "friend").split(/\s+/)[0];

  const share = async () => {
    if (!username) {
      /* No username means no link to share — either the profile is still
         loading, or nobody is signed in. Only the second case gets the prompt. */
      gate("To share your whisper link", () => router.push(ROUTES.SETTINGS));
      return;
    }
    vibrate("tap");
    const link = `${apiBase()}/u/${username}`;
    try {
      await Share.share({ message: `Send me an anonymous whisper 👻 ${link}`, url: link });
    } catch {
      showToast("Couldn't open sharing. Please try again.", { variant: "error" });
    }
  };

  return (
    <View style={styles.card}>
      <LinearGradient
        colors={HERO_SURFACE[tint]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        pointerEvents="none"
        style={StyleSheet.absoluteFill}
      />
      <View style={[styles.orb, styles.orbTop]} pointerEvents="none">
        <LinearGradient colors={[HERO_ORB_TOP[tint], "transparent"]} style={StyleSheet.absoluteFill} />
      </View>
      <View style={[styles.orb, styles.orbBottom]} pointerEvents="none">
        <LinearGradient colors={[HERO_ORB_BOTTOM[tint], "transparent"]} style={StyleSheet.absoluteFill} />
      </View>

      {/* The ambient word wall the web paints behind this card. Decorative only:
          no pointer events, and every piece of foreground sits above it. */}
      <View pointerEvents="none" style={styles.wall} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <WordWall variant="home" />
      </View>

      <View style={styles.inner}>
        <View style={styles.topRow}>
          <Text style={styles.eyebrow}>YOUR LITTLE CORNER OF{"\n"}WHISPER</Text>
          <StreakChip />
        </View>

        <View style={styles.titleRow}>
          <Text style={styles.title} numberOfLines={1}>
            Hey, {name} ✦
          </Text>
          {verified ? <VerifiedBadge size={18} userId={userId} /> : null}
        </View>
        <Text style={styles.sub}>Your inbox is open. Let the honest thoughts in.</Text>

        <View style={styles.actions}>
          <Pressable
            style={({ pressed }) => [styles.primary, pressed && styles.pressed]}
            onPress={() =>
              gate("To open your whispers", () => {
                vibrate("tap");
                openTab("notifications", { pathname });
              })
            }
            accessibilityRole="button"
            accessibilityLabel="Open whispers"
          >
            <LinearGradient
              colors={GRADIENT_COLORS}
              start={GRADIENT_START}
              end={GRADIENT_END}
              style={StyleSheet.absoluteFill}
            />
            <Ionicons name="mail-open-outline" size={16} color={COLORS.contrast} />
            <Text style={styles.primaryText}>Open whispers</Text>
            <Ionicons name="arrow-forward" size={16} color={COLORS.contrast} />
          </Pressable>

          <Pressable
            style={({ pressed }) => [styles.ghost, pressed && styles.pressed]}
            onPress={() => void share()}
            accessibilityRole="button"
            accessibilityLabel="Share my link"
          >
            <Ionicons name="link-outline" size={16} color={COLORS.text} />
            <Text style={styles.ghostText}>Share my link</Text>
          </Pressable>
        </View>
      </View>

      {prompt}
    </View>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    card: {
      overflow: "hidden",
      borderWidth: 1,
      borderColor: PALETTE_ID === "mono" ? "#2f3336" : GLASS.tint === "dark" ? "#3d1a6e" : "rgba(109, 63, 224, 0.18)",
      borderRadius: 18,
      backgroundColor: PALETTE_ID === "mono" ? "#16181c" : GLASS.tint === "dark" ? "#170a2c" : "#ffffff",
    },
    orb: { position: "absolute", width: 220, height: 220, borderRadius: 110, overflow: "hidden" },
    orbTop: { top: -92, right: -72 },
    orbBottom: { bottom: -108, left: -84 },
    wall: { ...StyleSheet.absoluteFill, overflow: "hidden" },
    inner: { padding: 18 },
    topRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 },
    eyebrow: {
      flexShrink: 1,
      color: COLORS.muted,
      fontSize: 10,
      fontWeight: "700",
      letterSpacing: 1.6,
      lineHeight: 15,
    },
    titleRow: { flexDirection: "row", alignItems: "center", gap: 7, marginTop: 14 },
    title: { flexShrink: 1, fontSize: 26, fontWeight: "800", letterSpacing: -0.8, color: COLORS.text },
    sub: { marginTop: 8, fontSize: 13, fontWeight: "400", lineHeight: 20, color: COLORS.muted },
    actions: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 12, marginTop: 16 },
    primary: {
      minHeight: 44,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      paddingHorizontal: 16,
      borderRadius: 14,
      overflow: "hidden",
    },
    primaryText: { color: COLORS.contrast, fontSize: 13.5, fontWeight: "700" },
    ghost: {
      minHeight: 44,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      paddingHorizontal: 6,
      borderRadius: 10,
    },
    ghostText: { color: COLORS.text, fontSize: 13.5, fontWeight: "700" },
    pressed: { opacity: 0.85 },
  });
