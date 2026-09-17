import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, View, ActivityIndicator } from "react-native";
import Animated, { Easing, FadeInDown, FadeInUp } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { LinearGradient } from "expo-linear-gradient";

import { Background } from "@/components/Background";
import { GlassCard } from "@/components/GlassCard";
import { GradientText } from "@/components/GradientText";
import { GhostMark } from "@/components/Logo";
import { Field } from "@/components/Input";
import { isOnboarded } from "@/lib/firstRun";
import { safeErrorMessage } from "@/lib/errors";
import { vibrate } from "@/lib/haptics";
import { hasSupabaseConfig, supabase } from "@/lib/supabase";
import { useToast } from "@/lib/toast";
import { COLORS, GLASS, RADIUS, SPACING, TYPOGRAPHY, useStyles } from "@/lib/theme";
import { signInWithGoogle, SIGNUPS_CLOSED } from "@/lib/googleAuth";
import { GoogleButton } from "@/components/GoogleButton";

const CONFIG_ERROR =
  "This build has no backend configured. Add EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_ANON_KEY in whisper-native/.env, then restart with --clear.";

function friendlyAuthError(message: string): string {
  const lower = message.toLowerCase();
  if (lower.includes("invalid login credentials")) return "That email and password don't match. Check for typos.";
  if (lower.includes("email not confirmed")) return "Confirm your email first — check your inbox for the link.";
  if (lower.includes("already registered") || lower.includes("already been registered")) return "That email already has an account. Log in instead.";
  if (lower.includes("rate limit") || lower.includes("too many")) return "Too many attempts. Wait a minute and try again.";
  if (lower.includes("weak password")) return "That password is too easy to guess.";
  if (lower.includes("failed to fetch") || lower.includes("network")) return "Can't reach Whisper. Check your connection.";
  return message;
}

