import { Ionicons } from "@expo/vector-icons";
import { BlurView } from "expo-blur";
import { BLUR_METHOD } from "@/lib/blur";
import React, { useEffect } from "react";
import {
  KeyboardAvoidingView,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import Animated, { Easing, runOnJS, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { KeyboardShift } from "@/components/KeyboardShift";
import { COLORS, GLASS, GLASS_LEVELS, RADIUS, useStyles } from "@/lib/theme";

/**
 * WHISPER NATIVE 2.0 — Premium Popup (§51, §6)
 * Every popup is a centered modal dialog — it pops in place and stays in the
 * middle of the screen (never a slider from the bottom edge).
 * - Open 180-240ms, close 150-200ms using transform+opacity only (no scale bounce)
 * - Title (+ optional subtitle), rows [icon] label, safe-area inset, max-height scroll
 * - Destructive confirm sits inside ConfirmSheet with distinct styling
 * - KeyboardAvoidingView keeps input dialogs (edit profile, tip sheet) usable
 *   with the keyboard up: the dialog rides above it instead of being covered.
 */

const OPEN_MS = 210; // within 180-240
const CLOSE_MS = 170; // within 150-200
const BEZIER = Easing.bezier(0.22, 1, 0.36, 1);
const BEZIER_OUT = Easing.bezier(0.65, 0, 0.35, 1);

export function Sheet({
  visible,
  onClose,
  title,
  subtitle,
  children,
  dismissable = true,
  showClose = dismissable,
  variant = "center",
}: {
  visible: boolean;
  onClose: () => void;
  title?: string;
  /** Supporting line under the title ("Changes save to your profile…"). */
  subtitle?: string;
  children: React.ReactNode;
  dismissable?: boolean;
  /** Hide the chrome close button while retaining backdrop/back-button dismissal. */
  showClose?: boolean;
  /** All native sheets are centered glass dialogs; bottom-sheet motion is not used. */
  variant?: "center";
}) {
  const styles = useStyles(makeStyles);
  const progress = useSharedValue(0);
  const [mounted, setMounted] = React.useState(visible);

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
    opacity: progress.value,
    transform: [{ scale: 0.92 + progress.value * 0.08 }],
  }));

  if (!mounted) return null;

  /* The strong-glass level, resolved per theme. Light mode gets its own
     surface (near-white glass, dark-hairline border) — a dark dialog on a
     light page was the last unreadable surface in the light theme. */
  const strong = GLASS_LEVELS.strong;
  const isDark = GLASS.tint === "dark";
  const surfaceBackground = isDark ? strong.backgroundDark : strong.backgroundLight;
  const surfaceBorder = isDark ? strong.borderDark : strong.borderLight;

  return (
    <Modal transparent visible animationType="none" onRequestClose={onClose} statusBarTranslucent>
      {/* The dialog stays centred in the *visible* viewport: on iOS the KAV
          lifts it above the keyboard; on Android Expo's resize mode shrinks
          the window, so centring alone keeps it in the usable middle. */}
      <KeyboardAvoidingView
        style={styles.kav}
        behavior="padding"
        pointerEvents="box-none"
      >
        <View style={styles.root}>
          <Animated.View style={[styles.backdrop, backdropStyle]}>
            <BlurView intensity={20} tint={GLASS.tint} experimentalBlurMethod={BLUR_METHOD} style={StyleSheet.absoluteFill} />
            <View style={[StyleSheet.absoluteFill, isDark ? { backgroundColor: "rgba(2,2,10,0.44)" } : { backgroundColor: "rgba(22,23,44,0.32)" }]} />
            <Pressable style={StyleSheet.absoluteFill} onPress={dismissable ? onClose : undefined} accessibilityLabel="Close sheet" />
          </Animated.View>

          {/* The lift wrapper must not stretch (flex: 1) — it would fill the
              whole viewport and pin the dialog to the top. It only wraps the
              dialog, so the centred root keeps it in the middle of the screen. */}
          <KeyboardShift ownsModal active={visible} style={styles.dialogShift}>
          <Animated.View
            style={[
              styles.dialogWrap,
              sheetStyle,
              {
                paddingBottom: 0,
                backgroundColor: surfaceBackground,
                borderColor: surfaceBorder,
              },
            ]}
          >
            <BlurView
              intensity={strong.blurIntensity}
              tint={GLASS.tint}
              experimentalBlurMethod={BLUR_METHOD}
              style={[StyleSheet.absoluteFill, { borderRadius: RADIUS.xxl, overflow: "hidden" }]}
            />

            {title || subtitle ? (
              <View style={styles.headerBlock}>
                <View style={styles.header}>
                  <Text style={[styles.title, styles.titleDialog]} numberOfLines={2}>
                    {title}
                  </Text>
                  {showClose && (
                    <Pressable onPress={onClose} hitSlop={12} accessibilityLabel="Close" style={styles.closeBtn}>
                      <Ionicons name="close" size={18} color={COLORS.muted} />
                    </Pressable>
                  )}
                </View>
                {subtitle ? (
                  <Text style={styles.subtitleText}>{subtitle}</Text>
                ) : null}
              </View>
            ) : null}
            <ScrollView style={styles.scroll} contentContainerStyle={styles.content} showsVerticalScrollIndicator={false} bounces={false}>
              {children}
            </ScrollView>
          </Animated.View>
          </KeyboardShift>
        </View>
      </KeyboardAvoidingView>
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
    <Sheet visible={visible} onClose={onCancel} title={title} variant="center">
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
  neutral = false,
  showChevron = true,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  detail?: string;
  onPress: () => void;
  danger?: boolean;
  /** Use the neutral plate used by friend actions instead of the violet accent. */
  neutral?: boolean;
  /** Some web-parity action lists are intentionally flat, without arrows. */
  showChevron?: boolean;
}) {
  const styles = useStyles(makeStyles);
  return (
    <Pressable style={styles.row} onPress={onPress} accessibilityRole="button" android_ripple={{ color: GLASS.buttonSecondary.border }}>
      <View style={[styles.rowIcon, neutral && styles.rowIconNeutral, danger && styles.rowIconDanger]}>
        <Ionicons name={icon} size={17} color={danger ? COLORS.danger : neutral ? COLORS.muted : COLORS.violet} />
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
      {showChevron ? <Ionicons name="chevron-forward" size={14} color={COLORS.subtle} style={{ opacity: 0.9 }} /> : null}
    </Pressable>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    kav: { flex: 1 },
    root: { flex: 1, justifyContent: "center", alignItems: "center", paddingHorizontal: 20 },
    dialogShift: { flex: 0, width: "100%", alignItems: "center", justifyContent: "center" },
    dialogWrap: {
      alignSelf: "center",
      width: "86%",
      maxWidth: 400,
      borderRadius: RADIUS.xxl,
      borderWidth: 1,
      paddingHorizontal: 18,
      paddingTop: 20,
      paddingBottom: 20,
      maxHeight: "78%",
      overflow: "hidden",
      shadowColor: "#000000",
      shadowOpacity: 0.5,
      shadowRadius: 40,
      shadowOffset: { width: 0, height: 18 },
      elevation: 24,
    },
    backdrop: { ...StyleSheet.absoluteFillObject },
    header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingBottom: 4, paddingTop: 2, zIndex: 1, gap: 12 },
    headerBlock: { paddingBottom: 10, paddingTop: 2, zIndex: 1 },
    title: { color: COLORS.text, fontSize: 16, fontWeight: "800", letterSpacing: -0.2, flex: 1 },
    /* Centered dialogs read like the web's modals: a bigger title, a round
       close disc, and the supporting line under it. */
    titleDialog: { fontSize: 21, fontWeight: "800", letterSpacing: -0.4 },
    subtitleText: { color: COLORS.muted, fontSize: 13.5, lineHeight: 19, fontWeight: "500", paddingTop: 2 },
    closeBtn: { width: 38, height: 38, borderRadius: 19, borderWidth: 1, borderColor: GLASS.border, backgroundColor: GLASS.buttonSecondary.bg, alignItems: "center", justifyContent: "center" },
    scroll: { zIndex: 1, maxHeight: 420 },
    content: { paddingBottom: 6 },
    message: { color: COLORS.muted, fontSize: 13.5, lineHeight: 19, paddingBottom: 14 },
    actions: { flexDirection: "row", gap: 10, paddingTop: 2 },
    action: { flex: 1, height: 46, borderRadius: RADIUS.lg, alignItems: "center", justifyContent: "center", borderWidth: 1 },
    actionGhost: { backgroundColor: GLASS.buttonSecondary.bg, borderColor: GLASS.buttonSecondary.border },
    actionPrimary: { backgroundColor: COLORS.cyanSoft, borderColor: COLORS.borderStrong },
    actionDanger: { backgroundColor: COLORS.dangerSoft, borderColor: COLORS.borderStrong },
    actionGhostText: { color: COLORS.text, fontSize: 14.5, fontWeight: "700" },
    actionText: { fontSize: 14.5, fontWeight: "800" },
    row: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      paddingVertical: 10,
      minHeight: 44,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: GLASS.border,
    },
    rowIcon: {
      width: 34,
      height: 34,
      borderRadius: 11,
      backgroundColor: GLASS.tint === "dark" ? "rgba(139,92,246,0.14)" : COLORS.cyanSoft,
      alignItems: "center",
      justifyContent: "center",
    },
    rowIconDanger: { backgroundColor: COLORS.dangerSoft },
    rowIconNeutral: { backgroundColor: GLASS.buttonSecondary.bg },
    rowText: { flex: 1, gap: 1 },
    rowLabel: { color: COLORS.text, fontSize: 14.5, fontWeight: "600" },
    rowDetail: { color: COLORS.subtle, fontSize: 11.5, fontWeight: "500" },
  });
