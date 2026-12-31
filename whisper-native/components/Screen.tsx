import { SpringScreen } from "@/components/SpringScreen";
import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import React from "react";
import { StyleSheet, Text, View } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";
import { SafeAreaView, type Edge } from "react-native-safe-area-context";

import { Background } from "./Background";
import { COLORS, FILLS, GLASS, GRADIENT_COLORS, GRADIENT_END, GRADIENT_START, RADIUS, useStyles } from "@/lib/theme";
import { TYPE } from "@/lib/typography";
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
    <View style={[styles.root, ambient ? styles.authGround : null]}>
      {ambient ?? <Background subtle={subtleBackground} />}
      <SafeAreaView style={styles.flex} edges={edges}>
        {/* A screen must never start at opacity zero: if a native animation is
            delayed or lost during a tab switch, that hid the entire page while
            the dock and floating assistant remained visible. Local skeletons
            provide loading feedback without making the screen depend on motion. */}
        <SpringScreen style={[styles.flex, padded && styles.padded]}>
          <SkeletonPulseProvider>{children}</SkeletonPulseProvider>
        </SpringScreen>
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
 * THE EMPTY STATE — the web's `components/ui/EmptyState`, ported pixel for
 * pixel (2026-11-19).
 *
 * "the pop-ups when there's nothing to render don't appear as clean as in the
 * web app … instead of being stupidly wide and not premium."
 *
 * It was a `GlassCard`: a bordered, frosted panel stretched across the page,
 * with a 60pt cyan→purple gradient disc, a 17pt/800 headline and a cyan pill
 * button. The website draws none of that. Its empty state is a *medallion on
 * the page* — no card, no box, no frost:
 *
 *   medallion   64pt circle, radial purple 26% → transparent over an 11%
 *               purple fill, 1px 22% purple ring, a 1pt inset top rim, and
 *               the icon itself in the accent (not white on a gradient)
 *   title       16pt / 600, the theme's own ink, 16pt below the medallion
 *   description 13pt muted, relaxed leading, capped at 34ch so it wraps like
 *               a sentence and not like a banner
 *   action      the brand-ramp pill, `sm` — 36pt tall, 13pt/800 label
 *
 * Same anatomy, same order, same caps. A screen that wants a panel around it
 * (the Friends hub does, on the web too) wraps this component; this component
 * never draws one itself.
 */
