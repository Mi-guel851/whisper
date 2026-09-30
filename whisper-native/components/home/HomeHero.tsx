import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { BlurView } from "expo-blur";
import { LinearGradient } from "expo-linear-gradient";
import { router } from "expo-router";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { VerifiedBadge } from "@/components/VerifiedBadge";
import { AccentText } from "@/components/GradientText";
import { ROUTES } from "@/constants/routes";
import { WordWall } from "@/components/WordWall";
import { BLUR_METHOD } from "@/lib/blur";
import { vibrate } from "@/lib/haptics";
import { COLORS, GLASS, GRADIENT_COLORS, GRADIENT_END, GRADIENT_START, useStyles } from "@/lib/theme";

/**
 * THE HERO — "Your little corner of Whisper", ported from the web's
 * `DashboardHero`: eyebrow + streak chip row, the greeting, and the two
 * actions (Open whispers → the whispers inbox, Share my link → the share
 * sheet for /u/{username}).
 */
export function HomeHero({ displayName, username, verified = false }: { displayName?: string | null; username?: string | null; verified?: boolean }) {
  const styles = useStyles(makeStyles);
  const name = displayName || username || "friend";

  const share = async () => {
    if (!username) {
      router.push(ROUTES.SETTINGS);
      return;
    }
    vibrate("tap");
    const link = `https://whisper-anonymous.vercel.app/u/${username}`;
    try {
      const { Share } = await import("react-native");
      await Share.share({ message: `Send me an anonymous whisper 👻 ${link}`, url: link });
    } catch {
      /* dismissed */
    }
  };

  return (
    <BlurView intensity={80} tint={GLASS.tint} experimentalBlurMethod={BLUR_METHOD} style={styles.card}>
      <WordWall variant="home" />
      <LinearGradient
        colors={["#12082e", "#1a0a3e", "#12082e"]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        pointerEvents="none"
        style={StyleSheet.absoluteFill}
      />
      <View style={styles.inner}>
        <View style={styles.topRow}>
          <Text style={styles.eyebrow} numberOfLines={1}>YOUR LITTLE CORNER OF WHISPER</Text>
          <Ionicons name="sparkles-outline" size={16} color="#a855f7" />
        </View>
        <View style={styles.greetingRow}>
          <Text style={styles.greeting} numberOfLines={1}>Hey, <AccentText style={styles.greeting}>{name.split(/\s+/)[0]}</AccentText> 💎</Text>
          {verified ? <VerifiedBadge size={18} /> : null}

        </View>
        <Text style={styles.sub}>Your inbox is open. Let the honest thoughts in.</Text>

        <View style={styles.actions}>
          <Pressable
            style={styles.openBtn}
            onPress={() => {
              vibrate("tap");
              router.push(ROUTES.WHISPERS);
            }}
            accessibilityRole="button"
            accessibilityLabel="Open whispers"
          >
            <LinearGradient colors={GRADIENT_COLORS} start={GRADIENT_START} end={GRADIENT_END} style={StyleSheet.absoluteFill} />
            <Ionicons name="mail-outline" size={15} color={COLORS.contrast} />
            <Text style={styles.openText}>Open whispers</Text>
            <Ionicons name="arrow-forward" size={14} color={COLORS.contrast} />
          </Pressable>
          <Pressable style={styles.shareBtn} onPress={() => void share()} accessibilityRole="button" accessibilityLabel="Share my link">
            <Ionicons name="share-social-outline" size={15} color={COLORS.textSoft} />
            <Text style={styles.shareText}>Share my link</Text>
          </Pressable>
        </View>
      </View>
    </BlurView>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    card: {
      borderRadius: 24,
      overflow: "hidden",
      borderWidth: 1,
      borderColor: GLASS.card.border,
      backgroundColor: "#12082e",
    },
    inner: { padding: 18, gap: 6 },
    topRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10, marginBottom: 6 },
    eyebrow: { color: COLORS.subtle, fontSize: 9.5, fontWeight: "900", letterSpacing: 1.4, flex: 1 },
    greetingRow: { flexDirection: "row", alignItems: "center", gap: 7 },
    greeting: { color: COLORS.text, fontSize: 21, fontWeight: "900", letterSpacing: -0.5, flexShrink: 1 },
    sub: { color: COLORS.muted, fontSize: 13.5, fontWeight: "600" },
    actions: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8, marginTop: 14 },
    openBtn: {
      flexDirection: "row",
      alignItems: "center",
      gap: 7,
      height: 44,
      paddingHorizontal: 12,
      borderRadius: 999,
      overflow: "hidden",
    },
    openText: { color: COLORS.contrast, fontSize: 12, fontWeight: "800" },
    shareBtn: {
      flexDirection: "row", alignItems: "center", gap: 6,
      minHeight: 44, paddingHorizontal: 8, borderRadius: 999,
      borderWidth: 1, borderColor: COLORS.border, backgroundColor: COLORS.card,
    },
    shareText: { fontSize: 12, fontWeight: "700" },
  });
