"use client";

import { useCallback, useEffect, useSyncExternalStore } from "react";
import { recordFeedInterest } from "@/lib/feedRecommendations";
import { isOnline } from "@/lib/offline";
import { supabase } from "@/lib/supabase/client";
import { recordImpressionEvents } from "./feedViewRecording";
import {
  DEFAULT_SEEN_STORE,
  createImpressionQueue,
  publishViewCounts,
  readViewCount,
  subscribeViewCount,
} from "../shared/feedImpressions";

let manager: ReturnType<typeof createManager> | null = null;

function createManager() {
  const visible = new Map<HTMLElement, string>();
  const visibleSince = new Map<string, number>();
  let scope = "guest";
  let authReady = false;
  let queue: ReturnType<typeof createImpressionQueue> | null = null;

  const eligibleVisibleIds = () => {
    const ids: string[] = [];
    for (const [node, id] of visible.entries()) {
      const authorId = node.dataset.impressionAuthorId?.trim();
      if (scope !== "guest" && authorId && authorId === scope) continue;
      ids.push(id);
    }
    return ids;
  };

  const rebuildQueue = () => {
    queue?.dispose();
    queue = createImpressionQueue({
      send: recordImpressionEvents,
      onCounts: publishViewCounts,
      canSend: isOnline,
      scope,
      seenStore: DEFAULT_SEEN_STORE,
    });
    if (document.hidden) queue.pause();
    else queue.observe(eligibleVisibleIds());
  };

  // Resolve initial auth state before starting the queue so a signed-in viewer
  // never records a transient "guest" impression before session hydration.
  void supabase.auth
    .getSession()
    .then(({ data }) => {
      if (!authReady) {
        scope = data.session?.user?.id ?? "guest";
        authReady = true;
        rebuildQueue();
      }
    })
    .catch(() => {
      if (!authReady) {
        authReady = true;
        rebuildQueue();
      }
    });

  supabase.auth.onAuthStateChange((_event, session) => {
    const next = session?.user.id ?? "guest";
    if (authReady && next === scope) return;
    scope = next;
    authReady = true;
    rebuildQueue();
  });

  const observer = new IntersectionObserver(
    (entries) => {
      const now = Date.now();
      for (const entry of entries) {
        const node = entry.target as HTMLElement;
        const id = node.dataset.impressionPostId;
        if (id && entry.isIntersecting && entry.intersectionRect.height >= 40) {
          visible.set(node, id);
          if (!visibleSince.has(id)) visibleSince.set(id, now);
        } else {
          visible.delete(node);
          if (id) {
            const startedAt = visibleSince.get(id);
            if (startedAt !== undefined) {
              visibleSince.delete(id);
              const authorId = node.dataset.impressionAuthorId?.trim();
              if (!(scope !== "guest" && authorId && authorId === scope)) {
                const dwellMs = now - startedAt;
                void recordFeedInterest(scope, [{
                  post_id: id,
                  kind: dwellMs >= 1500 ? "read" : "skip",
                  dwell_ms: dwellMs,
                }]).catch(() => {});
              }
            }
          }
        }
      }
      if (!document.hidden && authReady) {
        queue?.observe(eligibleVisibleIds());
      }
    },
    { threshold: [0, 0.01, 0.2, 0.5, 0.75, 1] },
  );

  const resume = () => {
    if (!document.hidden && authReady && queue) {
      queue.resume();
      queue.observe(eligibleVisibleIds());
    }
  };
  const visibility = () => {
    if (document.hidden) {
      void queue?.flush();
      queue?.pause();
    } else {
      resume();
    }
  };

  window.addEventListener("online", resume);
  document.addEventListener("visibilitychange", visibility);

  return {
    observer,
    visible,
    sync: () => {
      if (!document.hidden && authReady) queue?.observe(eligibleVisibleIds());
    },
  };
}

/** Shared observer and one dwell/retry timer for feed, profile, search and detail cards. */
export function usePostImpressionRef() {
  return useCallback((node: HTMLElement | null) => {
    if (!node || typeof IntersectionObserver === "undefined") return;
    manager ??= createManager();
    const current = manager;
    current.observer.observe(node);
    return () => {
      current.observer.unobserve(node);
      current.visible.delete(node);
      current.sync();
    };
  }, []);
}

export function usePostViewCount(id: string, fallback = 0, refresh = false) {
  const subscribe = useCallback((listener: () => void) => subscribeViewCount(id, listener), [id]);
  const snapshot = useCallback(() => readViewCount(id), [id]);
  const count = useSyncExternalStore(subscribe, snapshot, () => undefined);
  useEffect(() => {
    if (!id || !refresh) return;
    let alive = true;
    let busy = false;
    const update = async () => {
      if (busy || document.hidden) return;
      busy = true;
      try {
        const { data, error } = await supabase
          .from("public_feed_posts")
          .select("id,view_count")
          .eq("id", id)
          .maybeSingle();
        if (alive && !error && data && typeof data.view_count === "number") {
          publishViewCounts([{ post_id: id, view_count: data.view_count }]);
        }
      } finally {
        busy = false;
      }
    };
    void update().catch(() => {});
    const timer = setInterval(() => {
      void update().catch(() => {});
    }, 10_000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [id, refresh]);
  return Math.max(count ?? 0, fallback);
}
