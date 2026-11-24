import React, { useCallback, useEffect, useState } from "react";
import { AppState, Text, View } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";
import { getPushHealth, type PushHealth } from "@/lib/pushRecovery";
import { COLORS } from "@/lib/theme";
import { useToast } from "@/lib/toast";
import RENDERER_VERSION from "@/plugins/notificationRendererVersion";

/** On-demand delivery evidence. No polling, payloads, tokens, or account IDs. */
export function PushDeliveryStatus({ onResync }: { onResync: () => Promise<boolean> }) {
  const [health, setHealth] = useState<PushHealth | null>(null);
  const [busy, setBusy] = useState(false);
  const { showToast } = useToast();
  const refresh = useCallback(() => { void getPushHealth().then(setHealth); }, []);
  useEffect(() => {
    refresh();
    const subscription = AppState.addEventListener("change", state => { if (state === "active") refresh(); });
    return () => subscription.remove();
  }, [refresh]);
  if (!health) return null;
  const needsResync = !health.recoveryReady || health.recovery_rejected > health.recovery_registered;
  const status = !health.notificationsEnabled ? "Notifications are blocked in Android settings."
    : health.backgroundRestricted ? "Android restricts background work for Whisper."
    : needsResync ? "Background registration needs a resync."
    : "Background registration is enabled.";
  return (
    <View style={{ paddingHorizontal: 18, paddingVertical: 12, gap: 8 }} accessibilityLiveRegion="polite">
      <Text style={{ color: COLORS.text, fontSize: 13, fontWeight: "700" }}>{status}</Text>
      {health.rendererVersion !== RENDERER_VERSION ? <Text style={{ color: COLORS.muted, fontSize: 12 }}>Install the latest Android build to update call ringing and notification sounds.</Text> : null}
      {health.receivedAt > 0 ? <Text style={{ color: COLORS.muted, fontSize: 12 }}>Last push received: {new Date(health.receivedAt).toLocaleString()}</Text> : null}
      {health.postRequestedAt > 0 ? <Text style={{ color: COLORS.muted, fontSize: 12 }}>Last notification submitted to Android: {new Date(health.postRequestedAt).toLocaleString()}</Text> : null}
      {health.postFailedAt > health.postRequestedAt ? <Text style={{ color: COLORS.muted, fontSize: 12 }}>The latest notification could not be submitted.</Text> : null}
      {health.priorityReduced ? <Text style={{ color: COLORS.muted, fontSize: 12 }}>Android delivered the latest push at reduced priority.</Text> : null}
      <Pressable accessibilityRole="button" disabled={busy} onPress={() => {
        setBusy(true);
        void onResync().then(ok => showToast(ok ? "Notification registration refreshed." : "Resync couldn't finish. Check your connection and notification permissions.", { variant: ok ? "subtle" : "error" }))
          .catch(() => showToast("Resync couldn't finish. Try again when connected.", { variant: "error" }))
          .finally(() => { setBusy(false); refresh(); });
      }}>
        <Text style={{ color: COLORS.cyan, fontSize: 13, fontWeight: "700" }}>{busy ? "Checking…" : "Check & resync"}</Text>
      </Pressable>
    </View>
  );
}
