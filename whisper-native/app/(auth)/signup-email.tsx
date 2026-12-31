import { router } from "expo-router";
import { useCallback, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";

import {
  AuthShell,
  AuthBackButton,
  AuthBanner,
  AuthBrand,
  AuthButton,
  AUTH,
  AuthHeading,
  AuthSwap,
  GlowInput,
  TermsLine,
} from "@/components/ui";
import { isMissingSchema, safeErrorMessage } from "@/lib/errors";
import { markOnboarded } from "@/lib/firstRun";
import { vibrate } from "@/lib/haptics";
import { siteUrl } from "@/lib/publicUrls";
import { completeProfile, fetchProfile, validateUsername } from "@/lib/profile";
import { hasSupabaseConfig, supabase, withAuthTimeout } from "@/lib/supabase";
import { useToast } from "@/lib/toast";
import { useStyles } from "@/lib/theme";
import { PasswordStrength } from "@/components/auth/PasswordStrength";
import { UsernameAvailability } from "@/components/UsernameAvailability";
import { useUsernameAvailability, usernameBlocksSubmit } from "@/lib/usernameAvailability";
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
 *   bound `supabase.auth.signUp` with the shared ten-second Auth timeout so a hung fetch cannot
 *   freeze the button forever, write the username into `user_metadata`, and —
 *   if the round trip returned a session rather than a confirmation email —
 *   backfill `profiles.username` through `completeProfile` and mark the device
 *   onboarded. A `signUp` that returns no session means the address has to be
 *   confirmed first, which is reported in place rather than assumed to have
 *   worked.
 *
 * This native-only fallback uses the same frameless AuthShell, fields, buttons
 * and responsive spacing as the web authentication forms.
 */

const CONFIG_ERROR =
  "Sign-up is unavailable right now. Please try again later.";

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
  const { showToast } = useToast();

  const [email, setEmail] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const busyRef = useRef(false);
  const availability = useUsernameAvailability(username);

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

    try {
      const { data, error: signUpError } = await withAuthTimeout("signUp", () =>
        supabase.auth.signUp({
          email: trimmedEmail,
          password,
          options: {
            data: { username: trimmedUsername },
            /* Supabase validates this against its redirect allowlist. Canonical
               https://whi-sper.me/dashboard unless EXPO_PUBLIC_SITE_URL says
               otherwise (lib/publicUrls.ts). */
            emailRedirectTo: `${siteUrl()}/dashboard`,
          },
        })
      );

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
      busyRef.current = false;
      setBusy(false);
    }
  }, [email, password, showToast, username]);

  return (
    <AuthShell>

            <AuthBackButton label="Sign up options" onPress={goBack} style={styles.back} />
            <AuthBrand compact style={styles.brand} />

                {!hasSupabaseConfig ? (
                  <AuthBanner tone="warning" style={styles.configBanner}>
                    {CONFIG_ERROR}
                  </AuthBanner>
                ) : null}

                <AuthHeading
                  title="Create your account"
                  subtitle="Three fields, and your Whisper link is yours."
                  size={AUTH.titleSizeLarge}
                />

                <View style={styles.fields}>
                  <GlowInput
                    label="Email"
                    hideLabel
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
                    hideLabel
                    icon="at-outline"
                    value={username}
                    onChangeText={(value) => {
                      setUsername(value.toLowerCase().replace(/[^a-z0-9_.]/g, "").slice(0, 24));
                      if (error) setError(null);
                    }}
                    placeholder="yourwhispername"
                    autoComplete="username"
                    autoCapitalize="none"
                    maxLength={24}
                    returnKeyType="next"
                    editable={!busy}
                    hint="Letters, numbers, underscores and dots — this is your link."
                  />
                  <UsernameAvailability availability={availability} onPick={setUsername} />

                  <GlowInput
                    label="Password"
                    hideLabel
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
                  loadingLabel="Creating account..."
                  icon="arrow-forward"
                  loading={busy}
                  disabled={busy || usernameBlocksSubmit(availability)}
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
              </AuthShell>
  );
}

const makeStyles = () =>
  StyleSheet.create({

    back: { marginBottom: 16 },
    brand: { marginBottom: 28 },
    configBanner: { marginBottom: 14 },

    fields: { gap: 16, marginTop: 28 },
    banner: { marginTop: 16 },
    cta: { marginTop: 16 },
    terms: { marginTop: 16 },
    swap: { marginTop: 16 },
  });

