import { router } from "expo-router";
import React, { useCallback, useState } from "react";
import {
  KeyboardAvoidingView,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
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
  GlowInput,
} from "@/components/ui";
import { GoogleButton } from "@/components/GoogleButton";
import { safeErrorMessage } from "@/lib/errors";
import { SIGNUPS_CLOSED, destinationAfterAuth, signInWithGoogle } from "@/lib/googleAuth";
import { vibrate } from "@/lib/haptics";
import { useToast } from "@/lib/toast";
import { COLORS, useStyles } from "@/lib/theme";
import { supabase } from "@/lib/supabase";

/**
 * The native login is deliberately assembled from the same pieces as the web
 * auth shell. The brand is inside the glass card (the 26px Ghost + Whisper
 * lockup), there is one primary email/password path, and no native-only Google
 * or divider block when the web login is in its closed-signups state.
 */
export default function Login() {
  const styles = useStyles(makeStyles);
  const insets = useSafeAreaInsets();
  const { showToast } = useToast();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);

  const submit = useCallback(async () => {
    if (busy) return;
    const trimmedEmail = email.trim().toLowerCase();
    if (!trimmedEmail || !trimmedEmail.includes("@")) {
      showToast("Enter a valid email address.", { variant: "warning" });
      return;
    }
    if (!password) {
      showToast("Enter your password.", { variant: "warning" });
      return;
    }

    setBusy(true);
    vibrate("tap");
    try {
      const { error } = await supabase.auth.signInWithPassword({ email: trimmedEmail, password });
      if (error) {
        showToast(error.message, { variant: "error" });
        vibrate("warning");
      } else {
        vibrate("success");
        showToast("Welcome back! 👋", { variant: "success" });
      }
    } catch (cause) {
      showToast(safeErrorMessage(cause, "Something went wrong."), { variant: "error" });
    } finally {
      setBusy(false);
    }
  }, [busy, email, password, showToast]);

  /**
   * THE GOOGLE DOOR, on the screen that actually needed it.
   *
   * Google is one call for both an existing account and a new one — Supabase's
   * `signInWithGoogle` signs in or creates, with no flag to ask for only the
   * first. So while signups are closed this button routes to `/signup`, exactly
   * as the web login does, rather than acting as a side door around the gate.
   * Test accounts are unaffected: email and password above are untouched.
   *
   * The destination is decided by the profile, never by which door was used —
   * the defect behind "it sends me back to Complete Profile after a Google
   * sign-in from the login screen".
   */
  const submitGoogle = useCallback(async () => {
    if (busy || googleBusy) return;
    if (SIGNUPS_CLOSED) {
      router.push("/(auth)/signup");
      return;
    }
    setGoogleBusy(true);
    vibrate("tap");
    try {
      const result = await signInWithGoogle();
      if (!result.ok) {
        if (result.failure === "cancelled") return;
        showToast(result.message, { variant: "error" });
        vibrate("warning");
        return;
      }
      vibrate("success");
      router.replace(await destinationAfterAuth(result.userId));
    } finally {
      setGoogleBusy(false);
    }
  }, [busy, googleBusy, showToast]);

  return (
    <View style={styles.root}>
      <AuthBackground />
      <KeyboardAvoidingView
        style={styles.flex}
        behavior="padding"
      >
        <ScrollView
          contentContainerStyle={[
            styles.scroll,
            {
              paddingTop: Math.max(insets.top, 16) + 12,
              paddingBottom: Math.max(insets.bottom, 20) + 24,
            },
          ]}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          bounces={false}
        >
          <Animated.View entering={FadeInDown.duration(420)} style={styles.cardWrap}>
            <EdgeGlow radius={24} intensity={0.68} bloom>
              <GlassCard
                radius={24}
                paddingHorizontal={20}
                paddingVertical={28}
                noShadow
              >
                <AuthBrand compact style={styles.brand} />

                <AuthHeading
                  title="Welcome Back"
                  subtitle="Login to your Whisper account"
                  size={AUTH.titleSizeLarge}
                  align="center"
                />

                <View style={styles.fields}>
                  <GlowInput
                    label="Email"
                    icon="mail-outline"
                    value={email}
                    onChangeText={setEmail}
                    placeholder="you@example.com"
                    keyboardType="email-address"
                    autoComplete="email"
                    autoCapitalize="none"
                    textContentType="emailAddress"
                    returnKeyType="next"
                    editable={!busy}
                  />

                  <View>
                    <GlowInput
                      label="Password"
                      icon="lock-closed-outline"
                      value={password}
                      onChangeText={setPassword}
                      placeholder="••••••••"
                      secureTextEntry
                      autoComplete="password"
                      textContentType="password"
                      returnKeyType="done"
                      onSubmitEditing={() => void submit()}
                      editable={!busy}
                    />
                    <Pressable
                      onPress={() => router.push("/forgot-password")}
                      style={styles.forgot}
                      hitSlop={8}
                      accessibilityRole="link"
                    >
                      <Text style={styles.forgotText}>Forgot password?</Text>
                    </Pressable>
                  </View>
                </View>

                <AuthButton
                  label="Login"
                  loading={busy}
                  disabled={busy}
                  onPress={() => void submit()}
                  style={styles.cta}
                />

                <View style={styles.divider}>
                  <View style={styles.dividerLine} />
                  <Text style={styles.dividerText}>or</Text>
                  <View style={styles.dividerLine} />
                </View>

                <GoogleButton
                  loading={googleBusy}
                  disabled={busy || googleBusy}
                  onPress={() => void submitGoogle()}
                />

                <View style={styles.footer}>
                  <Text style={styles.footerText}>Don&apos;t have an account? </Text>
                  <Pressable
                    onPress={() => router.push("/(auth)/signup")}
                    hitSlop={8}
                    accessibilityRole="link"
                    accessibilityLabel="Sign Up"
                  >
                    <Text style={styles.footerLink}>Sign Up</Text>
                  </Pressable>
                </View>
              </GlassCard>
            </EdgeGlow>
          </Animated.View>
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    root: { flex: 1, backgroundColor: COLORS.background },
    flex: { flex: 1 },
    scroll: {
      flexGrow: 1,
      justifyContent: "center",
      paddingHorizontal: 18,
    },
    cardWrap: {
      width: "100%",
      maxWidth: 400,
      alignSelf: "center",
    },
    brand: { marginBottom: 24 },
    fields: { gap: 16, marginTop: 26 },
    forgot: { alignSelf: "flex-end", marginTop: 8, paddingVertical: 2 },
    // `.auth-link` — the web's flat lavender, not a gradient and not the theme purple.
    forgotText: { color: AUTH.link, fontSize: 13, fontWeight: "700" },
    cta: { marginTop: 24 },
    divider: { flexDirection: "row", alignItems: "center", gap: 12, marginTop: 20 },
    dividerLine: { flex: 1, height: 1, backgroundColor: COLORS.border },
    dividerText: { color: COLORS.muted, fontSize: 12, fontWeight: "700", letterSpacing: 0.4 },
    footer: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      flexWrap: "wrap",
      marginTop: 24,
    },
    footerText: { color: COLORS.muted, fontSize: 14 },
    footerLink: { fontSize: 14, fontWeight: "700", color: AUTH.link },
  });
