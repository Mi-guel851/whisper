import { Redirect, Stack } from "expo-router";
import { StyleSheet, Text, View } from "react-native";
import { LinearGradient } from "expo-linear-gradient";

import { AuthBackground } from "@/components/ui";
import { useSession } from "@/lib/session";
import { useStyles } from "@/lib/theme";
import Animated, { Easing, useAnimatedStyle, useSharedValue, withRepeat, withSequence, withTiming } from "react-native-reanimated";
import { useEffect } from "react";

/**
 * THE AUTH STACK
 *
 * Four screens and one gate:
 *
 *   onboarding     the first-run pitch (fade, no gesture — it is a front door)
 *   login          email + password, then Google
 *   signup         Google-first, the site's own primary CTA — or the Coming Soon
 *                  gate while `EXPO_PUBLIC_SIGNUPS_OPEN` is unset
 *   signup-email   the email + username + password form, behind signup's
 *                  secondary door. Its own route rather than a state on
 *                  `signup`, so the back gesture and the hardware back button
 *                  both return to the Google-first screen instead of clearing a
 *                  form the user was still filling in.
 *
 * A signed-in user never sees any of them: the session check below redirects
 * through the fork on `index`, which decides between the feed and
 * complete-profile.
 */
export default function AuthLayout() {
  const styles = useStyles(makeStyles);
  const { session, loading } = useSession();
  const breathe = useSharedValue(1);

  useEffect(() => {
    breathe.value = withRepeat(withSequence(withTiming(1.05, { duration: 1500, easing: Easing.inOut(Easing.sin) }), withTiming(1, { duration: 1500, easing: Easing.inOut(Easing.sin) })), -1, false);
  }, [breathe]);

  const markStyle = useAnimatedStyle(() => ({ transform: [{ scale: breathe.value }] }));

  if (loading) {
    /* The same shell the screens behind it use, so restoring a session does not
       flash a different background on the way past. */
    return (
      <View style={styles.root}>
        <AuthBackground />
        <View style={styles.center}>
          <Animated.View style={[styles.mark, markStyle]}>
            <LinearGradient colors={["rgba(34,211,238,0.14)", "rgba(168,85,247,0.14)"]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />
            <Text style={styles.markText}>W</Text>
          </Animated.View>
          <Text style={styles.loadingLabel}>Whisper</Text>
        </View>
      </View>
    );
  }

  if (session) {
    return <Redirect href="/" />;
  }

  return (
    <Stack
      screenOptions={{
        headerShown: false,
        contentStyle: styles.content,
        animation: "slide_from_right",
        gestureEnabled: true,
      }}
    >
      <Stack.Screen name="onboarding" options={{ animation: "fade" }} />
      <Stack.Screen name="login" />
      <Stack.Screen name="signup" />
      <Stack.Screen name="signup-email" options={{ animation: "slide_from_right", gestureEnabled: true }} />
    </Stack>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    root: { flex: 1, backgroundColor: "#0a0814" },
    content: { backgroundColor: "#0a0814" },
    center: { ...StyleSheet.absoluteFillObject, alignItems: "center", justifyContent: "center", gap: 14 },
    mark: {
      width: 72,
      height: 72,
      borderRadius: 36,
      overflow: "hidden",
      borderWidth: 1,
      borderColor: "rgba(255,255,255,0.10)",
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: "rgba(18,18,26,0.64)",
    },
    markText: { color: "#22D3EE", fontSize: 30, fontWeight: "900", letterSpacing: -1 },
    loadingLabel: { color: "rgba(255,255,255,0.55)", fontSize: 13, fontWeight: "700", letterSpacing: 0.6, textTransform: "uppercase" },
  });
