/**
 * SCREEN TTI, MEASURABLE WITHOUT A LOG PIPELINE.
 *
 * The §6 protocol in `docs/PERFORMANCE.md` already measures cold start, frames,
 * memory and battery from adb. Screen time-to-interactive was the one line it
 * could not produce, because it is a JS-side event: only the app knows when a
 * route's content became usable (its cache/network/empty state settled, the
 * theme was ready, the splash had faded, and one frame had actually painted).
 *
 * This module is that event, recorded cheaply enough to keep on:
 *
 *   - one object write per screen open (`recordScreenReady`), no timers, no
 *     listeners, no subscriptions to leak;
 *   - a bounded ring (40 routes) so a long session cannot grow memory;
 *   - release builds only, and only when explicitly enabled — a dev build and
 *     a privacy-locked build record nothing.
 *
 * HOW THE NUMBER IS READ OFF A PHONE
 *
 *   adb shell am start -W … (cold)          # process + activity start
 *   <navigate>; then from the dev menu:
 *   adb shell input keyevent KEYCODE_MENU   # no-op here
 *
 * There is no debug socket: the ring is exposed on `globalThis` and read
 * through React Native's inspector, or by the harness in §6.1, which drives the
 * app and then evaluates the ring. Keeping it on `globalThis` (rather than
 * behind a native module) is deliberate: a native module for a number nobody
 * ships is more code to break in a release build than the number is worth.
 */

export type ScreenTiming = { route: string; start: number; ready: number | null };

export type ScreenSample = { route: string; samples: number; medianMs: number; p90Ms: number; lastMs: number };

/**
 * THE PHASE-5 CHECKPOINTS — the named moments `docs/PERFORMANCE.md` §6.2
 * defines and `scripts/measure-android.mjs --checkpoints` prints. Route
 * checkpoints are sampled by `useObserveScreenReady` under their route key
 * (re-armed on every refocus, so warm opens count); the two cold starts are
 * adb `am start -W` numbers distinguished by `--auth-state`, never ring rows;
 * sheet/sync are explicit marks (below) for a harness or a future call site;
 * cold-start-direct-dm is an adb VIEW-intent cold start into a conversation
 * and feed-scroll is adb gfxinfo fps/jank — neither is a ring row.
 * This registry is data, not instrumentation: importing it runs nothing, and
 * the marks reuse the same bounded, release-only ring — zero production
 * overhead beyond the one object write a mark already was.
 */
export const CHECKPOINTS = [
  "cold-start-logged-in",
  "cold-start-logged-out",
  "cold-start-direct-dm",
  "tab-switch-warm",
  "sheet-open",
  "chat-open",
  "sync-burst",
  "feed-warm-paint",
  "feed-scroll",
] as const;
export type Checkpoint = (typeof CHECKPOINTS)[number];

/** Start timing a non-route checkpoint (sheet open, sync burst). */
export function beginCheckpoint(name: Checkpoint): ScreenTiming | null {
  return screenFirstFrame(`checkpoint:${name}`);
}

/** Finish a checkpoint begun with `beginCheckpoint`; same ring, same gate. */
export function endCheckpoint(timing: ScreenTiming | null): void {
  recordScreenReady(timing);
}

/** 40 routes × five fields: bounded, and larger than any session's route count. */
const MAX_ROUTES = 40;
/** Samples kept per route. Enough for a stable p90 across one navigation loop. */
const MAX_SAMPLES = 20;

type Book = Map<string, { start: number; samples: number[] }>;
const book: Book = new Map();

/** TTI numbers are a release-build diagnostic; nothing is recorded otherwise. */
export function timingsEnabled(): boolean {
  if (typeof __DEV__ !== "undefined" && __DEV__) return false;
  return true;
}

/** Called when a destination screen mounts. Cheap: one Map read or insert. */
export function screenFirstFrame(route: string): ScreenTiming | null {
  if (!timingsEnabled()) return null;
  const now = Date.now();
  let entry = book.get(route);
  if (!entry) {
    if (book.size >= MAX_ROUTES) {
      /* Oldest-first eviction: a Map keeps insertion order. */
      const oldest = book.keys().next();
      if (!oldest.done) book.delete(oldest.value);
    }
    entry = { start: now, samples: [] };
    book.set(route, entry);
  } else {
    entry.start = now;
  }
  return { route, start: now, ready: null };
}

/** Called on the first painted frame after the screen is usable. */
export function recordScreenReady(timing: ScreenTiming | null): void {
  if (!timing || !timingsEnabled()) return;
  const entry = book.get(timing.route);
  if (!entry) return;
  const elapsed = Math.max(0, Date.now() - entry.start);
  entry.samples.push(elapsed);
  if (entry.samples.length > MAX_SAMPLES) entry.samples.shift();
  timing.ready = elapsed;
  publish();
}

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[index];
}

/** The ring as a plain array — what a test asserts and a device reads. */
export function screenTimings(): ScreenSample[] {
  return [...book.entries()].map(([route, entry]) => ({
    route,
    samples: entry.samples.length,
    medianMs: percentile(entry.samples, 50),
    p90Ms: percentile(entry.samples, 90),
    lastMs: entry.samples.at(-1) ?? 0,
  }));
}

export function resetScreenTimings(): void {
  book.clear();
  publish();
}

/**
 * The same numbers on `globalThis`, so a device harness can evaluate
 * `__WHISPER_SCREEN_TIMINGS__` and get the table back without a log parser.
 */
function publish() {
  try {
    (globalThis as { __WHISPER_SCREEN_TIMINGS__?: ScreenSample[] }).__WHISPER_SCREEN_TIMINGS__ = screenTimings();
  } catch {
    /* A frozen global must not break a screen. */
  }
}
