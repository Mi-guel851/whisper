import { sendQueuedEntry } from "@/lib/localFirst/sender";
import { LocalFirstRuntime } from "@/components/LocalFirstRuntime";
import { LanguagePreferenceSync } from "@/components/LanguagePreferenceSync";
import { SpringScreen } from "@/components/SpringScreen";
import { SwipeBackScreen } from "@/components/SwipeBackScreen";
import { SwipeDownDismiss } from "@/components/SwipeDownDismiss";
import { TabSwipeNavigator } from "@/components/TabSwipeNavigator";
import { isBackCoalescing, noteProgrammaticBack } from "@/lib/swipeBack";
import { cancelAnimation } from "react-native-reanimated";
import { CoinBurstLayer } from "@/components/CoinBurst";
import { PopupBackdropHost } from "@/components/PopupBackdropHost";
import { pauseUiWork, resumeUiWork, screenWorkListeners, setUiWorkAppState } from "@/lib/uiWork";
import { PaletteInkProvider } from "@/lib/textDefaults";
import { enableFreeze } from "react-native-screens";

/* FREEZE BLURRED SCREENS (react-native-screens + react-freeze).
 *
 * A covered screen keeps its state and scroll position but stops rendering
 * until it is focused again. Before this, every mounted screen — all five
 * visited tabs plus every pushed page — kept reconciling on each global
 * store tick (badges, theme, presence), so a tab switch had to fight the
 * whole app for the JS thread; on a mid-range Android that contention is
 * the frozen frame and the blank flash during switches. `freezeOnBlur:
 * true` is set on the stack's screen options below; this call is what
 * activates the mechanism. It must run before any navigator mounts, hence
 * module scope here.
 *
 * The tab scenes are NOT frozen: expo-router's NativeTabs exposes no
 * freezeOnBlur/detach prop (checked against its shipped types), and its
 * native host keeps every scene mounted for instant tab return — the
 * keep-alive behaviour the tab layout documents. Freezing tabs would
 * need a navigator change, not a prop. */
enableFreeze(true);

import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { SystemBars } from "@/components/SystemBars";
import { openTab } from "@/lib/navigationActions";
import {
  PUSH_TRANSITION,
  FAST_ANDROID_PUSH_TRANSITION,
  MODAL_TRANSITION,
  FADE_TRANSITION,
  PROTECTED_TRANSITION,
} from "@/lib/transitions";
import { ThemeProvider, useTheme } from "@/lib/ThemeProvider";
import { Stack, router, useGlobalSearchParams, usePathname, useRootNavigationState, useSegments } from "expo-router";
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { AppState, BackHandler, Platform, StyleSheet, Text, View } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaProvider } from "react-native-safe-area-context";
import * as SplashScreen from "expo-splash-screen";

import { resetBadges, watchBadges } from "@/lib/badges";
import { scheduleIdleTask } from "@/lib/idleTask";
import { resetAccount } from "@/lib/account";
import { resetCreatorCache } from "@/lib/creator";
import { handleNotificationResponse } from "@/lib/push";
import CallSessionProvider from "@/components/calls/CallSessionProvider";
import BackgroundPresencePrompt from "@/components/BackgroundPresencePrompt";
import { BanGate } from "@/components/BanGate";
import AnnouncementPrompt from "@/components/AnnouncementPrompt";
import PremiumExpirationReminder from "@/components/membership/PremiumExpirationReminder";
import TermsGate from "@/components/TermsGate";
import SocialFollowPrompt from "@/components/SocialFollowPrompt";
import TypingSparks from "@/components/TypingSparks";
import { emitIncomingCallRing, stashPendingRing } from "@/lib/calls/pendingRing";
import { setupCallKeep } from "@/lib/calls/callKeep";
import { SessionProvider, useSession } from "@/lib/session";
import { recordLoginLaunch } from "@/lib/loginActivity";
import { cachedProfileComplete } from "@/lib/profile";
import { ToastProvider, useToast } from "@/lib/toast";
import { COLORS, GLASS, useStyles } from "@/lib/theme";
import { GlobalWhispersAiProvider, GlobalWhispersAiScreen } from "@/components/GlobalWhispersAi";
import { KeyboardShift } from "@/components/KeyboardShift";
import { BootSplash, SPLASH_BACKGROUND } from "@/components/BootSplash";
import { ChatLaunchSurface, isDirectChatRoute } from "@/components/ChatLaunchSurface";
import { Background } from "@/components/Background";
import { BlurTargetView } from "@/lib/safeBlur";
import { FeedDrawer } from "@/components/feed/FeedDrawer";
import { beginHide, finish, markLaunch, useSplashPhase } from "@/lib/startup";
import { splashDestinationReady, splashProgressLimit } from "@/lib/splashLayout";
import { WelcomeArtworkReady } from "@/lib/WelcomeArtworkReady";
import { startNetworkMonitor } from "@/lib/net";
import { startAppPrefetch } from "@/lib/prefetch";
import { loadHapticsPreference } from "@/lib/haptics";
import { loadAnimatedEmojiPreference } from "@/lib/animatedEmojiPreference";
import { loadIntents, startIntentQueue } from "@/lib/intentQueue";
import "@/lib/feedIntents";
import { startCacheSweep } from "@/lib/cacheSweep";
import { loadOutbox, registerOutboxSender, startOutbox } from "@/lib/outbox";
import { sendMessage } from "@/lib/dms";
import { routeNotificationAction } from "@/lib/notificationActionRouter";
import { isRouteId } from "@/lib/notificationActionCore";
import { syncNativeNotificationPolicy } from "@/lib/notificationPolicy";
import { OverlayLayer } from "@/components/OverlayHost";
import RouteErrorBoundary from "@/components/RouteErrorBoundary";
import { StagedObserveRoot } from "@/components/StagedObserveRoot";
import { reportObserveError } from "@/lib/observeBridge";
import { closeFeedDrawer, useFeedDrawer } from "@/lib/feedDrawerStore";
import { configureGoogleSignIn } from "@/lib/googleAuth";
import UpdateReadyPrompt from "@/components/UpdateReadyPrompt";
import { startSupabaseAutoRefresh, supabase } from "@/lib/supabase";
import { mustChangePassword } from "@/lib/passwordFlag";
import * as Clipboard from "expo-clipboard";
import { dismissIncident, formatIncident, noteRoute, useIncident, type Incident } from "@/lib/crashGuard";
import {
  developerModeEnabled,
  isDeveloperEmail,
  safeErrorMessage,
  setDeveloperMode,
} from "@/lib/errors";
import { bootReportPromise } from "@/lib/globalErrorHandler";

