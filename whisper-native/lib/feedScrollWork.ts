import { pauseUiWork, resumeUiWork } from "./uiWork";

/** Four scroll lifecycle events, no per-frame JS onScroll listener. Essential
 * pagination continues; ranking counters/history wait until the fling ends. */
export function createFeedScrollWork(owner: string) {
  let releaseTimer: ReturnType<typeof setTimeout> | undefined;
  const clear = () => { if (releaseTimer) clearTimeout(releaseTimer); releaseTimer = undefined; };
  const release = () => { clear(); resumeUiWork(owner); };
  // Lifecycle cleanup normally releases immediately. Keep a last-resort
  // watchdog for native interruptions that deliver neither end nor blur.
  const begin = () => { clear(); pauseUiWork(owner, 15_000); };
  return {
    onScrollBeginDrag: begin,
    onMomentumScrollBegin: begin,
    onScrollEndDrag() { clear(); releaseTimer = setTimeout(release, 120); },
    onMomentumScrollEnd: release,
    release,
  };
}