export default function Login() {
  const styles = useStyles(makeStyles);
  const insets = useSafeAreaInsets();
  const { showToast } = useToast();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Guard double-submit and ensure timeout doesn't hang forever
  const busyRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    void isOnboarded().then((seen) => {
      if (!cancelled && !seen) router.replace("/(auth)/onboarding");
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const submit = useCallback(async () => {
    if (busyRef.current) return;
    const trimmedEmail = email.trim().toLowerCase();
    setError(null);

    if (!hasSupabaseConfig) {
      setError(CONFIG_ERROR);
      return;
    }
    if (!trimmedEmail || !trimmedEmail.includes("@")) {
      setError("Enter a valid email address.");
      return;
    }
    if (!password) {
      setError("Enter your password.");
      return;
    }

    busyRef.current = true;
    setBusy(true);
    let timeoutId: ReturnType<typeof setTimeout> | null = null;

    try {
      // Timeout guard: Supabase fetch hanging should not freeze UI forever
      const authPromise = supabase.auth.signInWithPassword({ email: trimmedEmail, password });
      const timeoutPromise = new Promise<never>((_, reject) => {
        timeoutId = setTimeout(() => reject(new Error("Request timed out. Check your connection.")), 14000);
      });

      const { error: signInError } = (await Promise.race([authPromise, timeoutPromise])) as Awaited<typeof authPromise>;

      if (timeoutId) clearTimeout(timeoutId);
      if (signInError) {
        const msg = friendlyAuthError(signInError.message);
        setError(msg);
        try { vibrate("warning"); } catch {}
        return;
      }
      try { vibrate("success"); } catch {}
      showToast("Welcome back! 👋", { variant: "success" });
      // Navigation is handled by (auth) layout reacting to session — no manual push to avoid double-nav crash
    } catch (cause) {
      const msg = safeErrorMessage(cause, "Something went wrong. Try again.");
      setError(msg);
      try { vibrate("warning"); } catch {}
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
      busyRef.current = false;
      setBusy(false);
    }
  }, [email, password, showToast]);

  const onGoogle = useCallback(async () => {
    if (busyRef.current || googleBusy) return;
    setError(null);
    if (SIGNUPS_CLOSED) {
      router.push("/(auth)/signup");
      return;
    }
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
      showToast("Welcome back! 👋", { variant: "success" });
    } catch (cause) {
      setError(safeErrorMessage(cause, "Google sign-in failed. Try again."));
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
          {/* Brand — premium, compact, no giant circles */}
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
            <Text style={styles.brandSub}>Anonymous. Connected.</Text>
          </Animated.View>

          {/* Config warning — production-ready, never a white screen */}
          {!hasSupabaseConfig && (
            <View style={styles.configBanner}>
              <Ionicons name="construct-outline" size={16} color={COLORS.warning} />
              <Text style={styles.configText}>{CONFIG_ERROR}</Text>
            </View>
          )}

          <Animated.View entering={FadeInUp.delay(80).duration(440).easing(Easing.out(Easing.cubic))} style={styles.cardWrap}>
            <GlassCard level="medium" radius={RADIUS.xxl} style={styles.card}>
              <View style={styles.cardInner}>
                <View style={styles.header}>
                  <Text style={styles.title}>Welcome back</Text>
                  <Text style={styles.subtitle}>Your whispers are waiting.</Text>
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
                    returnKeyType="next"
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
                      returnKeyType="done"
                      editable={!busy && !googleBusy}
                      onSubmitEditing={() => void submit()}
                    />
                    <Pressable
                      onPress={() => setShowPassword((v) => !v)}
                      style={styles.revealBtn}
                      accessibilityRole="button"
                      accessibilityLabel={showPassword ? "Hide password" : "Show password"}
                      hitSlop={10}
                    >
                      <Ionicons name={showPassword ? "eye-off-outline" : "eye-outline"} size={16} color={COLORS.muted} />
                      <Text style={styles.revealText}>{showPassword ? "Hide" : "Show"}</Text>
                    </Pressable>
                  </View>
                </View>

                {error ? (
                  <View style={styles.errorBanner} accessibilityRole="alert">
                    <Ionicons name="alert-circle" size={16} color={COLORS.danger} style={{ marginTop: 1 }} />
                    <Text style={styles.errorText}>{error}</Text>
                  </View>
                ) : null}

                {/* Primary CTA — premium gradient, haptic, loading, disabled states per spec §16 */}
                <Pressable
                  onPress={() => void submit()}
                  disabled={busy || googleBusy}
                  style={({ pressed }) => [styles.primaryBtn, (busy || googleBusy) && styles.btnDisabled, pressed && styles.btnPressed]}
                  accessibilityRole="button"
                  accessibilityLabel="Log in"
                  accessibilityState={{ busy, disabled: busy || googleBusy }}
                >
                  <LinearGradient
                    colors={busy || googleBusy ? ["#6B7280", "#4B5563"] : ["#22D3EE", "#A855F7"]}
                    start={{ x: 0, y: 0.5 }}
                    end={{ x: 1, y: 0.5 }}
                    style={styles.primaryGradient}
                  >
                    {busy ? <ActivityIndicator color="#FFFFFF" size="small" /> : <Ionicons name="log-in-outline" size={18} color="#FFFFFF" />}
                    <Text style={styles.primaryLabel}>{busy ? "Signing you in…" : "Log in"}</Text>
                  </LinearGradient>
                </Pressable>

                {!SIGNUPS_CLOSED ? (
                  <>
                    <View style={styles.dividerRow}>
                      <View style={styles.dividerLine} />
                      <Text style={styles.dividerText}>or</Text>
                      <View style={styles.dividerLine} />
                    </View>
                    <GoogleButton loading={googleBusy} disabled={busy} onPress={() => void onGoogle()} style={styles.googleBtn} />
                  </>
                ) : null}

                <Pressable onPress={() => router.push("/forgot-password")} style={styles.forgotBtn} accessibilityRole="link">
                  <Text style={styles.forgotText}>Forgot password?</Text>
                </Pressable>

                <View style={styles.swapRow}>
                  <Text style={styles.swapText}>Don&apos;t have an account? </Text>
                  <Pressable onPress={() => router.push("/(auth)/signup")} accessibilityRole="link">
                    <Text style={styles.swapLink}>Sign up</Text>
                  </Pressable>
                </View>
              </View>
            </GlassCard>
          </Animated.View>

          <Pressable
            onPress={() => showToast("Anonymous by design — we never ask for your real name.", { variant: "subtle" })}
            style={styles.footnote}
            accessibilityRole="button"
          >
            <Ionicons name="shield-checkmark-outline" size={14} color={COLORS.violet} />
            <Text style={styles.footnoteText}>Your email is never shown to anyone.</Text>
          </Pressable>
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
    brandSub: { color: COLORS.muted, fontSize: 12.5, fontWeight: "600", letterSpacing: 1.1, textTransform: "uppercase", marginTop: 4, opacity: 0.9 },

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

    cardWrap: {},
    card: { overflow: "hidden" },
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

    primaryBtn: { borderRadius: RADIUS.pill, overflow: "hidden", marginTop: 2 },
    primaryGradient: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, height: 52, paddingHorizontal: 18 },
    primaryLabel: { color: "#FFFFFF", fontSize: 15, fontWeight: "800", letterSpacing: 0.1 },
    btnDisabled: { opacity: 0.62 },
    btnPressed: { opacity: 0.96, transform: [{ scale: 0.99 }] },

    dividerRow: { flexDirection: "row", alignItems: "center", gap: 12, marginTop: 2 },
    dividerLine: { flex: 1, height: StyleSheet.hairlineWidth, backgroundColor: COLORS.border },
    dividerText: { color: COLORS.subtle, fontSize: 12, fontWeight: "700", textTransform: "uppercase", letterSpacing: 0.6 },
    googleBtn: {},

    forgotBtn: { alignItems: "center", paddingVertical: 6 },
    forgotText: { color: COLORS.cyan, fontSize: 13.5, fontWeight: "700" },

    swapRow: { flexDirection: "row", justifyContent: "center", alignItems: "center", paddingTop: 4, flexWrap: "wrap" },
    swapText: { color: COLORS.muted, fontSize: 13, fontWeight: "600" },
    swapLink: { color: COLORS.cyan, fontWeight: "800", fontSize: 13 },

    footnote: { flexDirection: "row", alignItems: "center", gap: 6, alignSelf: "center", marginTop: 18, opacity: 0.95 },
    footnoteText: { color: COLORS.subtle, fontSize: 11.5, fontWeight: "600" },
  });