// Keep the OS splash up until the JS launch surface has painted its first
// frame — this is what stops a white or black flash between the two. The JS
// side hides it after BootSplash or the direct-chat loading surface paints.
// Neither path hides it before a replacement surface exists.
try {
  void SplashScreen.preventAutoHideAsync();
} catch {}

/* `index.js` installs the guard and starts the flight recorder before
   expo-router/entry evaluates route modules. Reuse its one launch report. */
const bootReport = bootReportPromise;

/**
 * ROOT ERROR BOUNDARY — Production-ready per Spec §36, §62
 * Offers retry; logs for diagnostics. The stack is not painted — a crash screen
 * showing frames is a screen nobody can read — but it is one long-press on the
 * message away, because a message-only report ("undefined is not a function")
 * names the symptom and not the file, and the friend list's crash was chased
 * for a day on that alone. Long-press the message to reveal the frames.
 */
class RootErrorBoundary extends React.Component<{ children: React.ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  componentDidCatch(error: Error, info: React.ErrorInfo) {
    reportObserveError("root_render");
    console.error("[whisper] RootErrorBoundary", error, info.componentStack);
    // An error before the JS photograph loads must not trap the OS splash
    // forever; let the existing retry UI become visible.
    void SplashScreen.hideAsync().catch(() => {});
  }
  render() {
    if (this.state.error) {
      return (
        <ErrorFallback
          /* A runtime message ("undefined is not a function") is a developer's
             symptom, not a person's explanation. The sentence is composed here;
             the real text goes to the log, and to the card's details only for an
             operator account — see `ErrorFallback`. */
          message={safeErrorMessage(this.state.error, "Something went wrong. Try reopening the app.")}
          detail={this.state.error.stack ?? ""}
          onRetry={() => this.setState({ error: null })}
        />
      );
    }
    return this.props.children;
  }
}

/**
 * THE FLIGHT RECORDER'S VOICE.
 *
 * Two jobs, both small:
 *
 *  1. Announce a confirmed previous JS error once. An unfinished launch marker
 *     is diagnostic history, not proof of a crash: reloads and interrupted
 *     storage writes can leave the same marker. Do not toast or copy that
 *     guess during a healthy splash/launch.
 *
 *  2. If *this* launch catches a **fatal** JS error, cover the app with the
 *     same card the error boundary uses, including the frames behind the
 *     long-press that boundary already documents. `Try again` dismisses it and
 *     the app carries on underneath — which is strictly better than the
 *     process dying. Non-fatal errors and unhandled rejections are recorded
 *     silently by the guard and never reach this card.
 */
function CrashWatch() {
  const incident = useIncident();
  const pathname = usePathname();
  const { showToast } = useToast();
  const styles = useStyles(makeCrashStyles);
  const announced = useRef(false);

  /* Route-family breadcrumb for incident records (sanitised in the guard —
     no ids/params). This tiny component re-rendering per route is the whole
     cost; it paints null unless a fatal card is up. */
  useEffect(() => {
    if (pathname) noteRoute(pathname);
  }, [pathname]);

  useEffect(() => {
    void bootReport.then((previous) => {
      if (!previous || previous.severity !== "fatal" || announced.current) return;
      announced.current = true;
      /* The clipboard is the delivery mechanism: a toast on a phone cannot be
         copied by hand, and the report is one paste away from the support
         thread. Failing to copy is not worth a second message. */
      void Clipboard.setStringAsync(formatIncident(previous)).catch(() => {});
      /* The card above already explains the crash in the person's words; this
         toast adds that a report is on the clipboard. It used to lead with the
         RAW message, which is how "undefined is not a function" reached people
         in a toast of all places. The sentence, not the symptom — and the
         clipboard hand-off is named only for the accounts that can use it. */
      showToast(
        developerModeEnabled()
          ? `${safeErrorMessage(previous.message)} Report copied — please send it to support.`
          : `${safeErrorMessage(previous.message)} You can try again or reopen Whisper.`,
        { variant: "warning", duration: 9_000 }
      );
    });
  }, [showToast]);

  /* Only a FATAL error caught in THIS run earns the cover. The guard already
     publishes nothing else (non-fatal errors, rejections and unconfirmed
     previous launches are silent records — see lib/crashGuardCore); this
     filter is the guarantee at the paint site, not the mechanism, so no
     future capture site can accidentally seize the screen with a non-fatal. */
  if (!incident || incident.kind !== "js" || incident.severity !== "fatal") return null;

  return (
    <View style={styles.layer} accessibilityViewIsModal>
      <ErrorFallback
        message={safeErrorMessage(incident.message, "Something went wrong. Try reopening the app.")}
        detail={incident.stack ?? ""}
        onRetry={dismissIncident}
        report={formatIncident(incident)}
      />
    </View>
  );
}

/* Built per render, not at import: `COLORS.background` is rebound on a palette
   change, and a crash card must not be the one surface still wearing the old
   theme. */
const makeCrashStyles = () => StyleSheet.create({
  layer: {
    ...StyleSheet.absoluteFill,
    zIndex: 2000, // above the launch overlay (1000) — a crash card outranks it
    elevation: 2000, // mirrors zIndex
    backgroundColor: COLORS.background,
  },
});

