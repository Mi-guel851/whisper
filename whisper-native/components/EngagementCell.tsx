import { memo, useSyncExternalStore, type ReactNode } from "react";

import type { EngagementSlice, EngagementStore } from "@/lib/engagementStoreCore";

/** Subscribe one card to exactly its own engagement slice. */
export function useEngagementSlice(store: EngagementStore, id: string): EngagementSlice {
  return useSyncExternalStore(
    (onChange) => store.subscribe(id, onChange),
    () => store.get(id),
    () => store.get(id)
  );
}

/**
 * Render-prop wrapper for list cells: the screen's renderItem stays
 * stable and engagement-free; this cell re-renders only when its own
 * post's slice changes, so a like touches one card, not the list.
 */
export const EngagementCell = memo(function EngagementCell({
  store,
  id,
  children,
}: {
  store: EngagementStore;
  id: string;
  children: (slice: EngagementSlice) => ReactNode;
}) {
  const slice = useEngagementSlice(store, id);
  return <>{children(slice)}</>;
});
