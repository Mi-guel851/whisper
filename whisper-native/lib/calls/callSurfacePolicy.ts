/**
 * WHICH CALL SURFACE IS SHOWING — and when navigating away should shrink it.
 *
 * The call is owned by `lib/calls/callSession` and drawn by the root provider,
 * so it survives every route. What did NOT survive was the user: while a call
 * is live the full call sheet is a React Native `Modal`, which owns a
 * full-screen native window. That is deliberate for a call the user is looking
 * at, but it also means the dock, a profile, Settings and the feed are all
 * behind a window that swallows every touch. Leaving a call to read a message
 * was only possible by finding the minimize control first, and a route change
 * that arrived from somewhere else — a notification tap, a deep link, a call
 * log entry — could not move at all.
 *
 * The rule this module states, and the provider obeys:
 *
 *   - a RING owns the screen (an incoming call is an interruption and must be
 *     answerable without hunting for it);
 *   - a live call is a sheet while the user is where the call started;
 *   - the moment the route changes, a live call becomes the pill — still
 *     connected, still controllable, no longer in the way.
 *
 * Pure: no React, no navigation. `tests/call-continuity.test.mjs` runs it.
 */

export type CallLikeStatus = "idle" | "incoming" | "outgoing" | "connecting" | "reconnecting" | "in_call" | string;

export type CallSurface =
  | { kind: "none" }
  /** The incoming ring: the full sheet, always. */
  | { kind: "ring" }
  /** A live call the user is looking at. */
  | { kind: "sheet" }
  /** A live call the user has stepped away from. */
  | { kind: "pill" };

const LIVE: ReadonlySet<string> = new Set(["outgoing", "connecting", "reconnecting", "in_call"]);

export function isLiveCall(status: CallLikeStatus | null | undefined): boolean {
  return typeof status === "string" && LIVE.has(status);
}

export function callSurfaceFor({
  status,
  minimized,
}: {
  status: CallLikeStatus | null | undefined;
  minimized: boolean;
}): CallSurface {
  if (status === "incoming") return { kind: "ring" };
  if (!isLiveCall(status)) return { kind: "none" };
  return minimized ? { kind: "pill" } : { kind: "sheet" };
}

/**
 * Whether a route change must shrink the call to its pill.
 *
 * Only a LIVE call that is still expanded does anything. A ring is never
 * minimized by navigation (an unanswered call must stay answerable), and an
 * idle session has no surface. `pathname` is compared as a plain string: this
 * is about "did the user go somewhere", not about which destination it was.
 */
export function shouldMinimizeOnRouteChange({
  status,
  minimized,
  previousPathname,
  pathname,
}: {
  status: CallLikeStatus | null | undefined;
  minimized: boolean;
  previousPathname: string | null | undefined;
  pathname: string | null | undefined;
}): boolean {
  if (!isLiveCall(status)) return false;
  if (minimized) return false;
  if (!previousPathname || !pathname) return false;
  return previousPathname !== pathname;
}
