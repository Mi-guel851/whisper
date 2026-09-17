import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
import { useCallback, useRef, useState } from "react";
import { KeyboardAvoidingView, Linking, Platform, Pressable, ScrollView, StyleSheet, Text, View, ActivityIndicator } from "react-native";
import Animated, { Easing, FadeInDown, FadeInUp } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { LinearGradient } from "expo-linear-gradient";

import { Background } from "@/components/Background";
import { GlassCard } from "@/components/GlassCard";
import { GradientText } from "@/components/GradientText";
import { GhostMark } from "@/components/Logo";
import { Field } from "@/components/Input";
import { markOnboarded } from "@/lib/firstRun";
import { isMissingSchema, safeErrorMessage } from "@/lib/errors";
import { vibrate } from "@/lib/haptics";
import { completeProfile, fetchProfile, validateUsername } from "@/lib/profile";
import { hasSupabaseConfig, supabase } from "@/lib/supabase";
import { COLORS, RADIUS, TYPOGRAPHY, useStyles } from "@/lib/theme";
import { signInWithGoogle, SIGNUPS_OPEN } from "@/lib/googleAuth";
import { GoogleButton } from "@/components/GoogleButton";
import { useToast } from "@/lib/toast";

const CONFIG_ERROR =
  "This build has no backend configured. Add EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_ANON_KEY in whisper-native/.env, then restart with --clear.";

function openLegal(slug: string) {
  const base = process.env.EXPO_PUBLIC_SITE_URL || "https://whisper-anonymous.vercel.app";
  return Linking.openURL(`${base}/${slug}`).catch(() => {});
}

function friendlyAuthError(message: string): string {
  const lower = message.toLowerCase();
  if (lower.includes("invalid login credentials")) return "That email and password don't match.";
  if (lower.includes("email not confirmed")) return "Confirm your email first — check your inbox.";
  if (lower.includes("already registered") || lower.includes("already been registered")) return "That email already has an account. Log in instead.";
  if (lower.includes("rate limit") || lower.includes("too many")) return "Too many attempts. Wait a minute and try again.";
  if (lower.includes("weak password")) return "That password is too easy to guess.";
  if (lower.includes("failed to fetch") || lower.includes("network")) return "Can't reach Whisper. Check your connection.";
  return message;
}

