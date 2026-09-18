import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { router } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import Animated, { Easing, FadeInUp, useAnimatedStyle, useSharedValue, withRepeat, withSequence, withTiming } from "react-native-reanimated";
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
  TermsLine,
} from "@/components/ui";
import { safeErrorMessage } from "@/lib/errors";
import { markOnboarded } from "@/lib/firstRun";
import { SIGNUPS_CLOSED, SIGNUP_GATE_COPY, signInWithGoogle } from "@/lib/googleAuth";
import { vibrate } from "@/lib/haptics";
import { hasSupabaseConfig } from "@/lib/supabase";
import { useToast } from "@/lib/toast";
import { useStyles } from "@/lib/theme";

/**
 * SIGN UP — Google first, exactly like the website.
 *
 * The site's `/signup` is one button: "Continue with Google". There is no email
 * form on it at all, because Google OAuth is sign-in and sign-up in one call and
 * the account is created by the round trip. This screen used to lead with
 * email + username + password, which made the native app look like a different
 * (older) product than the one at whisper-anonymous.vercel.app — so the form has
 * moved to its own screen (`signup-email`) behind a secondary door, and the
 * primary CTA is the Google button, white on the near-black card, the most
 * recognisable control on the screen.
 *
 * THE GATE IS STILL THE GATE
 *
 * `EXPO_PUBLIC_SIGNUPS_OPEN` decides whether new accounts can be created, and
 * when it is closed this screen renders the Coming Soon gate instead of the
 * buttons — the web's `lib/signupGate.ts` behaviour, and the reason is in that
 * file: `signInWithIdToken` creates an account, so the only safe place to stop
 * is in front of the call. Closing the gate here also closes the email form
 * behind it, which the old layout left open; that door was the side door the
 * gate exists to prevent. One environment variable reopens both.
 *
 * The material is the auth kit: `AuthBackground` (breathing bokeh), `AuthBrand`
 * (mark → gradient wordmark → tagline, above the card), `EdgeGlow` wrapping
 * `GlassCard` (the rim light travelling around liquid glass), `AuthButton`
 * (haptics, spinner, disabled while a request is in flight).
 */

const CONFIG_ERROR =
  "This build has no backend configured. Add EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_ANON_KEY in whisper-native/.env, then restart with --clear.";

export default function Signup() {
  /* Two screens, not one screen with a branch inside it: the gate has its own
     animation and its own copy, and neither should be constructed on a build
     that never shows it. */
  return SIGNUPS_CLOSED ? <SignupGate /> : <SignupWithGoogle />;
}

/* ------------------------------------------------------------------ */
/* Signups open — the Google-first card                                */
/* ------------------------------------------------------------------ */

