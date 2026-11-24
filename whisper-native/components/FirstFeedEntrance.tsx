import { useEffect, useRef } from "react";
import { cancelAnimation, useAnimatedStyle, useSharedValue, withDelay, withSpring } from "react-native-reanimated";
import { getReducedMotion } from "@/lib/reducedMotion";
import { SPRINGS, MOTION_DISTANCE } from "@/lib/springs";
export type FeedEntranceScope = { first: string[] | null; played: Set<string> };
/** Only the first eight identities in the first painted page can enter. The
 * scope survives virtualization, pagination and refresh; recycled rows never
 * replay an already consumed entrance. */
export function useFirstFeedEntrance(id: string, scope: FeedEntranceScope, firstIds: string[]) {
 if (!scope.first && firstIds.length) scope.first = firstIds.slice(0, 8);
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
 return useAnimatedStyle(() => ({ opacity: Math.max(.01, Math.min(1, progress.value)), transform: [{ translateY: (1 - progress.value) * MOTION_DISTANCE.rise }] }));
}
