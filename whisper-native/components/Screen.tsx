import { Ionicons } from "@expo/vector-icons";
import React from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import { SafeAreaView, type Edge } from "react-native-safe-area-context";

import { Background, FadeIn } from "./Background";
import { GlassCard } from "./GlassCard";
import { COLORS, FILLS, GLASS, GRADIENT_COLORS, RADIUS, useStyles } from "@/lib/theme";
import { LinearGradient } from "expo-linear-gradient";
import Animated, { Easing, useAnimatedStyle, useSharedValue, withRepeat, withTiming } from "react-native-reanimated";

/**
 * WHISPER NATIVE 2.0 — Screen Shell (§38, §34-36, §54-58)
 * Every screen: near-black background, safe-area, fade-in, no white flash.
 */
export function Screen({
  children,
  edges = ["top", "left", "right"],
  padded = true,
  ambient,
  subtleBackground = false,
}: {
  children: React.ReactNode;
  edges?: Edge[];
  padded?: boolean;
  subtleBackground?: boolean;
  /* A page's own ambient light, drawn between the shared canvas and the safe
     area so it covers the whole window — status bar included — instead of only
     the area inside the insets. It sits *behind* the screen, so a scroll view
     passes over it and the light stays put: exactly the job the web gives
     `position: fixed` decorative layers (`/discover`'s `.discover-ambient`).
     Omitted, nothing changes for a screen that does not want one. */
  ambient?: React.ReactNode;
}) {
  const styles = useStyles(makeStyles);
  return (
    <View style={styles.root}>
      <Background subtle={subtleBackground} />
      {ambient}
      <SafeAreaView style={styles.flex} edges={edges}>
        <FadeIn style={[styles.flex, padded && styles.padded]}>{children}</FadeIn>
      </SafeAreaView>
    </View>
  );
}

export function LoadingScreen({ label = "Loading" }: { label?: string }) {
  const styles = useStyles(makeStyles);
  const rotation = useSharedValue(0);

  React.useEffect(() => {
    rotation.value = withRepeat(withTiming(360, { duration: 900, easing: Easing.linear }), -1, false);
  }, [rotation]);

  const style = useAnimatedStyle(() => ({ transform: [{ rotate: `${rotation.value}deg` }] }));

  return (
    <View style={styles.root}>
      <Background />
      <View style={styles.loadingWrap}>
        <Animated.View style={style}>
          <LinearGradient colors={GRADIENT_COLORS} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.spinner}>
            <View style={styles.spinnerHole} />
          </LinearGradient>
        </Animated.View>
        <Text style={styles.loadingLabel}>{label}</Text>
      </View>
    </View>
  );
}

export function InlineLoader({ label }: { label?: string }) {
  const styles = useStyles(makeStyles);
  return (
    <View style={styles.inlineLoader}>
      <ActivityIndicator color={COLORS.cyan} size="small" />
      {label ? <Text style={styles.inlineLabel}>{label}</Text> : null}
    </View>
  );
}

/**
 * Premium Empty State — §35 Helpful, not "No data."
 * Glass card, icon gradient, title, body, optional action.
 */