/**
 * HARDWARE BACK HANDLER — Spec §39 + user bug: "back button exits app instead of previous screen"
 * 
 * Expo Router's Stack already handles hardware back, BUT:
 * - When history is empty (deep link, cold start, index Redirect replaces), canGoBack() is false
 *   and default Platform back exits the app. Users expect back to stay inside app.
 * - Tabs root should require double-press to exit, not single press.
 * 
 * This handler makes back ALWAYS try to go to previous screen first.
 * It only allows exit when truly at root and user double-presses within 2s.
 */
function useHardwareBackHandler() {
  /* Read through refs, subscribe once.
   *
   * The route state is still what this handler decides with, but it is *not* a
   * dependency any more: the listener used to be removed and re-added on every
   * navigation (its callback closed over `navigationState` and `segments`),
   * which is both a per-navigation cost and a window in which Android can see
   * no listener at all. `router.canGoBack()` and the segment depth are read
   * imperatively at press time, so the callback is created once. */
  const segments = useSegments();
  const segmentsRef = useRef(segments);
  segmentsRef.current = segments;
  const lastPressRef = useRef<number>(0);

  const onBackPress = useCallback(() => {
    /* ONE PHYSICAL BACK, ONE POP. The Android edge swipe-back gesture
       (components/SwipeBackScreen.tsx) claims its pop through the shared
       lock in lib/swipeBack.ts; a system back echo landing inside that
       window is swallowed here instead of popping a second screen. Only
       real pops claim the window (below), so the double-press-to-exit
       logic at the root is untouched. */
    if (isBackCoalescing()) return true;
    // If router can go back (there is history), consume event and go back
    // Use router.canGoBack() via navigationState — expo-router exposes it through state
    try {
      // @ts-ignore router.canGoBack exists at runtime
      if (router.canGoBack && router.canGoBack()) {
        noteProgrammaticBack();
        router.back();
        return true; // consumed
      }
    } catch {}

    // Fallback: check segments depth — deeper than root means we should navigate up
    const depth = segmentsRef.current.length;
    // segments like ["(tabs)", "feed"] or ["conversation"] etc.
    // If not at pure root, attempt back
    if (depth > 1) {
      try {
        noteProgrammaticBack();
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
      (globalThis as any).__whisperShowExitToast?.();
    }
    return true; // consume first press
  }, []);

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
    (globalThis as any).__whisperShowExitToast = () => {
      showToast("Press back again to exit", { variant: "subtle", duration: 1800 });
    };
    return () => {
      delete (globalThis as any).__whisperShowExitToast;
    };
  }, [showToast]);
  return null;
}

