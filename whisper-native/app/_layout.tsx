import { sendQueuedEntry } from "@/lib/localFirst/sender";
import { LocalFirstRuntime } from "@/components/LocalFirstRuntime";
import { LanguagePreferenceSync } from "@/components/LanguagePreferenceSync";
import { SpringScreen } from "@/components/SpringScreen";
import { SwipeBackScreen } from "@/components/SwipeBackScreen";
import { SwipeDownDismiss } from "@/components/SwipeDownDismiss";
import { isBackCoalescing, noteProgrammaticBack } from "@/lib/swipeBack";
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
import { parseWhispersSegment, segmentForLegacyRoute, segmentForNotificationKind } from "../../shared/whispersSegments";
import {
  PUSH_TRANSITION,
  FAST_ANDROID_PUSH_TRANSITION,
  MODAL_TRANSITION,
  FADE_TRANSITION,
  PROTECTED_TRANSITION,
} from "@/lib/transitions";
import { ThemeProvider } from "@/lib/ThemeProvider";
import { Stack, router, usePathname, useRootNavigationState, useSegments } from "expo-router";
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { AppState, BackHandler, Platform, StyleSheet, Text, View } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaProvider } from "react-native-safe-area-context";
import * as SplashScreen from "expo-splash-screen";

import { resetBadges, watchBadges } from "@/lib/badges";
import { scheduleIdleTask } from "@/lib/idleTask";
import { resetAccount } from "@/lib/account";
import { handleNotificationResponse } from "@/lib/push";
import { emitIncomingCallRing, stashPendingRing } from "@/lib/calls/pendingRing";
import { LazySignedInOverlays, LazyUpdateReadyPrompt } from "@/components/LazyRootOverlays";
import { SessionProvider, useSession, useSessionIdentity } from "@/lib/session";
import { cachedProfileComplete } from "@/lib/profile";
import { ToastProvider, useToast } from "@/lib/toast";
import { COLORS, GLASS, useStyles } from "@/lib/theme";
import { GlobalWhispersAiProvider, GlobalWhispersAiScreen } from "@/components/GlobalWhispersAi";
import { KeyboardShift } from "@/components/KeyboardShift";
import { Background } from "@/components/Background";
import { BlurTargetView, noteGlassPathname } from "@/lib/safeBlur";
import { markFirstFramePainted } from "@/lib/firstFrame";
import { startNetworkMonitor } from "@/lib/net";
import { loadHapticsPreference } from "@/lib/haptics";
import { loadAnimatedEmojiPreference } from "@/lib/animatedEmojiPreference";
import { loadIntents, registerLazyIntentKind, startIntentQueue } from "@/lib/intentQueue";
import { startCacheSweep } from "@/lib/cacheSweep";
import { loadOutbox, registerOutboxSender, startOutbox } from "@/lib/outbox";
import { routeNotificationAction } from "@/lib/notificationActionRouter";
import { isRouteId } from "@/lib/notificationActionCore";
import { syncNativeNotificationPolicy } from "@/lib/notificationPolicy";
import { OverlayLayer } from "@/components/OverlayHost";
import { SharedMorphHost } from "@/components/SharedMorph";
import RouteErrorBoundary from "@/components/RouteErrorBoundary";
import { StagedObserveRoot } from "@/components/StagedObserveRoot";
import { reportObserveError } from "@/lib/observeBridge";
import { closeFeedDrawer, useFeedDrawer } from "@/lib/feedDrawerStore";
import { startSupabaseAutoRefresh } from "@/lib/supabase";
import { mustChangePassword } from "@/lib/passwordFlag";
import { dismissIncident, formatIncident, noteRoute, useIncident, type Incident } from "@/lib/crashGuard";
import {
  developerModeEnabled,
  isDeveloperEmail,
  safeErrorMessage,
  setDeveloperMode,
} from "@/lib/errors";
import { bootReportPromise, installGlobalErrorHandlers } from "@/lib/globalErrorHandler";
/* Retry error-guard install if ErrorUtils was not ready at entry. */
installGlobalErrorHandlers();
import { AppLockOverlay } from "@/components/AppLockOverlay";
import { syncAppLockAppState, syncAppLockSession } from "@/lib/appLock";

// Keep the OS splash up until the first real destination has painted —
// this is what stops a white or black flash in between. There is no JS
// launch splash any more: RootShell hides the OS frame on the destination's
// first painted frame (with a fail-safe so it can never trap the app), and
// the error boundary below hides it if the first render itself dies.
try {
  void SplashScreen.preventAutoHideAsync().catch(() => {});
} catch {}

/** expo-clipboard is only ever used to hand a crash report to support, so it
 *  is required lazily in that path instead of riding the launch bundle graph. */
