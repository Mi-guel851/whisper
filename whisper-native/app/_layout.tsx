import { Ionicons } from "@expo/vector-icons";
import { StatusBar } from "expo-status-bar";
import { ThemeProvider, useTheme } from "@/lib/ThemeProvider";
import { Stack, router, useSegments, useRootNavigationState } from "expo-router";
import { PaystackProvider } from "react-native-paystack-webview";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { BackHandler, Platform, StyleSheet, Text, View, Pressable } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaProvider } from "react-native-safe-area-context";
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withTiming,
} from "react-native-reanimated";
import * as SplashScreen from "expo-splash-screen";
import { LinearGradient } from "expo-linear-gradient";

import { SplashBackground } from "@/components/Background";

import { resetBadges, watchBadges } from "@/lib/badges";
import { handleNotificationResponse } from "@/lib/push";
import CallSessionProvider from "@/components/calls/CallSessionProvider";
import { BanGate } from "@/components/BanGate";
import AnnouncementPrompt from "@/components/AnnouncementPrompt";
import TermsGate from "@/components/TermsGate";
import SocialFollowPrompt from "@/components/SocialFollowPrompt";
import TypingSparks from "@/components/TypingSparks";
import { emitIncomingCallRing, stashPendingRing } from "@/lib/calls/pendingRing";
import { SessionProvider, useSession } from "@/lib/session";
import { ToastProvider, useToast } from "@/lib/toast";
import { COLORS, GLASS, useStyles } from "@/lib/theme";
import { GlobalWhispersAiProvider, GlobalWhispersAiScreen } from "@/components/GlobalWhispersAi";
import { KeyboardShift } from "@/components/KeyboardShift";
import { GhostMark } from "@/components/Logo";
import { FeedDrawer } from "@/components/feed/FeedDrawer";
import { OverlayLayer } from "@/components/OverlayHost";
import { closeFeedDrawer, useFeedDrawer } from "@/lib/feedDrawerStore";

// Keep native splash visible until JS is ready — prevents white flash
try {
  void SplashScreen.preventAutoHideAsync();
} catch {}

/**
 * ROOT ERROR BOUNDARY — Production-ready per Spec §36, §62
 * Never exposes raw stack to user; offers retry; logs for diagnostics.
 */
class RootErrorBoundary extends React.Component<{ children: React.ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error("[whisper] RootErrorBoundary", error, info.componentStack);
  }
  render() {
    if (this.state.error) {
      return (
        <ErrorFallback
          message={this.state.error.message || "Something went wrong. Try reopening the app."}
          onRetry={() => this.setState({ error: null })}
        />
      );
    }
    return this.props.children;
  }
}

function ThemedStatusBar() {
  const { resolvedTheme, ready } = useTheme();
  return <StatusBar style={ready && resolvedTheme === "light" ? "dark" : "light"} translucent backgroundColor="transparent" />;
}

/**
 * HARDWARE BACK HANDLER — Spec §39 + user bug: "back button exits app instead of previous screen"
 * 
 * expo-router + react-navigation already handle hardware back for Stack, BUT:
 * - When history is empty (deep link, cold start, index Redirect replaces), canGoBack() is false
 *   and default Platform back exits the app. Users expect back to stay inside app.
 * - Tabs root should require double-press to exit, not single press.
 * 
 * This handler makes back ALWAYS try to go to previous screen first.
 * It only allows exit when truly at root and user double-presses within 2s.
 */
