import { useEffect, useState } from "react";
import { Linking, ScrollView, StyleSheet, Text, View } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";
import { router } from "expo-router";
import { LinearGradient } from "expo-linear-gradient";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { Background } from "@/components/Background";
import { GradientButton } from "@/components/GradientButton";
import { ROUTES } from "@/constants/routes";
import { formatBanExpiry, useBanStatus } from "@/lib/bans";
import { useSession } from "@/lib/session";
import { useToast } from "@/lib/toast";
import { COLORS, GLASS, GRADIENT_COLORS, useStyles } from "@/lib/theme";

/** Native layout and copy mirror app/banned/page.tsx; the server enforces bans. */
export default function Banned() {
  const styles = useStyles(makeStyles);
  const insets = useSafeAreaInsets();
  const { session, loading: sessionLoading, signOut } = useSession();
  const { banned, reason, duration, expiresAt, checking, recheck } = useBanStatus();
  const { showToast } = useToast();
  const [signingOut, setSigningOut] = useState(false);

  useEffect(() => {
    if (!sessionLoading && !checking && !session) router.replace(ROUTES.ONBOARDING);
  }, [checking, session, sessionLoading]);

  const support = () => {
    const base = (process.env.EXPO_PUBLIC_SITE_URL || "https://whisper-anonymous.vercel.app").replace(/\/$/, "");
    void Linking.openURL(`${base}/contact-support`).catch(() =>
      showToast("Couldn't open support. Visit the website for help.", { variant: "error" }));
  };
  const leave = async () => {
    if (signingOut) return;
    setSigningOut(true);
    try { await signOut(); }
    catch { showToast("Couldn't sign out. Please try again.", { variant: "error" }); setSigningOut(false); }
  };

  return (
    <View style={styles.root}>
      <Background />
      <ScrollView contentContainerStyle={[styles.scroll, { paddingTop: insets.top + 32, paddingBottom: insets.bottom + 32 }]}>
        {checking || sessionLoading ? (
          <Text style={styles.body}>Checking your account…</Text>
        ) : !banned ? (
          <View style={styles.active}>
            <Text style={styles.title}>Your account is active</Text>
            <Text style={styles.body}>There is no active restriction on this account.</Text>
            <GradientButton label="Back to Whisper" onPress={() => router.replace(ROUTES.HOME)} style={styles.activeButton} />
            <Pressable onPress={recheck} accessibilityRole="button"><Text style={styles.recheck}>Re-check now</Text></Pressable>
          </View>
        ) : (
          <View style={styles.card}>
            <View style={styles.iconBox}><Ionicons name="shield-outline" size={30} color="#fca5a5" /></View>
            <Text style={styles.title}>You&apos;ve been banned from Whisper</Text>
            <Text style={styles.body}>Your account has been restricted from accessing Whisper. You can&apos;t send whispers, messages or posts while this is in place.</Text>
            {reason ? (
              <View style={styles.reasonBox}>
                <Text style={styles.reasonLabel}>REASON</Text>
                <Text style={styles.reasonText}>{reason}</Text>
              </View>
            ) : null}
            <Text style={styles.expiry}>
              {duration === "temporary" && expiresAt ? (
                <>Your ban expires on <Text style={styles.emphasis}>{formatBanExpiry(expiresAt) ?? expiresAt}</Text>. Access returns automatically.</>
              ) : "This restriction is permanent."}
            </Text>
            <Pressable onPress={support} accessibilityRole="button" style={styles.support}>
              <LinearGradient colors={GRADIENT_COLORS} start={{ x: 0, y: 0.5 }} end={{ x: 1, y: 0.5 }} style={styles.supportInner}>
                <Ionicons name="help-buoy-outline" size={18} color={COLORS.contrast} />
                <Text style={styles.supportText}>Contact Support</Text>
              </LinearGradient>
            </Pressable>
            <Pressable onPress={() => void leave()} disabled={signingOut} accessibilityRole="button" accessibilityState={{ disabled: signingOut }} style={styles.signOut}>
              <Ionicons name="log-out-outline" size={16} color={COLORS.muted} />
              <Text style={styles.signOutText}>{signingOut ? "Signing out…" : "Sign out"}</Text>
            </Pressable>
            <View style={styles.footer}>
              <Ionicons name="chatbubble-ellipses-outline" size={12} color={COLORS.subtle} />
              <Text style={styles.footerText}>Nothing you sent has been deleted. Your whispers, messages and coins are still on your account.</Text>
            </View>
          </View>
        )}
      </ScrollView>
    </View>
  );
}

const makeStyles = () => StyleSheet.create({
  root: { flex: 1, backgroundColor: COLORS.background },
  scroll: { flexGrow: 1, paddingHorizontal: 20, alignItems: "center", justifyContent: "center" },
  card: { width: "100%", maxWidth: 448, alignItems: "center", borderRadius: 32, borderWidth: 1, borderColor: GLASS.card.border, backgroundColor: GLASS.card.bg, padding: 28 },
  active: { width: "100%", maxWidth: 384, alignItems: "center" },
  activeButton: { marginTop: 24 },
  iconBox: { width: 64, height: 64, borderRadius: 24, backgroundColor: "rgba(239,68,68,0.15)", alignItems: "center", justifyContent: "center", marginBottom: 20 },
  title: { color: COLORS.text, fontSize: 24, lineHeight: 30, fontWeight: "900", textAlign: "center" },
  body: { color: COLORS.muted, fontSize: 14, lineHeight: 21, textAlign: "center", marginTop: 8 },
  reasonBox: { alignSelf: "stretch", marginTop: 24, borderRadius: 16, padding: 16, borderWidth: 1, borderColor: GLASS.card.border, backgroundColor: GLASS.tint === "dark" ? "rgba(255,255,255,0.05)" : "rgba(0,0,0,0.04)" },
  reasonLabel: { color: COLORS.subtle, fontSize: 11, fontWeight: "700", letterSpacing: 0.8 },
  reasonText: { color: COLORS.text, fontSize: 14, lineHeight: 21, marginTop: 6 },
  expiry: { color: COLORS.muted, fontSize: 14, lineHeight: 21, textAlign: "center", marginTop: 16 },
  emphasis: { color: COLORS.text, fontWeight: "600" },
  support: { alignSelf: "stretch", borderRadius: 16, overflow: "hidden", marginTop: 28 },
  supportInner: { minHeight: 56, flexDirection: "row", gap: 8, alignItems: "center", justifyContent: "center" },
  supportText: { color: COLORS.contrast, fontWeight: "800", fontSize: 15 },
  signOut: { alignSelf: "stretch", minHeight: 50, borderRadius: 16, borderWidth: 1, borderColor: GLASS.card.border, marginTop: 12, flexDirection: "row", gap: 8, alignItems: "center", justifyContent: "center" },
  signOutText: { color: COLORS.muted, fontWeight: "600", fontSize: 14 },
  footer: { flexDirection: "row", alignItems: "flex-start", gap: 6, marginTop: 20, maxWidth: 310 },
  footerText: { flex: 1, color: COLORS.subtle, fontSize: 11, lineHeight: 16, textAlign: "left" },
  recheck: { color: COLORS.muted, fontSize: 12, fontWeight: "600", textDecorationLine: "underline", marginTop: 16, padding: 8 },
});
