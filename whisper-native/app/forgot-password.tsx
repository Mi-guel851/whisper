import { router } from "expo-router";
import { useState } from "react";
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import Animated, { Easing, FadeInUp } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { GradientText } from "@/components/GradientText";
import {
  AUTH,
  AuthBackground,
  AuthBackButton,
  AuthBanner,
  AuthBrand,
  AuthButton,
  AuthHeading,
  EdgeGlow,
  GlassCard,
  GlowInput,
} from "@/components/ui";
import { apiBase } from "@/lib/feed";
import { vibrate } from "@/lib/haptics";
import { useToast } from "@/lib/toast";
import { useStyles } from "@/lib/theme";

/**
 * RESET PASSWORD — the no-email path, in the auth kit.
 *
 * The web app's `/forgot-password`, field for field: username, recovery phrase,
 * new password, confirm. The knowledge of (username, phrase) *is* the credential,
 * and the check happens server-side at `/api/reset-with-phrase` — the same route
 * the site posts to, with the same rate limits and the same PBKDF2-verified
 * phrase hash. The client never sees the hash and never guesses; a wrong pair
 * reads exactly like an unknown username.
 *
 * There is no OTP screen anywhere in the product, on either client: the phrase
 * is the second factor, and Supabase's email-OTP flow is not wired to these
 * accounts. That is why "Forgot password?" lands here rather than on a code
 * entry screen.
 *
 * Same shell as the rest of the auth flow — `AuthBackground`, the brand trio
 * above the card, `EdgeGlow` around `GlassCard`, `GlowInput` for every field, a
 * gradient CTA that hides its label and shows a spinner while it works — with
 * the way back top-left, where the site puts it.
 */
export default function ForgotPassword() {
  const styles = useStyles(makeStyles);
  const insets = useSafeAreaInsets();
  const { showToast } = useToast();

  const [username, setUsername] = useState("");
  const [phrase, setPhrase] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async () => {
    if (loading) return;
    setError(null);

    const cleanUsername = username.trim().toLowerCase();
    if (!cleanUsername) {
      setError("Enter your username.");
      return;
    }
    if (!phrase.trim()) {
      setError("Enter your recovery phrase.");
      return;
    }
    if (newPassword.length < 8) {
      setError("Password must be at least 8 characters.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("Passwords don't match.");
      return;
    }

    setLoading(true);

    try {
      const res = await fetch(`${apiBase()}/api/reset-with-phrase`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username: cleanUsername,
          phrase: phrase.trim(),
          newPassword,
        }),
      });

      const data = (await res.json().catch(() => ({}))) as { error?: string };

      if (!res.ok) {
        setError(data.error || "Something went wrong.");
        vibrate("warning");
        return;
      }

      vibrate("success");
      showToast("Password updated! You can now log in. 🔒", { variant: "success" });
      router.replace("/(auth)/login");
    } catch {
      setError("Can't reach the server. Check your connection.");
      vibrate("warning");
    } finally {
      setLoading(false);
    }
  };

  return (
    <View style={styles.root}>
      <AuthBackground />

      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        keyboardVerticalOffset={0}
      >
        <ScrollView
          contentContainerStyle={[
            styles.scroll,
            { paddingTop: insets.top + 18, paddingBottom: Math.max(insets.bottom, 24) + 28 },
          ]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          bounces={false}
        >
          <AuthBackButton
            label="Back to login"
            onPress={() => (router.canGoBack() ? router.back() : router.replace("/(auth)/login"))}
            style={styles.back}
          />

          <AuthBrand tagline="Recover it with your phrase" markSize={72} wordmarkSize={30} style={styles.brand} />

          <Animated.View entering={FadeInUp.delay(60).duration(440).easing(Easing.out(Easing.cubic))}>
            <EdgeGlow>
              <GlassCard paddingVertical={26} paddingHorizontal={22}>
                <AuthHeading
                  title="Reset password"
                  subtitle="Enter your username and the recovery phrase you set when you signed up."
                />

                <View style={styles.fields}>
                  <GlowInput
                    label="Username"
                    icon="at-outline"
                    value={username}
                    onChangeText={(value) => {
                      setUsername(value);
                      if (error) setError(null);
                    }}
                    placeholder="yourname"
                    autoComplete="username"
                    autoCapitalize="none"
                    returnKeyType="next"
                    editable={!loading}
                  />

                  <GlowInput
                    label="Recovery phrase"
                    icon="key-outline"
                    value={phrase}
                    onChangeText={(value) => {
                      setPhrase(value);
                      if (error) setError(null);
                    }}
                    placeholder="e.g. purple-ghost-echoes-42"
                    secureTextEntry
                    autoComplete="off"
                    editable={!loading}
                    returnKeyType="next"
                  />

                  <GlowInput
                    label="New password"
                    icon="lock-closed-outline"
                    value={newPassword}
                    onChangeText={(value) => {
                      setNewPassword(value);
                      if (error) setError(null);
                    }}
                    placeholder="At least 8 characters"
                    secureTextEntry
                    autoComplete="password-new"
                    textContentType="newPassword"
                    editable={!loading}
                    returnKeyType="next"
                  />

                  <GlowInput
                    label="Confirm new password"
                    icon="lock-closed-outline"
                    value={confirmPassword}
                    onChangeText={(value) => {
                      setConfirmPassword(value);
                      if (error) setError(null);
                    }}
                    placeholder="Repeat your new password"
                    secureTextEntry
                    autoComplete="password-new"
                    textContentType="newPassword"
                    editable={!loading}
                    returnKeyType="done"
                    onSubmitEditing={() => void handleSubmit()}
                    error={confirmPassword && newPassword !== confirmPassword ? "The passwords don't match." : null}
                  />
                </View>

                {error ? (
                  <AuthBanner tone="error" style={styles.banner}>
                    {error}
                  </AuthBanner>
                ) : null}

                <AuthButton
                  label="Reset password"
                  icon="shield-checkmark-outline"
                  loading={loading}
                  disabled={loading}
                  onPress={() => void handleSubmit()}
                  style={styles.cta}
                />

                <View style={styles.footnoteRow}>
                  <Text style={styles.footnote}>No recovery phrase? </Text>
                  <Pressable
                    onPress={() => router.replace("/(auth)/login")}
                    hitSlop={6}
                    accessibilityRole="link"
                    accessibilityLabel="Go back to login"
                  >
                    <GradientText colors={[AUTH.cyan, AUTH.purple]} style={styles.footnoteLink}>
                      Back to login
                    </GradientText>
                  </Pressable>
                  <Text style={styles.footnote}> — the website can email you a reset link instead.</Text>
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
    root: { flex: 1, backgroundColor: AUTH.backgroundTop },
    flex: { flex: 1 },
    scroll: { paddingHorizontal: 18, flexGrow: 1, justifyContent: "center" },

    back: { marginBottom: 6 },
    brand: { marginTop: 12, marginBottom: 20 },

    fields: { gap: 16, marginTop: 22 },
    banner: { marginTop: 16 },
    cta: { marginTop: 22 },

    footnoteRow: {
      flexDirection: "row",
      flexWrap: "wrap",
      alignItems: "center",
      justifyContent: "center",
      marginTop: 16,
    },
    footnote: { color: "rgba(255,255,255,0.38)", fontSize: 11.5, lineHeight: 17 },
    footnoteLink: { fontSize: 11.5, fontWeight: "700", letterSpacing: 0, lineHeight: 17 },
  });
