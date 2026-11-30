import { StyleSheet, Text, View } from "react-native";
import { useOutbox } from "@/lib/outbox";
import { COLORS, useStyles } from "@/lib/theme";
/** Quiet, shared state. No per-interaction offline alerts or animation timers. */
export function MessagingStatus() {
  const queue = useOutbox(), styles = useStyles(makeStyles);
  const pending = queue.filter((e) => !e.error).length;
  // Routine synchronization is background work; per-message indicators carry delivery state.
  const label = pending ? `${pending} message${pending === 1 ? "" : "s"} waiting to send` : null;
  if (!label) return null;
  return (
    <View style={styles.wrap}>
      <Text accessibilityLiveRegion="polite" style={styles.label}>
        {label}
      </Text>
    </View>
  );
}
const makeStyles = () =>
  StyleSheet.create({
    wrap: { paddingVertical: 6, paddingHorizontal: 16, alignItems: "center" },
    label: { fontSize: 12, color: COLORS.muted },
  });
