import { Modal, ScrollView, StyleSheet, Text, View } from "react-native";
import { BlurView } from "expo-blur";
import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { useState } from "react";
import Animated, { FadeIn, FadeOut } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { POPUP_BLUR_METHOD, popupScrim } from "@/lib/blur";
import { GradientButton } from "@/components/GradientButton";
import { GhostMark } from "@/components/Logo";
import { authRequest, supabase, withAuthTimeout } from "@/lib/supabase";
import { vibrate } from "@/lib/haptics";
import { COLORS, GLASS, GLASS_LEVELS, RADIUS, useStyles, type ThemeColors } from "@/lib/theme";

/**
 * The "Before you whisper..." modal — the native port of the web app's
 * `components/TermsModal.tsx`, copy for copy.
 *
 * The dashboard shows it once per session (their `sessionStorage` flag is a
 * module flag here — the native session IS the JS context); accepting writes
 * `profiles.terms_accepted = true`. It is a promise the community holds the
 * app to, not a legal trap: there is no way to use Whisper without seeing it
 * once, and no way to miss what it asks.
 */

/** The web's three agreements, verbatim. The accent is a THEME TOKEN KEY, not
 *  a captured colour: at module scope `COLORS.cyan` freezes the dark palette's
 *  values before `applyPalette` ever runs, which is how the light theme got
 *  neon-on-white icons. Render resolves each key against the live palette. */
const AGREEMENTS: { icon: keyof typeof Ionicons.glyphMap; colorKey: keyof ThemeColors; text: string }[] = [
  {
    icon: "heart-outline",
    colorKey: "cyan",
    text: "Be kind. Anonymous doesn't mean cruel — treat every whisper the way you'd want to be treated.",
  },
  {
    icon: "ban-outline",
    colorKey: "violet",
    text: "No harassment, threats, hate speech, or content meant to harm, expose, or embarrass someone.",
  },
  {
    icon: "shield-checkmark-outline",
    colorKey: "cyan",
    text: "Whisper isn't a place for scandals, rumors, or targeting anyone. It's for honest, respectful connection.",
  },
];

export default function TermsModal({ onAccept }: { onAccept: () => void }) {
  const styles = useStyles(makeStyles);
  const insets = useSafeAreaInsets();
  const [loading, setLoading] = useState(false);

  async function handleAccept() {
    setLoading(true);
    vibrate("success");

    try {
      const {
        data: { session },
      } = await authRequest("getSession", () => supabase.auth.getSession());
      if (session) {
        const { error } = await withAuthTimeout("save terms acceptance", () =>
          supabase.from("profiles").update({ terms_accepted: true }).eq("id", session.user.id)
        );
        if (error) throw error;
      }
    } catch (error) {
      // Consent is already explicit; don't strand the app if the backend is down.
      console.warn("[terms] acceptance could not be synced:", error);
    } finally {
      setLoading(false);
      onAccept();
    }
  }

  return (
    <Modal transparent visible animationType="fade" onRequestClose={() => {}} statusBarTranslucent>
      <View style={styles.scrim}>
        <BlurView
          intensity={36}
          tint={GLASS.tint}
          blurMethod={POPUP_BLUR_METHOD}
          style={StyleSheet.absoluteFill}
        />
        <View pointerEvents="none" style={styles.scrimShade} />
        <ScrollView
          style={styles.centerScroll}
          contentContainerStyle={[
            styles.centerContent,
            { paddingTop: Math.max(insets.top, 20), paddingBottom: Math.max(insets.bottom, 20) },
          ]}
          showsVerticalScrollIndicator={false}
          bounces={false}
        >
          <Animated.View entering={FadeIn.duration(110)} exiting={FadeOut.duration(80)} style={styles.card}>
            <BlurView
              intensity={80}
              tint={GLASS.tint}
              blurMethod={POPUP_BLUR_METHOD}
              style={styles.glass}
            />
            <View style={styles.cardContent}>
              <View style={styles.head}>
                <View style={styles.markWrap}>
                  <GhostMark size={44} />
                </View>
                <Text style={styles.title}>Before you whisper...</Text>
                <Text style={styles.sub}>Whisper is built on honesty and respect. By continuing, you agree to:</Text>
              </View>

              <View style={styles.rows}>
                {AGREEMENTS.map((row) => {
                  const accent = COLORS[row.colorKey];
                  return (
                    <View key={row.text} style={styles.row}>
                      <View style={[styles.rowMark, { backgroundColor: `${accent}2b` }]}>
                        <Ionicons name={row.icon} size={15} color={accent} />
                      </View>
                      <Text style={styles.rowText}>{row.text}</Text>
                    </View>
                  );
                })}
              </View>

              <GradientButton
                label="I Agree — Let's Whisper"
                fullWidth
                size="lg"
                loading={loading}
                disabled={loading}
                onPress={() => void handleAccept()}
                style={styles.button}
              />

              <Text style={styles.footnote}>Violating these guidelines may result in account suspension.</Text>
            </View>
          </Animated.View>
        </ScrollView>
      </View>
    </Modal>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    scrim: {
      flex: 1,
      alignItems: "stretch",
      justifyContent: "center",
    },
    scrimShade: {
      ...StyleSheet.absoluteFill,
      backgroundColor: popupScrim(GLASS.tint === "dark"),
    },
    centerScroll: { flex: 1, width: "100%" },
    centerContent: {
      flexGrow: 1,
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: 20,
    },
    card: {
      width: "100%",
      maxWidth: 380,
      borderRadius: RADIUS.xxl,
      borderWidth: 1,
      borderColor: COLORS.border,
      /* Opaque on purpose: blur is off app-wide, so an 86% "glass" modal
         is simply see-through. */
      backgroundColor: COLORS.surfaceSolid,
      overflow: "hidden",
    },
    cardContent: { paddingHorizontal: 20, paddingTop: 20, paddingBottom: 16 },
    glass: {
      ...StyleSheet.absoluteFill,
      borderRadius: RADIUS.xxl,
    },
    head: { alignItems: "center", gap: 6 },
    markWrap: {
      width: 36,
      height: 36,
      alignItems: "center",
      justifyContent: "center",
    },
    title: { color: COLORS.text, fontSize: 18, fontWeight: "900", textAlign: "center" },
    sub: { color: COLORS.subtle, fontSize: 12.5, textAlign: "center", lineHeight: 18 },

    rows: { gap: 12, marginTop: 16 },
    row: { flexDirection: "row", alignItems: "flex-start", gap: 10 },
    rowMark: {
      width: 26,
      height: 26,
      borderRadius: 13,
      alignItems: "center",
      justifyContent: "center",
      marginTop: 1,
    },
    rowText: { flex: 1, color: COLORS.muted, fontSize: 13, lineHeight: 18 },

    button: { marginTop: 18 },
    footnote: {
      color: COLORS.subtle,
      fontSize: 11,
      textAlign: "center",
      marginTop: 10,
      lineHeight: 15,
    },
  });