function copyCrashReport(text: string): Promise<void> {
  try {
    const Clipboard = require("expo-clipboard") as typeof import("expo-clipboard");
    return Clipboard.setStringAsync(text).then(() => undefined);
  } catch {
    return Promise.resolve();
  }
}

/* `index.js` installs the guard and starts the flight recorder before
   expo-router/entry evaluates route modules. Reuse its one launch report. */
const bootReport = bootReportPromise;

/* The feed-like executor registers itself when its module loads; loading
   it statically here evaluated the whole feed graph on every launch,
   signed out included. The queue loads it on first record/flush. */
registerLazyIntentKind("feed.like", () => { require("@/lib/feedIntents"); });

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
  /* Publish once for every BlurView's card-glass gate (phase 4). */
  useEffect(() => { noteGlassPathname(pathname); }, [pathname]);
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
      void copyCrashReport(formatIncident(previous)).catch(() => {});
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
    zIndex: 2000, // above every screen and prompt — a crash card outranks them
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

    // No history: tab roots are ROOT (double-press exit below). Inferring
    // depth from segments popped the tab root to index, which redirects
    // back — and under a modal a leaked back navigated instead of being
    // consumed. Only canGoBack() above may pop.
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
  /* CallKeep registration moved behind sign-in (phase 4): only a
     signed-in account can ring, and a logged-out cold start must not
     evaluate the call graph. LazySignedInOverlays registers it the
     moment a user id is known; pendingRing covers a ring that beats
     the mount. */

  const styles = useStyles(makeStyles);
  const appBlurTarget = useRef<View | null>(null);
  /* The LIVE app content as one blur target (task 34): the feed drawer's
     frost samples the real screens behind it — the ambient target above is
     the static themed canvas, and a drawer frosting that is a flat wash,
     the same lesson the chat menu paid for. The drawer overlay mounts
     OUTSIDE this wrap: a target containing the panel would feed the frost a
     blurred copy of itself. */
  const appContentTarget = useRef<View | null>(null);

  /* Google Sign-In configuration is not first-frame work: the picker is
     behind the welcome page's Start tap, and the sign-in path configures on
     demand too. Idle-defer it off the launch path. */
  useEffect(() => {
    const idle = scheduleIdleTask(() => (require("@/lib/googleAuth") as typeof import("@/lib/googleAuth")).configureGoogleSignIn());
    return () => idle.cancel();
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
                          <AppBackToastRegistrar />
                          <CrashWatch />
                          <LazySignedInOverlays />
                          </BlurTargetView>
                          <PopupBackdropHost />
                          {/* One drawer, one mount point (task 34): inside the
                              session/toast providers it reads, and outside the
                              content target so its frost never samples itself.
                              OverlayLayer's z-order keeps it above every screen
                              and the dock. */}
                          <FeedDrawerOverlay />
                          {/* Shared-element morph clone (Phase B): above the
                              drawer so a drawer row's container transform
                              paints over the closing panel; pointerEvents
                              none, expires on its own clock, and navigation
                              never waits on it (components/SharedMorph.tsx). */}
                          <SharedMorphHost />
                          {/* Mounted LAST so it can be seen over every screen:
                              a downloaded-and-waiting OTA bundle says so
                              instead of silently arriving on some later cold
                              start (see components/UpdateReadyPrompt.tsx). */}
                          <LazyUpdateReadyPrompt />
                          {/* App lock cover, mounted last so it owns the
                              display over every content surface while
                              locked/backgrounded. Renders null — zero
                              cost — when the lock is off or signed out.
                              Call routes are exempt inside the overlay. */}
                          <AppLockOverlay />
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
  /* Lazy graph (phase 4): the drawer subtree loads on idle after first
     paint — still always-mounted before any realistic tap — or
     synchronously on a first open that beats the idle slot. */
  const [FeedDrawer, setFeedDrawer] = React.useState<React.ComponentType<any> | null>(null);
  useEffect(() => {
    if (FeedDrawer) return;
    if (openCount > 0) {
      setFeedDrawer(() => require("@/components/feed/FeedDrawer").FeedDrawer);
      return;
    }
    const idle = scheduleIdleTask(() => {
      setFeedDrawer(() => require("@/components/feed/FeedDrawer").FeedDrawer);
    });
    return () => idle.cancel();
  }, [FeedDrawer, openCount]);
  if (!FeedDrawer) return null;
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
        <GlobalWhispersAiScreen>{route?.name === "(tabs)" ? (() => { const { TabSwipeNavigator } = require("@/components/TabSwipeNavigator") as typeof import("@/components/TabSwipeNavigator"); return <TabSwipeNavigator>{children}</TabSwipeNavigator>; })() : pushed}</GlobalWhispersAiScreen>
      </RouteTransitionWork>
    </RouteErrorBoundary>
  );
}