export default function RootLayout() {
  /* THE PHONE ACCOUNT IS REGISTERED BEFORE ANYTHING RENDERS — 2026-10-30.
     CallKit (iOS) and Telecom (Android) must know about Whisper before the
     first ring can arrive; setup is asynchronous and idempotent (see
     lib/calls/callKeep.ts), so it is kicked off once here, ahead of every hook
     and effect, and the ref makes a re-render a no-op. */
  const callKeepInitialized = useRef(false);
  if (!callKeepInitialized.current) {
    callKeepInitialized.current = true;
    setupCallKeep();
  }

  const styles = useStyles(makeStyles);
  const appBlurTarget = useRef<View | null>(null);
  /* The LIVE app content as one blur target (task 34): the feed drawer's
     frost samples the real screens behind it — the ambient target above is
     the static themed canvas, and a drawer frosting that is a flat wash,
     the same lesson the chat menu paid for. The drawer overlay mounts
     OUTSIDE this wrap: a target containing the panel would feed the frost a
     blurred copy of itself. */
  const appContentTarget = useRef<View | null>(null);

  useEffect(() => {
    configureGoogleSignIn();
  }, []);

  return (
    <PaletteInkProvider>
    <RootErrorBoundary>
      <StagedObserveRoot>
      <GestureHandlerRootView style={styles.root}>
        <SafeAreaProvider>
          <ThemeProvider>
            <View style={styles.root}>
              {/* The ambient target contains only the static themed canvas. All
                  glass surfaces can sample it without capturing themselves. */}
              <BlurTargetView
                ref={appBlurTarget}
                pointerEvents="none"
                style={StyleSheet.absoluteFill}
              >
                <Background />
              </BlurTargetView>
                <View style={styles.root}>
                  <SystemBars />
                  <CoinBurstLayer/>
                  <SessionProvider>
                    <LanguagePreferenceSync />
                    <ToastProvider>
                      <KeyboardShift>
                        <GlobalWhispersAiProvider>
                          {/* The LIVE app content as one blur target (task 34):
                              the drawer's frost samples the real screens, not
                              the static ambient canvas. The wrap sits INSIDE
                              every provider — and the drawer overlay with it,
                              OUTSIDE the wrap: a target containing the panel
                              would feed the frost a blurred copy of itself,
                              and an overlay outside the providers is an
                              overlay whose useToast() throws on frame one
                              (the "Whisper hit a bump" build). */}
                          <BlurTargetView
                            ref={appContentTarget}
                            style={styles.root}
                            collapsable={false}
                          >
                          {/* Paystack checkout is hosted (Linking.openURL on the
                              server's authorization URL); nothing in the app
                              calls usePaystack, so mounting the WebView SDK's
                              provider at the root only added a Modal and a
                              WebView dependency to every screen's tree. */}
                          <RootShell />
                          <LocalFirstRuntime />
                          <TypingSparks />
                          <TermsGate />
                          <SocialFollowPrompt />
                          <AppBackToastRegistrar />
                          <CrashWatch />
                          <BanGate />
                          <AnnouncementPrompt />
                          <PremiumExpirationReminder />
                          <CallSessionProvider />
                          <BackgroundPresencePrompt />
                          </BlurTargetView>
                          <PopupBackdropHost target={appContentTarget} />
                          {/* One drawer, one mount point (task 34): inside the
                              session/toast providers it reads, and outside the
                              content target so its frost never samples itself.
                              OverlayLayer's z-order keeps it above every screen
                              and the dock. */}
                          <FeedDrawerOverlay />
                          {/* Mounted LAST so it can be seen over every screen:
                              a downloaded-and-waiting OTA bundle says so
                              instead of silently arriving on some later cold
                              start (see components/UpdateReadyPrompt.tsx). */}
                          <UpdateReadyPrompt />
                        </GlobalWhispersAiProvider>
                      </KeyboardShift>
                    </ToastProvider>
                  </SessionProvider>
                </View>
            </View>
          </ThemeProvider>
        </SafeAreaProvider>
      </GestureHandlerRootView>
      </StagedObserveRoot>
    </RootErrorBoundary>
    </PaletteInkProvider>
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
  const pathname = usePathname();
  useEffect(() => { closeFeedDrawer(); }, [pathname]);
  useEffect(() => {
    const listener = AppState.addEventListener("change", state => { if (state !== "active") closeFeedDrawer(); });
    return () => listener.remove();
  }, []);
  const { visible, payload, openCount } = useFeedDrawer();
  return (
    <OverlayLayer>
      <FeedDrawer
        visible={visible}
        /* Which open this is: the card restarts its clock and its
           skeleton-on-open loading pass, and the store is the only place
           that knows a *new* open began (a payload refresh while it is
           already up is not one). */
        openCycle={openCount}
        onClose={closeFeedDrawer}
        userId={payload.userId}
        question={payload.question}
        spotlight={payload.spotlight}
        onOpenPost={payload.onOpenPost}
      />
    </OverlayLayer>
  );
}

function RouteTransitionWork({ routeKey, children }: { routeKey?: string; children: React.ReactNode }) {
  useLayoutEffect(() => {
    const owner = `route:${routeKey ?? "root"}`;
    // Mount precedes transitionStart on Android. Reserve the quiet window now;
    // transitionEnd releases it. Initial/deep-linked scenes have a short fallback.
    pauseUiWork(owner, 180);
    return () => resumeUiWork(owner);
  }, [routeKey]);
  return <>{children}</>;
}

function screenWithAssistant({
  children,
  route,
}: {
  children: React.ReactElement;
  route?: { key?: string; name?: string };
}) {
  /* One boundary per pushed scene. The root boundary already catches a fatal
     error, but by then it has replaced the whole app; here the crash stays in
     the screen that caused it, the tab bar and the call surface keep working,
     and the user gets a retry instead of an empty frame. `key` is the route's
     own key, so a retry on one screen cannot reset another's recovery state. */
  /* SwipeBackScreen wraps SpringScreen so the Android edge pan translates
     the screen's painted canvas with its content; the tab shell is exempt
     (a root has no previous screen to reveal) and SwipeBackScreen itself
     exempts the gesture-locked routes listed in lib/swipeBack.ts. The tab
     shell instead gets TabSwipeNavigator: a full-page horizontal swipe
     moves to the adjacent native tab without adding a second dock. Modal
     routes get SwipeDownDismiss for Snapchat-style pull-down exit; pushed
     scenes paint in their final position (`instant`) because the native fade is the
     transition, so no second JS entrance delays the page's content. */
  const pushed = (
    <SwipeDownDismiss routeName={route?.name}>
      <SwipeBackScreen routeName={route?.name}>
        <SpringScreen instant backgroundColor={["(auth)", "forgot-password", "change-password", "complete-profile", "setup"].includes(route?.name ?? "") ? "#050208" : undefined}>{children}</SpringScreen>
      </SwipeBackScreen>
    </SwipeDownDismiss>
  );
  return (
    <RouteErrorBoundary key={route?.key} label={route?.key}>
      <RouteTransitionWork routeKey={route?.key}>
        <GlobalWhispersAiScreen>{route?.name === "(tabs)" ? <TabSwipeNavigator>{children}</TabSwipeNavigator> : pushed}</GlobalWhispersAiScreen>
      </RouteTransitionWork>
    </RouteErrorBoundary>
  );
}

/** How long the shell may wait for the session and theme before mounting the
 *  navigator anyway.
 *
 *  `shellReady` is the "we know who you are and which theme you are in" gate,
 *  and it is *normally* satisfied in well under a second (both reads are local;
 *  see lib/ThemeProvider.tsx and lib/session.tsx). The failure this exists for
 *  is the pathological one: a read that never settles at all. Before this, that
 *  meant `<Stack>` never mounted — the launch artwork completed at five seconds,
 *  `BootSplash` removed itself at nine, and the user was left looking at an
 *  empty window with the app's own dark background behind it. That is the
 *  "thick black layer over the whole screen" report.
 *
 *  Mounting the navigator early is invisible: `app/index.tsx` renders `null`
 *  while the session is still loading, and the launch surface covers everything
 *  until a real destination exists. `destinationReady` below still requires the
 *  real readiness, so the choreography is unchanged. */
const NAVIGATOR_FAIL_OPEN_MS = 2_500;

/** The navigator, behind a memo boundary.
 *
 *  `RootShell` re-renders on every route change (it reads `useSegments()` for
 *  the launch gate and the privileged-route guard). Without this boundary each
 *  of those renders re-created the whole `<Stack>` subtree and re-applied ~28
 *  screen option objects to the native stack — i.e. navigating re-rendered the
 *  navigator that was performing the navigation. The props are stable, so the
 *  subtree is skipped now. */
const AppNavigator = React.memo(function AppNavigator({ contentStyle }: { contentStyle: unknown }) {
  useEffect(() => {
    setUiWorkAppState(AppState.currentState);
    const sub = AppState.addEventListener("change", setUiWorkAppState);
    return () => { sub.remove(); setUiWorkAppState("active"); };
  }, []);
  /* Android's react-native-screens v4 ignores `animationDuration` and uses
     `config_mediumAnimTime` (400ms) for slides; the native fade is 150ms and
     starts painting on frame one. iOS keeps its 220ms native slide. */
  const platformPush = Platform.OS === "android" ? FAST_ANDROID_PUSH_TRANSITION : PUSH_TRANSITION;
  return (
    <Stack
      screenListeners={screenWorkListeners}
      screenLayout={screenWithAssistant}
      screenOptions={{
        headerShown: false,
        /* ANDROID SWIPE-BACK REVEAL (components/SwipeBackScreen.tsx): the JS
           edge pan translates the current screen's content, so what shows
           in the vacated strip must be the PREVIOUS screen — not this
           screen's opaque content background. Android therefore uses a
           transparent content background. Expo Router's stack fork keeps
           covered screens' native views attached (activityState stays 2;
           only their JS tree is frozen via freezeOnBlur), so the previous
           screen's last frame is there to reveal at the cost of a drawn
           frame, not reconciliation. Whisper screens paint their own
           opaque themed background (components/Screen.tsx), and the app's
           ambient canvas sits behind the navigator, so a push never shows
           a hole. iOS keeps the themed content background: its native
           interactive pop moves whole native views and needs no reveal. */
        contentStyle: (Platform.OS === "android" ? { backgroundColor: "transparent" } : contentStyle) as never,
        freezeOnBlur: true,
        ...platformPush,
      }}
    >
      {/* Auth + Protected — no swipe back */}
      <Stack.Screen name="index" options={PROTECTED_TRANSITION} />
      <Stack.Screen name="(auth)" options={PROTECTED_TRANSITION} />
      <Stack.Screen name="(tabs)" options={FADE_TRANSITION} />
      <Stack.Screen name="complete-profile" options={PROTECTED_TRANSITION} />
      <Stack.Screen name="banned" options={PROTECTED_TRANSITION} />

      {/* Modals — slide from bottom */}
      <Stack.Screen name="create-whisper" options={MODAL_TRANSITION} />
      <Stack.Screen name="settings" options={MODAL_TRANSITION} />
      <Stack.Screen name="change-password" options={MODAL_TRANSITION} />
      <Stack.Screen name="coins" options={MODAL_TRANSITION} />
      <Stack.Screen name="whisper" options={MODAL_TRANSITION} />

      {/* Calls — instant fade. Both call routes are gesture-locked: an edge
          swipe must never dismiss the call surface mid-call (the nested
          call/[conversationId] route previously inherited the PUSH gesture
          from screenOptions). */}
      <Stack.Screen name="call" options={FADE_TRANSITION} />
      <Stack.Screen name="call/[conversationId]" options={FADE_TRANSITION} />

      {/* Chat transcript: the PUSH gesture (native edge pop on iOS, the
          SwipeBackScreen edge pan on Android) with the large tree kept
          frozen while covered, so returning to the inbox restores the exact
          scroll position and conversation state. Other screens inherit
          PUSH_TRANSITION from screenOptions. */}
      <Stack.Screen name="conversation" options={{ ...platformPush, freezeOnBlur: true }} />
    </Stack>
  );
});

/**
 * Routes that exist BEFORE an account is finished.
 *
 * Everything else under the signed-in tree is "the app", and the gate below
 * treats it as such — including screens added later, which is the point: a new
 * route cannot be accidentally left ungated by omission.
 */
const PRE_APP_SEGMENTS = new Set(["(auth)", "complete-profile", "setup", "onboarding", "legal", "banned"]);

function RootShell() {
  const styles = useStyles(makeStyles);
  const { userId, loading, user } = useSession();
  /* One shared activity row per app launch - the web records its own. */
  useEffect(() => {
    recordLoginLaunch(userId);
  }, [userId]);
  /* BACKGROUND ROUTE PREFETCH — once the session is known, warm the pushed
     route shells and the reads the screens hydrate from, so taps land on
     content that is already there (lib/prefetch.ts). Cancelled on sign-out. */
  useEffect(() => startAppPrefetch(loading ? null : userId), [userId, loading]);
  const { showToast } = useToast();
  const { ready: themeReady, resolvedTheme } = useTheme();
  const segments = useSegments();
  const routeKey = segments.join("/");
  const launchParams = useGlobalSearchParams<{ conversationId?: string | string[] }>();
  const directChatLaunch = isDirectChatRoute(segments, launchParams.conversationId);
  const splashPhase = useSplashPhase();
  const rootBackground = resolvedTheme === "light" ? styles.rootLight : styles.root;
  /* WHO MAY SEE CRASH DETAIL. Read once per session change, from the email the
     session already holds: the two operator accounts get the frames and the
     report button on the crash card, everybody else gets the sentence. */
  const email = user?.email ?? null;
  useEffect(() => {
    setDeveloperMode(isDeveloperEmail(email));
  }, [email]);

  const [welcomeArtworkReady, setWelcomeArtworkReady] = useState(false);
  const markWelcomeArtworkReady = useCallback(() => setWelcomeArtworkReady(true), []);
  const welcomeArtwork = useMemo(() => ({
    reportReady: markWelcomeArtworkReady,
    // Keep the reference frame still behind (and during the fade of) the
    // splash; begin the slow turn only after the overlay has gone.
    visible: splashPhase === "done",
  }), [markWelcomeArtworkReady, splashPhase]);
  const sessionReady = !loading;
  const shellReady = sessionReady && themeReady;
  const destinationReady = splashDestinationReady(segments, Boolean(userId), shellReady, welcomeArtworkReady);
  const progressLimit = splashProgressLimit(sessionReady, themeReady, destinationReady);

  /* The shell may not be held hostage by a read that never settles — see
     NAVIGATOR_FAIL_OPEN_MS. */
  const [gateExpired, setGateExpired] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setGateExpired(true), NAVIGATOR_FAIL_OPEN_MS);
    return () => clearTimeout(timer);
  }, []);
  const showShell = shellReady || gateExpired;
  const navigatorStyle = useMemo(() => [rootBackground, styles.content], [rootBackground, styles.content]);

  /* The gate is opened once per JS process — `lib/startup.ts` owns the clock so
     a remount above this component cannot replay the launch animation. */
  useEffect(() => {
    markLaunch();
    const stopNetworkMonitor = startNetworkMonitor();
    const stopSupabaseAutoRefresh = startSupabaseAutoRefresh();
    /* The global intent queue: taps recorded offline are sent on reconnect and
       foreground, from here, whichever screen the user is on. */
    void loadIntents();
    /* The Haptics switch is a device preference; hydrate it before a screen can
       render the switch in its default (on) state. */
    void loadHapticsPreference();
    /* Same reason as haptics: the Animated Emojis switch is read by every emoji
       row in a chat, and a screen that mounts before this settles would show a
       still glyph to someone whose preference says animate (or start a burst
       for someone whose says otherwise). One hydration, before any route. */
    void loadAnimatedEmojiPreference();
    const stopIntentQueue = startIntentQueue();
    return () => {
      stopNetworkMonitor();
      stopSupabaseAutoRefresh();
      stopIntentQueue();
    };
  }, []);

  /* THE OUTBOX LIVES AT THE ROOT.
     A message typed on the train is delivered without the user reopening the
     thread — so the root registers a sender, and `startOutbox` runs it the
     moment the network layer reports the connection is back. An open
     conversation pushes a richer sender on top of this one (it can reconcile
     its own bubble immediately); see `lib/outbox.ts`. */
  useEffect(() => {
    void loadOutbox();
    /* The native notification path reads the policy from disk while the app is
       closed; re-write it from storage once per launch so the file is never
       older than the setting the user last chose. */
    void syncNativeNotificationPolicy();
    const unregister = registerOutboxSender(async (entry) => {
      const result = await sendQueuedEntry(entry);
      return result.ok ? { ok: true as const, messageId: result.message.id } : { ok: false as const, error: result.error, retryable: result.retryable };
    });
    const stop = startOutbox();
    /* The other deferred job: this app's own scratch files in the cache
       directory, swept once per launch, seconds after the first frame. See
       `lib/cacheHygiene.ts` for what may and may not be touched. */
    const stopSweep = startCacheSweep();
    return () => {
      unregister();
      stop();
      stopSweep();
    };
  }, []);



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

  /* ---------------------------------------------------------------------
     THE APP IS NOT REACHABLE UNTIL SIGNUP IS FINISHED — 2026-10-20.
     ---------------------------------------------------------------------

     The fork on `/index` used to be the only place this was enforced, and a
     single redirect at a single route is not a gate: it can be skipped by a
     deep link, by back navigation, by a cold start that resumes on another
     route, or — the reported case — by the one frame before `/index` had an
     answer. This puts the rule where the routes are: nothing inside the signed-
     in app renders for an unfinished account on a *pushed* surface, while the
     home tabs always launch and carry a dismissible nudge card instead.

     ORDER OF EVIDENCE, deliberately the same as `/index`:
       1. the local answer, which is written by BOTH completion paths and by
          this screen's own verification, so it exists offline too;
       2. the server, only when there is no local answer;
       3. `null` (unreachable), a bare server answer, and the home tabs are
          all non-ejects: the nudge card on Home carries the ask, and an
          account mid-scroll on a train stays where it is.

     Exempt: the auth flow, the setup screen itself, legal pages and the ban
     screen. `complete-profile` must stay reachable or the redirect cannot
     resolve, and an account that is banned is not a signup problem. */
  const firstSegment = String(segments[0] ?? "");
  const insideApp = Boolean(userId) && firstSegment !== "" && !PRE_APP_SEGMENTS.has(firstSegment);

  /* The web PasswordChangeGate: a temporary password traps the account on
     /change-password until it is replaced. A failed read is not a trap. */
  useEffect(() => {
    if (!userId) return;
    const exempt = /(^|\/)(change-password|contact-support|legal|support|terms|privacy|banned)(\/|$)/.test(routeKey) || routeKey.startsWith("(auth)");
    if (exempt) return;
    let alive = true;
    void mustChangePassword(userId).then((flagged) => {
      if (alive && flagged) router.replace("/change-password");
    });
    return () => {
      alive = false;
    };
  }, [routeKey, userId]);

  useEffect(() => {
    if (!userId || !insideApp) return;
    let alive = true;
    void (async () => {
      /* The home tabs always launch (owner decision 2026-10-24): they carry
         the dismissible nudge card instead of an eject. Only pushed app
         surfaces keep the containment, and only on the device-local answer —
         written by the completion paths themselves — because a server round
         trip at launch is exactly the race that used to eject good accounts. */
      if (firstSegment === "(tabs)") return;
      const local = await cachedProfileComplete(userId);
      if (!alive) return;
      if (local === false) router.replace("/complete-profile");
    })();
    return () => {
      alive = false;
    };
    /* `routeKey` is in the deps so entering the app by any other door re-checks;
       the cached answer makes that free. */
  }, [insideApp, routeKey, userId]);

  // Premium hardware back handling — fixes exit bug for every user
  useHardwareBackHandler();

  useEffect(() => {
    if (!userId) {
      resetBadges();
      /* The account store and the creator cache belong to a session. Clearing
         them here is what stops the next account on this phone from painting
         the previous one's handle, badge or balance for a frame. */
      resetAccount();
      resetCreatorCache();
      return;
    }
    /* Badge sync is not first-frame work: three counted queries plus a
       realtime channel, for numbers that paint on the tab bar after the
       launch surface lifts. Starting it at the first idle slot (bounded
       at 1s) keeps it off the launch path; the initial refresh inside
       watchBadges counts anything that arrived during the deferral, so
       no badge can be missed by waiting. Sign-out above stays immediate:
       clearing the previous account's counts must never wait. */
    let stop: (() => void) | null = null;
    const idle = scheduleIdleTask(() => {
      stop = watchBadges(userId);
    });
    return () => {
      idle.cancel();
      stop?.();
    };
  }, [userId]);

  const pendingNavigation = useRef<(() => void) | null>(null);
  const rootNav = useRootNavigationState();

  useEffect(() => {
    if (!userId) return;
    return handleNotificationResponse((hint, action, messageAction, userText, friendAction) => {
      /* Every button on a message or friend notification is resolved by the
         action router: it validates the ids, proves ownership under this
         session, and reports exactly what happened. The screen only shows it. */
      if (messageAction) {
        void routeNotificationAction({
          kind: "message",
          action: messageAction,
          conversationId: hint.conversationId,
          messageId: hint.messageId,
          notificationId: hint.notificationId,
          text: userText,
          userId,
        }).then((outcome) => {
          showToast(outcome.message, { variant: outcome.status === "failed" ? "error" : "subtle" });
          /* A reply that did not go out is not thrown away: the thread opens so
             the user can write it again where the conversation is. */
          if (outcome.status === "failed" && messageAction === "reply" && hint.conversationId) {
            router.push({ pathname: "/conversation", params: { conversationId: hint.conversationId } });
          }
        });
        return;
      }
      if (friendAction) {
        void routeNotificationAction({
          kind: "friend",
          action: friendAction,
          notificationId: hint.notificationId,
          userId,
        }).then((outcome) => {
          showToast(outcome.message, { variant: outcome.status === "failed" ? "error" : "subtle" });
        });
        return;
      }
      if (hint.missedCallAction === "call_back") {
        /* Resolved by the action router like every other button: it proves the
           conversation is this user's own, waits for the call engine to know who
           is signed in (a cold-start tap can beat it), and reports honestly when
           the call cannot be placed. The engine owns the call surface. */
        void routeNotificationAction({
          kind: "missed_call",
          action: "call_back",
          conversationId: hint.conversationId,
          notificationId: hint.notificationId,
          userId,
        }).then((outcome) => {
          showToast(outcome.message, { variant: outcome.status === "failed" ? "error" : "subtle" });
        });
        return;
      }
      if (hint.type === "call" && hint.conversationId) {
        const ring = {
          conversationId: hint.conversationId,
          callerId: hint.callerId ?? "",
          callId: hint.callId ?? null,
          callerName: hint.callerName ?? null,
          callerAvatar: hint.callerAvatar ?? null,
        };
        if (ring.callerId) {
          /* The shade's Answer button answers; Decline refuses. `null` is an
             ordinary banner tap, which only opens the ring. Only stash when no
             signed-in provider is listening; a live tap must not be replayed
             after a later remount. */
          if (!emitIncomingCallRing(ring, action)) void stashPendingRing(ring, action, userId);
        }
        /* CallSessionProvider owns the single full-screen call shell. The
           ring is emitted/stashed above; pushing a second /call route here
           would mount two overlapping call surfaces for one notification. */
        return;
      }
      const navigate = () => {
        if (hint.type === "verification") { router.push("/verification"); return; }
        /* Ids from a payload are validated before they become a route parameter.
           A malformed id opens nothing rather than a screen for the wrong thing. */
        if (hint.conversationId) {
          if (isRouteId(hint.conversationId)) {
            router.push({ pathname: "/conversation", params: { conversationId: hint.conversationId } });
          }
          return;
        }
        if (hint.postId) {
          if (isRouteId(hint.postId)) {
            router.push({ pathname: "/whisper-detail", params: { postId: hint.postId } });
          }
          return;
        }

        const route = hint.route ?? "";
        if (route === "/friends" || route.startsWith("/friends?")) {
          router.push("/friends");
          return;
        }
        if (route === "/coins" || route.startsWith("/coins?")) {
          router.push("/coins");
          return;
        }
        if (route === "/discover" || route.startsWith("/discover?")) {
          router.push("/discover");
          return;
        }
        if (route === "/public-feed" || route.startsWith("/public-feed?")) {
          router.push("/public-feed");
          return;
        }
        if (route === "/profile" || route.startsWith("/profile?")) {
          openTab("profile");
          return;
        }
        if (route === "/notifications" || route.startsWith("/notifications?")) {
          openTab("notifications");
        }
      };
      /* NAVIGATE ON THE FIRST READY FRAME, NOT 260 ms LATER.
         A push tap that lands while the navigator is still mounting cannot
         push yet, and that was handled with a fixed 260 ms sleep. The sleep was
         both too short (a cold start can take longer, and the push was lost) and
         too long (a warm tap sat still for a quarter of a second under a user's
         finger). `rootNav` is the navigator's own state: it is `undefined` until
         the container is mounted, and concrete after. So the intent is stored
         and released by the effect below — immediately when we are already
         ready, on the first ready render otherwise. */
      if (rootNav) { navigate(); return; }
      pendingNavigation.current = navigate;
    });
  }, [userId, showToast, rootNav]);

  /* The release half of the gate above. Runs on every render where the
     navigator is ready, and is a no-op when nothing is queued. */
  useEffect(() => {
    if (!rootNav) return;
    const pending = pendingNavigation.current;
    if (!pending) return;
    pendingNavigation.current = null;
    pending();
  }, [rootNav]);

  const completeSplash = useCallback(() => {
    beginHide();
    // Let the destination paint beneath the fading launch layer before removing it.
    setTimeout(finish, 260);
  }, []);

  return (
    <WelcomeArtworkReady.Provider value={welcomeArtwork}>
      <View style={styles.root}>
        {showShell && <AppNavigator contentStyle={navigatorStyle} />}

        {/* THE LAUNCH SURFACE.
          One overlay for the whole launch: it covers the first real destination
          while the session, theme and route resolve, then fades itself away.
          The module-level phase keeps it from replaying on navigation or remount.

          IT IS AN OVERLAY, NOT A SIBLING. `LaunchOverlay` occupies an
          absolutely-filled layer above the navigator (including the tab bar) and
          owns the fade-out. Normal launches retain the branded choreography;
          direct DM links/bubbles reveal the ready chat without its five-second
          floor. Both paths retain the nine-second startup ceiling. */}
        {splashPhase !== "done" && (
          <LaunchOverlay
            hiding={splashPhase === "hiding"}
            readyToReveal={destinationReady}
            directChat={directChatLaunch}
            progressLimit={progressLimit}
            onComplete={completeSplash}
          />
        )}
      </View>
    </WelcomeArtworkReady.Provider>
  );
}

