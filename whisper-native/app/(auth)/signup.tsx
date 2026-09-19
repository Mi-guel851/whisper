import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { router } from "expo-router";
import React, { useCallback, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View, KeyboardAvoidingView, Platform } from "react-native";
import { BlurView } from "expo-blur";
import Animated, { FadeInDown, useAnimatedStyle, useSharedValue, withSpring } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AuthBackground, GlowInput } from "@/components/ui";
import { GhostMark } from "@/components/Logo";
import { COLORS, RADIUS, useStyles, GRADIENT_COLORS, SPRINGS } from "@/lib/theme";
import { signInWithGoogle, SIGNUPS_CLOSED, SIGNUP_GATE_COPY } from "@/lib/googleAuth";
import { supabase } from "@/lib/supabase";
import { useToast } from "@/lib/toast";
import { vibrate } from "@/lib/haptics";
import { safeErrorMessage } from "@/lib/errors";

/**
 * WHISPER NATIVE 3.0 — Signup Premium Rebuild
 * Full functionality with native Google Sign In and Frosted Glass UI.
 */

export default function Signup() {
  const styles = useStyles(makeStyles);
  const insets = useSafeAreaInsets();
  const { showToast } = useToast();

  const [email, setEmail] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [hidePass, setHidePass] = useState(true);
  const [busy, setBusy] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);

  const submit = useCallback(async () => {
    if (busy || googleBusy) return;
    if (SIGNUPS_CLOSED) {
      showToast("Signups are currently closed.", { variant: "warning" });
      return;
    }
    const trimmedEmail = email.trim().toLowerCase();
    const trimmedUname = username.trim().toLowerCase();

    if (!trimmedEmail || !trimmedEmail.includes("@")) {
      showToast("Enter a valid email address.", { variant: "warning" });
      return;
    }
    if (trimmedUname.length < 3) {
      showToast("Username must be at least 3 characters.", { variant: "warning" });
      return;
    }
    if (password.length < 6) {
      showToast("Password must be at least 6 characters.", { variant: "warning" });
      return;
    }

    setBusy(true);
    vibrate("tap");
    try {
      const { error } = await supabase.auth.signUp({
        email: trimmedEmail,
        password,
        options: { data: { username: trimmedUname } }
      });
      if (error) {
        showToast(error.message, { variant: "error" });
        vibrate("warning");
      } else {
        vibrate("success");
        showToast("Check your email to confirm your account!", { variant: "success" });
        router.replace("/(auth)/login");
      }
    } catch (cause) {
      showToast(safeErrorMessage(cause, "Something went wrong."), { variant: "error" });
    } finally {
      setBusy(false);
    }
  }, [email, username, password, busy, googleBusy, showToast]);

  const onGoogle = useCallback(async () => {
    if (busy || googleBusy) return;
    if (SIGNUPS_CLOSED) {
        showToast("Signups are currently closed.", { variant: "warning" });
        return;
    }
    setGoogleBusy(true);
    try {
      const result = await signInWithGoogle();
      if (result.cancelled) return;
      if ("error" in result && result.error) {
        showToast(result.error, { variant: "error" });
        vibrate("warning");
      } else {
        vibrate("success");
        showToast("Welcome to Whisper! 👋", { variant: "success" });
      }
    } catch (cause) {
      showToast("Google sign-in failed.", { variant: "error" });
    } finally {
      setGoogleBusy(false);
    }
  }, [busy, googleBusy, showToast]);

  const scale = useSharedValue(1);
  const gScale = useSharedValue(1);

  if (SIGNUPS_CLOSED) {
      return (
        <View style={styles.root}>
            <AuthBackground />
            <View style={styles.gateContainer}>
                <BlurView intensity={70} tint="dark" style={styles.card}>
                    <Text style={styles.cardTitle}>{SIGNUP_GATE_COPY.title}</Text>
                    <Text style={styles.gateBody}>{SIGNUP_GATE_COPY.body}</Text>
                    <Text style={styles.gateNote}>{SIGNUP_GATE_COPY.note}</Text>
                    <Pressable onPress={() => router.replace("/(auth)/login")} style={styles.loginButton}>
                        <LinearGradient colors={GRADIENT_COLORS} style={StyleSheet.absoluteFill} />
                        <Text style={styles.loginText}>Back to Login</Text>
                    </Pressable>
                </BlurView>
            </View>
        </View>
      );
  }

  return (
    <View style={styles.root}>
      <AuthBackground />
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <ScrollView contentContainerStyle={[styles.scroll, { paddingTop: insets.top + 40 }]} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">

          <View style={styles.brand}>
             <View style={styles.logoRing}>
                <LinearGradient colors={GRADIENT_COLORS} style={StyleSheet.absoluteFill} />
                <View style={styles.logoInner}><GhostMark size={44} /></View>
             </View>
             <Text style={styles.title}>Whisper</Text>
             <Text style={styles.subtitle}>Get your own Whisper link in seconds</Text>
          </View>

          <Animated.View entering={FadeInDown.springify()} style={styles.cardWrap}>
             <BlurView intensity={70} tint="dark" style={styles.card}>
                <Text style={styles.cardTitle}>Create Account</Text>

                <View style={styles.fields}>
                   <GlowInput
                    label="EMAIL"
                    value={email}
                    onChangeText={setEmail}
                    placeholder="you@example.com"
                    keyboardType="email-address"
                    autoCapitalize="none"
                    editable={!busy && !googleBusy}
                   />
                   <GlowInput
                    label="USERNAME"
                    value={username}
                    onChangeText={setUsername}
                    placeholder="pick_a_name"
                    autoCapitalize="none"
                    editable={!busy && !googleBusy}
                   />
                   <View>
                     <GlowInput
                        label="PASSWORD"
                        value={password}
                        onChangeText={setPassword}
                        secureTextEntry={hidePass}
                        editable={!busy && !googleBusy}
                     />
                     <Pressable onPress={() => setHidePass(!hidePass)} style={styles.eye} hitSlop={12}>
                        <Ionicons name={hidePass ? "eye-off" : "eye"} size={18} color="rgba(255,255,255,0.4)" />
                     </Pressable>
                   </View>
                </View>

                <Pressable
                    onPress={submit}
                    disabled={busy || googleBusy}
                    onPressIn={() => { scale.value = withSpring(0.96, SPRINGS.snappy); }}
                    onPressOut={() => { scale.value = withSpring(1, SPRINGS.snappy); }}
                    style={[styles.signUpButton, { transform: [{ scale: scale.value }] } as any]}
                >
                   <LinearGradient colors={GRADIENT_COLORS} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={StyleSheet.absoluteFill} />
                   <Text style={styles.signUpText}>{busy ? "Creating account..." : "Sign Up"}</Text>
                </Pressable>

                <View style={styles.divider}>
                   <View style={styles.line} />
                   <Text style={styles.dividerText}>OR</Text>
                   <View style={styles.line} />
                </View>

                <Pressable
                    onPress={onGoogle}
                    disabled={busy || googleBusy}
                    onPressIn={() => { gScale.value = withSpring(0.96, SPRINGS.snappy); }}
                    onPressOut={() => { gScale.value = withSpring(1, SPRINGS.snappy); }}
                    style={[styles.googleButton, { transform: [{ scale: gScale.value }] } as any]}
                >
                   <Ionicons name="logo-google" size={18} color="#000000" />
                   <Text style={styles.googleText}>{googleBusy ? "Connecting..." : "Continue with Google"}</Text>
                </Pressable>

                <Text style={styles.terms}>By signing up, you agree to our <Text style={styles.link}>Terms</Text> and <Text style={styles.link}>Privacy Policy</Text>.</Text>

                <Pressable onPress={() => router.push("/(auth)/login")} style={styles.loginLink}>
                   <Text style={styles.loginLinkText}>Already have an account? <Text style={styles.link}>Login</Text></Text>
                </Pressable>
             </BlurView>
          </Animated.View>
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}

