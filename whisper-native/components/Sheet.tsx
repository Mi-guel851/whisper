import { SheetPresentedContext, SheetSurfaceContext } from "@/lib/sheetPresentation";
import { PopupChromeProvider, borderlessPopupStyle, borderlessPopupStyles } from "@/lib/popupChrome";
import { claimKeyboardLift } from "@/lib/keyboardLift";
import { PopupBackdrop } from "@/components/PopupBackdrop";
import TypingSparks from "./TypingSparks";
import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { Modal, ScrollView, StyleSheet, Text, View, useWindowDimensions, type StyleProp, type TextStyle } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { KeyboardShift } from "@/components/KeyboardShift";
import { usePresentation } from "@/components/SpringModal";
import { MorphSheet } from "@/components/MorphSheet";
import { NativeSheet } from "@/components/NativeSheet";
import { COLORS, GLASS, PALETTE_ID, RADIUS, popupShadow, useStyles } from "@/lib/theme";
import { useReducedMotion } from "@/lib/reducedMotion";

/**
 * THE SHARED SHEET — one component, three shapes, one window each.
 *
 * WHAT IT USED TO BE
 *
 * `@gorhom/bottom-sheet` inside a React Native `Modal`: two windows' worth of
 * setup (the Modal's own Window/DecorView, then the sheet's JS pan + snap-point
 * bookkeeping), an `enableDynamicSizing` re-measure after the content's first
 * layout, and a `forceClose` on a timer-ish callback to start the exit. Every
 * one of those is a step the user waits for between the tap and pixels.
 *
 * WHAT IT IS NOW
 *
 *   variant="sheet"  → `NativeSheet`: one `translateY` spring on the UI thread,
 *                      driven by a recogniser that only covers the header
 *                      strip. No snap-point array, no dynamic-sizing
 *                      re-measure, no `forceClose`; dismissal completes on the
 *                      spring's own UI-thread callback instead of a JS timer.
 *                      The panel still lives in a modal window — see
 *                      `lib/nativeSheet.ts` for why that window is
 *                      load-bearing (the dock is drawn over every scene).
 *   variant="center" → the measured FLIP dialog (`MorphSheet`). A centred card
 *                      is a different control from a bottom sheet; the web
 *                      scales it in from the pressed point and so does this.
 *   variant="page"   → the same card, filling the viewport.
 *
 * THE FRAME REF IS NOT A CACHE
 *
 * `frame` keeps the last populated children/footer while the panel slides out.
 * Callers clear their selection in `onClose`, and a sheet that emptied itself
 * mid-exit would visibly collapse to nothing halfway down. It is written only
 * while `visible`, so a closed sheet never resurrects stale content.
 */
