import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, View, type TextInput } from "react-native";
import Animated, { Easing, FadeInUp } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { GradientText } from "@/components/GradientText";
import {
  AUTH,
  AuthBackground,
  AuthBanner,
  AuthBrand,
  AuthButton,
  AuthDivider,
  AuthHeading,
  AuthSwap,
  EdgeGlow,
  GlassCard,
  GlowInput,
} from "@/components/ui";
import { safeErrorMessage } from "@/lib/errors";
import { isOnboarded } from "@/lib/firstRun";
import { SIGNUPS_CLOSED, signInWithGoogle } from "@/lib/googleAuth";
import { vibrate } from "@/lib/haptics";
import { hasSupabaseConfig, supabase } from "@/lib/supabase";
import { useToast } from "@/lib/toast";
import { useStyles } from "@/lib/theme";

/**
 * LOGIN — the premium version of the site's `/login`, in the auth kit.
 *
 * Same shell as signup (breathing bokeh, brand trio above the card, rim light
 * around liquid glass), same order of controls as the site: email, password,
 * "Forgot password?", the gradient submit, an "or", then Google — because on
 * this screen email/password is the door that already exists for the test
 * accounts, and Google is the alternative rather than the primary.
 *
 * THE LOGIC IS THE OLD SCREEN'S, UNTOUCHED
 *
 *   - `signInWithPassword`, raced against a 14s timeout so a hung Supabase fetch
 *     cannot leave the button spinning forever;
 *   - `friendlyAuthError` turning Supabase's strings into sentences;
 *   - a `busyRef` guard against double-submit, and the button `disabled` while a
 *     request is in flight;
 *   - navigation left to the `(auth)` layout, which watches the session and
 *     redirects through the fork — pushing to a screen here as well is how the
 *     old shell ended up double-navigating;
 *   - the signup gate on the Google button: while `EXPO_PUBLIC_SIGNUPS_OPEN` is
 *     unset, Google is sign-up as well as sign-in, so this button routes to the
 *     signup screen's Coming Soon gate instead of opening the picker. That is
 *     the web's `signInWithGoogle` behaviour, line for line.
 */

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
  const [busy, setBusy] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /* Guard double-submit and ensure the timeout can't hang forever. */
  const busyRef = useRef(false);
  const passwordRef = useRef<TextInput | null>(null);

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
      const authPromise = supabase.auth.signInWithPassword({ email: trimmedEmail, password });
      const timeoutPromise = new Promise<never>((_, reject) => {
        timeoutId = setTimeout(() => reject(new Error("Request timed out. Check your connection.")), 14000);
      });

      const { error: signInError } = (await Promise.race([authPromise, timeoutPromise])) as Awaited<typeof authPromise>;

      if (timeoutId) clearTimeout(timeoutId);
      if (signInError) {
        setError(friendlyAuthError(signInError.message));
        vibrate("warning");
        return;
      }
      vibrate("success");
      showToast("Welcome back! 👋", { variant: "success" });
      /* Navigation belongs to the (auth) layout: it sees the session and
         redirects through the fork. Pushing here too is a double navigation. */
    } catch (cause) {
      setError(safeErrorMessage(cause, "Something went wrong. Try again."));
      vibrate("warning");
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
      busyRef.current = false;
      setBusy(false);
    }
  }, [email, password, showToast]);

  const onGoogle = useCallback(async () => {
    if (busyRef.current || googleBusy) return;
    setError(null);

    /* While signups are closed, Google is a creation path as well as a sign-in
       path (`signInWithIdToken` creates the account), so this hands over to the
       signup screen's Coming Soon gate instead of opening the picker — the guard
       the web keeps in its own `signInWithGoogle`.

       One deliberate difference from the site: the web *hides* the button and
       its divider while the gate is closed, on the reasoning that a greyed-out
       button "invites a tap and then explains nothing". Here the button stays
       and is fully live — the tap is answered by a screen that explains exactly
       what is happening and offers the way back to login. The brief for this
       screen asks for the Google door to be part of the layout, and a door that
       explains itself is not the thing the web's comment was avoiding. */
    if (SIGNUPS_CLOSED) {
      vibrate("tap");
      router.push("/(auth)/signup");
      return;
    }

    busyRef.current = true;
    setGoogleBusy(true);
    try {
      const result = await signInWithGoogle();
      if (result.cancelled) return;
      if ("error" in result && result.error) {
        setError(result.error);
        vibrate("warning");
        return;
      }
      vibrate("success");
      showToast("Welcome back! 👋", { variant: "success" });
    } catch (cause) {
      setError(safeErrorMessage(cause, "Google sign-in failed. Try again."));
      vibrate("warning");
    } finally {
      busyRef.current = false;
      setGoogleBusy(false);
    }
  }, [googleBusy, showToast]);

  const inactive = busy || googleBusy;

  return (
    <View style={styles.root}>
      <AuthBackground />

      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === "ios" ? "padding" : undefined} keyboardVerticalOffset={0}>
        <ScrollView
          contentContainerStyle={[
            styles.scroll,
            { paddingTop: insets.top + 34, paddingBottom: Math.max(insets.bottom, 24) + 28 },
          ]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          bounces={false}
        >
          <AuthBrand tagline="Anonymous. Connected." />

          {!hasSupabaseConfig ? (
            <AuthBanner tone="warning" style={styles.configBanner}>
              {CONFIG_ERROR}
            </AuthBanner>
          ) : null}

          <Animated.View entering={FadeInUp.delay(80).duration(440).easing(Easing.out(Easing.cubic))}>
            <EdgeGlow>
              <GlassCard paddingVertical={28} paddingHorizontal={22}>
                <AuthHeading title="Welcome Back" subtitle="Login to your Whisper account" size={AUTH.titleSizeLarge} />

                <View style={styles.fields}>
                  <GlowInput
                    label="Email"
                    icon="mail-outline"
                    value={email}
                    onChangeText={(value) => {
                      setEmail(value);
                      if (error) setError(null);
                    }}
                    placeholder="you@example.com"
                    keyboardType="email-address"
                    autoComplete="email"
                    autoCapitalize="none"
                    textContentType="emailAddress"
                    returnKeyType="next"
                    editable={!inactive}
                    onSubmitEditing={() => passwordRef.current?.focus()}
                  />

                  <GlowInput
                    inputRef={passwordRef}
                    label="Password"
                    icon="lock-closed-outline"
                    value={password}
                    onChangeText={(value) => {
                      setPassword(value);
                      if (error) setError(null);
                    }}
                    placeholder="••••••••"
                    secureTextEntry
                    autoComplete="password"
                    autoCapitalize="none"
                    textContentType="password"
                    returnKeyType="done"
                    editable={!inactive}
                    onSubmitEditing={() => void submit()}
                  />
                </View>

                <Pressable
                  onPress={() => {
                    vibrate("tap");
                    router.push("/forgot-password");
                  }}
                  hitSlop={8}
                  style={styles.forgot}
                  accessibilityRole="link"
                  accessibilityLabel="Forgot password?"
                >
                  <GradientText colors={[AUTH.cyan, AUTH.purple]} style={styles.forgotText}>
                    Forgot password?
                  </GradientText>
                </Pressable>

                {error ? (
                  <AuthBanner tone="error" style={styles.banner}>
                    {error}
                  </AuthBanner>
                ) : null}

                <AuthButton
                  label="Login"
                  icon="log-in-outline"
                  loading={busy}
                  disabled={inactive}
                  onPress={() => void submit()}
                  style={styles.cta}
                />

                <AuthDivider style={styles.divider} />

                <AuthButton
                  variant="google"
                  label="Continue with Google"
                  loading={googleBusy}
                  disabled={busy}
                  onPress={() => void onGoogle()}
                />

                <AuthSwap
                  text="Don't have an account? "
                  linkLabel="Sign Up"
                  onPress={() => router.push("/(auth)/signup")}
                  style={styles.swap}
                />
              </GlassCard>
            </EdgeGlow>
          </Animated.View>

          <Pressable
            onPress={() => showToast("Anonymous by design — we never ask for your real name.", { variant: "subtle" })}
            style={styles.footnote}
            accessibilityRole="button"
          >
            <Ionicons name="shield-checkmark-outline" size={14} color={AUTH.purple} />
            <Text style={styles.footnoteText}>Your email is never shown to anyone.</Text>
          </Pressable>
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

    configBanner: { marginBottom: 14 },

    fields: { gap: 16, marginTop: 22 },
    forgot: { alignSelf: "flex-end", marginTop: 12, paddingRight: 2 },
    forgotText: { fontSize: AUTH.subtitleSize, fontWeight: "700", letterSpacing: -0.1 },
    banner: { marginTop: 16 },
    cta: { marginTop: 20 },
    divider: { marginVertical: 18 },
    swap: { marginTop: 22 },

    footnote: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      alignSelf: "center",
      marginTop: 22,
    },
    footnoteText: { color: "rgba(255,255,255,0.45)", fontSize: 11.5, fontWeight: "600" },
  });
