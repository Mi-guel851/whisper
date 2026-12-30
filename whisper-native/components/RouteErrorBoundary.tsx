import { router } from "expo-router";
import * as Clipboard from "expo-clipboard";
import Constants from "expo-constants";
import { LinearGradient } from "expo-linear-gradient";
import React from "react";
import { Platform, StyleSheet, Text, View } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";

import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { NotificationGhost } from "@/components/NotificationGhost";
import {
  AUTO_RETRY_STABLE_MS,
  breadcrumbSnapshot,
  decideAutoRetry,
  formatBreadcrumbs,
  noteBreadcrumb,
} from "@/lib/crashGuardCore";
import { developerModeEnabled, safeErrorMessage } from "@/lib/errors";
import { reportObserveError } from "@/lib/observeBridge";
import { formatScreenCrashReport } from "@/lib/screenCrashReport";
import { COLORS, GLASS, GRADIENT_COLORS, GRADIENT_END, GRADIENT_START, RADIUS, popupShadow, subscribePalette } from "@/lib/theme";

/**
 * A PER-SCREEN RECOVERY BOUNDARY.
 *
 * The root boundary in `app/_layout.tsx` catches a crash, but it replaces the
 * whole app — and on Android a render throw inside a lazily-mounted tab or a
 * pushed screen can present as an empty frame until React unwinds to that root.
 * "Some screens remain completely blank" is the symptom of a screen throwing
 * where nobody is listening.
 *
 * Wrapping each navigator scene means:
 *
 *   - the crash is contained to the screen that caused it;
 *   - the dock, the session, the call provider and the rest of the app keep
 *     running, so the user can go somewhere else;
 *   - the screen offers a real recovery ("Try again" remounts the children,
 *     "Go home" lands on the feed) instead of an unresponsive blank area.
 *
 * The message is user-facing; the full stack stays in the device log. An
 * optional, privacy-filtered report can be copied by the user to help diagnose
 * a recurring screen crash; it is never sent automatically.
 */
type BoundaryState = {
  error: Error | null;
  copyStatus: "idle" | "copied" | "failed";
  /** An auto-retry is scheduled: paint a quiet surface, not the card. */
  autoRetrying: boolean;
};

export default class RouteErrorBoundary extends React.Component<
  { children: React.ReactNode; label?: string },
  BoundaryState
