import { useSyncExternalStore } from "react";
import { StyleSheet, Text, View } from "react-native";
import { useNetworkState } from "@/lib/net";
import { useOutbox } from "@/lib/outbox";
import { getSyncStatus, subscribeSync } from "@/lib/localFirst/sync";
import { COLORS, useStyles } from "@/lib/theme";
/** Quiet, shared state. No per-interaction offline alerts or animation timers. */
export function MessagingStatus() {
  const network = useNetworkState(),
    queue = useOutbox(),
    sync = useSyncExternalStore(subscribeSync, getSyncStatus, getSyncStatus),
    styles = useStyles(makeStyles);
  const pending = queue.filter((e) => !e.error).length;
  const label =
    network === "offline"
      ? "Waiting for connection…"
      : network === "reconnecting"
      ? "Connecting…"
      : sync.state === "server-unavailable"
      ? "Server temporarily unavailable"
      : sync.state === "syncing"
      ? "Synchronizing messages…"
      : pending
      ? `${pending} message${pending === 1 ? "" : "s"} waiting to send`
      : null;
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