function SignupWithGoogle() {
  const styles = useStyles(makeStyles);
  const insets = useSafeAreaInsets();
  const { showToast } = useToast();

  const [googleBusy, setGoogleBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const busyRef = useRef(false);

  const onGoogle = useCallback(async () => {
    /* One attempt at a time. The picker is a native surface; a second tap while
       it is open is how double accounts get created. */
    if (busyRef.current || googleBusy) return;
    setError(null);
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
      void markOnboarded();
      showToast("Welcome to Whisper!", { variant: "success" });
      /* Navigation is the (auth) layout's job: it sees the session and redirects
         through the fork, which sends a fresh account to complete-profile. */
    } catch (cause) {
      setError(safeErrorMessage(cause, "Google sign-in failed. Try again."));
      vibrate("warning");
    } finally {
      busyRef.current = false;
      setGoogleBusy(false);
    }
  }, [googleBusy, showToast]);

  const openEmailSignup = useCallback(() => {
    vibrate("tap");
    router.push("/(auth)/signup-email");
  }, []);

  return (
    <View style={styles.root}>
      <AuthBackground />

      <ScrollView
        contentContainerStyle={[
          styles.scroll,
          { paddingTop: insets.top + 34, paddingBottom: Math.max(insets.bottom, 24) + 28 },
        ]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        bounces={false}
      >
        <AuthBrand tagline="Get your own Whisper link in seconds" />

        {!hasSupabaseConfig ? (
          <AuthBanner tone="warning" style={styles.configBanner}>
            {CONFIG_ERROR}
          </AuthBanner>
        ) : null}

        <Animated.View entering={FadeInUp.delay(80).duration(440).easing(Easing.out(Easing.cubic))}>
          <EdgeGlow>
            <GlassCard paddingVertical={28} paddingHorizontal={22}>
              <AuthHeading title="Create Account" subtitle="No name. No number. Just a whisper." size={AUTH.titleSize} />

              <AuthButton
                variant="google"
                label="Continue with Google"
                loading={googleBusy}
                onPress={() => void onGoogle()}
                style={styles.primary}
                accessibilityHint="Opens the Google account picker"
              />

              <AuthDivider style={styles.divider} />

              <AuthButton
                variant="ghost"
                label="Sign up with email"
                icon="mail-outline"
                disabled={googleBusy}
                onPress={openEmailSignup}
                style={styles.secondary}
              />

              {error ? <AuthBanner tone="error" style={styles.banner}>{error}</AuthBanner> : null}

              <AuthSwap
                text="Already have an account? "
                linkLabel="Login"
                onPress={() => router.push("/(auth)/login")}
                style={styles.swap}
              />

              <TermsLine
                onTerms={() => router.push({ pathname: "/legal", params: { slug: "terms" } })}
                onPrivacy={() => router.push({ pathname: "/legal", params: { slug: "privacy" } })}
                style={styles.terms}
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
          <Text style={styles.footnoteText}>No name, no phone number, no photo required.</Text>
        </Pressable>
      </ScrollView>
    </View>
  );
}

/* ------------------------------------------------------------------ */
/* Signups closed — the Coming Soon gate                               */
/* ------------------------------------------------------------------ */

function SignupGate() {
  const styles = useStyles(makeStyles);
  const insets = useSafeAreaInsets();

  /* The hourglass tips rather than spins: a spinner says "working on it, wait
     here", a slow tilt says time is passing — which is the actual message. The
     web's gate animates the same ±12° over 6s. */
  const tilt = useSharedValue(0);
  useEffect(() => {
    tilt.value = withRepeat(
      withSequence(
        withTiming(1, { duration: 1500, easing: Easing.inOut(Easing.sin) }),
        withTiming(-1, { duration: 1500, easing: Easing.inOut(Easing.sin) }),
        withTiming(0, { duration: 1500, easing: Easing.inOut(Easing.sin) }),
      ),
      -1,
      false,
    );
  }, [tilt]);
  const tiltStyle = useAnimatedStyle(() => ({ transform: [{ rotate: `${tilt.value * 12}deg` }] }));

  return (
    <View style={styles.root}>
      <AuthBackground />

      <ScrollView
        contentContainerStyle={[
          styles.scroll,
          { paddingTop: insets.top + 34, paddingBottom: Math.max(insets.bottom, 24) + 28 },
        ]}
        showsVerticalScrollIndicator={false}
        bounces={false}
      >
        <AuthBrand tagline="Private testing, for now" />

        <Animated.View entering={FadeInUp.delay(60).duration(440).easing(Easing.out(Easing.cubic))}>
          <EdgeGlow intensity={0.7}>
            <GlassCard paddingVertical={28} paddingHorizontal={22}>
              <Animated.View style={[styles.gateBadge, tiltStyle]}>
                <LinearGradient
                  colors={["rgba(34,211,238,0.22)", "rgba(168,85,247,0.22)"]}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 1 }}
                  style={StyleSheet.absoluteFill}
                />
                <Ionicons name="hourglass-outline" size={24} color={AUTH.textOnAuth} />
              </Animated.View>

              <AuthHeading
                title={SIGNUP_GATE_COPY.title}
                subtitle={SIGNUP_GATE_COPY.body}
                size={AUTH.titleSizeLarge}
                align="center"
                style={styles.gateHeading}
              />

              <Text style={styles.gateNote}>{SIGNUP_GATE_COPY.note}</Text>

              <AuthButton
                label="Back to login"
                icon="log-in-outline"
                onPress={() => router.replace("/(auth)/login")}
                style={styles.gateCta}
              />

              <View style={styles.swap}>
                <Text style={styles.footnoteInline}>Want a heads-up when we are live? </Text>
                <Pressable
                  onPress={() => router.push("/support")}
                  hitSlop={8}
                  accessibilityRole="link"
                  accessibilityLabel="Whisper to us now"
                >
                  <GradientText colors={[AUTH.cyan, AUTH.purple]} style={styles.footnoteLink}>
                    Whisper to us now
                  </GradientText>
                </Pressable>
              </View>
            </GlassCard>
          </EdgeGlow>
        </Animated.View>
      </ScrollView>
    </View>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    root: { flex: 1, backgroundColor: AUTH.backgroundTop },
    scroll: { paddingHorizontal: 18, flexGrow: 1, justifyContent: "center" },

    configBanner: { marginBottom: 14 },
    banner: { marginTop: 16 },

    primary: { marginTop: 22 },
    divider: { marginVertical: 18 },
    secondary: {},
    swap: { marginTop: 22 },
    terms: { marginTop: 14 },

    footnote: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      alignSelf: "center",
      marginTop: 22,
    },
    footnoteText: { color: "rgba(255,255,255,0.45)", fontSize: 11.5, fontWeight: "600" },

    /* ---- the gate ---- */
    gateBadge: {
      alignSelf: "center",
      width: 62,
      height: 62,
      borderRadius: 31,
      alignItems: "center",
      justifyContent: "center",
      overflow: "hidden",
      borderWidth: 1,
      borderColor: "rgba(255,255,255,0.10)",
      backgroundColor: "rgba(255,255,255,0.04)",
    },
    gateHeading: { marginTop: 18 },
    gateNote: {
      color: AUTH.textOnAuth,
      opacity: 0.45,
      fontSize: 12.5,
      lineHeight: 18,
      textAlign: "center",
      marginTop: 14,
      paddingHorizontal: 4,
    },
    gateCta: { marginTop: 22 },
    footnoteInline: { color: "rgba(255,255,255,0.4)", fontSize: 12, fontWeight: "500" },
    footnoteLink: { fontSize: 12, fontWeight: "700", letterSpacing: 0 },
  });
