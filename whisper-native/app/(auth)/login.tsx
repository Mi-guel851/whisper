import { router } from "expo-router";
import React, { useCallback, useState } from "react";
import {
  KeyboardAvoidingView,
  Platform,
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
import { GradientText } from "@/components/GradientText";
import { safeErrorMessage } from "@/lib/errors";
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

  return (
    <View style={styles.root}>
      <AuthBackground />
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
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

                <View style={styles.footer}>
                  <Text style={styles.footerText}>Don&apos;t have an account? </Text>
                  <Pressable
                    onPress={() => router.push("/(auth)/signup")}
                    hitSlop={8}
                    accessibilityRole="link"
                    accessibilityLabel="Sign Up"
                  >
                    <GradientText colors={[AUTH.cyan, AUTH.purple]} style={styles.footerLink}>
                      Sign Up
                    </GradientText>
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
    forgotText: { color: COLORS.purple, fontSize: 13, fontWeight: "700" },
    cta: { marginTop: 24 },
    footer: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      flexWrap: "wrap",
      marginTop: 24,
    },
    footerText: { color: COLORS.muted, fontSize: 14 },
    footerLink: { fontSize: 14, fontWeight: "700" },
  });
