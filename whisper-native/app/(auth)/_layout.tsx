import { Redirect, Stack, usePathname } from "expo-router";
import { useEffect } from "react";
import { View } from "react-native";

import { AuthGlass } from "@/components/ui/AuthGlass";
import { noteStage } from "@/lib/crashGuard";
import { useSession } from "@/lib/session";
import { useAuthChrome } from "@/lib/useAuthChrome";
import { PUSH_TRANSITION, FADE_TRANSITION } from "@/lib/transitions";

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
  const chrome = useAuthChrome();
  const { session, loading } = useSession();
  const pathname = usePathname();

  useEffect(() => {
    noteStage(pathname.includes("onboarding") ? "welcome" : "auth");
  }, [pathname]);

  if (loading) {
    /* A deep link can land here before the session resolves: a themed blank
       in the auth ground colour, not a splash — the OS frame is still up
       until a destination paints, and this is the same ink it lifts from. */
    return <View style={{ flex: 1, backgroundColor: chrome.backgroundTop }} />;
  }

  if (session) {
    return <Redirect href="/" />;
  }

  return (
    <AuthGlass>
      <Stack
        screenOptions={{
          headerShown: false,
          /* The stack's own ground, so a push animation never flashes black
             between two light auth screens. */
          contentStyle: { backgroundColor: chrome.backgroundTop },
          ...PUSH_TRANSITION,
        }}
      >
        <Stack.Screen name="onboarding" options={FADE_TRANSITION} />
        <Stack.Screen name="login" />
        <Stack.Screen name="signup" />
        <Stack.Screen name="signup-email" />
        <Stack.Screen name="forgot-password" />
      </Stack>
    </AuthGlass>
  );
}
