import { router } from "expo-router";
import React from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { safeErrorMessage } from "@/lib/errors";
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
 * The message is user-facing; the stack stays in the log and is only exposed to
 * operator accounts by the root boundary, so this never paints internals.
 */
export default class RouteErrorBoundary extends React.Component<
  { children: React.ReactNode; label?: string },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null };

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
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error(
      `[whisper] screen crashed${this.props.label ? `: ${this.props.label}` : ""}`,
      error,
      info.componentStack
    );
    if (this.autoRetried) return;
    this.autoRetried = true;
    setTimeout(() => this.setState({ error: null }), 0);
  }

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
    const { error } = this.state;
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
  primaryText: { color: "#FFFFFF", fontSize: 14.5, fontWeight: "900" },
  secondary: { minHeight: 42, paddingHorizontal: 18, alignItems: "center", justifyContent: "center" },
  secondaryText: { color: COLORS.textSoft, fontSize: 13.5, fontWeight: "700" },
  pressed: { opacity: 0.8 },
});
