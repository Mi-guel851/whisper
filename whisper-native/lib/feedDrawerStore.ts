import { useSyncExternalStore } from "react";

import type { FeedPost } from "@/lib/types";

/**
 * The feed drawer's seat at the top of the app.
 *
 * On the web the drawer is a `createPortal(…, document.body)` under a
 * `.feed-drawer-layer { position: fixed; z-index: 60 }` — it belongs to no
 * screen, which is why it can cover the bottom navigation and the timeline in
 * the same gesture. React Native has no such layer: a view a screen renders is
 * clipped to that screen, and the tab bar is drawn by the navigator *over* every
 * screen inside it. Mounting one drawer in the root layout, driven by this
 * store, is the native shape of the same idea.
 *
 * A store rather than context because the feed opens it from a plain callback in
 * its header, and because the drawer must survive the tab bar, the pushed
 * screens, and any provider reordering — with no component tree to thread.
 */

export type FeedDrawerPayload = {
  /** Whose drawer it is: the signed-in id, from the feed that opened it. */
  userId: string | null;
  /** The web's `question`: today's Daily Question, already loaded by the feed. */
  question: string;
  /** The web's `spotlight`: Whisper of the day, already loaded by the feed. */
  spotlight: FeedPost | null;
  /** The feed's `focusPost`, so a post opens in place instead of on its own screen. */
  onOpenPost?: (post: FeedPost) => void;
};

export type FeedDrawerState = {
  visible: boolean;
  payload: FeedDrawerPayload;
};

const EMPTY_PAYLOAD: FeedDrawerPayload = { userId: null, question: "", spotlight: null };

let state: FeedDrawerState = { visible: false, payload: EMPTY_PAYLOAD };
const listeners = new Set<() => void>();

function emit() {
  for (const listener of [...listeners]) listener();
}

/** Open the drawer with the feed's own data. Idempotent, so a re-render may call it. */
export function openFeedDrawer(payload: FeedDrawerPayload) {
  const changedPayload =
    payload.userId !== state.payload.userId ||
    payload.question !== state.payload.question ||
    payload.spotlight !== state.payload.spotlight ||
    payload.onOpenPost !== state.payload.onOpenPost;
  if (state.visible && !changedPayload) return;
  state = { visible: true, payload };
  emit();
}

/** Close it. The payload stays put so the panel does not empty itself mid-slide. */
export function closeFeedDrawer() {
  if (!state.visible) return;
  state = { ...state, visible: false };
  emit();
}

export function getFeedDrawerState(): FeedDrawerState {
  return state;
}

export function subscribeFeedDrawer(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** What the root layout renders the drawer from. */
export function useFeedDrawer(): FeedDrawerState {
  return useSyncExternalStore(subscribeFeedDrawer, getFeedDrawerState, getFeedDrawerState);
}
