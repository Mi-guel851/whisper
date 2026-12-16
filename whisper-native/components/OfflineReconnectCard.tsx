import React, { useCallback, useEffect, useRef, useState } from "react";
import { View, type StyleProp, type ViewStyle } from "react-native";

import { EmptyState } from "@/components/Screen";
import { checkConnectionNow, useNetworkState } from "@/lib/net";
import { useStyles } from "@/lib/theme";

/**
 * THE RECONNECT CARD — an offline section asks for a reconnect instead of
 * stalling on a saved copy.
 *
 * The network layer owns the truth: while the state says offline this card
 * stands in for content that genuinely needs the wire, and it leaves the
 * moment the state says otherwise. Reconnection happens two ways, both real:
 *
 *   · automatically — lib/net keeps probing on its own backoff (and on the
 *     Android connectivity callbacks), and every screen refreshes through its
 *     `useReconnect` listener the moment the probe answers;
 *   · on demand — the button fires the probe immediately
 *     (`checkConnectionNow` clears the backoff timer and probes now), staying
 *     in its pending state until the layer reports an answer or the probe
 *     window closes. No fake progress, no silent disappearance: the card is
 *     exactly as gone as the network is back.
 */
export function OfflineReconnectCard({ style }: { style?: StyleProp<ViewStyle> }) {
  const styles = useStyles(makeStyles);
  const network = useNetworkState();
  const [pending, setPending] = useState(false);
  const pendingTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  /* Answered (or syncing): the pending label has nothing left to wait for. */
  useEffect(() => {
    if (network !== "offline") setPending(false);
  }, [network]);
  useEffect(() => () => {
    if (pendingTimer.current) clearTimeout(pendingTimer.current);
  }, []);

  const reconnect = useCallback(() => {
    if (pending) return;
    setPending(true);
    if (pendingTimer.current) clearTimeout(pendingTimer.current);
    /* The layer keeps its own backoff after this window; the label just must
       not stick on "Reconnecting…" if the probe itself never resolves. */
    pendingTimer.current = setTimeout(() => setPending(false), 8_000);
    checkConnectionNow();
  }, [pending]);

  if (network !== "offline") return null;

  return (
    <View style={[styles.wrap, style]}>
      <EmptyState
        icon="cloud-offline-outline"
        title="You're offline"
        body="Fresh whispers need a connection. Reconnect to continue."
        actionLabel={pending ? "Reconnecting…" : "Reconnect"}
        onAction={reconnect}
      />
    </View>
  );
}

const makeStyles = () => ({
  wrap: { marginTop: 8, alignItems: "center" as const },
});
