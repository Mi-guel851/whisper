import { useSession } from "./session";
import { useCallback, useEffect, useRef, useSyncExternalStore } from "react";
import { AppState, type ViewToken } from "react-native";
import { useFocusEffect } from "expo-router";
import { supabase } from "./supabase";
import { isOnline, onReconnect } from "./net";
import { armForegroundInterval } from "./foregroundInterval";
import { recordImpressionEvents } from "./feedViewRecording";
import {
  createImpressionQueue,
  createSeenExposureStore,
  publishViewCounts,
  readViewCount,
  subscribeViewCount,
} from "../../shared/feedImpressions";

const defaultPostId = (item: any) => (typeof item?.id === "string" ? item.id : null);
const defaultAuthorId = (item: any) => {
  const direct = item?.author_id;
  if (typeof direct === "string" && direct) return direct;
  const nested = item?.post?.author_id;
  return typeof nested === "string" && nested ? nested : null;
};

const NATIVE_SEEN_STORE = createSeenExposureStore();

export function useFeedImpressionTracker(getPostId = defaultPostId) {
  const { userId, loading: sessionLoading } = useSession();
  const queue = useRef<ReturnType<typeof createImpressionQueue> | null>(null);
  const ids = useRef<string[]>([]);
  const focused = useRef(false);
  const extract = useRef(getPostId);
  const userIdRef = useRef<string | null>(userId ?? null);
  extract.current = getPostId;
  userIdRef.current = userId ?? null;

  useEffect(() => {
    if (sessionLoading) return;
    const current = createImpressionQueue({
      send: recordImpressionEvents,
      onCounts: publishViewCounts,
      canSend: isOnline,
      scope: userId ?? "guest",
      seenStore: NATIVE_SEEN_STORE,
    });
    queue.current = current;
    const resume = () => {
      if (focused.current && AppState.currentState === "active") {
        current.resume();
        current.observe(ids.current);
      }
    };
    const app = AppState.addEventListener("change", (state) => {
      if (state === "active") resume();
      else {
        void current.flush();
        current.pause();
      }
    });
    const stop = onReconnect(() => {
      void current.flush();
      resume();
    });
    resume();
    return () => {
      app.remove();
      stop();
      current.dispose();
      if (queue.current === current) queue.current = null;
    };
  }, [userId, sessionLoading]);

  useFocusEffect(
    useCallback(() => {
      focused.current = true;
      queue.current?.resume();
      queue.current?.observe(ids.current);
      return () => {
        focused.current = false;
        void queue.current?.flush();
        queue.current?.pause();
      };
    }, []),
  );

  const onViewableItemsChanged = useCallback(({ viewableItems }: { viewableItems: ViewToken[] }) => {
    const currentUserId = userIdRef.current;
    ids.current = viewableItems
      .filter((token) => {
        if (!token.isViewable) return false;
        const authorId = defaultAuthorId(token.item);
        if (currentUserId && authorId && authorId === currentUserId) return false;
        return true;
      })
      .map((token) => extract.current(token.item))
      .filter((id): id is string => Boolean(id));
    queue.current?.observe(ids.current);
  }, []);

  return onViewableItemsChanged;
}

/** How often a visible post's view count is refreshed while on screen. */
const VIEW_COUNT_POLL_MS = 10_000;

export function usePostViewCount(id: string, fallback = 0, refresh = false) {
  const subscribe = useCallback((listener: () => void) => subscribeViewCount(id, listener), [id]);
  const snapshot = useCallback(() => readViewCount(id), [id]);
  const count = useSyncExternalStore(subscribe, snapshot, () => undefined);
  useEffect(() => {
    if (!id || !refresh) return;
    let alive = true;
    let busy = false;
    const update = async () => {
      if (busy || AppState.currentState !== "active" || !isOnline()) return;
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
    /* Foreground-only: a view count for a card nobody can see is not worth a
       wake-up. `update` already bails when backgrounded, but the timer itself
       still fired — that is the battery cost this removes. */
    const disarm = armForegroundInterval(() => void update().catch(() => {}), VIEW_COUNT_POLL_MS);
    return () => {
      alive = false;
      disarm();
    };
  }, [id, refresh]);
  return Math.max(count ?? 0, fallback);
}

/** Existing search/discover surfaces share the same visible-event semantics. */
export function useFeedImpressions() {
  const onViewableItemsChanged = useFeedImpressionTracker();
  const viewabilityConfig = useRef({ viewAreaCoveragePercentThreshold: 5, minimumViewTime: 0 }).current;
  return { onViewableItemsChanged, viewabilityConfig };
}
