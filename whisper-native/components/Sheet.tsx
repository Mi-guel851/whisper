import { SheetPresentedContext } from "@/lib/sheetPresentation";
import { Platform } from "react-native";
import { PopupChromeProvider, borderlessPopupStyle } from "@/lib/popupChrome";
import { claimKeyboardLift } from "@/lib/keyboardLift";
import { PopupBackdrop } from "@/components/PopupBackdrop";
import TypingSparks from "./TypingSparks";
import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { Modal, ScrollView, StyleSheet, Text, View, useWindowDimensions, type StyleProp, type TextStyle } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";
import BottomSheet, { BottomSheetBackdrop, BottomSheetScrollView, BottomSheetView, useBottomSheetSpringConfigs, type BottomSheetBackdropProps } from "@gorhom/bottom-sheet";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { KeyboardShift } from "@/components/KeyboardShift";
import { usePresentation } from "@/components/SpringModal";
import { MorphSheet } from "@/components/MorphSheet";
import { COLORS, GLASS, RADIUS, popupShadow, useStyles } from "@/lib/theme";
import { SPRINGS } from "@/lib/springs";
import { useReducedMotion } from "@/lib/reducedMotion";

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
 const styles = useStyles(makeStyles), insets = useSafeAreaInsets();
 const { height } = useWindowDimensions();
 const [retained, setRetained] = useState(visible);
 const [inputReady, setInputReady] = useState(false);
 useEffect(() => { if (!visible) setInputReady(false); }, [visible]);
 const ref = useRef<BottomSheet>(null);
 const reduced = useReducedMotion();
 const config = useBottomSheetSpringConfigs(SPRINGS.sheet);
 useEffect(() => { if (visible) setRetained(true); }, [visible]);
 // Keep the last populated frame while the caller clears its selection on close.
 // Dynamic sizing must not recalculate a smaller snap point halfway through exit.
 const frame = useRef({ children, footer, title, subtitle });
 if (visible) frame.current = { children, footer, title, subtitle };
 ({ children, footer, title, subtitle } = frame.current);
 const latest = useRef({ visible, dismissable, onClose, onDismiss, complete: presentation?.complete });
 latest.current = { visible, dismissable, onClose, onDismiss, complete: presentation?.complete };
 const closing = useRef(false);
 const presented = useRef(visible);
 useEffect(() => { if (visible) presented.current = true; }, [visible]);
 const finish = useCallback(() => {
  if (!presented.current || latest.current.visible) return;
  presented.current = false;
  setRetained(false); latest.current.complete?.(); latest.current.onDismiss?.();
 }, []);
 const sheetClosed = useCallback(() => {
  const wasClosing = closing.current;
  closing.current = false;
  // forceClose cannot be interrupted. Honour a reopen after its completion.
  if (wasClosing && latest.current.visible) { ref.current?.snapToIndex(0); return; }
  if (latest.current.visible && latest.current.dismissable) { latest.current.onClose(); setRetained(false); latest.current.complete?.(); presented.current = false; latest.current.onDismiss?.(); }
  else finish();
 }, [finish]);
 useEffect(() => {
  if (variant !== "sheet" || visible || !retained || closing.current) return;
  closing.current = true;
  ref.current?.forceClose(config);
 }, [visible, retained, variant, config]);
 const backdrop = useCallback((props: BottomSheetBackdropProps) => <BottomSheetBackdrop {...props} opacity={.5} appearsOnIndex={0} disappearsOnIndex={-1} pressBehavior="none" onPress={dismissable ? () => latest.current.onClose() : undefined} />, [dismissable]);
 useEffect(() => { if (variant === "sheet" && visible) return claimKeyboardLift(); }, [variant, visible]);
 const cap = Math.round((height - insets.top - insets.bottom) * Math.min(.95, Math.max(.4, maxHeightRatio)));
 const heading = title || subtitle || showClose ? <View style={styles.headerBlock}>
  <View style={styles.header}>{title ? <Text style={[styles.title, titleStyle]}>{title}</Text> : <View style={styles.headerSpacer}/>}
   {showClose ? <Pressable onPress={onClose} hitSlop={12} accessibilityLabel="Close" style={borderlessPopupStyle(styles.closeBtn)}><Ionicons name="close" size={16} color={COLORS.muted}/></Pressable> : null}
  </View>{subtitle ? <Text style={[styles.subtitleText, subtitleStyle]}>{subtitle}</Text> : null}
 </View> : null;
 if (!visible && !retained) return null;
 if (variant === "sheet") return <Modal transparent visible animationType="none" statusBarTranslucent onRequestClose={dismissable ? onClose : () => {}}>
  <PopupChromeProvider><SheetPresentedContext.Provider value={visible && inputReady}><GestureHandlerRootView style={{ flex: 1 }}><PopupBackdrop/>
   <BottomSheet ref={ref} index={0} animationConfigs={config} animateOnMount={!reduced}
    enableDynamicSizing maxDynamicContentSize={cap} topInset={insets.top} bottomInset={insets.bottom}
    enablePanDownToClose={dismissable} enableHandlePanningGesture={dismissable} enableContentPanningGesture={dismissable}
    backdropComponent={backdrop} onClose={sheetClosed} onChange={index => setInputReady(index >= 0)} keyboardBehavior={Platform.OS === "android" ? "fillParent" : "interactive"} keyboardBlurBehavior="restore" android_keyboardInputMode="adjustResize"
    backgroundStyle={{ backgroundColor: COLORS.surfaceSolid, borderRadius: 20 }}
    handleIndicatorStyle={{ backgroundColor: COLORS.muted, opacity: .45 }} handleComponent={showHandle ? undefined : null}>
    {scroll ? <BottomSheetScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 18, paddingBottom: Math.max(18, insets.bottom) }}>
     {heading}{children}{footer}
    </BottomSheetScrollView> : <BottomSheetView style={borderlessPopupStyle({ padding: 18, paddingBottom: Math.max(18, insets.bottom) })}>{heading}{children}{footer}</BottomSheetView>}
   </BottomSheet>{visible ? <TypingSparks/> : null}
  </GestureHandlerRootView></SheetPresentedContext.Provider></PopupChromeProvider>
 </Modal>;
 return <Modal transparent visible animationType="none" statusBarTranslucent onRequestClose={dismissable ? onClose : () => {}}>
  <PopupChromeProvider><View style={borderlessPopupStyle(variant === "page" ? { flex: 1, paddingTop: insets.top, paddingBottom: insets.bottom } : styles.root)}>
   <PopupBackdrop/>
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
  const styles = useStyles(makeStyles);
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

