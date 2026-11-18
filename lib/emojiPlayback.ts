import { createLottiePlaybackBudget } from "../shared/lottiePlayback";
import { isAnimatedEmojisEnabled, subscribeAnimatedEmojiPreference } from "./animatedEmojiPreference";
export const emojiPlaybackBudget = createLottiePlaybackBudget();
const listeners = new Set<() => void>();
let installed = false;
export function emojiPlaybackAllowed() {
  return typeof document !== "undefined" && document.visibilityState === "visible" &&
    !window.matchMedia("(prefers-reduced-motion: reduce)").matches && isAnimatedEmojisEnabled();
}
export function subscribeEmojiPlayback(listener: () => void) {
  if (!installed && typeof document !== "undefined") {
    installed = true;
    const changed = () => {
      if (!emojiPlaybackAllowed()) emojiPlaybackBudget.stopAll();
      for (const callback of listeners) callback();
    };
    document.addEventListener("visibilitychange", changed);
    window.matchMedia("(prefers-reduced-motion: reduce)").addEventListener("change", changed);
    subscribeAnimatedEmojiPreference(changed);
  }
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
let observer: IntersectionObserver | undefined;
const watched = new Map<Element, (visible: boolean) => void>();
export function watchEmoji(element: Element, callback: (visible: boolean) => void) {
  if (typeof IntersectionObserver === "undefined") return () => {};
  observer ??= new IntersectionObserver(entries => {
    for (const entry of entries) watched.get(entry.target)?.(entry.isIntersecting && entry.intersectionRatio >= .6);
  }, { threshold: [0, .6] });
  watched.set(element, callback); observer.observe(element);
  return () => { observer?.unobserve(element); watched.delete(element); };
}
// Only eight parsed assets are retained. Never fetch the full emoji catalogue.
const cache = new Map<string, object>();
export async function loadEmojiArtwork(id: string, signal: AbortSignal) {
  const cached = cache.get(id);
  if (cached) { cache.delete(id); cache.set(id, cached); return structuredClone(cached); }
  const response = await fetch(`/emoji-lottie/${id}.json`, { signal });
  if (!response.ok) throw new Error("Emoji artwork unavailable");
  const data: object = await response.json();
  if (signal.aborted) throw new Error("Emoji playback cancelled");
  cache.set(id, data);
  while (cache.size > 8) cache.delete(cache.keys().next().value!);
  // lottie-web may mutate composition data. Each player owns its copy.
  return structuredClone(data);
}
