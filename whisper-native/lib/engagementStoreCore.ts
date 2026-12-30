import type { FeedImageState } from "./feedState";

/**
 * Per-id engagement store (phase 4).
 *
 * Engagement used to live as eleven `Record<postId, …>` states in the
 * screen component: one like replaced a record, re-rendered the whole
 * screen, and recreated every mounted cell's element so memoized cards
 * could compare props and bail. The work was O(mounted cells) per tap.
 *
 * Here each post owns one slice object with stable identity. A patch
 * replaces only that post's slice and notifies only that post's
 * subscribers, so a like re-renders exactly one card. `undefined`
 * fields mean "unknown — fall back to the row's own counters", matching
 * the old missing-key semantics.
 */
export type EngagementSlice = {
  liked?: boolean;
  likeCount?: number;
  replyCount?: number;
  reposted?: boolean;
  repostCount?: number;
  imageState?: FeedImageState;
  imageUri?: string;
  pollCounts?: number[];
  pollChoice?: number;
  pollPending?: boolean;
  saved?: boolean;
};

export const EMPTY_ENGAGEMENT_SLICE: EngagementSlice = Object.freeze({});

export type EngagementStore = {
  get(id: string): EngagementSlice;
  patch(id: string, partial: Partial<EngagementSlice>): void;
  patchMany(entries: Iterable<readonly [string, Partial<EngagementSlice>]>): void;
  subscribe(id: string, listener: () => void): () => void;
  /** Drop slices the predicate rejects (seed-time pruning). */
  retain(keep: (id: string) => boolean): void;
  size(): number;
};

export function createEngagementStore(): EngagementStore {
  const slices = new Map<string, EngagementSlice>();
  const listeners = new Map<string, Set<() => void>>();

  const notify = (id: string) => {
    const set = listeners.get(id);
    if (!set) return;
    for (const listener of [...set]) {
      try { listener(); } catch { /* one cell must not break the store */ }
    }
  };

  const patch = (id: string, partial: Partial<EngagementSlice>) => {
    const current = slices.get(id) ?? EMPTY_ENGAGEMENT_SLICE;
    let changed = false;
    for (const key of Object.keys(partial) as (keyof EngagementSlice)[]) {
      if (current[key] !== partial[key]) { changed = true; break; }
    }
    if (!changed) return;
    slices.set(id, { ...current, ...partial });
    notify(id);
  };

  return {
    get: (id) => slices.get(id) ?? EMPTY_ENGAGEMENT_SLICE,
    patch,
    patchMany(entries) {
      for (const [id, partial] of entries) patch(id, partial);
    },
    subscribe(id, listener) {
      let set = listeners.get(id);
      if (!set) { set = new Set(); listeners.set(id, set); }
      set.add(listener);
      return () => {
        set.delete(listener);
        if (set.size === 0) listeners.delete(id);
      };
    },
    retain(keep) {
      for (const id of [...slices.keys()]) {
        if (keep(id)) continue;
        slices.delete(id);
        notify(id);
      }
    },
    size: () => slices.size,
  };
}
