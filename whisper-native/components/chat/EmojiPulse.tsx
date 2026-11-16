import { createContext, useContext, useEffect, useCallback, useSyncExternalStore, type ReactNode } from "react";
import Animated, { cancelAnimation, useAnimatedStyle, useReducedMotion, useSharedValue, withSequence, withTiming } from "react-native-reanimated";
import { createEmojiMotionBudget, createMessageVisibility } from "../../../shared/chatEmoji";
const claim = createEmojiMotionBudget();
const empty = createMessageVisibility();
export const ChatEmojiContext = createContext({ visibility: empty, active: false });
/** Only visibility/data boundaries use JS. Every animation frame runs natively. */
export function EmojiPulse({ id, signature = "", disabled = false, children }: { id: string; signature?: string; disabled?: boolean; children: ReactNode }) {
  const { visibility, active } = useContext(ChatEmojiContext);
  const subscribe = useCallback((listener: () => void) => visibility.subscribe(id, listener), [visibility, id]);
  const visible = useSyncExternalStore(subscribe, () => visibility.has(id), () => false);
  const reduced = useReducedMotion(), progress = useSharedValue(0);
  const motionKey = signature ? `${id}:reaction:${signature}` : `${id}:emoji`;
  useEffect(() => {
    if (!active || !visible || reduced || disabled) { cancelAnimation(progress); progress.value = 0; return; }
    const release = claim(motionKey);
    if (!release) return;
    progress.value = withSequence(withTiming(1, { duration: 140 }), withTiming(-0.45, { duration: 160 }), withTiming(0.25, { duration: 140 }), withTiming(0, { duration: 240 }));
    const timer = setTimeout(release, 720);
    return () => { clearTimeout(timer); cancelAnimation(progress); progress.value = 0; release(); };
  }, [active, visible, reduced, disabled, motionKey, progress, signature]);
  const style = useAnimatedStyle(() => ({ transform: [{ translateY: -3 * progress.value }, { rotate: `${progress.value * 5}deg` }, { scale: 1 + .10 * Math.abs(progress.value) }] }));
  return <Animated.View style={[{ alignSelf: "flex-start", overflow: "visible" }, style]}>{children}</Animated.View>;
}
