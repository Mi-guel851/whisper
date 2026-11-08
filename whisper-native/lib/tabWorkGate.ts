import { pauseUiWork, resumeUiWork } from "./uiWork";

/** Tabs have no animation: protect their first frame, not a fixed 250ms wait.
 * The timeout remains a fallback if the app backgrounds before a frame fires. */
export function createTabWorkGate(
  requestFrame: (task: () => void) => number = requestAnimationFrame,
  cancelFrame: (id: number) => void = cancelAnimationFrame,
) {
  let frame: number | null = null;
  let waiting = false;
  return {
    begin() {
      waiting = true;
      if (frame !== null) cancelFrame(frame);
      frame = null;
      pauseUiWork("tab-press", 250);
    },
    committed() {
      if (!waiting) return;
      waiting = false;
      if (frame !== null) cancelFrame(frame);
      frame = requestFrame(() => {
        frame = null;
        resumeUiWork("tab-press");
      });
    },
    dispose() {
      waiting = false;
      if (frame !== null) cancelFrame(frame);
      frame = null;
      resumeUiWork("tab-press");
    },
  };
}
