import Ionicons from "@expo/vector-icons/Ionicons";
import { useRouter } from "expo-router";
import { StyleSheet, Text, View } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";

import { GlassCard } from "@/components/GlassCard";
import { Screen } from "@/components/Screen";
import { COLORS, GLASS, RADIUS, useStyles } from "@/lib/theme";

export default function ComingSoonScreen({
  title,
  body = "This feature is coming soon.",
  icon = "sparkles-outline",
}: {
  title: string;
  body?: string;
  icon?: keyof typeof Ionicons.glyphMap;
}) {
  const styles = useStyles(makeStyles);
  const router = useRouter();

  return (
    <Screen edges={["top", "left", "right"]}>
      <View style={styles.wrap}>
        <Pressable
          onPress={() => ((router.canGoBack && router.canGoBack()) ? router.back() : router.replace("/(tabs)/feed"))}
          style={styles.back}
          hitSlop={12}
          accessibilityRole="button"
          accessibilityLabel="Go back"
        >
          <Ionicons name="chevron-back" size={24} color={COLORS.text} />
        </Pressable>
        <GlassCard level="strong" radius={RADIUS.xxl} style={styles.card}>
          <View style={styles.mark}>
            <Ionicons name={icon} size={30} color={COLORS.purple} />
          </View>
          <Text style={styles.title}>{title}</Text>
          <Text style={styles.body}>{body}</Text>
        </GlassCard>
      </View>
    </Screen>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    wrap: { flex: 1, gap: 12 },
    back: {
      width: 38,
      height: 38,
      alignItems: "center",
      justifyContent: "center",
      borderRadius: 19,
      backgroundColor: GLASS.buttonSecondary.bg,
      borderWidth: 1,
      borderColor: GLASS.buttonSecondary.border,
    },
    card: { flex: 1, alignItems: "center", justifyContent: "center", padding: 28, gap: 12 },
    mark: {
      width: 72,
      height: 72,
      alignItems: "center",
      justifyContent: "center",
      borderRadius: 24,
      backgroundColor: "rgba(139,92,246,0.14)",
      borderWidth: 1,
      borderColor: "rgba(168,85,247,0.3)",
    },
    title: { color: COLORS.text, fontSize: 22, fontWeight: "900", textAlign: "center" },
    body: { maxWidth: 300, color: COLORS.muted, fontSize: 14, lineHeight: 21, textAlign: "center" },
  });
