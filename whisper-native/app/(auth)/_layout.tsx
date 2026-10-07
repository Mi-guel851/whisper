import { Redirect, Stack, usePathname } from "expo-router";
import { useEffect } from "react";
import { StyleSheet } from "react-native";

import { BootSplash } from "@/components/BootSplash";
import { AuthGlass } from "@/components/ui/AuthGlass";
import { noteStage } from "@/lib/crashGuard";
import { useSession } from "@/lib/session";
import { COLORS, useStyles } from "@/lib/theme";

/**
 * THE AUTH STACK
 *
 * Two shell-level decisions live here rather than in the screens:
 *
 *  1. `AuthGlass` — the entire signed-out flow shares one glass policy. SDK 54's
 *     expo-blur 15.0.8 fixed the transition-time root capture; SDK 55's safeBlur
 *     supplies the explicit ambient BlurTargetView, keeping real Dimezis blur
 *     on Android auth cards. `safeBlur` renders a plain View only for surfaces
 *     that explicitly opt out. See `lib/blur.ts`.
 *
 *  2. The crash guard's stage marker: `welcome` for the pictured first screen,
 *     `auth` for everything else in this stack. If the process dies, the next
 *     launch can say *which screen* it died on instead of only "has stopped".
 *     See `lib/crashGuard.ts`.
 */
export default function AuthLayout() {
  const styles = useStyles(makeStyles);
  const { session, loading } = useSession();
  const pathname = usePathname();

  useEffect(() => {
    noteStage(pathname.includes("onboarding") ? "welcome" : "auth");
  }, [pathname]);

  if (loading) {
    /* A deep link can land here before the session resolves: keep the launch
       splash up rather than flashing the auth shell. */
    return <BootSplash />;
  }

  if (session) {
    return <Redirect href="/" />;
  }

  return (
    <AuthGlass>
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
    </AuthGlass>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    content: { backgroundColor: COLORS.background },
  });