function useHardwareBackHandler() {
  const navigationState = useRootNavigationState();
  const segments = useSegments();
  const lastPressRef = useRef<number>(0);

  const onBackPress = useCallback(() => {
    // If router can go back (there is history), consume event and go back
    // Use router.canGoBack() via navigationState — expo-router exposes it through state
    try {
      // @ts-ignore router.canGoBack exists at runtime
      if (router.canGoBack && router.canGoBack()) {
        router.back();
        return true; // consumed
      }
    } catch {}

    // Fallback: check segments depth — deeper than root means we should navigate up
    const depth = segments.length;
    // segments like ["(tabs)", "feed"] or ["conversation"] etc.
    // If not at pure root, attempt back
    if (depth > 1) {
      try {
        router.back();
        return true;
      } catch {}
    }
    // If at tabs root — require double press to exit (premium behaviour)
    // Spec: back at root should not immediately kill app; show guidance
    const now = Date.now();
    if (now - lastPressRef.current < 2000) {
      // second press within 2s — allow exit
      return false; // not consumed, let OS exit
    }
    lastPressRef.current = now;
    // First press — stay in app, optionally show toast via global
    // We can't use useToast here before mount, so do nothing but consume
    // The actual toast is shown via an event — the AppBackToast component below handles UI
    if (Platform.OS === "android") {
      // Emit a global to show "Press again to exit"
      // Using a simple global event
      (global as any).__whisperShowExitToast?.();
    }
    return true; // consume first press
  }, [navigationState, segments]);

  useEffect(() => {
    if (Platform.OS !== "android") return;
    const sub = BackHandler.addEventListener("hardwareBackPress", onBackPress);
    return () => sub.remove();
  }, [onBackPress]);
}

/** Shows "Press again to exit" toast for hardware back — mounted inside ToastProvider */
function AppBackToastRegistrar() {
  const { showToast } = useToast();
  useEffect(() => {
    (global as any).__whisperShowExitToast = () => {
      showToast("Press back again to exit", { variant: "subtle", duration: 1800 });
    };
    return () => {
      delete (global as any).__whisperShowExitToast;
    };
  }, [showToast]);
  return null;
}

export default function RootLayout() {
  const styles = useStyles(makeStyles);
  const paystackKey = process.env.EXPO_PUBLIC_PAYSTACK_PUBLIC_KEY || "";

  // Hide native splash once layout mounts (JS is ready)
  useEffect(() => {
    const t = setTimeout(() => {
      SplashScreen.hideAsync().catch(() => {});
    }, 300);
    return () => clearTimeout(t);
  }, []);

  const paystackActive = paystackKey.length > 12;

  return (
    <RootErrorBoundary>
      <GestureHandlerRootView style={styles.root}>
        <SafeAreaProvider>
          <ThemeProvider>
            <View style={styles.root}>
              <ThemedStatusBar />
              <SessionProvider>
                <ToastProvider>
                  <KeyboardShift>
                    <GlobalWhispersAiProvider>
                      {/* Paystack only when key valid — prevents crash on empty key (login force-stop root cause) */}
                      {paystackActive ? (
                        <PaystackProvider publicKey={paystackKey} currency="NGN">
                          <RootShell />
                          <TypingSparks />
                          <TermsGate />
                          <SocialFollowPrompt />
                          <AppBackToastRegistrar />
                          <BanGate />
                          <AnnouncementPrompt />
                          <CallSessionProvider />
                          <FeedDrawerOverlay />
                        </PaystackProvider>
                      ) : (
                        <>
                          <RootShell />
                          <TypingSparks />
                          <TermsGate />
                          <SocialFollowPrompt />
                          <AppBackToastRegistrar />
                          <BanGate />
                          <AnnouncementPrompt />
                          <CallSessionProvider />
                          <FeedDrawerOverlay />
                        </>
                      )}
                    </GlobalWhispersAiProvider>
                  </KeyboardShift>
                </ToastProvider>
              </SessionProvider>
            </View>
          </ThemeProvider>
        </SafeAreaProvider>
      </GestureHandlerRootView>
    </RootErrorBoundary>
  );
}

/**
 * The feed drawer, mounted once at the top of the app.
 *
 * This is the native reading of the web's `createPortal(…, document.body)`:
 * the panel belongs to no screen, so it can cover the bottom navigation and the
 * timeline at once. It is *always mounted* — `visible` only drives a shared
 * value now — because a drawer that builds its subtree in the frame after the
 * tap is a drawer that arrives late and stops half way.
 */
function FeedDrawerOverlay() {
  const { visible, payload } = useFeedDrawer();
  return (
    <OverlayLayer>
      <FeedDrawer
        visible={visible}
        onClose={closeFeedDrawer}
        userId={payload.userId}
        question={payload.question}
        spotlight={payload.spotlight}
        onOpenPost={payload.onOpenPost}
      />
    </OverlayLayer>
  );
}

function screenWithAssistant({ children }: { children: React.ReactElement }) {
  return <GlobalWhispersAiScreen>{children}</GlobalWhispersAiScreen>;
}