> {
  state: BoundaryState = { error: null, copyStatus: "idle", autoRetrying: false };
  private diagnostic = "";
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private stableTimer: ReturnType<typeof setTimeout> | null = null;

  /**
   * Bounded silent remounts with backoff before the crash card ever paints
   * (budget/delays in `lib/crashGuardCore`).
   *
   * Cold starts throw transiently — a first-frame reanimated worklet, an
   * asset registering a beat late under a slow bridge — and the card those
   * one-frame throws produced read to users as "the app stopped" on every
   * launch. Retrying recovers them invisibly; a screen that keeps throwing
   * still gets the contained recovery UI. The budget refills once the screen
   * has rendered successfully for `AUTO_RETRY_STABLE_MS`, so a launch-time
   * hiccup does not leave a healthy screen one throw from the card all day.
   * Retrying only clears this boundary's error state — the route, its key
   * and the navigation stack are untouched, so back history survives.
   */
  private autoRetryAttempts = 0;
  private stableSince: number | null = null;
  private unsubscribePalette: (() => void) | null = null;

  /**
   * A class component cannot call `useStyles`, but it can subscribe to the same
   * store. Without this the crash card kept whatever theme was active on the
   * first import, so a crash after a theme switch showed the old palette.
   */
  componentDidMount() {
    this.unsubscribePalette = subscribePalette(() => this.forceUpdate());
    this.markStable();
  }

  componentDidUpdate(_prevProps: { children: React.ReactNode; label?: string }, prevState: BoundaryState) {
    /* Recovery (auto or manual) starts a fresh stability spell. */
    if (prevState.error && !this.state.error) this.markStable();
  }

  private markStable() {
    this.stableSince = Date.now();
    if (this.stableTimer) clearTimeout(this.stableTimer);
    this.stableTimer = setTimeout(() => {
      this.stableTimer = null;
      this.autoRetryAttempts = 0;
    }, AUTO_RETRY_STABLE_MS);
  }

  static getDerivedStateFromError(error: Error) {
    return { error, copyStatus: "idle" as const, autoRetrying: false };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    reportObserveError("route_render");
    noteBreadcrumb("action", "screen-crash");
    this.diagnostic = formatScreenCrashReport({
      route: this.props.label,
      error,
      componentStack: info.componentStack,
      appVersion: Constants.expoConfig?.version,
      platform: Platform.OS,
      osVersion: Platform.Version,
      breadcrumbs: formatBreadcrumbs(breadcrumbSnapshot()).split(" > ").filter(Boolean),
    });
    console.error(
      `[whisper] screen crashed${this.props.label ? `: ${this.props.label}` : ""}`,
      error,
      info.componentStack
    );
    if (this.stableTimer) {
      clearTimeout(this.stableTimer);
      this.stableTimer = null;
    }
    const decision = decideAutoRetry({
      attempts: this.autoRetryAttempts,
      stableSince: this.stableSince,
      now: Date.now(),
    });
    this.autoRetryAttempts = decision.attempts;
    this.stableSince = null;
    if (!decision.retry) return;
    this.setState({ autoRetrying: true });
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      this.setState({ error: null, autoRetrying: false });
    }, decision.delayMs);
  }

  componentWillUnmount() {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    if (this.stableTimer) clearTimeout(this.stableTimer);
    this.unsubscribePalette?.();
    this.unsubscribePalette = null;
  }

  private copyDiagnostic = async () => {
    try {
      const copied = await Clipboard.setStringAsync(this.diagnostic);
      this.setState({ copyStatus: copied ? "copied" : "failed" });
    } catch {
      this.setState({ copyStatus: "failed" });
    }
  };

  private retry = () => {
    noteBreadcrumb("action", "retry-screen");
    /* Attempts are not reset here: if this remount throws again the card
       returns at once instead of looping through silent retries. A stable
       spell after recovery refills the budget (see `markStable`). */
    this.setState({ error: null, autoRetrying: false });
  };

  private goHome = () => {
    noteBreadcrumb("action", "crash-go-home");
    this.setState({ error: null, autoRetrying: false });
    try {
      router.replace("/(tabs)/feed");
    } catch {
      /* The navigator is gone (a crash during teardown); the retry state above
         already restores the boundary's own subtree. */
    }
  };

  render() {
    /* Built here, not at module scope: the crash card must match the theme the
       app is in NOW, not the one it was in when this module first loaded. */
    const styles = makeStyles();
    const { error, copyStatus, autoRetrying } = this.state;
    if (!error) return this.props.children;
    /* Backoff in progress: a quiet themed surface for a beat, rather than
       flashing the crash card at a screen that may recover on its own. */
    if (autoRetrying) return <View style={styles.root} />;

    /* THE WEB'S ERROR SCREEN, ON THE PHONE (2026-11-18).
       `components/ErrorScreen.tsx` is what a broken page looks like on the web:
       the ghost mark, "Something went wrong", one reassuring sentence that names
       whose fault it is, then a gradient primary and a quiet secondary — all
       inside a centred column never wider than a phone. Native showed the same
       failure as bare white text on a full-bleed canvas with a flat cyan button,
       which read as a debug screen rather than as Whisper handling something.
       This is that screen: same mark, same words, same order, same restraint.
       The raw message stays a developer-mode detail; a person is told what
       happened to *their* data, not what threw. */
    return (
      <View style={styles.root}>
        <LinearGradient
          colors={["rgba(34,211,238,0.14)", "rgba(168,85,247,0.10)", "transparent"]}
          start={{ x: 0, y: 0 }}
          end={{ x: 0.6, y: 1 }}
          pointerEvents="none"
          style={styles.glow}
        />

        <View style={[styles.card, popupShadow()]} accessibilityViewIsModal>
          <View style={styles.mark}>
            <NotificationGhost size={64} />
          </View>

          <Text style={styles.title}>Something went wrong</Text>
          <Text style={styles.message}>
            This is on us, not on you — your messages are safe. Please try again in a moment.
          </Text>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Try opening this screen again"
            onPress={this.retry}
            style={({ pressed }) => [styles.primaryHit, pressed && styles.pressed]}
          >
            <LinearGradient
              colors={GRADIENT_COLORS}
              start={GRADIENT_START}
              end={GRADIENT_END}
              style={styles.primary}
            >
              <Ionicons name="refresh" size={16} color={COLORS.contrast} />
              <Text style={styles.primaryText}>Try again</Text>
            </LinearGradient>
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Go to the home feed"
            onPress={this.goHome}
            style={({ pressed }) => [styles.secondary, pressed && styles.pressed]}
          >
            <Text style={styles.secondaryText}>Go home</Text>
          </Pressable>

          {developerModeEnabled() ? (
            <>
              {safeErrorMessage(error, "") ? (
                <Text style={styles.detail} numberOfLines={4}>
                  {safeErrorMessage(error, "")}
                </Text>
              ) : null}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Copy privacy-filtered error details"
                onPress={() => void this.copyDiagnostic()}
                style={({ pressed }) => [styles.secondary, pressed && styles.pressed]}
              >
                <Text style={styles.secondaryText}>
                  {copyStatus === "copied" ? "Details copied" : copyStatus === "failed" ? "Couldn't copy — try again" : "Copy error details"}
                </Text>
              </Pressable>
              <Text style={styles.privacy}>The copied report excludes message text and account IDs.</Text>
            </>
          ) : null}
        </View>
      </View>
    );
  }
}

