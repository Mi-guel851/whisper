import { LinearGradient } from "expo-linear-gradient";
import { router } from "expo-router";
import React, { useCallback, useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";

import {
  AUTH,
  AuthShell,
  AuthBrand,
  AuthButton,
  AuthHeading,
  GlowInput,
} from "@/components/ui";
import { GoogleButton } from "@/components/GoogleButton";
import { safeErrorMessage } from "@/lib/errors";
import { destinationAfterAuth, signInWithGoogle } from "@/lib/googleAuth";
import { vibrate } from "@/lib/haptics";
import { useObserveScreenReady } from "@/lib/useObserveScreenReady";
import { useToast } from "@/lib/toast";
import { useStyles } from "@/lib/theme";
import { supabase, withAuthTimeout } from "@/lib/supabase";

/**
 * The native login is deliberately assembled from the same pieces as the web
 * auth shell. Google remains available here for returning accounts even while
 * the separate signup screen is gated; a login screen must never send an
 * existing user into the "signups paused" page instead of authenticating.
 */
export default function Login() {
  const styles = useStyles(makeStyles);
  const { showToast } = useToast();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);
  const authLock = useRef(false);
  useObserveScreenReady(true);

  const submit = useCallback(async () => {
    if (authLock.current) return;
    const trimmedEmail = email.trim().toLowerCase();
    if (!trimmedEmail || !trimmedEmail.includes("@")) {
      showToast("Enter a valid email address.", { variant: "warning" });
      return;
    }
    if (!password) {
      showToast("Enter your password.", { variant: "warning" });
      return;
    }

    authLock.current = true;
    setBusy(true);
    vibrate("tap");
    try {
      const { error } = await withAuthTimeout("signInWithPassword", () =>
        supabase.auth.signInWithPassword({ email: trimmedEmail, password })
      );
      if (error) {
        showToast(safeErrorMessage(error), { variant: "error" });
        vibrate("warning");
      } else {
        vibrate("success");
      }
    } catch (cause) {
      showToast(safeErrorMessage(cause, "Something went wrong."), { variant: "error" });
    } finally {
      authLock.current = false;
      setBusy(false);
    }
  }, [busy, email, password, showToast]);

  /** Google auth on Login is a native sign-in path, not a link to the closed
   * signup page. The profile decides where a successful account lands. */
  const submitGoogle = useCallback(async () => {
    if (authLock.current) return;
    authLock.current = true;
    setGoogleBusy(true);
    vibrate("tap");
    try {
      const result = await signInWithGoogle();
      if (result.status === "failed") {
        if (result.failure === "cancelled") return;
        showToast(result.message, { variant: "error" });
        vibrate("warning");
        return;
      }
      vibrate("success");
      router.replace(await destinationAfterAuth(result.userId));
    } catch (cause) {
      showToast(safeErrorMessage(cause, "Couldn't finish signing in. Please try again."), { variant: "error" });
    } finally {
      setGoogleBusy(false);
      authLock.current = false;
    }
  }, [busy, googleBusy, showToast]);

  return (
    <AuthShell>

            <AuthBrand compact style={styles.brand} />

            <Text style={styles.welcome} accessibilityRole="header">
              Welcome back to Whisper
            </Text>

            <View style={styles.fields}>
              <GlowInput
                label="Email"
                hideLabel
                icon="mail-outline"
                value={email}
                onChangeText={setEmail}
                placeholder="you@example.com"
                keyboardType="email-address"
                autoComplete="email"
                autoCapitalize="none"
                textContentType="emailAddress"
                returnKeyType="next"
                editable={!busy && !googleBusy}
              />

              <View>
                <GlowInput
                  label="Password"
                  hideLabel
                  icon="lock-closed-outline"
                  value={password}
                  onChangeText={setPassword}
                  placeholder="••••••••"
                  secureTextEntry
                  autoComplete="password"
                  textContentType="password"
                  returnKeyType="done"
                  onSubmitEditing={() => void submit()}
                  editable={!busy && !googleBusy}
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
              label="Sign In"
                  loadingLabel="Signing in..."
              icon="arrow-forward"
              loading={busy}
              disabled={busy || googleBusy}
              onPress={() => void submit()}
              style={styles.cta}
            />

            <View style={styles.divider}>
              <LinearGradient
                colors={["transparent", "rgba(255,255,255,0.16)", "transparent"]}
                start={{ x: 0, y: 0.5 }}
                end={{ x: 1, y: 0.5 }}
                style={styles.dividerLine}
              />
              <Text style={styles.dividerText}>or continue with</Text>
              <LinearGradient
                colors={["transparent", "rgba(255,255,255,0.16)", "transparent"]}
                start={{ x: 0, y: 0.5 }}
                end={{ x: 1, y: 0.5 }}
                style={styles.dividerLine}
              />
            </View>

            <View style={styles.secondaryRow}>
              <GoogleButton
                compact
                label="Continue with Google"
                loading={googleBusy}
                disabled={busy || googleBusy}
                onPress={() => void submitGoogle()}
                style={styles.secondaryIcon}
              />
              <AuthButton
                variant="ghost"
                label="Recovery Key"
                icon="key-outline"
                disabled={busy || googleBusy}
                onPress={() => router.push("/forgot-password")}
                style={styles.secondary}
              />
            </View>

            <View style={styles.footer}>
              <Text style={styles.footerText}>Don&apos;t have an account? </Text>
              <Pressable
                onPress={() => router.push("/(auth)/signup")}
                hitSlop={8}
                accessibilityRole="link"
                accessibilityLabel="Create one"
              >
                <Text style={styles.footerLink}>Create one</Text>
              </Pressable>
            </View>
              </AuthShell>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    brand: { marginBottom: 20 },
    welcome: {
      marginTop: -6.4,
      textAlign: "center",
      color: "rgba(244, 242, 255, 0.92)",
      fontSize: 18,
      fontWeight: "600",
      letterSpacing: -0.2,
    },
    fields: { gap: 16, marginTop: 28 },
    forgot: { alignSelf: "flex-end", marginTop: 8, paddingVertical: 2 },
    // `.auth-link` — the web's flat lavender, not a gradient and not the theme purple.
    forgotText: { color: AUTH.link, fontSize: 13, fontWeight: "700" },
    cta: { marginTop: 16 },
    divider: { flexDirection: "row", alignItems: "center", gap: 16, marginTop: 24, marginBottom: 24 },
    dividerLine: { flex: 1, height: 1 },
    dividerText: { color: AUTH.dividerLabel, fontSize: 13, fontWeight: "500" },
    secondaryRow: { flexDirection: "row", gap: 12, marginTop: 0 },
    secondaryIcon: { width: 60, flexGrow: 0, flexShrink: 0 },
    secondary: { flex: 1 },
    footer: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      flexWrap: "wrap",
      marginTop: 28,
    },
    footerText: { color: AUTH.footnoteOnAuth, fontSize: 15 },
    footerLink: { fontSize: 15, fontWeight: "700", color: AUTH.link },
  });

