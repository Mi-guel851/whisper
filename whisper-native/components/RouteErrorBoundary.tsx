import { router } from "expo-router";
import * as Clipboard from "expo-clipboard";
import Constants from "expo-constants";
import React from "react";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";

import { developerModeEnabled, safeErrorMessage } from "@/lib/errors";
import { reportObserveError } from "@/lib/observeBridge";
import { formatScreenCrashReport } from "@/lib/screenCrashReport";
import { COLORS, RADIUS } from "@/lib/theme";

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
export default class RouteErrorBoundary extends React.Component<
  { children: React.ReactNode; label?: string },
  { error: Error | null; copyStatus: "idle" | "copied" | "failed" }
> {
  state: { error: Error | null; copyStatus: "idle" | "copied" | "failed" } = { error: null, copyStatus: "idle" };
  private diagnostic = "";
  private retryTimer: ReturnType<typeof setTimeout> | null = null;

  /**
   * One silent remount before the crash card ever paints.
   *
   * Cold starts throw transiently — a first-frame reanimated worklet, an
   * asset registering a beat late under a slow bridge — and the card those
   * one-frame throws produced read to users as "the app stopped" on every
   * launch. A single retry recovers them invisibly; a screen that throws
   * twice still gets the contained recovery UI, exactly as before.
   */
  private autoRetried = false;

  static getDerivedStateFromError(error: Error) {
    return { error, copyStatus: "idle" as const };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    reportObserveError("route_render");
    this.diagnostic = formatScreenCrashReport({
      route: this.props.label,
      error,
      componentStack: info.componentStack,
      appVersion: Constants.expoConfig?.version,
      platform: Platform.OS,
      osVersion: Platform.Version,
    });
    console.error(
      `[whisper] screen crashed${this.props.label ? `: ${this.props.label}` : ""}`,
      error,
      info.componentStack
    );
    if (this.autoRetried) return;
    this.autoRetried = true;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      this.setState({ error: null });
    }, 0);
  }

  componentWillUnmount() {
    if (this.retryTimer) clearTimeout(this.retryTimer);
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
    this.setState({ error: null });
  };

  private goHome = () => {
    this.setState({ error: null });
    try {
      router.replace("/(tabs)/feed");
    } catch {
      /* The navigator is gone (a crash during teardown); the retry state above
         already restores the boundary's own subtree. */
    }
  };

  render() {
    const { error, copyStatus } = this.state;
    if (!error) return this.props.children;

    return (
      <View style={styles.root} accessibilityViewIsModal>
        <Text style={styles.title}>This screen couldn&apos;t open</Text>
        <Text style={styles.message}>
          {safeErrorMessage(error, "Something went wrong while opening this screen.")}
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Try opening this screen again"
          onPress={this.retry}
          style={({ pressed }) => [styles.primary, pressed && styles.pressed]}
        >
          <Text style={styles.primaryText}>Try again</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Go to the home feed"
          onPress={this.goHome}
          style={({ pressed }) => [styles.secondary, pressed && styles.pressed]}
        >
          <Text style={styles.secondaryText}>Go home</Text>
        </Pressable>
        {developerModeEnabled() ? (<Pressable
          accessibilityRole="button"
          accessibilityLabel="Copy privacy-filtered error details"
          onPress={() => void this.copyDiagnostic()}
          style={({ pressed }) => [styles.secondary, pressed && styles.pressed]}
        >
          <Text style={styles.secondaryText}>
            {copyStatus === "copied" ? "Details copied" : copyStatus === "failed" ? "Couldn't copy — try again" : "Copy error details"}
          </Text>
        </Pressable>) : null}
        {developerModeEnabled() ? <Text style={styles.privacy}>The copied report excludes message text and account IDs.</Text> : null}
      </View>
    );
  }
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 32,
    paddingVertical: 40,
    backgroundColor: COLORS.background,
    gap: 12,
  },
  title: { color: COLORS.text, fontSize: 18, fontWeight: "800", textAlign: "center" },
  message: { color: COLORS.muted, fontSize: 13.5, lineHeight: 20, textAlign: "center" },
  primary: {
    marginTop: 8,
    minHeight: 46,
    minWidth: 168,
    paddingHorizontal: 22,
    borderRadius: RADIUS.lg,
    backgroundColor: COLORS.cyan,
    alignItems: "center",
    justifyContent: "center",
  },
  primaryText: { color: COLORS.contrast, fontSize: 14.5, fontWeight: "900" },
  secondary: { minHeight: 42, paddingHorizontal: 18, alignItems: "center", justifyContent: "center" },
  secondaryText: { color: COLORS.textSoft, fontSize: 13.5, fontWeight: "700" },
  privacy: { color: COLORS.muted, fontSize: 11, lineHeight: 16, textAlign: "center" },
  pressed: { opacity: 0.8 },
});
