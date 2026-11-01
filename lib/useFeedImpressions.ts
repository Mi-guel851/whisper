"use client";
import { useCallback, useEffect, useSyncExternalStore } from "react";
import { supabase } from "@/lib/supabase/client";
import { isOnline } from "@/lib/offline";
import { recordImpressionEvents } from "./feedViewRecording";
import { createImpressionQueue, publishViewCounts, readViewCount, subscribeViewCount } from "../shared/feedImpressions";

let manager: ReturnType<typeof createManager> | null = null;
function createManager() {
  const visible = new Map<HTMLElement, string>();
  let scope = "guest";
  let queue = createImpressionQueue({ send: recordImpressionEvents, onCounts: publishViewCounts, canSend: isOnline, scope });
  supabase.auth.onAuthStateChange((_event, session) => {
    const next = session?.user.id ?? "guest";
    if (next === scope) return;
    scope = next; queue.dispose();
    queue = createImpressionQueue({ send: recordImpressionEvents, onCounts: publishViewCounts, canSend: isOnline, scope });
    if (document.hidden) queue.pause(); else queue.observe([...visible.values()]);
  });
  const observer = new IntersectionObserver(entries => {
    for (const entry of entries) {
      const node = entry.target as HTMLElement, id = node.dataset.impressionPostId;
      if (id && entry.isIntersecting && entry.intersectionRect.height >= 40) visible.set(node, id);
      else visible.delete(node);
    }
    if (!document.hidden) queue.observe([...visible.values()]);
  }, { threshold: [0, 0.01, 0.2, 0.5, 0.75, 1] });
  const resume = () => { if (!document.hidden) { queue.resume(); queue.observe([...visible.values()]); } };
  const visibility = () => { if (document.hidden) { void queue.flush(); queue.pause(); } else resume(); };
  if (document.hidden) queue.pause();
  window.addEventListener("online", resume); document.addEventListener("visibilitychange", visibility);
  return { observer, visible, get queue() { return queue; } };
}
/** Shared observer and one dwell/retry timer for feed, profile, search and detail cards. */
export function usePostImpressionRef() {
  return useCallback((node: HTMLElement | null) => {
    if (!node || typeof IntersectionObserver === "undefined") return;
    manager ??= createManager(); const current = manager;
    current.observer.observe(node);
    return () => { current.observer.unobserve(node); current.visible.delete(node); current.queue.observe([...current.visible.values()]); };
  }, []);
}
export function usePostViewCount(id: string, fallback = 0, refresh = false) {
  const subscribe = useCallback((listener: () => void) => subscribeViewCount(id, listener), [id]);
  const snapshot = useCallback(() => readViewCount(id), [id]);
  const count = useSyncExternalStore(subscribe, snapshot, () => undefined);
  useEffect(() => {
    if (!id || !refresh) return;
    let alive = true, busy = false;
    const update = async () => {
      if (busy || document.hidden) return; busy = true;
      try {
        const { data, error } = await supabase.from("public_feed_posts").select("id,view_count").eq("id", id).maybeSingle();
        if (alive && !error && data && typeof data.view_count === "number") publishViewCounts([{ post_id: id, view_count: data.view_count }]);
      } finally { busy = false; }
    };
    void update().catch(() => {}); const timer = setInterval(() => { void update().catch(() => {}); }, 10_000);
    return () => { alive = false; clearInterval(timer); };
  }, [id, refresh]);
  return Math.max(count ?? 0, fallback);
}