/**
 * The launch surface's layer.
 *
 * `pointerEvents` is "auto" while the splash is up — an impatient tap during
 * launch must land on the splash, not on whatever route happens to be mounting
 * underneath it — and "none" while it fades, so a tap in that last 240ms reaches
 * the app the user is about to see.
 */
function LaunchOverlay({ hiding, readyToReveal, directChat, progressLimit, onComplete }: { hiding: boolean; readyToReveal: boolean; directChat: boolean; progressLimit: number; onComplete: () => void }) {
  const fade = useSharedValue(1);
  useEffect(() => {
    if (!hiding) return;
    fade.value = withTiming(0, { duration: 240, easing: Easing.out(Easing.cubic) });
  
return () => { cancelAnimation(fade); };
}, [fade, hiding]);
  const style = useAnimatedStyle(() => ({ opacity: fade.value }));

  return (
    <Animated.View
      style={[bootOverlayStyles.full, style]}
      pointerEvents={hiding ? "none" : "auto"}
      accessibilityViewIsModal
    >
      {directChat ? <ChatLaunchSurface ready={readyToReveal} onComplete={onComplete} /> :
        <BootSplash onComplete={onComplete} readyToReveal={readyToReveal} progressLimit={progressLimit} />}
    </Animated.View>
  );
}

