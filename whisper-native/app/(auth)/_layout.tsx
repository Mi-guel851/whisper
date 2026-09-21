import { Redirect, Stack } from "expo-router";
import { StyleSheet, Text, View } from "react-native";
import { LinearGradient } from "expo-linear-gradient";

import { AuthBackground } from "@/components/ui";
import { useSession } from "@/lib/session";
import { COLORS, GLASS, useStyles } from "@/lib/theme";
import Animated, { Easing, useAnimatedStyle, useSharedValue, withRepeat, withSequence, withTiming } from "react-native-reanimated";
import { useEffect } from "react";

/**
 * THE AUTH STACK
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
      <Stack.Screen name="forgot-password" options={{ animation: "slide_from_right", gestureEnabled: true }} />
    </Stack>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    root: { flex: 1, backgroundColor: COLORS.background },
    content: { backgroundColor: COLORS.background },
    center: { ...StyleSheet.absoluteFillObject, alignItems: "center", justifyContent: "center", gap: 14 },
    mark: {
      width: 72,
      height: 72,
      borderRadius: 36,
      overflow: "hidden",
      borderWidth: 1,
      borderColor: GLASS.border,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: GLASS.card.bg,
    },
    markText: { color: COLORS.cyan, fontSize: 30, fontWeight: "900", letterSpacing: -1 },
    loadingLabel: { color: COLORS.muted, fontSize: 13, fontWeight: "700", letterSpacing: 0.6, textTransform: "uppercase" },
  });