export function Sheet({ visible, onClose, onDismiss, title, subtitle, titleStyle, subtitleStyle, children,
 dismissable = true, showClose = dismissable, variant = "sheet", scroll = false, footer,
 maxHeightRatio = .9, showHandle = true, originRef,
}: {
 visible: boolean; onClose: () => void; onDismiss?: () => void; title?: string; subtitle?: string;
 titleStyle?: StyleProp<TextStyle>; subtitleStyle?: StyleProp<TextStyle>; children: React.ReactNode;
 dismissable?: boolean; showClose?: boolean; variant?: "center" | "sheet" | "page";
 scroll?: boolean; footer?: React.ReactNode; maxHeightRatio?: number; showHandle?: boolean;
 originRef?: React.RefObject<View | null>;
}) {
 const presentation = usePresentation();
 visible = visible && !presentation?.leaving;
 const styles = borderlessPopupStyles(useStyles(makeStyles)), insets = useSafeAreaInsets();
 const { height } = useWindowDimensions();
 const reduced = useReducedMotion();
 /* `retained` keeps the panel mounted through its exit; `inputReady` is set by
    the surface once the panel has actually seated, which is what releases the
    deferred keyboard focus (see PopupTextInput). */
 const [retained, setRetained] = useState(visible);
 const [inputReady, setInputReady] = useState(false);
 const presented = useRef(visible);
 const latest = useRef({ visible, dismissable, onClose, onDismiss, complete: presentation?.complete });
 latest.current = { visible, dismissable, onClose, onDismiss, complete: presentation?.complete };
 /* Keep the last populated frame while the caller clears its selection on
    close; a sheet that emptied itself would collapse mid-exit. */
 const frame = useRef({ children, footer, title, subtitle });
 if (visible) frame.current = { children, footer, title, subtitle };
 ({ children, footer, title, subtitle } = frame.current);
 useEffect(() => { if (visible) { presented.current = true; setRetained(true); } }, [visible]);
 useEffect(() => { if (!visible) setInputReady(false); }, [visible]);

 const finish = useCallback(() => {
  if (!presented.current) return;
  presented.current = false;
  setRetained(false);
  setInputReady(false);
  latest.current.complete?.();
  latest.current.onDismiss?.();
 }, []);

 useEffect(() => { if (variant === "sheet" && visible) return claimKeyboardLift(); }, [variant, visible]);

 const cap = Math.round((height - insets.top - insets.bottom) * Math.min(.95, Math.max(.4, maxHeightRatio)));
 const heading = title || subtitle || showClose ? <View style={styles.headerBlock}>
  <View style={styles.header}>{title ? <Text style={[styles.title, titleStyle]}>{title}</Text> : <View style={styles.headerSpacer}/>}
   {showClose ? <Pressable onPress={onClose} hitSlop={12} accessibilityLabel="Close" style={borderlessPopupStyle(styles.closeBtn)}><Ionicons name="close" size={16} color={COLORS.muted}/></Pressable> : null}
  </View>{subtitle ? <Text style={[styles.subtitleText, subtitleStyle]}>{subtitle}</Text> : null}
 </View> : null;

 if (!visible && !retained) return null;

 /* THE SHEET — the only popup path in the app that is not a `Modal`.
  *
  * It animates one `translateY` on the UI thread from a panel that is already
  * mounted and already measured, so the first frame after the tap is a style
  * change, not a window attach plus a layout plus a snap-point sort. The panel
  * is mounted at all times (`anchor` sits at the bottom edge) and hidden by
  * pointer-events and by its own travel, which is what makes an open a pure
  * UI-thread change.
  *
  * `PopupBackdrop` still retains the single page-level frost, and the panel
  * paints its own dim in the same shared value as its travel, so the dim and
  * the panel can never disagree mid-slide. */
 if (variant === "sheet") return <Modal transparent visible animationType="none" statusBarTranslucent onRequestClose={dismissable ? onClose : () => {}}>
  <PopupChromeProvider><PopupBackdrop active={visible || retained}/><KeyboardShift ownsModal active={visible} style={styles.sheetLift}>
   <SheetSurfaceContext.Provider value>
    <SheetPresentedContext.Provider value={visible && inputReady}>
     <NativeSheet
      visible={visible}
      dismissable={dismissable}
      reduced={reduced}
      onSeated={() => setInputReady(true)}
      onClose={() => { setInputReady(false); latest.current.onClose(); }}
      onClosed={finish}
      backdropOpacity={.14}
      style={{ backgroundColor: COLORS.surfaceSolid, borderTopLeftRadius: 20, borderTopRightRadius: 20, paddingBottom: Math.max(18, insets.bottom), maxHeight: cap }}
      header={showHandle ? <View style={styles.grabber}><View style={styles.dragHandle}/></View> : <View style={styles.grabberBare}/>}
     >
      {scroll ? <ScrollView keyboardShouldPersistTaps="handled" style={styles.bodyScroll} contentContainerStyle={{ paddingHorizontal: 18, paddingBottom: 2 }}>
       {heading}{children}{footer}
      </ScrollView> : <View style={{ paddingHorizontal: 18 }}>{heading}{children}{footer}</View>}
     </NativeSheet>
    </SheetPresentedContext.Provider>
   </SheetSurfaceContext.Provider>
  </KeyboardShift>{visible ? <TypingSparks/> : null}</PopupChromeProvider>
 </Modal>;

 return <Modal transparent visible animationType="none" statusBarTranslucent onRequestClose={dismissable ? onClose : () => {}}>
  <PopupChromeProvider><View style={borderlessPopupStyle(variant === "page" ? { flex: 1, paddingTop: insets.top, paddingBottom: insets.bottom } : styles.root)}>
   <PopupBackdrop active={visible || retained}/>
   <Pressable style={borderlessPopupStyle(StyleSheet.absoluteFill)} onPress={dismissable ? onClose : undefined} accessibilityLabel="Close sheet" />
   <KeyboardShift ownsModal active={visible} style={variant === "page" ? { flex: 1, width: "100%" } : styles.dialogShift}>
    <MorphSheet fill={variant === "page"} radius={variant === "page" ? 0 : 20} visible={visible} originRef={originRef} onExitComplete={finish} style={variant === "page" ? { flex: 1, width: "100%" } : styles.dialogFrame}>
     <View style={borderlessPopupStyle([styles.dialog, popupShadow(), { flex: variant === "page" ? 1 : undefined, maxHeight: variant === "page" ? height - insets.top - insets.bottom : cap, backgroundColor: COLORS.surfaceSolid }])}>
      {heading}{scroll ? <ScrollView keyboardShouldPersistTaps="handled" style={borderlessPopupStyle({ flexShrink: 1 })}>{children}</ScrollView> : children}{footer}
     </View>
    </MorphSheet>
   </KeyboardShift>{visible ? <TypingSparks/> : null}
  </View></PopupChromeProvider>
 </Modal>;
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
  const styles = borderlessPopupStyles(useStyles(makeStyles));
  return (
    <Sheet visible={visible} onClose={onCancel} title={title} showClose={false} variant="center">
      {message ? <Text style={styles.message}>{message}</Text> : null}
      <View style={borderlessPopupStyle(styles.actions)}>
        <Pressable style={borderlessPopupStyle([styles.action, styles.actionGhost])} onPress={onCancel} disabled={busy} accessibilityRole="button">
          <Text style={styles.actionGhostText}>Cancel</Text>
        </Pressable>
        <Pressable
          style={borderlessPopupStyle([styles.action, destructive ? styles.actionDanger : styles.actionPrimary])}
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
  onPressIn,
  danger = false,
  neutral = false,
  showChevron = true,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  detail?: string;
  onPress: () => void;
  /** Press-in: preload the destination shell before the push. */
  onPressIn?: () => void;
  danger?: boolean;
  neutral?: boolean;
  showChevron?: boolean;
}) {
  const styles = useStyles(makeStyles);
  return (
    <Pressable style={styles.row} onPress={onPress} onPressIn={onPressIn} accessibilityRole="button" android_ripple={{ color: GLASS.buttonSecondary.border }}>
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
    /* The panel: the only animated view in the sheet path. Its height is the
       content's own, so a short sheet is short and a long one clamps to `cap`
       — no snap-point array, no dynamic-sizing re-measure. */
    /* The modal lift sizes to content by default; a bottom sheet needs the
       whole window so its panel can sit on the bottom edge. */
    sheetLift: { flex: 1, width: "100%", alignItems: "stretch" },
    panel: { width: "100%" },
    /* The gesture strip. It carries the drag recogniser, so it must not be
       inside the scroll body: a pan there would compete with list scrolling. */
    grabber: { alignItems: "center", paddingTop: 8, paddingBottom: 4, minHeight: 28 },
    /* `showHandle={false}` still needs a grab strip: it is the drag region. */
    grabberBare: { minHeight: 14 },
    bodyScroll: { flexGrow: 0 },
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
      backgroundColor: PALETTE_ID === "mono" ? "rgba(239,243,244,0.10)" : GLASS.tint === "dark" ? "rgba(139,92,246,0.14)" : COLORS.cyanSoft,
      alignItems: "center",
      justifyContent: "center",
    },
    rowIconDanger: { backgroundColor: COLORS.dangerSoft },
    rowIconNeutral: { backgroundColor: GLASS.buttonSecondary.bg },
    rowText: { flex: 1, gap: 1 },
    rowLabel: { color: COLORS.text, fontSize: 13.5, fontWeight: "600" },
    rowDetail: { color: COLORS.subtle, fontSize: 11, fontWeight: "500" },
  });
