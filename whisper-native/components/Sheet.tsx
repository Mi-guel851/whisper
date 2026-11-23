import { PopupBackdrop } from "@/components/PopupBackdrop";
import TypingSparks from "./TypingSparks";
import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import React, { useCallback, useEffect, useRef } from "react";
import {
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type StyleProp,
  type TextStyle,
} from "react-native";
import Animated, { Easing, runOnJS, useAnimatedStyle, useSharedValue, withSpring, withTiming } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { KeyboardShift } from "@/components/KeyboardShift";
import { COLORS, GLASS, RADIUS, popupShadow, useStyles } from "@/lib/theme";

/**
 * WHISPER NATIVE — centered popup with liquid glass
 *
 * Pops in the middle and stays there. The card sizes to its children so every
 * row and button is on screen — no inner 420px scroller, no clipped last row.
 * Pass `scroll` only for long lists / forms that can actually overflow.
 *
 * MATERIAL: the card is one opaque themed surface with a hairline, over a
 * shared page blur. It used to stack a Dimezis window-wide blur, a 92% wash and a second
 * opaque "depth" view — three full-card compositing passes that also produced a
 * solid black rectangle whenever the content had not painted yet, which is the
 * country picker's black screen. See `lib/blur.ts` for the full account.
 *
 * ANIMATION: 110ms in / 90ms out, with a watchdog so a close can never strand
 * the modal on screen.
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
  maxHeightRatio = 0.9,
  showHandle = false,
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
  variant?: "center" | "sheet" | "page";
  /** Opt-in. Off by default so menus and confirms render as one static page. */
  scroll?: boolean;
  footer?: React.ReactNode;
  /** Optional per-sheet cap, useful for compact lists such as blocked accounts. */
  maxHeightRatio?: number;
  showHandle?: boolean;
}) {
  const styles = useStyles(makeStyles);
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const progress = useSharedValue(0);
  const [mounted, setMounted] = React.useState(visible);
  const mountedRef = useRef(visible);
  const visibleRef = useRef(visible);
  const transitionRef = useRef(0);
  visibleRef.current = visible;

  const finishClose = useCallback((transition: number) => {
    /* A close completion can arrive on the JS queue just as a new open starts.
       Only the current, still-closed transition may unmount the native Modal. */
    if (transition !== transitionRef.current || visibleRef.current) return;
    mountedRef.current = false;
    setMounted(false);
  }, []);

  useEffect(() => {
    const transition = ++transitionRef.current;
    if (visible) {
      mountedRef.current = true;
      setMounted(true);
      progress.value = withTiming(1, { duration: OPEN_MS, easing: BEZIER });
      return () => {
        if (transitionRef.current === transition) transitionRef.current += 1;
      };
    }

    if (!mountedRef.current) return;
    /* CLOSING MUST ALWAYS COMPLETE. The completion and watchdog share a
       generation guard so an old outro cannot hide a sheet that reopened. */
    progress.value = withTiming(0, { duration: CLOSE_MS, easing: BEZIER_OUT }, (finished) => {
      if (finished) runOnJS(finishClose)(transition);
    });
    const watchdog = setTimeout(() => finishClose(transition), CLOSE_MS + 120);
    return () => {
      clearTimeout(watchdog);
      if (transitionRef.current === transition) transitionRef.current += 1;
    };
  }, [visible, progress, finishClose]);

  /* THE PAGE VARIANT ARRIVES ON A SPRING: one shared value drives a slide
     from below the screen with a touch of overshoot (the container extends
     past the bottom edge so the overshoot never shows a gap), while the
     header and content ride the same curve. A centre card popping in the
     middle of the screen read as a dialog; these two surfaces are pages. */
  const pageSpring = useSharedValue(0);
  useEffect(() => {
    if (variant !== "page") return;
    pageSpring.value = visible
      ? withSpring(1, { damping: 22, stiffness: 190, mass: 0.95 })
      : withTiming(0, { duration: CLOSE_MS, easing: BEZIER_OUT });
  }, [visible, variant, pageSpring]);

  const backdropStyle = useAnimatedStyle(() => ({ opacity: progress.value * 0.98 }));
  const sheetStyle = useAnimatedStyle(() => ({
    opacity: progress.value,
    transform: [{ scale: 0.96 + progress.value * 0.04 }],
  }));
  const pageStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: (1 - pageSpring.value) * (windowHeight + 80) }],
  }));
  const pageContentStyle = useAnimatedStyle(() => ({
    opacity: Math.min(1, Math.max(0, pageSpring.value * 1.4 - 0.2)),
  }));

  /* `visible` mounts the native Modal in the same commit; `mounted` keeps it
     alive only while the closing animation finishes. */
  const shouldMount = visible || mounted;
  if (!shouldMount) return null;

  const isDark = GLASS.tint === "dark";
  /* THE SHEET IS THE THEME'S OWN OPAQUE SURFACE (2026-11-19).
     It used to hardcode `#1a1025` — a blue-violet — so every dialog and every
     full-page sheet (Account options, Verification, country picker, the edit
     forms) was a tinted pane on a pure-black app. Dark theme is fully black
     now: the sheet reads `COLORS.surfaceSolid`, which is a neutral near-black
     in the dark palette and the white card in the light one. Only the scrim
     stays translucent. */
  const surfaceBackground = isDark ? COLORS.surfaceSolid : "#ffffff";
  const surfaceBorder = isDark ? "rgba(255,255,255,0.16)" : "rgba(22,23,44,0.14)";
  /* Pixel cap, not a percentage — Android percentage maxHeight on an
     un-sized parent is what used to squash the card and clip the last row. */
  const maxCardHeight = Math.round(windowHeight * Math.min(0.95, Math.max(0.4, maxHeightRatio)));

  /* FULL-SCREEN SPRINGED PAGE (variant="page"): the account options and the
     verification centre are destinations, not dialogs — they cover the whole
     screen, arrive on a spring from below, and arrange their content in one
     scrollable column under a large-title header. */
  if (variant === "page") {
    return (
      /* NO WHITE FRAME BEFORE THE SPRING — 2026-10-30.
         On Android the native Modal window paints its own opaque background
         (white) for the first frame, before JS has run the spring and before
         the sheet — which starts a whole window-height below the fold — can
         cover it. Dark-mode users saw a white flash on every open.
         `transparent` makes the window itself draw nothing; the page paints
         its own surface instead. iOS keeps the opaque presentation: UIKit
         never showed the flash, and a transparent Modal changes how it
         presents and lays out. */
      <Modal
        visible
        animationType="none"
        onRequestClose={onClose}
        statusBarTranslucent
        transparent={Platform.OS === "android"}
      >
        {/* The scrim the transparent Android window no longer provides: a
            full-screen surface in the page's own background colour, so the
            screen underneath never shows through the spring — and the
            overshoot gap below the sheet's bottom edge stays dark instead of
            flashing content. box-none keeps touches flowing to the sheet. */}
        <View
          style={[StyleSheet.absoluteFill, { backgroundColor: surfaceBackground }]}
          pointerEvents="box-none"
        >
          <Animated.View
            style={[
              styles.pageRoot,
              {
                backgroundColor: surfaceBackground,
                paddingTop: insets.top + 8,
                paddingBottom: insets.bottom + 10,
              },
              pageStyle,
            ]}
          >
            <Animated.View style={[styles.pageHeader, pageContentStyle]}>
              <View style={styles.pageHeaderRow}>
                <Pressable
                  onPress={onClose}
                  hitSlop={12}
                  accessibilityLabel={`Close ${title ?? "page"}`}
                  style={[styles.closeBtn, { width: 34, height: 34, borderRadius: 17 }]}
                >
                  <Ionicons name="arrow-back" size={17} color={COLORS.text} />
                </Pressable>
                <View style={styles.pageHeaderText}>
                  <Text style={styles.pageTitle} numberOfLines={1}>
                    {title}
                  </Text>
                  {subtitle ? (
                    <Text style={styles.pageSubtitle} numberOfLines={2}>
                      {subtitle}
                    </Text>
                  ) : null}
                </View>
              </View>
            </Animated.View>
            <ScrollView
              style={styles.pageBody}
              contentContainerStyle={styles.pageBodyContent}
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
            >
              <Animated.View style={pageContentStyle}>{children}</Animated.View>
              {footer ? <View style={styles.footer}>{footer}</View> : null}
            </ScrollView>
          </Animated.View>
        </View>
      </Modal>
    );
  }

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
        <PopupBackdrop />
        <Animated.View style={[styles.backdrop, backdropStyle]}>
          <Pressable style={StyleSheet.absoluteFill} onPress={dismissable ? onClose : undefined} accessibilityLabel="Close sheet" />
        </Animated.View>

        <KeyboardShift ownsModal active={visible} style={styles.dialogShift}>
          <Animated.View style={[styles.dialogFrame, sheetStyle, { maxHeight: maxCardHeight }]}>
            <View pointerEvents="none" style={[styles.dialogDepth, popupShadow()]} />
            {/* THE CARD IS ITS OWN SURFACE.
                The separate depth plane only carries the shared popup shadow;
                the readable popup remains the single opaque `dialog` view above
                it, so the content never rides inside a translucent blur stack. */}
            <View style={[styles.dialog, {
              maxHeight: maxCardHeight,
              borderColor: surfaceBorder,
              backgroundColor: surfaceBackground,
            }]}>
              {showHandle ? <View style={[styles.dragHandle, { backgroundColor: isDark ? "rgba(255,255,255,0.15)" : "rgba(0,0,0,0.15)" }]} /> : null}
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
        {visible ? <TypingSparks /> : null}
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
    pageRoot: { position: "absolute", top: 0, left: 0, right: 0, bottom: -80, paddingHorizontal: 18 },
    pageHeader: { paddingTop: 10, paddingBottom: 10 },
    pageHeaderRow: { flexDirection: "row", alignItems: "flex-start", gap: 12 },
    pageHeaderText: { flex: 1, minWidth: 0, gap: 2 },
    pageTitle: { color: COLORS.text, fontSize: 21, lineHeight: 25, fontWeight: "900", letterSpacing: -0.6 },
    pageSubtitle: { color: COLORS.muted, fontSize: 12.5, lineHeight: 16, fontWeight: "500" },
    pageBody: { flex: 1 },
    pageBodyContent: { paddingBottom: 24 },
    dialogShift: { flex: 0, width: "100%", alignItems: "stretch" },
    dialogFrame: { alignSelf: "center", width: "100%", maxWidth: 400, flexGrow: 0, flexShrink: 0, borderRadius: RADIUS.xxl },
    dialogDepth: { ...StyleSheet.absoluteFill, borderRadius: RADIUS.xxl, backgroundColor: COLORS.surfaceSolid },
    dialog: {
      width: "100%",
      borderRadius: RADIUS.xxl,
      borderWidth: 1,
      paddingHorizontal: 16,
      paddingTop: 18,
      paddingBottom: 18,
      // `overflow: hidden` on the *dialog* used to clip the shadow-carrying
      // depth view. The card owns its own rounding now, so the clip moves to
      // the children that actually need it (the scroll body below).
    },
    backdrop: { ...StyleSheet.absoluteFill },
    dragHandle: { width: 36, height: 4, borderRadius: 2, alignSelf: "center", marginTop: -6, marginBottom: 12 },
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
    body: { zIndex: 1, flexGrow: 0, flexShrink: 0, borderRadius: RADIUS.lg },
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
