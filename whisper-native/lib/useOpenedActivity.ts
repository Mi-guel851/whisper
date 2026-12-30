import { useCallback } from "react";
import { DeviceEventEmitter } from "react-native";
import { useFocusEffect } from "expo-router";
import { supabase } from "./supabase";
import { subscribePostgres } from "./realtimeDispatch";
import { cacheKey, readCache, peekCacheSync, writeCacheDeferred } from "./offlineCache";
import { refreshBadges } from "./badges";
import { useReconnect } from "./net";
import { useScreenActive } from "./useScreenActive";

/** Remove only the server-validated DM/feed alerts for the screen being read. */
export function useOpenedActivity(userId: string | null, conversationId?: string, feedScope = false) {
  const isActive = useScreenActive();
  const clear = useCallback(async () => {
    if (!userId || !isActive()) return;
    try {
      const { data, error } = await supabase.rpc("clear_opened_activity", { target_conversation_id: conversationId ?? null, feed_scope: feedScope });
      if (!error && Array.isArray(data) && data.length > 0) {
        const ids = new Set<string>(data);
        const key = cacheKey("activity:trusted-hints:v2", userId);
        const saved = await readCache<Record<string, unknown> & { alerts?: { id: string }[] }>(key);
        const latest = peekCacheSync<Record<string, unknown> & { alerts?: { id: string }[] }>(key) ?? saved;
        if (latest?.data.alerts) writeCacheDeferred(key, { ...latest.data, alerts: latest.data.alerts.filter(row => !ids.has(row.id)) });
        DeviceEventEmitter.emit("whisper:activity-cleared", { userId, ids: data });
        void refreshBadges(userId, { force: true });
      }
    } catch { /* Keep alerts until the next successful online read. */ }
  }, [userId, conversationId, feedScope, isActive]);
  useReconnect(useCallback(() => { void clear(); }, [clear]));
  useFocusEffect(useCallback(() => {
    if (!userId) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => { clearTimeout(timer); timer = setTimeout(() => void clear(), 250); };
    schedule();
    const stop = subscribePostgres(
      { table: "notifications", filter: `user_id=eq.${userId}` },
      (payload) => { if (payload.eventType === "INSERT") schedule(); }
    );
    return () => { clearTimeout(timer); stop(); };
  }, [userId, conversationId, clear]));
}
