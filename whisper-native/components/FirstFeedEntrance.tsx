import { useEffect, useRef } from "react";
import { cancelAnimation, useAnimatedStyle, useSharedValue, withDelay, withSpring } from "react-native-reanimated";
import { getReducedMotion } from "@/lib/reducedMotion";
import { SPRINGS, MOTION_DISTANCE } from "@/lib/springs";
export type FeedEntranceScope = { first: string[] | null; played: Set<string> };
/**
 * Stagger budget: FIVE cards, not the whole first page.
 *
 * A staggered entrance costs one scheduled spring per card plus the frame time
 * to start it. Six or eight cards is enough delay that the user is already
 * scrolling when the last one lands — the animation then competes with the
 * scroll it was meant to sell, and on a mid-range Android that shows up as a
 * dropped frame right at the moment of first touch. Five reads as "the feed is
 * arriving" and is finished before a thumb can move.
 *
 * Everything past the fifth id is simply painted at rest (`progress` starts at
 * 1), so later cards cost exactly nothing.
 */
export const STAGGER_LIMIT = 5;
/** Only the first five identities in the first painted page can enter. The
 * scope survives virtualization, pagination and refresh; recycled rows never
 * replay an already consumed entrance. */
export function useFirstFeedEntrance(id: string, scope: FeedEntranceScope, firstIds: string[]) {
 if (!scope.first && firstIds.length) scope.first = firstIds.slice(0, STAGGER_LIMIT);
 const candidate = scope.first?.indexOf(id) ?? -1;
 const play = useRef(candidate >= 0 && !scope.played.has(id) && !getReducedMotion()).current;
 const progress = useSharedValue(play ? 0 : 1);
 useEffect(() => {
  if (candidate < 0 || scope.played.has(id) || getReducedMotion()) { progress.value = 1; return; }
  scope.played.add(id);
  progress.value = 0;
  progress.value = withDelay(Math.max(0, candidate) * MOTION_DISTANCE.stagger, withSpring(1, SPRINGS.gentle));
  return () => cancelAnimation(progress);
 }, [id, scope, candidate, progress]);
 return useAnimatedStyle(() => ({ opacity: 0.92 + 0.08 * Math.max(0, Math.min(1, progress.value)), transform: [{ translateY: (1 - progress.value) * MOTION_DISTANCE.rise }] }));
}
