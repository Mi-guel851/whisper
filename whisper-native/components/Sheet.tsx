import { Ionicons } from "@expo/vector-icons";
import { BlurView } from "expo-blur";
import { SHEET_BLUR_METHOD } from "@/lib/blur";
import React, { useEffect } from "react";
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type StyleProp,
  type TextStyle,
} from "react-native";
import Animated, { Easing, runOnJS, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { KeyboardShift } from "@/components/KeyboardShift";
import { COLORS, GLASS, GLASS_LEVELS, RADIUS, popupShadow, useStyles } from "@/lib/theme";

/**
 * WHISPER NATIVE — centered popup with liquid glass
 *
 * Pops in the middle and stays there. The card sizes to its children so every
 * row and button is on screen — no inner 420px scroller, no clipped last row.
 * Pass `scroll` only for long lists / forms that can actually overflow.
 *
 * LIQUID GLASS: Uses dimezisBlurView for real backdrop blur, high intensity
 * (80) for the card, and a dimmed blurred backdrop (36). The previous
 * transparent look came from BLUR_METHOD="none" which gave only a tint.
 * Now all popups use SHEET_BLUR_METHOD globally.
 *
 * ANIMATION: Reduced to 110ms in / 90ms out for instant feel.
 */

const OPEN_MS = 110;
const CLOSE_MS = 90;
const BEZIER = Easing.out(Easing.cubic);
const BEZIER_OUT = Easing.in(Easing.cubic);

export function Sheet({
  visible,
  onClose,
  title,
  subtitle,
  titleStyle,
  subtitleStyle,
  children,
  dismissable = true,
  showClose = dismissable,
  variant = "center",
  scroll = false,
  footer,
}: {
  visible: boolean;
  onClose: () => void;
  title?: string;
  subtitle?: string;
  /** Lets a ported sheet match its web modal's header type exactly. */
  titleStyle?: StyleProp<TextStyle>;
  subtitleStyle?: StyleProp<TextStyle>;
  children: React.ReactNode;
  dismissable?: boolean;
  showClose?: boolean;
  variant?: "center" | "sheet";
  /** Opt-in. Off by default so menus and confirms render as one static page. */
  scroll?: boolean;
  footer?: React.ReactNode;
}) {
  const styles = useStyles(makeStyles);
  const { height: windowHeight } = useWindowDimensions();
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
    transform: [{ scale: 0.96 + progress.value * 0.04 }],
  }));

  if (!mounted) return null;

  const strong = GLASS_LEVELS.strong;
  const isDark = GLASS.tint === "dark";
  // More opaque for liquid glass - avoid transparency complaint
  const surfaceBackground = isDark ? "rgba(22,22,32,0.94)" : "rgba(255,255,255,0.96)";
  const surfaceBorder = isDark ? "rgba(255,255,255,0.16)" : "rgba(22,23,44,0.14)";
  /* Pixel cap, not a percentage — Android percentage maxHeight on an
     un-sized parent is what used to squash the card and clip the last row. */
  const maxCardHeight = Math.round(windowHeight * 0.9);

  const body = scroll ? (
    <ScrollView
      style={[styles.body, { maxHeight: maxCardHeight - 88 }]}
      contentContainerStyle={styles.bodyContent}
      showsVerticalScrollIndicator={false}
      bounces={false}
      keyboardShouldPersistTaps="handled"
    >
      {children}
    </ScrollView>
  ) : (
    <View style={styles.bodyStatic}>{children}</View>
  );

  return (
    <Modal transparent visible animationType="none" onRequestClose={onClose} statusBarTranslucent>
      <View style={styles.root}>
        <Animated.View style={[styles.backdrop, backdropStyle]}>
          <BlurView intensity={36} tint={GLASS.tint} experimentalBlurMethod={SHEET_BLUR_METHOD} style={StyleSheet.absoluteFill} />
          <View style={[StyleSheet.absoluteFill, isDark ? { backgroundColor: "rgba(2,2,10,0.52)" } : { backgroundColor: "rgba(22,23,44,0.38)" }]} />
          <Pressable style={StyleSheet.absoluteFill} onPress={dismissable ? onClose : undefined} accessibilityLabel="Close sheet" />
        </Animated.View>

        <KeyboardShift ownsModal active={visible} style={styles.dialogShift}>
          <Animated.View style={[styles.dialogFrame, sheetStyle, { maxHeight: maxCardHeight }]}>
            {/* An opaque backing holds the small neutral shadow. Shadowing the
                translucent content instead would also cast its text on iOS. */}
            <View pointerEvents="none" style={[styles.dialogDepth, popupShadow()]} />
            <View style={[styles.dialog, {
              maxHeight: maxCardHeight,
              borderColor: surfaceBorder,
              backgroundColor: surfaceBackground,
            }]}>
              <BlurView
                intensity={80}
                tint={GLASS.tint}
                experimentalBlurMethod={SHEET_BLUR_METHOD}
                style={[StyleSheet.absoluteFill, { borderRadius: RADIUS.xxl, overflow: "hidden" }]}
              />
              {/* Extra solid wash to prevent full transparency while keeping blur */}
              <View pointerEvents="none" style={[StyleSheet.absoluteFill, { borderRadius: RADIUS.xxl, backgroundColor: surfaceBackground, opacity: 0.92 }]} />

              {title || subtitle || showClose ? (
                <View style={styles.headerBlock}>
                  <View style={styles.header}>
                    {title ? (
                      <Text style={[styles.title, titleStyle]} numberOfLines={2}>
                        {title}
                      </Text>
                    ) : (
                      <View style={styles.headerSpacer} />
                    )}
                    {showClose ? (
                      <Pressable onPress={onClose} hitSlop={12} accessibilityLabel="Close" style={styles.closeBtn}>
                        <Ionicons name="close" size={16} color={COLORS.muted} />
                      </Pressable>
                    ) : null}
                  </View>
                  {subtitle ? <Text style={[styles.subtitleText, subtitleStyle]}>{subtitle}</Text> : null}
                </View>
              ) : null}

              {body}
              {footer ? <View style={styles.footer}>{footer}</View> : null}
            </View>
          </Animated.View>
        </KeyboardShift>
      </View>
    </Modal>
  );
}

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
    <Sheet visible={visible} onClose={onCancel} title={title} showClose={false} variant="center">
      {message ? <Text style={styles.message}>{message}</Text> : null}
      <View style={styles.actions}>
        <Pressable style={[styles.action, styles.actionGhost]} onPress={onCancel} disabled={busy} accessibilityRole="button">
          <Text style={styles.actionGhostText}>Cancel</Text>
        </Pressable>
        <Pressable
          style={[styles.action, destructive ? styles.actionDanger : styles.actionPrimary]}
          onPress={onConfirm}
          disabled={busy}
          accessibilityRole="button"
        >
          {destructive ? (
            <Text style={[styles.actionText, { color: COLORS.danger }]}>{busy ? "Working…" : confirmLabel}</Text>
          ) : (
            <Text style={styles.actionText}>{busy ? "Working…" : confirmLabel}</Text>
          )}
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
  neutral?: boolean;
  showChevron?: boolean;
}) {
  const styles = useStyles(makeStyles);
  return (
    <Pressable style={styles.row} onPress={onPress} accessibilityRole="button" android_ripple={{ color: GLASS.buttonSecondary.border }}>
      <View style={[styles.rowIcon, neutral && styles.rowIconNeutral, danger && styles.rowIconDanger]}>
        <Ionicons name={icon} size={15} color={danger ? COLORS.danger : neutral ? COLORS.muted : COLORS.violet} />
      </View>
      <View style={styles.rowText}>
        {danger ? (
          <Text style={[styles.rowLabel, { color: COLORS.danger }]} numberOfLines={1}>{label}</Text>
        ) : (
          <Text style={styles.rowLabel} numberOfLines={1}>{label}</Text>
        )}
        {detail ? (
          <Text style={styles.rowDetail} numberOfLines={1}>
            {detail}
          </Text>
        ) : null}
      </View>
      {showChevron ? <Ionicons name="chevron-forward" size={13} color={COLORS.subtle} style={{ opacity: 0.9 }} /> : null}
    </Pressable>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    root: { flex: 1, justifyContent: "center", alignItems: "center", paddingHorizontal: 18 },
    dialogShift: { flex: 0, width: "100%", alignItems: "stretch" },
    dialogFrame: { alignSelf: "center", width: "100%", maxWidth: 400, flexGrow: 0, flexShrink: 0, borderRadius: RADIUS.xxl },
    dialogDepth: { ...StyleSheet.absoluteFillObject, borderRadius: RADIUS.xxl, backgroundColor: COLORS.surfaceSolid },
    dialog: {
      width: "100%",
      borderRadius: RADIUS.xxl,
      borderWidth: 1,
      paddingHorizontal: 16,
      paddingTop: 18,
      paddingBottom: 18,
      overflow: "hidden",
    },
    backdrop: { ...StyleSheet.absoluteFillObject },
    header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", zIndex: 1, gap: 10 },
    headerBlock: { paddingBottom: 10, zIndex: 1 },
    headerSpacer: { flex: 1 },
    title: { color: COLORS.text, fontSize: 17, fontWeight: "800", letterSpacing: -0.3, flex: 1 },
    subtitleText: { color: COLORS.muted, fontSize: 12.5, lineHeight: 17, fontWeight: "500", paddingTop: 2 },
    closeBtn: {
      width: 30,
      height: 30,
      borderRadius: 15,
      borderWidth: 1,
      borderColor: GLASS.border,
      backgroundColor: GLASS.buttonSecondary.bg,
      alignItems: "center",
      justifyContent: "center",
    },
    body: { zIndex: 1, flexGrow: 0, flexShrink: 0 },
    bodyContent: { paddingBottom: 2, flexGrow: 0 },
    bodyStatic: { zIndex: 1, flexGrow: 0, flexShrink: 0 },
    footer: { zIndex: 1, paddingTop: 8 },
    message: { color: COLORS.muted, fontSize: 13, lineHeight: 18, paddingBottom: 14 },
    actions: { flexDirection: "row", gap: 8, paddingTop: 4 },
    action: { flex: 1, height: 44, borderRadius: RADIUS.lg, alignItems: "center", justifyContent: "center", borderWidth: 1 },
    actionGhost: { backgroundColor: GLASS.buttonSecondary.bg, borderColor: GLASS.buttonSecondary.border },
    actionPrimary: { backgroundColor: COLORS.cyanSoft, borderColor: COLORS.borderStrong },
    actionDanger: { backgroundColor: COLORS.dangerSoft, borderColor: COLORS.borderStrong },
    actionGhostText: { color: COLORS.text, fontSize: 14, fontWeight: "700" },
    actionText: { fontSize: 14, fontWeight: "800" },
    row: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      paddingVertical: 8,
      minHeight: 44,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: GLASS.border,
    },
    rowIcon: {
      width: 30,
      height: 30,
      borderRadius: 10,
      backgroundColor: GLASS.tint === "dark" ? "rgba(139,92,246,0.14)" : COLORS.cyanSoft,
      alignItems: "center",
      justifyContent: "center",
    },
    rowIconDanger: { backgroundColor: COLORS.dangerSoft },
    rowIconNeutral: { backgroundColor: GLASS.buttonSecondary.bg },
    rowText: { flex: 1, gap: 1 },
    rowLabel: { color: COLORS.text, fontSize: 13.5, fontWeight: "600" },
    rowDetail: { color: COLORS.subtle, fontSize: 11, fontWeight: "500" },
  });
