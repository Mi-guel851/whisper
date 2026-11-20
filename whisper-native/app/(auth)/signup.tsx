import { safeErrorMessage } from "@/lib/errors";
import { router } from "expo-router";
import { ROUTES } from "@/constants/routes";
import React, { useCallback, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import {
  AUTH,
  AuthBackButton,
  AuthBackground,
  AuthBrand,
  AuthButton,
  AuthHeading,
  EnterFade,
} from "@/components/ui";
import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { vibrate } from "@/lib/haptics";
import { destinationAfterAuth, signInWithGoogle } from "@/lib/googleAuth";
import { useToast } from "@/lib/toast";
import { useStyles } from "@/lib/theme";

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
          <AuthBackButton label="Back" onPress={() => router.replace(ROUTES.LOGIN)} style={styles.back} />
          <AuthBrand compact style={styles.brand} />

          <AuthHeading
            title="Create Account"
            subtitle="Get your own Whisper link in seconds."
            size={AUTH.titleSizeLarge}
            align="center"
          />

          {/* NO GATE ON THE PHONE — the web keeps its own, see
              `lib/googleAuth.ts`. Rendering the button unconditionally is
              the point: a signup screen that refuses every account is a
              screen that looks broken, and it was reading an env var that
              a release build never had. */}
          <Pressable
            accessibilityRole="checkbox"
            accessibilityState={{ checked: agreed }}
            onPress={() => setAgreed(value => !value)}
            style={styles.consent}
          >
            <Ionicons name="shield-checkmark-outline" size={26} color={AUTH.link} />
            <View style={styles.consentCopy}>
              <Text style={styles.consentTitle}>Privacy & Terms</Text>
              <Text style={styles.consentText}>
                I agree to Whisper's{" "}
                <Text style={styles.link} onPress={() => router.push(ROUTES.PRIVACY)}>Privacy Policy</Text>
                {" "}and{" "}
                <Text style={styles.link} onPress={() => router.push(ROUTES.TOS)}>Terms</Text>.
              </Text>
            </View>
            <View style={[styles.consentCheck, agreed && styles.consentCheckOn]}>
              {agreed ? <Ionicons name="checkmark" size={16} color="#FFFFFF" /> : null}
            </View>
          </Pressable>
          <AuthButton
            label="Continue with Google"
            googleMark
            loading={busy}
            disabled={busy || !agreed}
            onPress={() => void signupWithGoogle()}
            style={styles.cta}
          />

          <Pressable onPress={() => router.replace(ROUTES.LOGIN)} style={styles.switchRow} hitSlop={10}>
            <Text style={styles.switchText}>Already have an account? </Text>
            <Text style={styles.switchLink}>Login</Text>
          </Pressable>
        </EnterFade>

        
      </ScrollView>
    </View>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    root: { flex: 1, backgroundColor: "#050208" },
    scroll: { flexGrow: 1, justifyContent: "center", paddingHorizontal: 20, gap: 18 },
    cardWrap: { width: "100%", maxWidth: 448, alignSelf: "center" },
    back: { marginBottom: 12 },
    brand: { marginBottom: 20 },
    cta: { marginTop: 14 },
    consent: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      marginTop: 26,
      padding: 16,
      borderRadius: 20,
      borderWidth: 1,
      borderColor: "rgba(167,139,250,0.28)",
      backgroundColor: "rgba(139,92,246,0.10)",
    },
    consentCopy: { flex: 1, gap: 2 },
    consentTitle: { color: "#FFFFFF", fontSize: 15, fontWeight: "700" },
    consentText: { color: AUTH.consentText, fontSize: 13, lineHeight: 20 },
    consentCheck: {
      width: 28,
      height: 28,
      borderRadius: 14,
      borderWidth: 2,
      borderColor: "rgba(167,139,250,0.65)",
      alignItems: "center",
      justifyContent: "center",
    },
    consentCheckOn: { backgroundColor: AUTH.purple, borderColor: "transparent" },
    terms: {
      marginTop: 16,
      color: AUTH.footnoteOnAuth,
      fontSize: 12,
      lineHeight: 18,
      textAlign: "center",
    },
    link: { color: AUTH.link, fontWeight: "700" },
    switchRow: { flexDirection: "row", justifyContent: "center", alignItems: "center", marginTop: 24 },
    switchText: { color: AUTH.footnoteOnAuth, fontSize: 14 },
    // `.auth-link`: flat lavender ink.
    switchLink: { fontSize: 14, fontWeight: "800", color: AUTH.link },
  });

