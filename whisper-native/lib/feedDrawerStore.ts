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
  /**
   * Bumped once per *open* (never on a payload refresh while it is already up).
   * The panel's spark card is keyed by it: the card's clock restarts when it is
   * remounted, and computing that key here is what keeps the restart inside the
   * commit the tap already causes instead of a second render on top of it.
   */
  openCount: number;
};

const EMPTY_PAYLOAD: FeedDrawerPayload = { userId: null, question: "", spotlight: null };

let state: FeedDrawerState = { visible: false, payload: EMPTY_PAYLOAD, openCount: 0 };
const listeners = new Set<() => void>();

function emit() {
  for (const listener of [...listeners]) listener();
}

/**
 * THE MOTION LISTENERS — the reason `openFeedDrawer` is not just a `setState`.
 *
 * The panel's travel is a shared value owned by `lib/feedDrawerMotion.ts`, which
 * subscribes here at import time. Retargeting it happens BEFORE `emit()`, on the
 * same JS turn as the tap, so the drawer starts sliding on the UI thread without
 * waiting for the render this store is about to cause. Keeping the motion out of
 * this file (it is a subscription, not an import) is also what lets the store's
 * own tests run in plain Node, with no reanimated in the room.
 */
type DrawerMotionListener = (visible: boolean) => void;
const motionListeners = new Set<DrawerMotionListener>();

/** How the motion module attaches. Returns its own unsubscribe. */
export function observeFeedDrawerMotion(listener: DrawerMotionListener): () => void {
  motionListeners.add(listener);
  return () => motionListeners.delete(listener);
}

function retargetMotion(visible: boolean) {
  for (const listener of [...motionListeners]) listener(visible);
}

/** Open the drawer with the feed's own data. Idempotent, so a re-render may call it. */
export function openFeedDrawer(payload: FeedDrawerPayload) {
  const changedPayload =
    payload.userId !== state.payload.userId ||
    payload.question !== state.payload.question ||
    payload.spotlight !== state.payload.spotlight ||
    payload.onOpenPost !== state.payload.onOpenPost;
  if (state.visible && !changedPayload) return;
  const opening = !state.visible;
  state = { visible: true, payload, openCount: opening ? state.openCount + 1 : state.openCount };
  /* Only a real transition moves the panel. A payload refresh while the drawer
     is up (the spotlight arriving late, a new daily question) re-renders it and
     must not re-run the travel under the user's finger. */
  if (opening) retargetMotion(true);
  emit();
}

/**
 * Refresh the payload WITHOUT opening or closing — the realtime half of
 * the drawer.
 *
 * The payload used to be written only by the tap that opened the panel, so
 * everything in it was a snapshot of that second: a spotlight that landed
 * a moment later, a question that rolled at midnight, an account that
 * finished hydrating after the tap. The hosts now republish whenever
 * their own state moves (an effect on the values, not on the tap), and
 * this merge is what they call — while the drawer is shut it simply keeps
 * the next open current, and while it is open the panel updates in place,
 * mid-read, with no motion retarget and no remount.
 */
export function updateFeedDrawerPayload(partial: Partial<FeedDrawerPayload>) {
  const current = state.payload;
  const next = { ...current, ...partial };
  if (
    next.userId === current.userId &&
    next.question === current.question &&
    next.spotlight === current.spotlight &&
    next.onOpenPost === current.onOpenPost
  ) {
    return;
  }
  state = { ...state, payload: next };
  emit();
}

/** Close it. The payload stays put so the panel does not empty itself mid-slide. */
export function closeFeedDrawer() {
  if (!state.visible) return;
  state = { ...state, visible: false };
  retargetMotion(false);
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
