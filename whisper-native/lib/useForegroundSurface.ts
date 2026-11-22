import { useSyncExternalStore } from "react";
import { AppState } from "react-native";

// One OS listener for all live surfaces. Let Android attach its window/target
// before re-creating a RenderEffect blur after resume.
let ready = AppState.currentState === "active";
let subscription: { remove(): void } | null = null;
let frame: number | null = null;
let generation = 0;
const listeners = new Set<() => void>();
const publish = (value: boolean) => {
  if (ready === value) return;
  ready = value;
  for (const listener of [...listeners]) listener();
};
function subscribe(listener: () => void) {
  listeners.add(listener);
  if (!subscription) {
    ready = AppState.currentState === "active";
    subscription = AppState.addEventListener("change", state => {
      const ticket = ++generation;
      if (frame !== null) cancelAnimationFrame(frame);
      frame = null;
      publish(false);
      if (state !== "active") return;
      frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(() => {
          frame = null;
          if (ticket === generation && AppState.currentState === "active") publish(true);
        });
      });
    });
  }
  return () => {
    listeners.delete(listener);
    if (!listeners.size) {
      subscription?.remove(); subscription = null; generation++;
      if (frame !== null) cancelAnimationFrame(frame);
      frame = null;
    }
  };
}
export function useForegroundSurface() {
  return useSyncExternalStore(subscribe, () => ready, () => false);
}
