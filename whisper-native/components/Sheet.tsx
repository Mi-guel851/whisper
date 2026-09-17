import { Ionicons } from "@expo/vector-icons";
import { BlurView } from "expo-blur";
import React, { useEffect } from "react";
import { Dimensions, Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import Animated, { Easing, runOnJS, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { COLORS, GLASS_LEVELS, RADIUS, useStyles } from "@/lib/theme";

/**
 * WHISPER NATIVE 2.0 — Premium Action Sheet (§51, §6)
 * Compact, native-feel, glass strong.
 * - Open 180-240ms, close 150-200ms using transform+opacity only (no scale bounce)
 * - Handle, title, rows [icon] label, safe-area inset, max-height scroll
 * - Destructive confirm sits inside ConfirmSheet with distinct styling
 * Spec: handle + title + up to ~6 rows fits above keyboard on small devices.
 */

const OPEN_MS = 210; // within 180-240
const CLOSE_MS = 170; // within 150-200
const BEZIER = Easing.bezier(0.22, 1, 0.36, 1);
const BEZIER_OUT = Easing.bezier(0.65, 0, 0.35, 1);

export function Sheet({
  visible,
  onClose,
  title,
  children,
  dismissable = true,
}: {
  visible: boolean;
  onClose: () => void;
  title?: string;
  children: React.ReactNode;
  dismissable?: boolean;
}) {
  const styles = useStyles(makeStyles);
  const insets = useSafeAreaInsets();
  const progress = useSharedValue(0);
  const [mounted, setMounted] = React.useState(visible);
  const height = Dimensions.get("window").height;

  useEffect(() => {
    if (visible) {
      setMounted(true);
      progress.value = withTiming(1, { duration: OPEN_MS, easing: BEZIER });
      return;
    }
    progress.value = withTiming(0, { duration: CLOSE_MS, easing: BEZIER_OUT }, (finished) => {
      if (finished) runOnJS(setMounted)(false);
    });
  }, [visible, progress]);

  const backdropStyle = useAnimatedStyle(() => ({ opacity: progress.value * 0.98 }));
  const sheetStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: (1 - progress.value) * Math.min(440, height * 0.56) }],
    opacity: progress.value,
  }));

  if (!mounted) return null;

  const strong = GLASS_LEVELS.strong;
  const isDark = true; // native is always dark (master craft §1)

  return (
    <Modal transparent visible animationType="none" onRequestClose={onClose} statusBarTranslucent>
      <View style={styles.root}>
        <Animated.View style={[styles.backdrop, backdropStyle]}>
          <BlurView intensity={20} tint="dark" style={StyleSheet.absoluteFill} />
          <View style={[StyleSheet.absoluteFill, { backgroundColor: "rgba(2,2,10,0.44)" }]} />
          <Pressable style={StyleSheet.absoluteFill} onPress={dismissable ? onClose : undefined} accessibilityLabel="Close sheet" />
        </Animated.View>

        <Animated.View
          style={[
            styles.sheetWrap,
            sheetStyle,
            {
              paddingBottom: Math.max(insets.bottom, 12),
              backgroundColor: strong.backgroundDark,
              borderColor: strong.borderDark,
            },
          ]}
        >
          <BlurView intensity={strong.blurIntensity} tint="dark" style={[StyleSheet.absoluteFill, { borderTopLeftRadius: RADIUS.xxl, borderTopRightRadius: RADIUS.xxl, overflow: "hidden" }]} />
          {/* handle */}
          <View style={styles.grabberWrap} pointerEvents={dismissable ? "auto" : "none"}>
            <Pressable onPress={dismissable ? onClose : undefined} style={styles.grabberHit} accessibilityLabel="Dismiss">
              <View style={styles.grabber} />
            </Pressable>
          </View>

          {title ? (
            <View style={styles.header}>
              <Text style={styles.title} numberOfLines={1}>
                {title}
              </Text>
              {dismissable && (
                <Pressable onPress={onClose} hitSlop={12} accessibilityLabel="Close" style={styles.closeBtn}>
                  <Ionicons name="close" size={16} color={COLORS.muted} />
                </Pressable>
              )}
            </View>
          ) : null}
          <ScrollView style={styles.scroll} contentContainerStyle={styles.content} showsVerticalScrollIndicator={false} bounces={false}>
            {children}
          </ScrollView>
        </Animated.View>
      </View>
    </Modal>
  );
}

/** Alias required by spec — WhisperActionSheet is the compact premium sheet everywhere */
export const WhisperActionSheet = Sheet;