/* A stacking surface, not a control shadow: `useStyles` scrubs elevation from
   screen styles by design, and Android needs the elevation above native-stack
   fragments while the launch art covers their first paint. */
const bootOverlayStyles = StyleSheet.create({
  full: {
    ...StyleSheet.absoluteFill,
    zIndex: 1000,
    elevation: 1000, // mirrors zIndex
    backgroundColor: SPLASH_BACKGROUND,
  },
});

const makeStyles = () =>
  StyleSheet.create({
    root: { flex: 1, backgroundColor: COLORS.background },
    rootLight: { flex: 1, backgroundColor: COLORS.background },
    content: { backgroundColor: COLORS.background },
  });

function ErrorFallback({
  message,
  detail,
  onRetry,
  report,
}: {
  message: string;
  /** The JS stack, revealed on a long-press — never painted unprompted. */
  detail?: string;
  onRetry: () => void;
  /**
   * The plain-text crash report the user can hand back to us, as
   * `lib/crashGuard`'s `formatIncident` writes it. The boundary (a render
   * error) leaves this unset — its report is the stack above; the flight
   * recorder sets it so the report can leave the phone without an `adb` cable.
   */
  report?: string;
}) {
  const styles = useStyles(makeErrorStyles);
  const [showDetail, setShowDetail] = React.useState(false);
  const [copied, setCopied] = React.useState(false);
  /* Frames and the crash report are for the two operator accounts. A person
     whose app just fell over gets the sentence, the retry button, and nothing
     to scroll: `undefined is not a function` over a list of file names reads as
     a broken app rather than a recoverable one, and it names routes and modules
     nobody outside this repo should be reading. */
  const developer = developerModeEnabled();
  const frames = developer
    ? (detail ?? "").split("\n").map((line) => line.trim()).filter(Boolean).slice(0, 10)
    : [];
  return (
    <View style={styles.container}>
      <View style={styles.iconWrap}>
        <Ionicons name="warning-outline" size={28} color={COLORS.danger} />
      </View>
      <Text style={styles.title}>Whisper hit a bump</Text>
      <Pressable
        onLongPress={developer ? () => setShowDetail((open) => !open) : undefined}
        delayLongPress={450}
        disabled={!developer}
        accessibilityRole={developer ? "button" : undefined}
        accessibilityLabel={developer ? "Show crash details" : undefined}
        accessibilityHint={developer ? "Long press to reveal where the app stopped" : undefined}
      >
        <Text style={styles.message}>{message}</Text>
      </Pressable>
      {developer && showDetail && frames.length > 0 ? (
        <Text style={styles.detail} selectable>
          {frames.join("\n")}
        </Text>
      ) : null}
      {developer && report ? (
        <Pressable
          onPress={() => {
            setCopied(true);
            void Clipboard.setStringAsync(report).catch(() => setCopied(false));
          }}
          style={styles.copy}
          accessibilityRole="button"
          accessibilityLabel="Copy crash details"
        >
          <Text style={styles.copyText}>{copied ? "Details copied" : "Copy details"}</Text>
        </Pressable>
      ) : null}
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
  detail: {
    fontFamily: Platform.select({ android: "monospace", ios: "Menlo", default: "monospace" }),
    fontSize: 11,
    lineHeight: 16,
    color: COLORS.muted,
    textAlign: "left",
    alignSelf: "stretch",
    paddingHorizontal: 4,
  },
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
  copy: {
    marginTop: 10,
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: GLASS.borderStrong,
  },
  copyText: { color: COLORS.textSoft, fontSize: 13, fontWeight: "700" },
  retry: {
    marginTop: 12,
    backgroundColor: COLORS.text,
    paddingHorizontal: 22,
    paddingVertical: 12,
    borderRadius: 999,
  },
  retryText: { color: COLORS.background, fontWeight: "800", fontSize: 14 },
});