function RootShell() {
  const styles = useStyles(makeStyles);
  const { userId, loading } = useSession();
  const { ready: themeReady, resolvedTheme } = useTheme();
  const segments = useSegments();
  const [launchReady, setLaunchReady] = useState(false);
  const rootBackground = resolvedTheme === "light" ? styles.rootLight : styles.root;

  useEffect(() => {
    /* Native is a user-facing app only. The web app is a reference source of
       truth, and the native app must never expose any admin or moderator
       surface. Guard the route tree defensively so a stale deep link or a typo
       in a route parameter cannot accidentally open an admin page. */
    const privileged = segments.some((segment) => {
      if (!segment) return false;
      return (
        segment === "admin" ||
        segment.startsWith("admin/") ||
        segment === "dashboard" ||
        segment.startsWith("dashboard/") ||
        segment === "moderation" ||
        segment.startsWith("moderation/")
      );
    });

    if (!privileged) return;

    if (userId) {
      router.replace("/(tabs)/feed");
      return;
    }

    router.replace("/(auth)/login");
  }, [segments, userId]);

  useEffect(() => {
    /* Keep the session stack behind the launch choreography long enough for its
       first logo/wordmark motion to register, without adding a full splash
       delay to warm launches. */
    const timer = setTimeout(() => setLaunchReady(true), 360);
    return () => clearTimeout(timer);
  }, []);

  // Premium hardware back handling — fixes exit bug for every user
  useHardwareBackHandler();

  useEffect(() => {
    if (!userId) {
      resetBadges();
      return;
    }
    return watchBadges(userId);
  }, [userId]);

  useEffect(() => {
    return handleNotificationResponse((hint) => {
      if (!userId) return;
      if (hint.type === "call" && hint.conversationId) {
        const ring = {
          conversationId: hint.conversationId,
          callerId: hint.callerId ?? "",
          callId: hint.callId ?? null,
          callerName: hint.callerName ?? null,
          callerAvatar: hint.callerAvatar ?? null,
        };
        if (ring.callerId) {
          void stashPendingRing(ring);
          emitIncomingCallRing(ring);
        }
        /* CallSessionProvider owns the single full-screen call shell. The
           ring is emitted/stashed above; pushing a second /call route here
           would mount two overlapping call surfaces for one notification. */
        return;
      }
      const navigate = () => {
        if (hint.conversationId) {
          router.push({ pathname: "/conversation", params: { conversationId: hint.conversationId } });
          return;
        }
        if (hint.postId) {
          router.push({ pathname: "/whisper-detail", params: { postId: hint.postId } });
          return;
        }
        if (hint.route?.startsWith("/notifications")) {
          router.push("/(tabs)/notifications");
        }
      };
      setTimeout(navigate, 260);
    });
  }, [userId]);

  if (loading || !themeReady || !launchReady) {
    return (
      <View style={[rootBackground, styles.center]}>
        <PremiumLaunch />
      </View>
    );
  }

  return (
    <Stack
      screenLayout={screenWithAssistant}
      screenOptions={{
        headerShown: false,
        contentStyle: [rootBackground, styles.content],
        animation: "slide_from_right",
        gestureEnabled: true,
        fullScreenGestureEnabled: true,
      }}
    >
      <Stack.Screen name="index" options={{ gestureEnabled: false }} />
      <Stack.Screen name="(auth)" options={{ gestureEnabled: false, animation: "fade" }} />
      <Stack.Screen name="(tabs)" options={{ gestureEnabled: false, animation: "fade" }} />
      <Stack.Screen name="create-whisper" options={{ presentation: "modal", animation: "slide_from_bottom", gestureEnabled: true }} />
      <Stack.Screen name="settings" options={{ presentation: "modal", animation: "slide_from_bottom" }} />
      <Stack.Screen name="coins" options={{ presentation: "modal", animation: "slide_from_bottom" }} />
      <Stack.Screen name="conversation" options={{ animation: "slide_from_right" }} />
      <Stack.Screen name="whisper-detail" options={{ animation: "slide_from_right" }} />
      <Stack.Screen name="forgot-password" options={{ animation: "slide_from_right" }} />
      <Stack.Screen name="saved" options={{ animation: "slide_from_right" }} />
      <Stack.Screen name="u" options={{ animation: "slide_from_right" }} />
      <Stack.Screen name="complete-profile" options={{ gestureEnabled: false, headerBackVisible: false, animation: "fade" }} />
      <Stack.Screen name="whisper" options={{ presentation: "modal", animation: "slide_from_bottom" }} />
      <Stack.Screen name="friends" options={{ animation: "slide_from_right" }} />
      <Stack.Screen name="games" options={{ animation: "slide_from_right" }} />
      <Stack.Screen name="discover" options={{ animation: "slide_from_right" }} />
      <Stack.Screen name="legal" options={{ animation: "slide_from_right" }} />
      <Stack.Screen name="help" options={{ animation: "slide_from_right" }} />
      <Stack.Screen name="support" options={{ animation: "slide_from_right" }} />
      <Stack.Screen name="feedback" options={{ animation: "slide_from_right" }} />
      <Stack.Screen name="analytics" options={{ animation: "slide_from_right" }} />
      <Stack.Screen name="activity-log" options={{ animation: "slide_from_right" }} />
      <Stack.Screen name="blocklist" options={{ animation: "slide_from_right" }} />
      <Stack.Screen name="call" options={{ animation: "fade" }} />
      <Stack.Screen name="favorites" options={{ animation: "slide_from_right" }} />
      <Stack.Screen name="banned" options={{ gestureEnabled: false, animation: "fade" }} />
    </Stack>
  );
}

