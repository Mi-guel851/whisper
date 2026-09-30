import { LinearGradient } from "expo-linear-gradient";
import { Modal, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from "react-native";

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
  const { height } = useWindowDimensions();
  return (
    <Modal transparent animationType="fade" visible={visible} onRequestClose={onDismiss} statusBarTranslucent>
      <View style={styles.scrim}>
        <ScrollView style={[styles.scroll, { maxHeight: Math.max(200, height * 0.8) }]} contentContainerStyle={styles.card} showsVerticalScrollIndicator={false} bounces={false}>
          <View style={styles.ghostMark}>
            <Text style={styles.ghost}>👻</Text>
          </View>
          <Text style={styles.title}>Before you whisper</Text>
          <Text style={styles.body}>
            Your identity stays hidden, but the person receiving your message is real. Be honest,
            respectful, and kind.
          </Text>

          <View style={styles.pointRow}>
            <Text style={styles.check}>✓</Text>
            <Text style={styles.point}>Your identity is not shown to the recipient.</Text>
          </View>
          <View style={styles.pointRow}>
            <Text style={styles.check}>✓</Text>
            <Text style={styles.point}>Abuse, threats, and harmful content can be reported.</Text>
          </View>
          <View style={styles.pointRow}>
            <Text style={styles.check}>✓</Text>
            <Text style={styles.point}>A little kindness goes a long way.</Text>
          </View>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Got it, let me whisper"
            onPress={onDismiss}
            style={({ pressed }) => [styles.cta, pressed && styles.pressed]}
          >
            <LinearGradient colors={BRAND} start={{ x: 0, y: 0.5 }} end={{ x: 1, y: 0.5 }} style={StyleSheet.absoluteFill} />
            <Text style={styles.ctaText}>Got it, let me whisper 👻</Text>
          </Pressable>
          <Pressable onPress={onViewGuidelines} accessibilityRole="link" hitSlop={8}>
            <Text style={styles.link}>Community Guidelines</Text>
          </Pressable>
        </ScrollView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  scrim: { flex: 1, backgroundColor: "rgba(0,0,0,0.7)", alignItems: "center", justifyContent: "center", padding: 24 },
  scroll: { width: "100%", maxWidth: 420, flexGrow: 0, borderRadius: 24, backgroundColor: "#1a1025" },
  card: { width: "100%", padding: 24, alignItems: "center", backgroundColor: "#1a1025", borderWidth: 1, borderColor: "rgba(255,255,255,0.1)", borderRadius: 24 },
  ghostMark: { width: 72, height: 72, borderRadius: 36, marginBottom: 16, alignItems: "center", justifyContent: "center", backgroundColor: "#2c1a41", borderWidth: 1, borderColor: "#4d2d68" },
  ghost: { fontSize: 36 },
  title: { marginBottom: 10, color: "#ffffff", fontSize: 20, fontWeight: "800", textAlign: "center" },
  body: { marginBottom: 18, color: "rgba(255,255,255,0.68)", fontSize: 14, lineHeight: 20, textAlign: "center" },
  pointRow: { alignSelf: "stretch", flexDirection: "row", alignItems: "center", gap: 10, marginBottom: 10 },
  check: { width: 20, height: 20, borderRadius: 10, overflow: "hidden", color: "#22d3ee", backgroundColor: "#12343d", fontSize: 13, lineHeight: 20, fontWeight: "900", textAlign: "center" },
  point: { flex: 1, color: "rgba(255,255,255,0.8)", fontSize: 13, lineHeight: 19 },
  cta: { width: "100%", height: 50, borderRadius: 14, overflow: "hidden", marginTop: 14, alignItems: "center", justifyContent: "center" },
  ctaText: { color: "#ffffff", fontSize: 15, fontWeight: "700" },
  pressed: { opacity: 0.85 },
  link: { marginTop: 14, color: "#c084fc", fontSize: 12, fontWeight: "700" },
});
