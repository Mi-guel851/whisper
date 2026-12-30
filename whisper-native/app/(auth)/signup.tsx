import { LinearGradient } from "expo-linear-gradient";
import { safeErrorMessage } from "@/lib/errors";
import { router } from "expo-router";
import { ROUTES } from "@/constants/routes";
import React, { useCallback, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";

import {
  AUTH,
  AuthBackButton,
  AuthShell,
  AuthBrand,
  AuthButton,
  AuthHeading,
  } from "@/components/ui";
import { AuthIcon } from "@/components/ui/AuthIcons";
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
    <AuthShell>

          <AuthBackButton label="Back to login" onPress={() => router.replace(ROUTES.LOGIN)} style={styles.back} />
          <AuthBrand compact style={styles.brand} />

          <AuthHeading
            title="Create your account"
            subtitle="Join in under a minute. Get your own Whisper link — no real name needed."
            size={AUTH.titleSizeLarge}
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
            {AUTH.solid ? null : <LinearGradient pointerEvents="none" colors={["rgba(139,92,246,0.12)", "rgba(255,255,255,0.03)"]} style={StyleSheet.absoluteFill} />}
            <AuthIcon name="shield-check" size={26} color={AUTH.link} />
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
              {agreed ? <AuthIcon name="check" size={16} color={AUTH.ctaText} strokeWidth={3} /> : null}
            </View>
          </Pressable>
          <AuthButton
            variant="google"
            label="Continue with Google"
                  loadingLabel="Connecting..."
            loading={busy}
            disabled={busy || !agreed}
            onPress={() => void signupWithGoogle()}
            style={styles.cta}
          />

          <Pressable onPress={() => router.replace(ROUTES.LOGIN)} style={styles.switchRow} hitSlop={10}>
            <Text style={styles.switchText}>Already have an account? </Text>
            <Text style={styles.switchLink}>Login</Text>
          </Pressable>
            </AuthShell>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    back: { marginBottom: 16 },
    brand: { marginBottom: 28 },
    cta: { marginTop: 12 },
    consent: {
      flexDirection: "row",
      alignItems: "center",
      gap: 14,
      marginTop: 32,
      padding: 16,
      borderRadius: 16,
      backgroundColor: AUTH.inset,
      borderWidth: 1,
      borderColor: AUTH.insetBorder,
      overflow: "hidden",
    },
    consentCopy: { flex: 1, gap: 2 },
    consentTitle: { color: AUTH.textOnAuth, fontSize: 15, fontWeight: "700" },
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
    link: { color: AUTH.link, fontWeight: "700" },
    switchRow: { flexDirection: "row", justifyContent: "flex-start", alignItems: "center", marginTop: 26 },
    switchText: { color: AUTH.footnoteOnAuth, fontSize: 15 },
    // `.auth-link`: flat lavender ink.
    switchLink: { fontSize: 15, fontWeight: "800", color: AUTH.link },
  });

