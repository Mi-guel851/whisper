/**
 * Call copy — the pure half.
 *
 * This module deliberately has no imports: the same function is used by the
 * in-app pill, the full call sheet string and the Android notification, and it
 * is executed directly by the regression suite. `lib/calls/callFormat.ts`
 * re-exports `formatCallDuration` from here, so there is exactly one duration
 * formatter in the app.
 */

export type CallStatusName =
  | "idle"
  | "outgoing"
  | "incoming"
  | "connecting"
  | "reconnecting"
  | "in_call";

export function formatCallDuration(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;

  /* Hours only past the hour — a "1:02:03" on a one-hour call would look like
     a formatting error more than it would look impressive. */
  if (minutes >= 60) {
    const hours = Math.floor(minutes / 60);
    return `${hours}:${String(minutes % 60).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
  }
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

/**
 * The one sentence the call surfaces show under the name.
 *
 * The pill, the sheet and the Android notification must agree: three copies of
 * this string is how a backgrounded call ends up saying "Connecting…" while
 * the pill has been counting for two minutes.
 */
export function callStatusCopy(
  status: CallStatusName,
  startedAt: number | null,
  now: number = Date.now(),
  remoteRinging: boolean = false,
): string {
  if (status === "in_call") {
    return startedAt !== null ? formatCallDuration(Math.max(0, now - startedAt)) : "0:00";
  }
  if (status === "outgoing") return remoteRinging ? "Ringing…" : "Calling…";
  if (status === "reconnecting") return "Reconnecting…";
  if (status === "incoming") return "Incoming call";
  return "Connecting…";
}

