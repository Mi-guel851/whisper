import { Redirect, Stack } from "expo-router";
import { StyleSheet } from "react-native";

import { BootSplash } from "@/components/BootSplash";
import { useSession } from "@/lib/session";
import { COLORS, useStyles } from "@/lib/theme";

/**
 * THE AUTH STACK
 */
export default function AuthLayout() {
  const styles = useStyles(makeStyles);
  const { session, loading } = useSession();

  if (loading) {
    /* A deep link can land here before the session resolves: keep the launch
       splash up rather than flashing the auth shell. */
    return <BootSplash />;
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
    content: { backgroundColor: COLORS.background },
  });
