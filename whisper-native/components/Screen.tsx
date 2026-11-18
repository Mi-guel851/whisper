import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import React from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { SafeAreaView, type Edge } from "react-native-safe-area-context";

import { Background } from "./Background";
import { GlassCard } from "./GlassCard";
import { COLORS, FILLS, GLASS, GRADIENT_COLORS, GRADIENT_END, GRADIENT_START, RADIUS, useStyles } from "@/lib/theme";
import { LinearGradient } from "expo-linear-gradient";
import { Spinner } from "@/components/Spinner";
import { SkeletonBox, SkeletonCard, SkeletonPulseProvider } from "@/components/skeleton/primitives";

/**
 * WHISPER NATIVE 2.0 — Screen Shell (§38, §34-36, §54-58)
 * Every screen: themed background and safe area, without hiding the page while
 * an entrance animation waits for the UI thread.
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
        {/* A screen must never start at opacity zero: if a native animation is
            delayed or lost during a tab switch, that hid the entire page while
            the dock and floating assistant remained visible. Local skeletons
            provide loading feedback without making the screen depend on motion. */}
        <View style={[styles.flex, padded && styles.padded]}>
          <SkeletonPulseProvider>{children}</SkeletonPulseProvider>
        </View>
      </SafeAreaView>
    </View>
  );
}

export function LoadingScreen({ label = "Loading" }: { label?: string }) {
  const styles = useStyles(makeStyles);

  return (
    <View style={styles.root}>
      <Background />
      <View style={styles.loadingWrap}>
        <Spinner size={64} />
        <Text style={styles.loadingLabel}>{label}</Text>
      </View>
    </View>
  );
}

export function InlineLoader({ label }: { label?: string }) {
  const styles = useStyles(makeStyles);
  return (
    <View style={styles.inlineLoader}>
      <Spinner color={COLORS.cyan} size="small" />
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
              <LinearGradient colors={GRADIENT_COLORS} start={GRADIENT_START} end={GRADIENT_END} style={StyleSheet.absoluteFill} pointerEvents="none" />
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
  /* Delegates to the global skeleton system: ONE shared pulse per region,
     theme-aware ink, reduce-motion aware - instead of a private withRepeat
     per row. */
  return (
    <SkeletonPulseProvider>
      <SkeletonBox height={height} radius={RADIUS.xl} />
    </SkeletonPulseProvider>
  );
}

export function GlassSkeletonCard({ height = 120 }: { height?: number }) {
  return (
    <SkeletonPulseProvider>
      <SkeletonCard pad={14} radius={RADIUS.xl} style={{ height }}>
        <SkeletonBox height={Math.max(24, height - 28)} radius={RADIUS.lg} />
      </SkeletonCard>
    </SkeletonPulseProvider>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    root: { flex: 1, backgroundColor: COLORS.background },
    flex: { flex: 1 },
    padded: { paddingHorizontal: 16 },
    loadingWrap: { flex: 1, alignItems: "center", justifyContent: "center", gap: 18 },
    loadingLabel: { color: COLORS.muted, fontSize: 14, fontWeight: "600" },
    inlineLoader: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 18 },
    inlineLabel: { color: COLORS.muted, fontSize: 13, fontWeight: "500" },
    /* CAPPED, NOT FULL-BLEED (2026-11-18).
       An empty/error state is a message, not a page: at full width on a phone
       it read as a wide banner with three cramped lines inside it, and on a
       tablet it stretched a sentence across 900 points. 420pt is the web
       error/empty column, so a failure looks the same size wherever it is
       read. */
    emptyWrap: { paddingTop: 36, paddingHorizontal: 20, alignItems: "center" },
    emptyCard: { width: "100%", maxWidth: 420, alignSelf: "center" },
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
      overflow: "hidden",
      paddingHorizontal: 18,
      paddingVertical: 10,
      borderRadius: 999,
    },
    retryText: { color: COLORS.contrast, fontSize: 14, fontWeight: "800" },
    skeleton: { backgroundColor: FILLS[1], borderRadius: RADIUS.lg, marginBottom: 12, borderWidth: 1, borderColor: GLASS.border, overflow: "hidden" },
    skeletonInner: { flex: 1, opacity: 0.3 },
  });