export function EmptyState({
  icon,
  title,
  body,
  actionLabel,
  onAction,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  title: string;
  body?: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  const styles = useStyles(makeStyles);
  return (
    <View style={styles.emptyWrap}>
      <GlassCard level="medium" style={styles.emptyCard} radius={RADIUS.xl}>
        <View style={styles.emptyInner}>
          <LinearGradient
            colors={["rgba(34,211,238,0.16)", "rgba(168,85,247,0.16)"]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={styles.emptyIcon}
          >
            <Ionicons name={icon} size={28} color={COLORS.text} />
          </LinearGradient>
          <Text style={styles.emptyTitle}>{title}</Text>
          {body ? <Text style={styles.emptyBody}>{body}</Text> : null}
          {actionLabel && onAction ? (
            <Pressable onPress={onAction} style={styles.emptyAction} accessibilityRole="button">
              <Text style={styles.emptyActionText}>{actionLabel}</Text>
            </Pressable>
          ) : null}
        </View>
      </GlassCard>
    </View>
  );
}

/**
 * Premium Error State — §36 Clear message, retry, non-technical wording
 */
export function ErrorState({
  title = "Something went wrong",
  body,
  onRetry,
}: {
  title?: string;
  body?: string;
  onRetry?: () => void;
}) {
  const styles = useStyles(makeStyles);
  return (
    <View style={styles.emptyWrap}>
      <GlassCard level="medium" style={styles.emptyCard} radius={RADIUS.xl}>
        <View style={styles.emptyInner}>
          <View style={[styles.emptyIcon, { backgroundColor: COLORS.dangerSoft }]}>
            <Ionicons name="alert-circle-outline" size={28} color={COLORS.danger} />
          </View>
          <Text style={styles.emptyTitle}>{title}</Text>
          {body ? <Text style={styles.emptyBody}>{body}</Text> : null}
          {onRetry ? (
            <Pressable onPress={onRetry} style={styles.retryBtn} accessibilityRole="button">
              <Ionicons name="refresh" size={16} color={COLORS.contrast} />
              <Text style={styles.retryText}>Try again</Text>
            </Pressable>
          ) : null}
        </View>
      </GlassCard>
    </View>
  );
}

export function SkeletonRow({ height = 72 }: { height?: number }) {
  const styles = useStyles(makeStyles);
  const opacity = useSharedValue(0.35);
  React.useEffect(() => {
    opacity.value = withRepeat(withTiming(0.7, { duration: 750, easing: Easing.inOut(Easing.ease) }), -1, true);
  }, [opacity]);
  const style = useAnimatedStyle(() => ({ opacity: opacity.value }));
  return <Animated.View style={[styles.skeleton, { height }, style]} />;
}

export function GlassSkeletonCard({ height = 120 }: { height?: number }) {
  const styles = useStyles(makeStyles);
  const opacity = useSharedValue(0.35);
  React.useEffect(() => {
    opacity.value = withRepeat(withTiming(0.65, { duration: 820, easing: Easing.inOut(Easing.ease) }), -1, true);
  }, [opacity]);
  const style = useAnimatedStyle(() => ({ opacity: opacity.value }));
  return (
    <Animated.View style={[styles.skeleton, { height, borderRadius: RADIUS.xl } as any, style]}>
      <View style={styles.skeletonInner} />
    </Animated.View>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    root: { flex: 1, backgroundColor: COLORS.background },
    flex: { flex: 1 },
    padded: { paddingHorizontal: 16 },
    loadingWrap: { flex: 1, alignItems: "center", justifyContent: "center", gap: 18 },
    spinner: { width: 56, height: 56, borderRadius: 28, alignItems: "center", justifyContent: "center" },
    spinnerHole: { width: 42, height: 42, borderRadius: 21, backgroundColor: COLORS.background },
    loadingLabel: { color: COLORS.muted, fontSize: 14, fontWeight: "600" },
    inlineLoader: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 18 },
    inlineLabel: { color: COLORS.muted, fontSize: 13, fontWeight: "500" },
    emptyWrap: { paddingTop: 36, alignItems: "center" },
    emptyCard: { width: "100%" },
    emptyInner: { alignItems: "center", gap: 12, paddingVertical: 26, paddingHorizontal: 18 },
    emptyIcon: { width: 60, height: 60, borderRadius: 30, alignItems: "center", justifyContent: "center" },
    emptyTitle: { color: COLORS.text, fontSize: 17, fontWeight: "800", textAlign: "center" },
    emptyBody: { color: COLORS.muted, fontSize: 13.5, textAlign: "center", lineHeight: 20, paddingHorizontal: 8 },
    emptyAction: { marginTop: 6, paddingVertical: 8, paddingHorizontal: 16, borderRadius: 999, backgroundColor: COLORS.cyanSoft, borderWidth: 1, borderColor: COLORS.borderStrong },
    emptyActionText: { color: COLORS.cyan, fontSize: 14, fontWeight: "800" },
    retryBtn: {
      marginTop: 8,
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      backgroundColor: COLORS.text,
      paddingHorizontal: 18,
      paddingVertical: 10,
      borderRadius: 999,
    },
    retryText: { color: COLORS.background, fontSize: 14, fontWeight: "800" },
    skeleton: { backgroundColor: FILLS[1], borderRadius: RADIUS.lg, marginBottom: 12, borderWidth: 1, borderColor: GLASS.border, overflow: "hidden" },
    skeletonInner: { flex: 1, opacity: 0.3 },
  });