const makeStyles = () => StyleSheet.create({
  root: { flex: 1, backgroundColor: "#000000" },
  scroll: { padding: 24, flexGrow: 1, justifyContent: "center" },
  brand: { alignItems: "center", marginBottom: 32, gap: 12 },
  logoRing: { width: 92, height: 92, borderRadius: 46, padding: 3, alignItems: "center", justifyContent: "center" },
  logoInner: { width: 86, height: 86, borderRadius: 43, backgroundColor: "#000000", alignItems: "center", justifyContent: "center" },
  title: { color: "#FFFFFF", fontSize: 36, fontWeight: "900", letterSpacing: -1 },
  subtitle: { color: "rgba(255,255,255,0.5)", fontSize: 16, fontWeight: "600", textAlign: "center" },
  cardWrap: { borderRadius: 32, overflow: "hidden", borderWidth: 1, borderColor: "rgba(255,255,255,0.13)" },
  card: { padding: 24, backgroundColor: "rgba(255,255,255,0.07)" },
  cardTitle: { color: "#FFFFFF", fontSize: 22, fontWeight: "800", marginBottom: 24, textAlign: "center" },
  fields: { gap: 16 },
  eye: { position: "absolute", right: 12, bottom: 12 },
  signUpButton: { height: 56, borderRadius: 16, overflow: "hidden", alignItems: "center", justifyContent: "center", marginTop: 24 },
  signUpText: { color: "#FFFFFF", fontSize: 16, fontWeight: "800" },
  divider: { flexDirection: "row", alignItems: "center", gap: 12, marginVertical: 24 },
  line: { flex: 1, height: 1, backgroundColor: "rgba(255,255,255,0.1)" },
  dividerText: { color: "rgba(255,255,255,0.3)", fontSize: 12, fontWeight: "800" },
  googleButton: { height: 56, borderRadius: 16, backgroundColor: "#FFFFFF", flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 10 },
  googleText: { color: "#000000", fontSize: 15, fontWeight: "700" },
  terms: { color: "rgba(255,255,255,0.4)", fontSize: 11, textAlign: "center", marginTop: 24, lineHeight: 16 },
  loginLink: { alignItems: "center", marginTop: 20 },
  loginLinkText: { color: "rgba(255,255,255,0.4)", fontSize: 14 },
  link: { color: COLORS.cyan, fontWeight: "700" },
  gateContainer: { flex: 1, justifyContent: "center", padding: 24 },
  gateBody: { color: "#FFFFFF", fontSize: 16, textAlign: "center", marginBottom: 12, lineHeight: 22 },
  gateNote: { color: "rgba(255,255,255,0.5)", fontSize: 14, textAlign: "center", marginBottom: 24 },
  loginButton: { height: 56, borderRadius: 16, overflow: "hidden", alignItems: "center", justifyContent: "center" },
  loginText: { color: "#FFFFFF", fontSize: 16, fontWeight: "800" },
});
