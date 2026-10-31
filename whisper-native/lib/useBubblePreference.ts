import { useCallback, useEffect, useSyncExternalStore } from "react";
import { hydrateBubblePreference, readBubblePreferenceSync, saveBubblePreference, subscribeBubblePreference } from "./bubblePreference";
import type { BubbleStyleKey } from "./bubbleStyleCore";

export function useBubblePreference(owner: string | null): [BubbleStyleKey, (style: BubbleStyleKey) => void] {
  const subscribe = useCallback((listener: () => void) => subscribeBubblePreference(owner, listener), [owner]);
  const read = useCallback(() => readBubblePreferenceSync(owner) ?? "aurora", [owner]);
  const style = useSyncExternalStore(subscribe, read, read);
  useEffect(() => { if (owner) void hydrateBubblePreference(owner); }, [owner]);
  const save = useCallback((value: BubbleStyleKey) => {
    if (owner) void saveBubblePreference(owner, value).catch(() => console.warn("[styles] durable preference write failed"));
  }, [owner]);
  return [style, save];
}
