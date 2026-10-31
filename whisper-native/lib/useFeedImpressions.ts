import { useCallback, useEffect, useRef } from "react";
import type { ViewToken } from "react-native";
import { recordFeedImpressions } from "./feed";
import { useScreenActive } from "./useScreenActive";

/** Retry failed visible impressions even if the reader stops scrolling. */
export function useFeedImpressions() {
  const active = useScreenActive();
  const visible = useRef(new Set<string>());
  const recorded = useRef(new Set<string>());
  const busy = useRef(false);
  const retryAfter = useRef(0);
  const mounted = useRef(true);
  const flush = useCallback(async () => {
    if (!active() || busy.current || Date.now() < retryAfter.current) return;
    const ids = [...visible.current].filter(id => !recorded.current.has(id)).slice(0, 100);
    if (!ids.length) return;
    busy.current = true;
    try {
      const result = await recordFeedImpressions(ids);
      if (!mounted.current) return;
      const failed = new Set(result.failed);
      ids.forEach(id => { if (!failed.has(id)) recorded.current.add(id); });
      // The server ledger owns durable dedupe; this is only a small hot set.
      while (recorded.current.size > 2000) recorded.current.delete(recorded.current.values().next().value!);
      retryAfter.current = result.failed.length ? Date.now() + 30000 : 0;
    } catch { retryAfter.current = Date.now() + 30000; }
    finally { busy.current = false; }
  }, [active]);
  useEffect(() => {
    mounted.current = true;
    const timer = setInterval(() => { void flush(); }, 1000);
    return () => { mounted.current = false; clearInterval(timer); };
  }, [flush]);
  const onViewableItemsChanged = useCallback(({ viewableItems }: { viewableItems: ViewToken[] }) => {
    visible.current = new Set(viewableItems.filter(token => token.isViewable && typeof token.item?.id === "string").map(token => token.item.id as string));
    void flush();
  }, [flush]);
  return { onViewableItemsChanged, viewabilityConfig: useRef({ itemVisiblePercentThreshold: 35, minimumViewTime: 450 }).current };
}