/**
 * Premium Launch — Spec §10
 * Near-black, subtle ambient glow, ghost/logo fade/scale, glass orb, light sweep, wordmark, tagline.
 * ~1.2s choreography, never blocking startup, no expensive blur animation.
 */
function PremiumLaunch() {
  const styles = useStyles(makeLaunchStyles);
  const orbScale = useSharedValue(0.86);
  const orbOpacity = useSharedValue(0);
  const logoScale = useSharedValue(0.84);
  const logoOpacity = useSharedValue(0);
  const wordOpacity = useSharedValue(0);
  const wordY = useSharedValue(8);
  const sweepX = useSharedValue(-1);
  const glowOpacity = useSharedValue(0);

  useEffect(() => {
    orbOpacity.value = withTiming(1, { duration: 520, easing: Easing.out(Easing.cubic) });
    orbScale.value = withTiming(1, { duration: 720, easing: Easing.out(Easing.cubic) });
    glowOpacity.value = withDelay(120, withTiming(1, { duration: 600, easing: Easing.out(Easing.cubic) }));
    logoOpacity.value = withDelay(220, withTiming(1, { duration: 480, easing: Easing.out(Easing.cubic) }));
    logoScale.value = withDelay(220, withTiming(1, { duration: 560, easing: Easing.out(Easing.cubic) }));
    wordOpacity.value = withDelay(520, withTiming(1, { duration: 420, easing: Easing.out(Easing.cubic) }));
    wordY.value = withDelay(520, withTiming(0, { duration: 420, easing: Easing.out(Easing.cubic) }));
    sweepX.value = withDelay(680, withTiming(1, { duration: 820, easing: Easing.inOut(Easing.cubic) }));
  }, [glowOpacity, logoOpacity, logoScale, orbOpacity, orbScale, sweepX, wordOpacity, wordY]);

  const orbStyle = useAnimatedStyle(() => ({
    opacity: orbOpacity.value,
    transform: [{ scale: orbScale.value }],
  }));
  const logoStyle = useAnimatedStyle(() => ({
    opacity: logoOpacity.value,
    transform: [{ scale: logoScale.value }],
  }));
  const wordStyle = useAnimatedStyle(() => ({
    opacity: wordOpacity.value,
    transform: [{ translateY: wordY.value }],
  }));
  const sweepStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: sweepX.value * 160 - 80 }],
    opacity: sweepX.value > 0 && sweepX.value < 1 ? 0.9 : 0,
  }));
  const glowStyle = useAnimatedStyle(() => ({ opacity: glowOpacity.value }));

  return (
    <View style={styles.wrap}>
      <SplashBackground />
      <Animated.View style={[styles.ambientGlow, glowStyle]} />

      {/* Glass orb behind logo — subtle, premium, not neon */}
      <Animated.View style={[styles.orb, orbStyle]}>
        <LinearGradient
          colors={["rgba(34,211,238,0.18)", "rgba(139,92,246,0.16)"]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={styles.orbGradient}
        />
        {/* Light sweep */}
        <Animated.View style={[styles.sweep, sweepStyle]}>
          <LinearGradient
            colors={["transparent", "rgba(255,255,255,0.38)", "transparent"]}
            start={{ x: 0, y: 0.5 }}
            end={{ x: 1, y: 0.5 }}
            style={StyleSheet.absoluteFill}
          />
        </Animated.View>
      </Animated.View>

      <Animated.View style={[styles.logoWrap, logoStyle]}>
        <View style={styles.mark}>
          <GhostMark size={38} />
        </View>
      </Animated.View>

      <Animated.View style={[styles.wordWrap, wordStyle]}>
        <Text style={styles.wordmark}>Whisper</Text>
        <Text style={styles.tagline}>Anonymous. Connected.</Text>
      </Animated.View>
    </View>
  );
}

