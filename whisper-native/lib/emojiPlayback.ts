import { AccessibilityInfo, AppState } from "react-native";
import { createLottiePlaybackBudget } from "../../shared/lottiePlayback";
import { animatedEmojisEnabled, subscribeAnimatedEmojiPreference } from "./animatedEmojiPreference";
export const emojiPlaybackBudget = createLottiePlaybackBudget();
let foreground = AppState.currentState === "active";
let reduced = true;
let installed = false;
let motionEvents = 0;
const listeners = new Set<() => void>();
function changed() {
  if (!emojiPlaybackAllowed()) emojiPlaybackBudget.stopAll();
  for (const listener of listeners) listener();
}
export const emojiPlaybackAllowed = () => foreground && !reduced && animatedEmojisEnabled();
export function subscribeEmojiPlayback(listener: () => void) {
  if (!installed) {
    installed = true;
    AppState.addEventListener("change", state => { foreground = state === "active"; changed(); });
    AccessibilityInfo.addEventListener("reduceMotionChanged", value => { motionEvents++; reduced = value; changed(); });
    const initialEvent = motionEvents;
    void AccessibilityInfo.isReduceMotionEnabled().then(value => { if (initialEvent !== motionEvents) return; reduced = value; changed(); }).catch(() => {});
    subscribeAnimatedEmojiPreference(changed);
  }
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
