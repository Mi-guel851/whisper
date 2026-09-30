import { router } from "expo-router";
import { ROUTES } from "@/constants/routes";
import React, { useCallback, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Animated, { FadeInDown } from "react-native-reanimated";

import {
  AUTH,
  AuthBackground,
  AuthBrand,
  AuthButton,
  AuthHeading,
  EdgeGlow,
  GlassCard,
} from "@/components/ui";
import { vibrate } from "@/lib/haptics";
import { SIGNUPS_CLOSED, destinationAfterAuth, signInWithGoogle } from "@/lib/googleAuth";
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

  const signupWithGoogle = useCallback(async () => {
    if (busy || SIGNUPS_CLOSED) return;
    setBusy(true);
    vibrate("tap");
    try {
      const result = await signInWithGoogle();

      if (!result.ok) {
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

      /* ROUTE ON THE PROFILE, NOT ON THE DOOR.
         A Google account that has already finished onboarding must land in the
         app — the old flow relied on the router reacting to the session and
         could bounce a returning user back into /complete-profile. The session
         is already persisted at this point (the exchange happened inside
         `signInWithGoogle`), so this navigation only decides which screen is
         correct. `destinationAfterAuth` answers "the app" whenever the profile
         state is unknown, never "onboarding". */
      router.replace(await destinationAfterAuth(result.userId));
    } finally {
      setBusy(false);
    }
  }, [busy, showToast]);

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
        <Animated.View entering={FadeInDown.duration(420)} style={styles.cardWrap}>
          <EdgeGlow radius={24} intensity={0.68} bloom>
            <GlassCard radius={24} paddingHorizontal={20} paddingVertical={28} noShadow>
              <AuthBrand compact style={styles.brand} />

              <AuthHeading
                title="Create Account"
                subtitle="Get your own Whisper link in seconds"
                size={AUTH.titleSizeLarge}
                align="center"
              />

              {SIGNUPS_CLOSED ? (
                <View style={styles.closed}>
                  <Text style={styles.closedTitle}>Signups are paused</Text>
                  <Text style={styles.closedBody}>
                    New accounts are closed for now. If you already have one, log in below.
                  </Text>
                </View>
              ) : (
                <AuthButton
                  variant="google"
                  label="Continue with Google"
                  loading={busy}
                  disabled={busy}
                  onPress={() => void signupWithGoogle()}
                  style={styles.cta}
                />
              )}

              <Text style={styles.terms}>
                By continuing you agree to Whisper's{" "}
                <Text style={styles.link} onPress={() => router.push(ROUTES.PRIVACY)}>
                  Privacy Policy
                </Text>{" "}
                and{" "}
                <Text style={styles.link} onPress={() => router.push(ROUTES.TOS)}>
                  Terms
                </Text>
                .
              </Text>
            </GlassCard>
          </EdgeGlow>
        </Animated.View>

        <Pressable onPress={() => router.replace(ROUTES.LOGIN)} style={styles.switchRow} hitSlop={10}>
          <Text style={styles.switchText}>Already have an account? </Text>
          <Text style={styles.switchLink}>Login</Text>
        </Pressable>
      </ScrollView>
    </View>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    root: { flex: 1, backgroundColor: COLORS.background },
    scroll: { flexGrow: 1, justifyContent: "center", paddingHorizontal: 20, gap: 18 },
    cardWrap: { width: "100%", maxWidth: 440, alignSelf: "center" },
    brand: { marginBottom: 18 },
    cta: { marginTop: 22 },
    closed: {
      marginTop: 18,
      padding: 14,
      borderRadius: 14,
      backgroundColor: "rgba(255,255,255,0.04)",
      gap: 6,
    },
    closedTitle: { color: COLORS.text, fontSize: 15, fontWeight: "800", textAlign: "center" },
    closedBody: { color: COLORS.muted, fontSize: 13, lineHeight: 18, textAlign: "center" },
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