export function EmptyState({
  icon,
  title,
  body,
  actionLabel,
  onAction,
  /**
   * `"medallion"` (default) is the web's `components/ui/EmptyState`: the purple
   * accent disc, 16pt/600 title, brand pill. `"tile"` is the profile's own one
   * (`components/profile/ProfileContent.tsx`): a rounded-2xl `fill-1` tile with
   * a muted glyph, 14pt/700 title, 12.5pt detail — the two shapes the site
   * genuinely has, not a third invented here.
   */
  variant = "medallion",
  /** Wrap it in the page's panel — the web does this on the Friends hub. */
  panel = false,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  title: string;
  body?: string;
  actionLabel?: string;
  onAction?: () => void;
  variant?: "medallion" | "tile";
  panel?: boolean;
}) {
  const styles = useStyles(makeStyles);
  const content = variant === "tile" ? (
    <>
      <View style={styles.emptyTile}>
        <Ionicons name={icon} size={22} color={COLORS.muted} />
      </View>
      <Text style={styles.emptyTileTitle}>{title}</Text>
      {body ? <Text style={styles.emptyTileBody}>{body}</Text> : null}
    </>
  ) : (
    <>
      <View style={styles.emptyMedallion}>
        {/* `radial-gradient(circle at 50% 32%, purple 26%, transparent 72%)`
            over an 11% purple fill. A radial on RN-SVG would cost a whole SVG
            surface for one 64pt disc; a vertical ramp from the same origin is
            the same wash at this size. */}
        <LinearGradient
          colors={["rgba(139,92,246,0.26)", "rgba(139,92,246,0)"]}
          locations={[0, 0.72]}
          start={{ x: 0.5, y: 0.32 }}
          end={{ x: 0.5, y: 1 }}
          style={StyleSheet.absoluteFill}
          pointerEvents="none"
        />
        {/* `inset 0 1px 0` — the lit leading edge of the disc. */}
        <View pointerEvents="none" style={styles.emptyMedallionRim} />
        <Ionicons name={icon} size={26} color={COLORS.purple} />
      </View>
      <Text style={styles.emptyTitle}>{title}</Text>
      {body ? <Text style={styles.emptyBody}>{body}</Text> : null}
      {actionLabel && onAction ? (
        <Pressable
          onPress={onAction}
          style={styles.emptyAction}
          accessibilityRole="button"
          accessibilityLabel={actionLabel}
        >
          <LinearGradient
            colors={GRADIENT_COLORS}
            start={GRADIENT_START}
            end={GRADIENT_END}
            style={StyleSheet.absoluteFill}
            pointerEvents="none"
          />
          <Text style={styles.emptyActionText}>{actionLabel}</Text>
        </Pressable>
      ) : null}
    </>
  );
  const body_ = (
    <View style={[styles.emptyWrap, variant === "tile" && styles.emptyWrapTile]} accessibilityRole="summary">
      {content}
    </View>
  );
  /* `GlassPanel className="rounded-2xl"` on the web's friends hub — the one
     screen that puts the message on a surface instead of directly on the page. */
  return panel ? <View style={styles.emptyPanel}>{body_}</View> : body_;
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
  /* The same anatomy as `EmptyState` above — a medallion on the page, never a
     bordered panel. A failure and an empty list are the same moment in the
     product, so they are the same shape; only the glyph and its ink change. */
  return (
    <View style={styles.emptyWrap} accessibilityRole="alert">
      <View style={styles.emptyMedallion}>
        <LinearGradient
          colors={["rgba(239,68,68,0.22)", "rgba(239,68,68,0.09)"]}
          start={{ x: 0.5, y: 0 }}
          end={{ x: 0.5, y: 0.72 }}
          style={StyleSheet.absoluteFill}
          pointerEvents="none"
        />
        <View pointerEvents="none" style={styles.emptyMedallionRim} />
        <Ionicons name="alert-circle-outline" size={26} color={COLORS.danger} />
      </View>
      <Text style={styles.emptyTitle}>{title}</Text>
      {body ? <Text style={styles.emptyBody}>{body}</Text> : null}
      {onRetry ? (
        <Pressable onPress={onRetry} style={styles.emptyAction} accessibilityRole="button" accessibilityLabel="Try again">
          <LinearGradient colors={GRADIENT_COLORS} start={GRADIENT_START} end={GRADIENT_END} style={StyleSheet.absoluteFill} pointerEvents="none" />
          <View style={styles.retryRow}>
            <Ionicons name="refresh" size={14} color={COLORS.contrast} />
            <Text style={styles.emptyActionText}>Try again</Text>
          </View>
        </Pressable>
      ) : null}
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
    /* The backing behind a caller-supplied `ambient` layer. It used to be a
       hardcoded near-black because the auth wash was always dark; the auth wash
       follows the palette now, so this has to as well — otherwise a light theme
       shows a black slab wherever the ambient layer has a gap. */
    authGround: { backgroundColor: COLORS.background },
    flex: { flex: 1 },
    padded: { paddingHorizontal: 16 },
    loadingWrap: { flex: 1, alignItems: "center", justifyContent: "center", gap: 18 },
    loadingLabel: { ...TYPE.labelLarge, color: COLORS.muted, fontWeight: "600" },
    inlineLoader: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 18 },
    inlineLabel: { ...TYPE.bodySmall, color: COLORS.muted, fontWeight: "500" },
    /* CAPPED, NOT FULL-BLEED (2026-11-18).
       An empty/error state is a message, not a page: at full width on a phone
       it read as a wide banner with three cramped lines inside it, and on a
       tablet it stretched a sentence across 900 points. 420pt is the web
       error/empty column, so a failure looks the same size wherever it is
       read. */
    /* py-10 px-6, centred, no surface — the web's own box for this block. */
    emptyWrap: { alignItems: "center", paddingVertical: 40, paddingHorizontal: 24 },
    /* The web's profile block: `mt-6 px-6 py-10`, centred, no surface. */
    emptyWrapTile: { alignItems: "center", marginTop: 24, paddingHorizontal: 24, paddingBottom: 40 },
    /* `GlassPanel className="rounded-2xl"` — the theme's `--radius-2xl` (24). */
    emptyPanel: { borderRadius: 24, borderWidth: 1, borderColor: COLORS.border, backgroundColor: COLORS.card, overflow: "hidden" },
    /* The profile's tile: 56pt, rounded-2xl, `fill-1`, muted glyph. */
    emptyTile: {
      width: 56,
      height: 56,
      borderRadius: 16,
      alignItems: "center",
      justifyContent: "center",
      /* `background: var(--fill-1)` — the same 4% wash every other muted tile
         on the site uses, which is what this profile block actually paints. */
      backgroundColor: FILLS[1],
    },
    emptyTileTitle: { ...TYPE.labelLarge, color: COLORS.text, marginTop: 12, textAlign: "center" },
    emptyTileBody: { color: COLORS.muted, fontSize: 12.5, lineHeight: 20, marginTop: 4, textAlign: "center", maxWidth: 280 },
    /* 4rem, the accent disc: radial wash over an 11% fill, 22% ring. */
    emptyMedallion: {
      width: 64,
      height: 64,
      borderRadius: 32,
      alignItems: "center",
      justifyContent: "center",
      overflow: "hidden",
      borderWidth: 1,
      borderColor: "rgba(139,92,246,0.22)",
      backgroundColor: "rgba(139,92,246,0.11)",
    },
    emptyMedallionRim: { position: "absolute", top: 0, left: 0, right: 0, height: 1, backgroundColor: "rgba(255,255,255,0.4)" },
    /* `.card-title` — 1rem / 1.55rem, weight 600, theme ink. */
    emptyTitle: { ...TYPE.titleMedium, color: COLORS.text, lineHeight: 25, fontWeight: "600", marginTop: 16, textAlign: "center" },
    /* 13pt muted, relaxed leading, 34ch. */
    emptyBody: { ...TYPE.bodySmall, color: COLORS.muted, lineHeight: 21, marginTop: 6, textAlign: "center", maxWidth: 300 },
    emptyAction: {
      marginTop: 20,
      minHeight: 36,
      paddingHorizontal: 14,
      paddingVertical: 8,
      borderRadius: 999,
      overflow: "hidden",
      alignItems: "center",
      justifyContent: "center",
    },
    emptyActionText: { ...TYPE.bodySmall, color: COLORS.contrast, fontWeight: "800" },
    retryRow: { flexDirection: "row", alignItems: "center", gap: 6 },
    skeleton: { backgroundColor: FILLS[1], borderRadius: RADIUS.lg, marginBottom: 12, borderWidth: 1, borderColor: GLASS.border, overflow: "hidden" },
    skeletonInner: { flex: 1, opacity: 0.3 },
  });
