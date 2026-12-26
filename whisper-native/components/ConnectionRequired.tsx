import React, { useCallback, useEffect, useRef, useState } from "react";
import { View, type StyleProp, type ViewStyle } from "react-native";

import { EmptyState } from "@/components/Screen";
import { featureAvailability, featureTitle, type FeatureKey } from "@/lib/connectivityCore";
import { checkConnectionNow, useNetworkState } from "@/lib/net";
import { useStyles } from "@/lib/theme";

/**
 * The deliberate offline surface for features that genuinely need the wire.
 *
 * Renders nothing while the feature is available (online, or served from
 * the local database), so screens can drop it in unconditionally. Offline
 * it speaks in the feature's own words — "Connect to the internet to
 * explore Discover." — inside the existing EmptyState design, with the same
 * real reconnect probe the feed's OfflineReconnectCard uses. The rest of
 * the app is never blocked by this card: it is a section, not a screen.
 */
export function ConnectionRequired({
  feature,
  style,
  title,
}: {
  feature: FeatureKey;
  style?: StyleProp<ViewStyle>;
  title?: string;
}) {
  const styles = useStyles(makeStyles);
  const network = useNetworkState();
  const [pending, setPending] = useState(false);
  const pendingTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (network !== "offline") setPending(false);
  }, [network]);
  useEffect(
    () => () => {
      if (pendingTimer.current) clearTimeout(pendingTimer.current);
    },
    []
  );

  const reconnect = useCallback(() => {
    if (pending) return;
    setPending(true);
    if (pendingTimer.current) clearTimeout(pendingTimer.current);
    pendingTimer.current = setTimeout(() => setPending(false), 8_000);
    checkConnectionNow();
  }, [pending]);

  const availability = featureAvailability(feature, network);
  if (availability.available) return null;

  return (
    <View style={[styles.wrap, style]}>
      <EmptyState
        icon="cloud-offline-outline"
        title={title ?? featureTitle(feature)}
        body={availability.message ?? "Connect to the internet to load this content."}
        actionLabel={pending ? "Reconnecting…" : "Reconnect"}
        onAction={reconnect}
      />
    </View>
  );
}

const makeStyles = () => ({
  wrap: { marginTop: 8, alignItems: "center" as const },
});