const makeLaunchStyles = () =>
  StyleSheet.create({
    wrap: { flex: 1, alignItems: "center", justifyContent: "center", gap: 0 },
    ambientGlow: {
      position: "absolute",
      top: 160,
      width: 420,
      height: 420,
      borderRadius: 210,
      backgroundColor: "rgba(99,75,255,0.06)",
    },
    orb: {
      width: 112,
      height: 112,
      borderRadius: 56,
      overflow: "hidden",
      borderWidth: 1,
      borderColor: "rgba(255,255,255,0.10)",
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: "rgba(20,20,30,0.72)",
    },
    orbGradient: { ...StyleSheet.absoluteFillObject, borderRadius: 56, opacity: 0.9 },
    sweep: {
      position: "absolute",
      top: -20,
      bottom: -20,
      width: 56,
      transform: [{ skewX: "-14deg" }],
    },
    logoWrap: { marginTop: -58, zIndex: 2 },
    mark: {
      width: 112,
      height: 112,
      borderRadius: 56,
      alignItems: "center",
      justifyContent: "center",
    },
    wordWrap: { alignItems: "center", marginTop: 18, gap: 6 },
    wordmark: { color: COLORS.text, fontSize: 32, fontWeight: "900", letterSpacing: -1, textAlign: "center" },
    tagline: { color: COLORS.muted, fontSize: 12.5, fontWeight: "600", letterSpacing: 1.6, textTransform: "uppercase", opacity: 0.9 },
  });

const makeStyles = () =>
  StyleSheet.create({
    root: { flex: 1, backgroundColor: COLORS.background },
    rootLight: { flex: 1, backgroundColor: COLORS.background },
    content: { backgroundColor: COLORS.background },
    center: { flex: 1, alignItems: "center", justifyContent: "center" },
  });

function ErrorFallback({ message, onRetry }: { message: string; onRetry: () => void }) {
  const styles = useStyles(makeErrorStyles);
  return (
    <View style={styles.container}>
      <View style={styles.iconWrap}>
        <Ionicons name="warning-outline" size={28} color={COLORS.danger} />
      </View>
      <Text style={styles.title}>Whisper hit a bump</Text>
      <Text style={styles.message}>{message}</Text>
      <Pressable
        onPress={onRetry}
        style={styles.retry}
        accessibilityRole="button"
        accessibilityLabel="Try again"
      >
        <Text style={styles.retryText}>Try again</Text>
      </Pressable>
    </View>
  );
}

const makeErrorStyles = () => StyleSheet.create({
  container: { flex: 1, alignItems: "center", justifyContent: "center", padding: 28, backgroundColor: COLORS.background, gap: 12 },
  iconWrap: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: COLORS.dangerSoft,
    borderWidth: 1,
    borderColor: GLASS.borderStrong,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 4,
  },
  title: { color: COLORS.text, fontSize: 19, fontWeight: "800", textAlign: "center", marginTop: 6 },
  message: { color: COLORS.muted, fontSize: 13.5, lineHeight: 20, textAlign: "center", paddingHorizontal: 12 },
  retry: {
    marginTop: 12,
    backgroundColor: COLORS.text,
    paddingHorizontal: 22,
    paddingVertical: 12,
    borderRadius: 999,
  },
  retryText: { color: COLORS.background, fontWeight: "800", fontSize: 14 },
});