/* THEMED AT RENDER TIME, NOT AT IMPORT TIME.
   This sheet read the live palette at module scope, so it froze the
   colours of whichever theme was active on the first import and kept
   them until the process restarted — a theme change showed the new
   palette everywhere except here, or arrived only after a relaunch.
   As a factory behind `useStyles` it is rebuilt on every palette change. */
const makeStyles = () => StyleSheet.create({
  root: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 20,
    paddingVertical: 32,
    backgroundColor: COLORS.background,
  },
  /* A single warm wash behind the card — the web screen's brand presence,
     without a second opaque surface competing with it. */
  glow: { ...StyleSheet.absoluteFill, opacity: 0.9 },
  card: {
    width: "100%",
    /* The web's `max-width: 420px` column, as a card: a broken page on a tablet
       should not stretch a sentence across 900 points. */
    maxWidth: 420,
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 24,
    paddingVertical: 28,
    borderRadius: RADIUS.xl,
    /* Palette values are read inside `makeStyles`-less static styles here; the
       glass tokens resolve at module load, which is why the shadow is applied in
       render (`popupShadow()`) rather than baked in. */
    backgroundColor: GLASS.background,
    borderWidth: 1,
    borderColor: GLASS.border,
  },
  mark: { marginBottom: 10 },
  title: { color: COLORS.text, fontSize: 19, fontWeight: "900", letterSpacing: -0.3, textAlign: "center" },
  message: {
    marginTop: 6,
    color: COLORS.muted,
    fontSize: 13.5,
    lineHeight: 20,
    textAlign: "center",
  },
  primaryHit: { marginTop: 18, width: "100%", borderRadius: RADIUS.lg, overflow: "hidden" },
  primary: {
    minHeight: 46,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingHorizontal: 22,
    borderRadius: RADIUS.lg,
  },
  primaryText: { color: COLORS.contrast, fontSize: 14.5, fontWeight: "900" },
  secondary: { minHeight: 42, paddingHorizontal: 18, alignItems: "center", justifyContent: "center" },
  secondaryText: { color: COLORS.textSoft, fontSize: 13.5, fontWeight: "700" },
  detail: {
    marginTop: 6,
    width: "100%",
    color: COLORS.muted,
    fontSize: 11,
    lineHeight: 15,
    textAlign: "left",
  },
  privacy: { color: COLORS.muted, fontSize: 11, lineHeight: 16, textAlign: "center" },
  pressed: { opacity: 0.8 },
});
