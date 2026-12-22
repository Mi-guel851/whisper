import { borderlessPopupStyle } from "@/lib/popupChrome";
import { MotionPresence } from "@/components/SpringModal";
import { PopupBackdrop } from "@/components/PopupBackdrop";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { SpringModal as Modal } from "@/components/SpringModal";
import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { loginIdentity } from "../../shared/loginTerms";
import { useRef, useState } from "react";
import Animated, { FadeIn, FadeOut } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { GradientButton } from "@/components/GradientButton";
import { GhostMark } from "@/components/Logo";
import { authRequest, supabase, withAuthTimeout } from "@/lib/supabase";
import { vibrate } from "@/lib/haptics";
import { COLORS, RADIUS, useStyles, type ThemeColors } from "@/lib/theme";

/** Explicit agreement once per real login; TermsGate persists its login marker
 * only after this modal successfully writes profiles.terms_accepted. */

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

export default function TermsModal({ login, onAccept }: { login: string; onAccept: () => void }) {
  const styles = useStyles(makeStyles);
  const insets = useSafeAreaInsets();
  const [loading, setLoading] = useState(false);
  const accepting = useRef(false);
  const [error, setError] = useState("");

  async function handleAccept() {
    if (accepting.current) return;
    accepting.current = true;
    setLoading(true);
    setError("");

    try {
      const {
        data: { session }, error: sessionError,
      } = await authRequest("getSession", () => supabase.auth.getSession());
      if (sessionError) throw sessionError;
      if (!session || loginIdentity(session) !== login) throw new Error("Please sign in again to continue.");
      const { error } = await withAuthTimeout("save terms acceptance", () =>
        supabase.from("profiles").update({ terms_accepted: true }).eq("id", session.user.id).select("id").single()
      );
      if (error) throw error;
      vibrate("success");
      onAccept();
    } catch (error) {
      console.warn("[terms] acceptance could not be synced:", error);
      setError("Couldn't save your agreement. Check your connection and try again.");
    } finally {
      accepting.current = false;
      setLoading(false);
    }
  }

  return <MotionPresence>{(
    <Modal transparent visible animationType="fade" onRequestClose={() => {}} statusBarTranslucent>
      <View style={borderlessPopupStyle(styles.scrim)}>
        <PopupBackdrop active={true} />

        <ScrollView
          style={borderlessPopupStyle(styles.centerScroll)}
          contentContainerStyle={[
            styles.centerContent,
            { paddingTop: Math.max(insets.top, 20), paddingBottom: Math.max(insets.bottom, 20) },
          ]}
          showsVerticalScrollIndicator={false}
          bounces={false}
        >
          <Animated.View entering={FadeIn.duration(110)} exiting={FadeOut.duration(80)} style={borderlessPopupStyle(styles.card)}>

            <View style={borderlessPopupStyle(styles.cardContent)}>
              <View style={borderlessPopupStyle(styles.head)}>
                <View style={borderlessPopupStyle(styles.markWrap)}>
                  <GhostMark size={44} />
                </View>
                <Text style={styles.title}>Before you whisper...</Text>
                <Text style={styles.sub}>Whisper is built on honesty and respect. By continuing, you agree to:</Text>
              </View>

              <View style={borderlessPopupStyle(styles.rows)}>
                {AGREEMENTS.map((row) => {
                  const accent = COLORS[row.colorKey];
                  return (
                    <View key={row.text} style={borderlessPopupStyle(styles.row)}>
                      <View style={borderlessPopupStyle([styles.rowMark, { backgroundColor: `${accent}2b` }])}>
                        <Ionicons name={row.icon} size={15} color={accent} />
                      </View>
                      <Text style={styles.rowText}>{row.text}</Text>
                    </View>
                  );
                })}
              </View>

              {error ? <Text accessibilityRole="alert" style={{ color: COLORS.danger, marginTop: 12 }}>{error}</Text> : null}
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
  )}</MotionPresence>;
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
      backgroundColor: "transparent",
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
      /* Keep labels on one opaque card; only the page behind it is blurred. */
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
