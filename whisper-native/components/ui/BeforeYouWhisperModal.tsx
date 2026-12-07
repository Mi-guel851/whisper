import { borderlessPopupStyle } from "@/lib/popupChrome";
import { MotionPresence } from "@/components/SpringModal";
import { PopupBackdrop } from "@/components/PopupBackdrop";
import { LinearGradient } from "expo-linear-gradient";
import { ScrollView, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";
import { SpringModal as Modal } from "@/components/SpringModal";

import { COLORS, useStyles } from "@/lib/theme";

const BRAND = ["#22d3ee", "#a855f7"] as const;

export function BeforeYouWhisperModal({
  visible,
  onDismiss,
  onViewGuidelines,
}: {
  visible: boolean;
  onDismiss: () => void;
  onViewGuidelines: () => void;
}) {
  const styles = useStyles(makeStyles);
  const { height } = useWindowDimensions();
  return <MotionPresence>{(
    <Modal transparent animationType="fade" visible={visible} onRequestClose={onDismiss} statusBarTranslucent>
      <View style={borderlessPopupStyle(styles.scrim)}>
        <PopupBackdrop active={visible} />
        <ScrollView style={borderlessPopupStyle([styles.scroll, { maxHeight: Math.max(200, height * 0.8) }])} contentContainerStyle={styles.card} showsVerticalScrollIndicator={false} bounces={false}>
          <View style={borderlessPopupStyle(styles.ghostMark)}>
            <Text style={styles.ghost}>👻</Text>
          </View>
          <Text style={styles.title}>Before you whisper</Text>
          <Text style={styles.body}>
            Your identity stays hidden, but the person receiving your message is real. Be honest,
            respectful, and kind.
          </Text>

          <View style={borderlessPopupStyle(styles.pointRow)}>
            <Text style={styles.check}>✓</Text>
            <Text style={styles.point}>Your account and name are not shown to the recipient.</Text>
          </View>
          <View style={borderlessPopupStyle(styles.pointRow)}>
            <Text style={styles.check}>✓</Text>
            <Text style={styles.point}>Abuse, threats, and harmful content can be reported.</Text>
          </View>
          <View style={borderlessPopupStyle(styles.pointRow)}>
            <Text style={styles.check}>✓</Text>
            <Text style={styles.point}>A little kindness goes a long way.</Text>
          </View>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Got it, let me whisper"
            onPress={onDismiss}
            style={borderlessPopupStyle(({ pressed }) => [styles.cta, pressed && styles.pressed])}
          >
            <LinearGradient colors={BRAND} start={{ x: 0, y: 0.5 }} end={{ x: 1, y: 0.5 }} style={borderlessPopupStyle(StyleSheet.absoluteFill)} />
            <Text style={styles.ctaText}>Got it, let me whisper 👻</Text>
          </Pressable>
          <Pressable onPress={onViewGuidelines} accessibilityRole="link" hitSlop={8}>
            <Text style={styles.link}>Community Guidelines</Text>
          </Pressable>
        </ScrollView>
      </View>
    </Modal>
  )}</MotionPresence>;
}

/* THEMED AT RENDER TIME, NOT AT IMPORT TIME.
   This sheet read the live palette at module scope, so it froze the
   colours of whichever theme was active on the first import and kept
   them until the process restarted — a theme change showed the new
   palette everywhere except here, or arrived only after a relaunch.
   As a factory behind `useStyles` it is rebuilt on every palette change. */
const makeStyles = () => StyleSheet.create({
  /* The dim every other popup paints, and an opaque card: the old pair was a
     fixed 70% black scrim under a hardcoded `#1a1025` card, so the light theme
     got a dark prompt and the card itself never matched the app's surfaces. */
  scrim: { flex: 1, backgroundColor: "transparent", alignItems: "center", justifyContent: "center", padding: 24 },
  scroll: { width: "100%", maxWidth: 420, flexGrow: 0, borderRadius: 24, backgroundColor: COLORS.surfaceSolid },
  card: { width: "100%", padding: 24, alignItems: "center", backgroundColor: COLORS.surfaceSolid, borderWidth: 1, borderColor: COLORS.border, borderRadius: 24 },
  ghostMark: { width: 72, height: 72, borderRadius: 36, marginBottom: 16, alignItems: "center", justifyContent: "center", backgroundColor: COLORS.card, borderWidth: 1, borderColor: COLORS.border },
  ghost: { fontSize: 36 },
  title: { marginBottom: 10, color: COLORS.text, fontSize: 20, fontWeight: "800", textAlign: "center" },
  body: { marginBottom: 18, color: COLORS.muted, fontSize: 14, lineHeight: 20, textAlign: "center" },
  pointRow: { alignSelf: "stretch", flexDirection: "row", alignItems: "center", gap: 10, marginBottom: 10 },
  check: { width: 20, height: 20, borderRadius: 10, overflow: "hidden", color: COLORS.cyan, backgroundColor: COLORS.cyanSoft, fontSize: 13, lineHeight: 20, fontWeight: "900", textAlign: "center" },
  point: { flex: 1, color: COLORS.textSoft, fontSize: 13, lineHeight: 19 },
  cta: { width: "100%", height: 50, borderRadius: 14, overflow: "hidden", marginTop: 14, alignItems: "center", justifyContent: "center" },
  ctaText: { color: COLORS.contrast, fontSize: 15, fontWeight: "700" },
  pressed: { opacity: 0.85 },
  link: { marginTop: 14, color: COLORS.violet, fontSize: 12, fontWeight: "700" },
});
