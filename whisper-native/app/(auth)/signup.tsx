import { safeErrorMessage } from "@/lib/errors";
import { router } from "expo-router";
import { ROUTES } from "@/constants/routes";
import React, { useCallback, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import {
  AUTH,
  AuthBackground,
  AuthBrand,
  AuthButton,
  AuthHeading,
  EdgeGlow,
  EnterFade,
  GlassCard,
} from "@/components/ui";
import { vibrate } from "@/lib/haptics";
import { destinationAfterAuth, signInWithGoogle } from "@/lib/googleAuth";
import { useToast } from "@/lib/toast";
import { COLORS, useStyles } from "@/lib/theme";

/**
 * Native signup matches the web `/signup` page: Google is the only door.
 * Email/password lives on `/signup-email` for the rare case it is still
 * needed; this screen does not link there.
 */
export default function Signup() {
  const styles = useStyles(makeStyles);
  const insets = useSafeAreaInsets();
  const { showToast } = useToast();
  const [busy, setBusy] = useState(false);
  const [agreed, setAgreed] = useState(false);

  const signupWithGoogle = useCallback(async () => {
    if (busy || !agreed) return;
    setBusy(true);
    vibrate("tap");
    try {
      const result = await signInWithGoogle();

      if (result.status === "failed") {
        // Backing out of the picker is a choice, not a failure — stay silent,
        // exactly as the web handler does.
        if (result.failure === "cancelled") return;
        // The underlying cause is always logged by `lib/googleAuth`; this is the
        // human-readable half. The words "developer error" never reach a user.
        showToast(result.message, { variant: "error" });
        vibrate("warning");
        return;
      }
      vibrate("success");

      /* Route on the profile, not on the picker result: a returning Google
         account goes straight into the app, while an incomplete profile still
         gets the required onboarding step. */
      router.replace(await destinationAfterAuth(result.userId));
    } catch (error) { showToast(safeErrorMessage(error, "Couldn't sign in. Please try again."), { variant: "error" }); } finally {
      setBusy(false);
    }
  }, [agreed, busy, showToast]);

  return (
    <View style={styles.root}>
      <AuthBackground />
      <ScrollView
        contentContainerStyle={[
          styles.scroll,
          {
            paddingTop: Math.max(insets.top, 16) + 12,
            paddingBottom: Math.max(insets.bottom, 20) + 24,
          },
        ]}
        showsVerticalScrollIndicator={false}
        bounces={false}
      >
        <EnterFade style={styles.cardWrap}>
          <EdgeGlow animated radius={24} intensity={0.68} bloom>
            <GlassCard radius={24} paddingHorizontal={20} paddingVertical={28} noShadow>
              <AuthBrand compact style={styles.brand} />

              <AuthHeading
                title="Create Account"
                subtitle="Get your own Whisper link in seconds"
                size={AUTH.titleSizeLarge}
                align="center"
              />

              {/* NO GATE ON THE PHONE — the web keeps its own, see
                  `lib/googleAuth.ts`. Rendering the button unconditionally is
                  the point: a signup screen that refuses every account is a
                  screen that looks broken, and it was reading an env var that
                  a release build never had. */}
              <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: agreed }} onPress={() => setAgreed(value => !value)} style={{ flexDirection: "row", alignItems: "center", gap: 10, marginTop: 20 }}>
                <Text style={{ color: COLORS.purple, fontSize: 22 }}>{agreed ? "☑" : "☐"}</Text>
                <Text style={{ flex: 1, color: COLORS.muted, fontSize: 13, lineHeight: 20 }}>I agree to Whisper's <Text style={styles.link} onPress={() => router.push(ROUTES.PRIVACY)}>Privacy Policy</Text> and <Text style={styles.link} onPress={() => router.push(ROUTES.TOS)}>Terms</Text>.</Text>
              </Pressable>
              <AuthButton
                variant="google"
                label="Continue with Google"
                loading={busy}
                disabled={busy || !agreed}
                onPress={() => void signupWithGoogle()}
                style={styles.cta}
              />

              
            <Pressable onPress={() => router.replace(ROUTES.LOGIN)} style={styles.switchRow} hitSlop={10}>
          <Text style={styles.switchText}>Already have an account? </Text>
          <Text style={styles.switchLink}>Login</Text>
        </Pressable>
            </GlassCard>
          </EdgeGlow>
        </EnterFade>

        
      </ScrollView>
    </View>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    root: { flex: 1, backgroundColor: COLORS.background },
    scroll: { flexGrow: 1, justifyContent: "center", paddingHorizontal: 20, gap: 18 },
    cardWrap: { width: "100%", maxWidth: 448, alignSelf: "center" },
    brand: { marginBottom: 18 },
    cta: { marginTop: 22 },
    terms: {
      marginTop: 16,
      color: COLORS.muted,
      fontSize: 12,
      lineHeight: 18,
      textAlign: "center",
    },
    link: { color: COLORS.cyan, fontWeight: "700" },
    switchRow: { flexDirection: "row", justifyContent: "center", alignItems: "center" },
    switchText: { color: COLORS.muted, fontSize: 14 },
    // `.auth-link`: flat lavender ink.
    switchLink: { fontSize: 14, fontWeight: "800", color: AUTH.link },
  });

