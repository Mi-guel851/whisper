import { router } from "expo-router";
import { useCallback, useRef, useState } from "react";
import { KeyboardAvoidingView, ScrollView, StyleSheet, View } from "react-native";
import Animated, { Easing, FadeInUp } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import {
  AUTH,
  AuthBackground,
  AuthBackButton,
  AuthBanner,
  AuthBrand,
  AuthButton,
  AuthHeading,
  AuthSwap,
  EdgeGlow,
  GlassCard,
  GlowInput,
  TermsLine,
} from "@/components/ui";
import { isMissingSchema, safeErrorMessage } from "@/lib/errors";
import { markOnboarded } from "@/lib/firstRun";
import { vibrate } from "@/lib/haptics";
import { completeProfile, fetchProfile, validateUsername } from "@/lib/profile";
import { hasSupabaseConfig, supabase } from "@/lib/supabase";
import { useToast } from "@/lib/toast";
import { useStyles } from "@/lib/theme";
import { PasswordStrength } from "@/components/auth/PasswordStrength";
import { PASSWORD_RULE_MESSAGE, checkPassword } from "@/lib/passwordStrength";

/**
 * SIGN UP WITH EMAIL — the secondary door off the Google-first signup screen.
 *
 * The website has no email signup at all; this app does, because a phone user
 * without a Google account (or without Play Services) still needs a way in, and
 * Supabase's `signUp` is the same call the shell always made. It lives on its
 * own screen rather than on `signup` so that the screen a new user lands on is
 * the one the site shows: one primary button, one alternative behind it.
 *
 * The logic is the previous `signup` screen's, unchanged and in the same order:
 *
 *   validate locally (email shape → `validateUsername` → 8+ alphanumeric password),
 *   race `supabase.auth.signUp` against a 14s timeout so a hung fetch cannot
 *   freeze the button forever, write the username into `user_metadata`, and —
 *   if the round trip returned a session rather than a confirmation email —
 *   backfill `profiles.username` through `completeProfile` and mark the device
 *   onboarded. A `signUp` that returns no session means the address has to be
 *   confirmed first, which is reported in place rather than assumed to have
 *   worked.
 *
 * Same material as every other auth screen: `AuthBackground`, the brand trio
 * above the card, `EdgeGlow` around `GlassCard`, `GlowInput` for each field, a
 * gradient CTA that hides its label and shows a spinner while it works.
 */

const CONFIG_ERROR =
  "This build has no backend configured. Add EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_ANON_KEY in whisper-native/.env, then restart with --clear.";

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

export default function SignupEmail() {
  const styles = useStyles(makeStyles);
  const insets = useSafeAreaInsets();
  const { showToast } = useToast();

  const [email, setEmail] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const busyRef = useRef(false);

  /* `AuthBackButton` supplies the tick; all this decides is where back goes. */
  const goBack = useCallback(() => {
    if (router.canGoBack && router.canGoBack()) router.back();
    else router.replace("/(auth)/signup");
  }, []);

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
    if (!checkPassword(password).valid) {
      setError(PASSWORD_RULE_MESSAGE);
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
        vibrate("warning");
        return;
      }
      vibrate("success");
      void markOnboarded();

      /* No session means Supabase wants the address confirmed before it will
         hand one over — say so, in place, instead of letting the screen look
         like it did nothing. */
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
      setError(safeErrorMessage(cause, "Something went wrong. Try again."));
      vibrate("warning");
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
      busyRef.current = false;
      setBusy(false);
    }
  }, [email, password, showToast, username]);

  return (
    <View style={styles.root}>
      <AuthBackground />

      <KeyboardAvoidingView style={styles.flex} behavior="padding" keyboardVerticalOffset={0}>
        <ScrollView
          contentContainerStyle={[
            styles.scroll,
            { paddingTop: insets.top + 18, paddingBottom: Math.max(insets.bottom, 24) + 28 },
          ]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          bounces={false}
        >
          <Animated.View entering={FadeInUp.delay(60).duration(440).easing(Easing.out(Easing.cubic))}>
            <EdgeGlow intensity={0.68}>
              <GlassCard paddingVertical={26} paddingHorizontal={22}>
                <AuthBrand compact style={styles.brand} />
                <AuthBackButton label="Sign up options" onPress={goBack} style={styles.back} />

                {!hasSupabaseConfig ? (
                  <AuthBanner tone="warning" style={styles.configBanner}>
                    {CONFIG_ERROR}
                  </AuthBanner>
                ) : null}

                <AuthHeading title="Create your account" subtitle="Three fields, and your Whisper link is yours." />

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
                    editable={!busy}
                  />

                  <GlowInput
                    label="Username"
                    icon="at-outline"
                    value={username}
                    onChangeText={(value) => {
                      setUsername(value);
                      if (error) setError(null);
                    }}
                    placeholder="yourwhispername"
                    autoComplete="username"
                    autoCapitalize="none"
                    maxLength={20}
                    returnKeyType="next"
                    editable={!busy}
                    hint="Letters, numbers and underscores — this is your link."
                  />

                  <GlowInput
                    label="Password"
                    icon="lock-closed-outline"
                    value={password}
                    onChangeText={(value) => {
                      setPassword(value);
                      if (error) setError(null);
                    }}
                    placeholder="••••••••"
                    secureTextEntry
                    autoComplete="password-new"
                    autoCapitalize="none"
                    textContentType="newPassword"
                    returnKeyType="done"
                    editable={!busy}
                    onSubmitEditing={() => void submit()}
                  />
                  <PasswordStrength password={password} />
                </View>

                {error ? <AuthBanner tone="error" style={styles.banner}>{error}</AuthBanner> : null}
                {notice ? <AuthBanner tone="info" icon="mail-open-outline" style={styles.banner}>{notice}</AuthBanner> : null}

                <AuthButton
                  label="Sign Up"
                  icon="person-add-outline"
                  loading={busy}
                  disabled={busy}
                  onPress={() => void submit()}
                  style={styles.cta}
                />

                <TermsLine
                  onTerms={() => router.push({ pathname: "/legal", params: { slug: "terms" } })}
                  onPrivacy={() => router.push({ pathname: "/legal", params: { slug: "privacy" } })}
                  style={styles.terms}
                />

                <AuthSwap
                  text="Already have an account? "
                  linkLabel="Login"
                  onPress={() => router.push("/(auth)/login")}
                  style={styles.swap}
                />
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
    root: { flex: 1, backgroundColor: "transparent" },
    flex: { flex: 1 },
    scroll: { paddingHorizontal: 18, flexGrow: 1, justifyContent: "center" },

    back: { marginBottom: 6 },
    brand: { marginTop: 12, marginBottom: 20 },
    configBanner: { marginBottom: 14 },

    fields: { gap: 16, marginTop: 22 },
    banner: { marginTop: 16 },
    cta: { marginTop: 22 },
    terms: { marginTop: 16 },
    swap: { marginTop: 16 },
  });