export default function Signup() {
  const styles = useStyles(makeStyles);
  const insets = useSafeAreaInsets();
  const { showToast } = useToast();

  const [email, setEmail] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const busyRef = useRef(false);

  const submit = useCallback(async () => {
    if (busyRef.current) return;
    const trimmedEmail = email.trim().toLowerCase();
    const trimmedUsername = username.trim().toLowerCase();
    setError(null);
    setNotice(null);

    if (!hasSupabaseConfig) {
      setError(CONFIG_ERROR);
      return;
    }
    if (!trimmedEmail || !trimmedEmail.includes("@")) {
      setError("Enter a valid email address.");
      return;
    }
    const usernameError = validateUsername(trimmedUsername);
    if (usernameError) {
      setError(usernameError);
      return;
    }
    if (password.length < 6) {
      setError("Passwords are at least 6 characters.");
      return;
    }

    busyRef.current = true;
    setBusy(true);
    let timeoutId: ReturnType<typeof setTimeout> | null = null;

    try {
      const signUpPromise = supabase.auth.signUp({
        email: trimmedEmail,
        password,
        options: {
          data: { username: trimmedUsername },
          emailRedirectTo: process.env.EXPO_PUBLIC_SITE_URL ? `${process.env.EXPO_PUBLIC_SITE_URL}/dashboard` : undefined,
        },
      });
      const timeoutPromise = new Promise<never>((_, reject) => {
        timeoutId = setTimeout(() => reject(new Error("Request timed out. Check your connection.")), 14000);
      });

      const { data, error: signUpError } = (await Promise.race([signUpPromise, timeoutPromise])) as Awaited<typeof signUpPromise>;
      if (timeoutId) clearTimeout(timeoutId);

      if (signUpError) {
        setError(friendlyAuthError(signUpError.message));
        try { vibrate("warning"); } catch {}
        return;
      }
      try { vibrate("success"); } catch {}
      void markOnboarded();

      if (!data.session) {
        setNotice(`We sent a confirmation link to ${trimmedEmail}. Open it, then sign in.`);
        setPassword("");
        return;
      }

      const profile = await fetchProfile(data.user?.id ?? "");
      if (profile && !profile.username) {
        try {
          await completeProfile(profile.id, trimmedUsername, trimmedUsername);
        } catch (cause) {
          if (!isMissingSchema(cause as never)) {
            console.warn("[auth] backfill username failed:", cause);
          }
        }
      }
      showToast("Account created — welcome to Whisper!", { variant: "success" });
    } catch (cause) {
      const msg = safeErrorMessage(cause, "Something went wrong. Try again.");
      setError(msg);
      try { vibrate("warning"); } catch {}
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
      busyRef.current = false;
      setBusy(false);
    }
  }, [email, password, showToast, username]);

  const onGoogle = useCallback(async () => {
    if (busyRef.current || googleBusy) return;
    setError(null);
    setGoogleBusy(true);
    try {
      const result = await signInWithGoogle();
      if ((result as any).cancelled) return;
      if ("error" in result && (result as any).error) {
        setError((result as any).error);
        try { vibrate("warning"); } catch {}
        return;
      }
      try { vibrate("success"); } catch {}
      void markOnboarded();
      showToast("Welcome to Whisper!", { variant: "success" });
    } catch (cause) {
      setError(safeErrorMessage(cause, "Google sign-in failed."));
    } finally {
      setGoogleBusy(false);
    }
  }, [googleBusy, showToast]);

  return (
    <View style={styles.root}>
      <Background />
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === "ios" ? "padding" : undefined} keyboardVerticalOffset={0}>
        <ScrollView
          contentContainerStyle={[styles.scroll, { paddingTop: insets.top + 28, paddingBottom: Math.max(insets.bottom, 24) + 24 }]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          bounces={false}
        >
          <Animated.View entering={FadeInDown.duration(420).easing(Easing.out(Easing.cubic))} style={styles.brand}>
            <View style={styles.brandMarkOuter}>
              <LinearGradient
                colors={["rgba(34,211,238,0.18)", "rgba(168,85,247,0.16)"]}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                style={StyleSheet.absoluteFill}
              />
              <View style={styles.brandMark}>
                <GhostMark size={40} />
              </View>
            </View>
            <GradientText style={styles.wordmark}>Whisper</GradientText>
            <Text style={styles.brandSub}>Get your Whisper link in seconds</Text>
          </Animated.View>

          {!hasSupabaseConfig && (
            <View style={styles.configBanner}>
              <Ionicons name="construct-outline" size={16} color={COLORS.warning} />
              <Text style={styles.configText}>{CONFIG_ERROR}</Text>
            </View>
          )}

          <Animated.View entering={FadeInUp.delay(80).duration(440).easing(Easing.out(Easing.cubic))}>
            <GlassCard level="medium" radius={RADIUS.xxl}>
              <View style={styles.cardInner}>
                <View style={styles.header}>
                  <Text style={styles.title}>Create account</Text>
                  <Text style={styles.subtitle}>No name. No number. Just a whisper.</Text>
                </View>

                <View style={styles.fields}>
                  <Field
                    label="Email"
                    icon="mail-outline"
                    value={email}
                    onChangeText={(v) => { setEmail(v); if (error) setError(null); }}
                    placeholder="you@example.com"
                    keyboardType="email-address"
                    autoComplete="email"
                    autoCapitalize="none"
                    editable={!busy && !googleBusy}
                  />
                  <Field
                    label="Username"
                    icon="at-outline"
                    value={username}
                    onChangeText={(v) => { setUsername(v); if (error) setError(null); }}
                    placeholder="yourwhispername"
                    autoComplete="username"
                    autoCapitalize="none"
                    editable={!busy && !googleBusy}
                  />
                  <View style={styles.passwordBlock}>
                    <Field
                      label="Password"
                      icon="lock-closed-outline"
                      value={password}
                      onChangeText={(v) => { setPassword(v); if (error) setError(null); }}
                      placeholder="••••••••"
                      secureTextEntry={!showPassword}
                      autoComplete="password"
                      autoCapitalize="none"
                      editable={!busy && !googleBusy}
                      onSubmitEditing={() => void submit()}
                      returnKeyType="done"
                    />
                    <Pressable
                      onPress={() => setShowPassword((v) => !v)}
                      style={styles.revealBtn}
                      accessibilityLabel={showPassword ? "Hide password" : "Show password"}
                      hitSlop={10}
                    >
                      <Ionicons name={showPassword ? "eye-off-outline" : "eye-outline"} size={16} color={COLORS.muted} />
                      <Text style={styles.revealText}>{showPassword ? "Hide" : "Show"}</Text>
                    </Pressable>
                  </View>
                </View>

                {error ? (
                  <View style={styles.errorBanner}>
                    <Ionicons name="alert-circle" size={16} color={COLORS.danger} />
                    <Text style={styles.errorText}>{error}</Text>
                  </View>
                ) : null}
                {notice ? (
                  <View style={styles.infoBanner}>
                    <Ionicons name="mail-open-outline" size={16} color={COLORS.cyan} />
                    <Text style={styles.infoText}>{notice}</Text>
                  </View>
                ) : null}

                <Pressable
                  onPress={() => void submit()}
                  disabled={busy || googleBusy}
                  style={({ pressed }) => [styles.primaryBtn, (busy || googleBusy) && styles.btnDisabled, pressed && styles.btnPressed]}
                  accessibilityRole="button"
                  accessibilityLabel="Create account"
                >
                  <LinearGradient
                    colors={busy || googleBusy ? ["#6B7280", "#4B5563"] : ["#8B5CF6", "#EC4899"]}
                    start={{ x: 0, y: 0.5 }}
                    end={{ x: 1, y: 0.5 }}
                    style={styles.primaryGradient}
                  >
                    {busy ? <ActivityIndicator color="#FFFFFF" size="small" /> : <Ionicons name="person-add-outline" size={18} color="#FFFFFF" />}
                    <Text style={styles.primaryLabel}>{busy ? "Creating account…" : "Create account"}</Text>
                  </LinearGradient>
                </Pressable>

                {SIGNUPS_OPEN ? (
                  <>
                    <View style={styles.dividerRow}>
                      <View style={styles.dividerLine} />
                      <Text style={styles.dividerText}>or</Text>
                      <View style={styles.dividerLine} />
                    </View>
                    <GoogleButton loading={googleBusy} disabled={busy} onPress={() => void onGoogle()} />
                  </>
                ) : null}

                <Text style={styles.terms}>
                  {"By signing up you agree to our "}
                  <Text style={styles.termsLink} onPress={() => void openLegal("terms")}>Terms</Text>
                  {" and "}
                  <Text style={styles.termsLink} onPress={() => void openLegal("privacy")}>Privacy Policy</Text>
                  {"."}
                </Text>

                <View style={styles.swapRow}>
                  <Text style={styles.swapText}>Already have an account? </Text>
                  <Pressable onPress={() => router.push("/(auth)/login")} accessibilityRole="link">
                    <Text style={styles.swapLink}>Log in</Text>
                  </Pressable>
                </View>
              </View>
            </GlassCard>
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
    scroll: { paddingHorizontal: 20, flexGrow: 1, justifyContent: "center" },
    brand: { alignItems: "center", marginBottom: 22 },
    brandMarkOuter: {
      width: 72,
      height: 72,
      borderRadius: 36,
      overflow: "hidden",
      borderWidth: 1,
      borderColor: "rgba(255,255,255,0.10)",
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: "rgba(18,18,26,0.52)",
    },
    brandMark: { width: 72, height: 72, alignItems: "center", justifyContent: "center" },
    wordmark: { fontSize: 30, fontWeight: "900", letterSpacing: -1, marginTop: 12 },
    brandSub: { color: COLORS.muted, fontSize: 12.5, fontWeight: "600", marginTop: 4, textAlign: "center" },
    configBanner: {
      flexDirection: "row",
      gap: 8,
      padding: 12,
      borderRadius: RADIUS.lg,
      backgroundColor: "rgba(245,158,11,0.10)",
      borderWidth: 1,
      borderColor: "rgba(245,158,11,0.26)",
      marginBottom: 14,
    },
    configText: { flex: 1, color: COLORS.warning, fontSize: 12.2, lineHeight: 17 },
    cardInner: { padding: 18, gap: 14 },
    header: { gap: 4, marginBottom: 2 },
    title: { ...TYPOGRAPHY.screenTitle, color: COLORS.text },
    subtitle: { ...TYPOGRAPHY.secondary, color: COLORS.muted },
    fields: { gap: 14 },
    passwordBlock: { gap: 6 },
    revealBtn: { flexDirection: "row", alignItems: "center", gap: 5, alignSelf: "flex-end", paddingHorizontal: 6, paddingVertical: 4 },
    revealText: { color: COLORS.muted, fontSize: 12, fontWeight: "700" },
    errorBanner: {
      flexDirection: "row",
      gap: 8,
      padding: 11,
      borderRadius: RADIUS.md,
      backgroundColor: "rgba(239,68,68,0.10)",
      borderWidth: 1,
      borderColor: "rgba(239,68,68,0.20)",
      alignItems: "flex-start",
    },
    errorText: { flex: 1, color: "#FCA5A5", fontSize: 13, lineHeight: 18, fontWeight: "600" },
    infoBanner: {
      flexDirection: "row",
      gap: 8,
      padding: 11,
      borderRadius: RADIUS.md,
      backgroundColor: "rgba(34,211,238,0.08)",
      borderWidth: 1,
      borderColor: "rgba(34,211,238,0.18)",
      alignItems: "flex-start",
    },
    infoText: { flex: 1, color: COLORS.cyan, fontSize: 13, lineHeight: 18, fontWeight: "600" },
    primaryBtn: { borderRadius: RADIUS.pill, overflow: "hidden", marginTop: 2 },
    primaryGradient: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, height: 52, paddingHorizontal: 18 },
    primaryLabel: { color: "#FFFFFF", fontSize: 15, fontWeight: "800", letterSpacing: 0.1 },
    btnDisabled: { opacity: 0.62 },
    btnPressed: { opacity: 0.96, transform: [{ scale: 0.99 }] },
    dividerRow: { flexDirection: "row", alignItems: "center", gap: 12, marginTop: 2 },
    dividerLine: { flex: 1, height: StyleSheet.hairlineWidth, backgroundColor: COLORS.border },
    dividerText: { color: COLORS.subtle, fontSize: 12, fontWeight: "700", textTransform: "uppercase", letterSpacing: 0.6 },
    terms: { color: COLORS.subtle, fontSize: 11, lineHeight: 16, textAlign: "center", paddingHorizontal: 6 },
    termsLink: { color: COLORS.cyan, fontWeight: "800" },
    swapRow: { flexDirection: "row", justifyContent: "center", alignItems: "center", paddingTop: 4, flexWrap: "wrap" },
    swapText: { color: COLORS.muted, fontSize: 13, fontWeight: "600" },
    swapLink: { color: COLORS.cyan, fontWeight: "800", fontSize: 13 },
  });