/** The navigator, behind a memo boundary.
 *
 *  `RootShell` re-renders on every route change (it reads `useSegments()` for
 *  the first-frame signal and the privileged-route guard). Without this boundary each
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

/**
 * Routes a signed-out device may stand on. Everything else is the signed-in
 * app, and the gate in RootShell replaces it with the welcome page the moment
 * there is no session — however the session ended (Settings sign-out, a
 * server-revoked token, a deep link into a conversation while logged out).
 * Without this, ending a session only nulled state: the tab shell stayed
 * mounted and reachable by Back, a signed-out shell with cached rows.
 */
const SIGNED_OUT_SEGMENTS = new Set(["", "index", "(auth)", "legal", "terms", "privacy", "community-guidelines"]);

function RootShell() {
  const styles = useStyles(makeStyles);
  const { userId, loading, user } = useSessionIdentity();
  /* APP LOCK FEEDS. Identity decides whether the device lock applies
     (signed-out / other-account sessions are never gated, and a stale
     setting is cleared); AppState arms it on background return per the
     chosen timeout. Both are cheap store writes; with the lock off the
     overlay renders null and instant-open is untouched. */
  useEffect(() => {
    syncAppLockSession(userId, loading);
  }, [userId, loading]);
  useEffect(() => {
    syncAppLockAppState(AppState.currentState);
    const sub = AppState.addEventListener("change", (state) => syncAppLockAppState(state));
    return () => sub.remove();
  }, []);
  /* One shared activity row per app launch - the web records its own. It is
     a network insert nobody's first frame waits on, so it rides the first
     idle slot; recordLoginLaunch itself is once-per-process. */
  useEffect(() => {
    if (!userId) return;
    const idle = scheduleIdleTask(() => (require("@/lib/loginActivity") as typeof import("@/lib/loginActivity")).recordLoginLaunch(userId));
    return () => idle.cancel();
  }, [userId]);
  /* BACKGROUND ROUTE PREFETCH — once the session is known, warm the pushed
     route shells and the reads the screens hydrate from, so taps land on
     content that is already there (lib/prefetch.ts). Cancelled on sign-out. */
  useEffect(() => {
    if (loading || !userId) return;
    try { return (require("@/lib/prefetch") as typeof import("@/lib/prefetch")).startAppPrefetch(userId); } catch { return undefined; }
  }, [userId, loading]);
  const { showToast } = useToast();
  const segments = useSegments();
  const segmentsRefForPaint = useRef(segments);
  segmentsRefForPaint.current = segments;
  const routeKey = segments.join("/");
  const rootBackground = styles.root;
  /* WHO MAY SEE CRASH DETAIL. Read once per session change, from the email the
     session already holds: the two operator accounts get the frames and the
     report button on the crash card, everybody else gets the sentence. */
  const email = user?.email ?? null;
  useEffect(() => {
    setDeveloperMode(isDeveloperEmail(email));
  }, [email]);

  /* INSTANT OPEN. The navigator mounts immediately — no shellReady gate, no
     timed splash. The themed canvas behind it (Background + root style) is
     what shows for the handful of frames while the local session read
     resolves and `app/index.tsx` redirects to the feed or the welcome page.
     The OS splash hides on the destination's first painted frame: a real
     destination segment (not the index redirect, not a privileged stub) with
     the session settled, then two animation frames so the commit has
     actually painted before the OS frame lifts. Direct-DM deep links take
     exactly this path too — the conversation is the destination, and its own
     skeleton owns any transcript wait. */
  const firstSegmentForPaint = String(segments[0] ?? "");
  const destinationPainted =
    !loading &&
    firstSegmentForPaint !== "" &&
    firstSegmentForPaint !== "index" &&
    firstSegmentForPaint !== "app" &&
    firstSegmentForPaint !== "admin" &&
    firstSegmentForPaint !== "dashboard" &&
    firstSegmentForPaint !== "moderation" &&
    !(userId && firstSegmentForPaint === "(auth)");
  useEffect(() => {
    if (!destinationPainted) return;
    let inner = 0;
    const outer = requestAnimationFrame(() => {
      inner = requestAnimationFrame(() => {
        markFirstFramePainted();
        void SplashScreen.hideAsync().catch(() => {});
      });
    });
    return () => {
      cancelAnimationFrame(outer);
      if (inner) cancelAnimationFrame(inner);
    };
  }, [destinationPainted]);
  /* Fail-safe: a session read or route that never settles must not trap the
     app behind the OS frame. Hiding reveals the themed canvas (and whatever
     route exists by then); it deliberately does NOT mark the first frame
     painted, so consent still waits for a real destination. */
  useEffect(() => {
    const timer = setTimeout(() => {
      void SplashScreen.hideAsync().catch(() => {});
    }, 1_200);
    /* Bounded consent fallback: if session/route never settles, Terms must
       not be stranded forever behind firstFramePainted. After 4s on any
       non-index segment, mark painted (canvas is visible by then). */
    const consentTimer = setTimeout(() => {
      const seg = String(segmentsRefForPaint.current[0] ?? "");
      if (seg && seg !== "index") markFirstFramePainted();
    }, 4_000);
    return () => { clearTimeout(timer); clearTimeout(consentTimer); };
  }, []);
  const navigatorStyle = useMemo(() => [rootBackground, styles.content], [rootBackground, styles.content]);

  useEffect(() => {
    const stopNetworkMonitor = startNetworkMonitor();
    const stopSupabaseAutoRefresh = startSupabaseAutoRefresh();
    const stopIntentQueue = startIntentQueue();
    /* Preference/intent hydration is not first-frame work. The intent queue's
       listeners above are live immediately (reconnect/foreground still flush
       it); loading the persisted intents and the haptics/animated-emoji
       switches rides the first idle slot (bounded at 1s) instead of competing
       with the first paint. Both switches default-on until hydrated, which
       is the state a first frame would have shown anyway. */
    const idle = scheduleIdleTask(() => {
      void loadIntents();
      void loadHapticsPreference();
      void loadAnimatedEmojiPreference();
    });
    return () => {
      idle.cancel();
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
    /* The sender registers immediately — a message composed in the first
       second must have somewhere to go — but loading/flushing the persisted
       queue and re-writing the native notification policy ride the first
       idle slot instead of the first frame. startOutbox's own kick is part
       of that deferred start; reconnect/foreground listeners attach then
       too, still within the idle bound (1s). */
    const unregister = registerOutboxSender(async (entry) => {
      const result = await sendQueuedEntry(entry);
      return result.ok ? { ok: true as const, messageId: result.message.id } : { ok: false as const, error: result.error, retryable: result.retryable };
    });
    let stop: (() => void) | null = null;
    const idle = scheduleIdleTask(() => {
      void loadOutbox();
      /* The native notification path reads the policy from disk while the app
         is closed; re-write it from storage once per launch so the file is
         never older than the setting the user last chose. */
      void syncNativeNotificationPolicy();
      stop = startOutbox();
    });
    /* The other deferred job: this app's own scratch files in the cache
       directory, swept once per launch, seconds after the first frame. See
       `lib/cacheHygiene.ts` for what may and may not be touched. */
    const stopSweep = startCacheSweep();
    return () => {
      idle.cancel();
      unregister();
      stop?.();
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

  /* THE SIGNED-OUT GATE. No session, no shell: any signed-in surface found
     standing without a user is replaced — stack dismissed first, so Back
     cannot re-enter the tabs — with the welcome page, in the same commit
     that observes the missing session. `loading` exempts the cold-start
     session read (the index fork owns that frame), and the signed-out
     routes above are where a logged-out device legitimately stands. */
  useEffect(() => {
    if (loading || userId) return;
    if (SIGNED_OUT_SEGMENTS.has(firstSegment)) return;
    try {
      if (router.canDismiss()) router.dismissAll();
    } catch { /* replace below still lands on the welcome page */ }
    router.replace("/(auth)/onboarding" as never);
  }, [loading, userId, firstSegment]);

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
      /* The account store belongs to a session. Clearing it here is what
         stops the next account on this phone from painting the previous
         one's handle, badge or balance for a frame. */
      resetAccount();
      return;
    }
    /* Badge sync is not first-frame work: three counted queries plus a
       realtime channel, for numbers that paint on the tab bar after the
       first frame. Starting it at the first idle slot (bounded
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
          openTab("discover");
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
        /* DM routes (incl. legacy ?tab=inbox) land on the inbox page;
           whisper -> Whispers segment, alert -> Alerts segment. */
        const routePath = route.split("?")[0];
        const routeTab = new URLSearchParams(route.split("?")[1] ?? "").get("tab");
        if (
          routePath === "/inbox" || routePath === "/dms" ||
          routePath === "/chat" || routePath === "/chats" || routeTab === "inbox"
        ) {
          router.push("/inbox");
          return;
        }
        const routeSegment = parseWhispersSegment(routeTab) ?? segmentForLegacyRoute(route);
        if (routeSegment) {
          openTab("notifications", { params: { tab: routeSegment } });
          return;
        }
        if (hint.type) {
          const segment = segmentForNotificationKind(hint.type);
          if (segment === null) router.push("/inbox");
          else openTab("notifications", { params: { tab: segment } });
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

  return (
    <View style={styles.root}>
      <AppNavigator contentStyle={navigatorStyle} />
    </View>
  );
}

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
            void copyCrashReport(report).catch(() => setCopied(false));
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

