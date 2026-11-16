"use client";
import { useEffect } from "react";
import { supabase } from "./supabase/client";
import { subscribeToConnectivity } from "./offline";

export function useOpenedActivity(userId: string, conversationId?: string, feedScope = false) {
  useEffect(() => {
    if (!userId) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const clear = async () => {
      if (!active || document.visibilityState !== "visible") return;
      try {
        const { data, error } = await supabase.rpc("clear_opened_activity", { target_conversation_id: conversationId ?? null, feed_scope: feedScope });
        if (active && !error && Array.isArray(data) && data.length > 0) window.dispatchEvent(new CustomEvent("whisper:activity-cleared", { detail: { ids: data } }));
      } catch { /* Retry on the next visible/online read. */ }
    };
    const schedule = () => { clearTimeout(timer); timer = setTimeout(() => void clear(), 250); };
    schedule();
    document.addEventListener("visibilitychange", schedule);
    const stop = subscribeToConnectivity((online) => { if (online) schedule(); });
    const channel = supabase.channel(`opened-activity:${userId}:${conversationId ?? "feed"}`)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "notifications", filter: `user_id=eq.${userId}` }, schedule).subscribe();
    return () => { active = false; clearTimeout(timer); stop(); document.removeEventListener("visibilitychange", schedule); void supabase.removeChannel(channel); };
  }, [userId, conversationId, feedScope]);
}
