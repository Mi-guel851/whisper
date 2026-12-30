import { StyleSheet, Text, View } from "react-native";
import { useOutbox } from "@/lib/outbox";
import { COLORS, useStyles } from "@/lib/theme";
/** Quiet, shared state. No per-interaction offline alerts or animation timers. */
export function MessagingStatus() {
  const queue = useOutbox(), styles = useStyles(makeStyles);
  const pending = queue.filter((e) => !e.error).length;
  const failed = queue.filter((e) => e.error).length;
  // Routine synchronization is background work; per-message indicators carry
  // delivery state. Failed entries are the exception: they need the user, so
  // they are counted here even when nothing is still waiting.
  const parts: string[] = [];
  if (pending) parts.push(`${pending} message${pending === 1 ? "" : "s"} waiting to send`);
  if (failed) parts.push(`${failed} message${failed === 1 ? "" : "s"} failed to send`);
  const label = parts.length ? parts.join(" · ") : null;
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
