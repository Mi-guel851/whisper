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
 *  1. `AuthGlass` — the whole signed-out flow draws fill-and-rim glass, with no
 *     expo-blur native surface. On this SDK (expo-blur 14.1.4 / Expo SDK 53)
 *     that surface samples the activity root, which is what makes the first
 *     frame after the Start tap a fatal main-thread crash on Android. The auth
 *     screens are the one place the app cannot recover from it, so the policy
 *     is declared once, above every screen in the stack — a screen cannot
 *     forget it. See `lib/blur.ts` for the full argument and the SDK-54 way
 *     back to real auth frost.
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
