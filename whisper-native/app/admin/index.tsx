import Ionicons from "@expo/vector-icons/Ionicons";
import { useRouter } from "expo-router";
import { Linking, Pressable, StyleSheet, Text, View } from "react-native";

import { GlassCard } from "@/components/GlassCard";
import { GradientButton } from "@/components/GradientButton";
import { Screen } from "@/components/Screen";
import { useToast } from "@/lib/toast";
import { COLORS, GLASS, RADIUS, useStyles } from "@/lib/theme";

/**
 * Privileged admin parity is an intentional handoff, not a partial mobile port.
 *
 * The web admin routes are protected by a session, an allowlisted account, a
 * per-request PIN and server-side service-role checks. Loading a second copy of
 * that panel in the mobile client would make the mobile bundle a privileged
 * surface and would not make those API checks less important. Every web admin
 * path resolves here so a deep link remains useful, while the secure web console
 * remains the one implementation of moderation, audit logs and coin operations.
 */
export default function AdminConsoleHandoff() {
  const styles = useStyles(makeStyles);
  const router = useRouter();
  const { showToast } = useToast();

  const openConsole = async () => {
    const base = (process.env.EXPO_PUBLIC_SITE_URL || "https://whisper-anonymous.vercel.app").replace(/\/$/, "");
    try {
      await Linking.openURL(`${base}/admin`);
    } catch {
      showToast("Could not open the secure admin console.", { variant: "error" });
    }
  };

  return (
    <Screen edges={["top", "left", "right"]}>
      <View style={styles.wrap}>
        <Pressable
          onPress={() => (router.canGoBack() ? router.back() : router.replace("/(tabs)/feed"))}
          style={styles.back}
          hitSlop={12}
          accessibilityRole="button"
          accessibilityLabel="Go back"
        >
          <Ionicons name="chevron-back" size={24} color={COLORS.text} />
        </Pressable>

        <GlassCard level="strong" radius={RADIUS.xxl} style={styles.card}>
          <View style={styles.mark}>
            <Ionicons name="shield-checkmark-outline" size={31} color={COLORS.purple} />
          </View>
          <Text style={styles.title}>Admin console</Text>
          <Text style={styles.body}>
            Moderation, user review, announcements, coin grants and audit logs stay in the secure
            web console. This mobile build does not load privileged admin data.
          </Text>
          <GradientButton
            label="Open secure console"
            icon="open-outline"
            fullWidth
            onPress={() => void openConsole()}
            style={styles.cta}
          />
          <Text style={styles.note}>The web console checks your account and admin PIN on every request.</Text>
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
    body: { maxWidth: 320, color: COLORS.muted, fontSize: 14, lineHeight: 21, textAlign: "center" },
    cta: { alignSelf: "stretch", marginTop: 6 },
    note: { maxWidth: 300, color: COLORS.subtle, fontSize: 11.5, lineHeight: 17, textAlign: "center" },
  });