export function ConfirmSheet({
  visible,
  title,
  message,
  confirmLabel = "Confirm",
  destructive = false,
  busy = false,
  onConfirm,
  onCancel,
}: {
  visible: boolean;
  title: string;
  message?: string;
  confirmLabel?: string;
  destructive?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const styles = useStyles(makeStyles);
  return (
    <Sheet visible={visible} onClose={onCancel} title={title}>
      {message ? <Text style={styles.message}>{message}</Text> : null}
      <View style={styles.actions}>
        <Pressable style={[styles.action, styles.actionGhost]} onPress={onCancel} disabled={busy} accessibilityRole="button">
          <Text style={styles.actionGhostText}>Cancel</Text>
        </Pressable>
        <Pressable
          style={[
            styles.action,
            destructive ? styles.actionDanger : styles.actionPrimary,
          ]}
          onPress={onConfirm}
          disabled={busy}
          accessibilityRole="button"
        >
          <Text style={[styles.actionText, { color: destructive ? COLORS.danger : COLORS.cyan }]}>{busy ? "Working…" : confirmLabel}</Text>
        </Pressable>
      </View>
    </Sheet>
  );
}

export function SheetRow({
  icon,
  label,
  detail,
  onPress,
  danger = false,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  detail?: string;
  onPress: () => void;
  danger?: boolean;
}) {
  const styles = useStyles(makeStyles);
  return (
    <Pressable style={styles.row} onPress={onPress} accessibilityRole="button" android_ripple={{ color: "rgba(255,255,255,0.06)" }}>
      <View style={[styles.rowIcon, danger && styles.rowIconDanger]}>
        <Ionicons name={icon} size={17} color={danger ? COLORS.danger : COLORS.violet} />
      </View>
      <View style={styles.rowText}>
        <Text style={[styles.rowLabel, danger && { color: COLORS.danger }]} numberOfLines={1}>
          {label}
        </Text>
        {detail ? (
          <Text style={styles.rowDetail} numberOfLines={1}>
            {detail}
          </Text>
        ) : null}
      </View>
      <Ionicons name="chevron-forward" size={14} color={COLORS.subtle} style={{ opacity: 0.9 }} />
    </Pressable>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    root: { flex: 1, justifyContent: "flex-end" },
    backdrop: { ...StyleSheet.absoluteFillObject },
    sheetWrap: {
      borderTopLeftRadius: RADIUS.xxl,
      borderTopRightRadius: RADIUS.xxl,
      borderWidth: 1,
      borderBottomWidth: 0,
      paddingHorizontal: 16,
      paddingTop: 6,
      maxHeight: "78%",
      overflow: "hidden",
    },
    grabberWrap: { alignItems: "center", paddingVertical: 4, zIndex: 2 },
    grabberHit: { paddingHorizontal: 24, paddingVertical: 5 },
    grabber: { width: 36, height: 4, borderRadius: 2, backgroundColor: "rgba(255,255,255,0.16)" },
    header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingBottom: 10, paddingTop: 2, zIndex: 1, gap: 12 },
    title: { color: COLORS.text, fontSize: 16, fontWeight: "800", letterSpacing: -0.2, flex: 1 },
    closeBtn: { width: 30, height: 30, borderRadius: 15, backgroundColor: "rgba(255,255,255,0.06)", alignItems: "center", justifyContent: "center" },
    scroll: { zIndex: 1, maxHeight: 420 },
    content: { paddingBottom: 6 },
    message: { color: COLORS.muted, fontSize: 13.5, lineHeight: 19, paddingBottom: 14 },
    actions: { flexDirection: "row", gap: 10, paddingTop: 2 },
    action: { flex: 1, height: 46, borderRadius: RADIUS.lg, alignItems: "center", justifyContent: "center", borderWidth: 1 },
    actionGhost: { backgroundColor: "rgba(255,255,255,0.06)", borderColor: "rgba(255,255,255,0.08)" },
    actionPrimary: { backgroundColor: "rgba(34,211,238,0.14)", borderColor: "rgba(34,211,238,0.18)" },
    actionDanger: { backgroundColor: "rgba(239,68,68,0.14)", borderColor: "rgba(239,68,68,0.2)" },
    actionGhostText: { color: COLORS.text, fontSize: 14.5, fontWeight: "700" },
    actionText: { fontSize: 14.5, fontWeight: "800" },
    row: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 10, minHeight: 44 },
    rowIcon: { width: 34, height: 34, borderRadius: 11, backgroundColor: "rgba(139,92,246,0.12)", alignItems: "center", justifyContent: "center" },
    rowIconDanger: { backgroundColor: "rgba(239,68,68,0.12)" },
    rowText: { flex: 1, gap: 1 },
    rowLabel: { color: COLORS.text, fontSize: 14.5, fontWeight: "600" },
    rowDetail: { color: COLORS.subtle, fontSize: 11.5, fontWeight: "500" },
  });
