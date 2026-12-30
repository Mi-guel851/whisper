/**
 * The only custom event payloads we are willing to hand to Observe. There are
 * deliberately no free-form attributes, URLs, IDs, error strings or content.
 * This module is independent of the SDK so its privacy rules can be tested.
 */
export const OBSERVE_EVENT_PHASES = {
  "whisper.drawer": ["requested"],
  "whisper.message": ["optimistic", "acknowledged", "queued", "rejected"],
  "whisper.outbox": ["completed", "interrupted", "rejected"],
  "whisper.upload": ["completed", "failed"],
  "whisper.feed": ["loaded", "failed"],
  "whisper.call": ["setup", "connected", "ended"],
} as const;

export type ObserveEventName = keyof typeof OBSERVE_EVENT_PHASES;
export type ObserveEventPhase<Name extends ObserveEventName> = (typeof OBSERVE_EVENT_PHASES)[Name][number];

export type SafeObserveEvent = {
  name: ObserveEventName;
  attributes: { phase: string; duration_ms?: number };
};

/** Quantize and cap timings so arbitrary numbers cannot become an attribute. */
export function makeSafeObserveEvent(name: unknown, phase: unknown, durationMs?: unknown): SafeObserveEvent | null {
  if (typeof name !== "string" || !Object.prototype.hasOwnProperty.call(OBSERVE_EVENT_PHASES, name)) return null;
  const allowed = OBSERVE_EVENT_PHASES[name as ObserveEventName] as readonly string[];
  if (typeof phase !== "string" || !allowed.includes(phase)) return null;
  const attributes: SafeObserveEvent["attributes"] = { phase };
  if (typeof durationMs === "number" && Number.isFinite(durationMs) && durationMs >= 0) {
    attributes.duration_ms = Math.min(600_000, Math.round(durationMs / 100) * 100);
  }
  return { name: name as ObserveEventName, attributes };
}

export type ObserveReadiness = {
  focused: boolean;
  screenReady: boolean;
  sessionReady: boolean;
  themeReady: boolean;
};

/** Readiness must reflect the focused destination, not the redirect screen.
 *  There is no splash phase in the gate any more: with instant open the
 *  destination's own first frame is the interactive moment. */
export function canMarkObserveInteractive(state: ObserveReadiness): boolean {
  return state.focused && state.screenReady && state.sessionReady && state.themeReady;
}

export const OBSERVE_ERROR_KINDS = ["root_render", "route_render", "unhandled_js", "unhandled_rejection", "upload"] as const;
export type ObserveErrorKind = (typeof OBSERVE_ERROR_KINDS)[number];

/** No original thrown value, component stack, route, or other free text is used. */
export function makeSafeObserveError(kind: unknown): Error | null {
  if (typeof kind !== "string" || !(OBSERVE_ERROR_KINDS as readonly string[]).includes(kind)) return null;
  const safe = new Error(`Whisper ${kind}`);
  safe.name = "WhisperObservedError";
  // Even a generated stack can contain paths; this intentionally sacrifices
  // symbolication rather than sending an unchecked path or exception message.
  safe.stack = undefined;
  return safe;
}
