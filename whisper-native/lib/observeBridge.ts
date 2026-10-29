import {
  makeSafeObserveError,
  makeSafeObserveEvent,
  type ObserveErrorKind,
  type ObserveEventName,
  type ObserveEventPhase,
} from "./observePolicy";

/**
 * PRIVACY LOCK — see docs/EAS-OBSERVE.md before changing anything here.
 *
 * SDK 57's official router integration can export arbitrary route values and
 * resolved URLs, and its native crash reports can contain raw exception text.
 * Its automatic JS error handler also reports raw errors. The user chose the
 * unmodified official SDK with telemetry disabled. We therefore do NOT import
 * the runtime SDK, and the two native modules are excluded from autolinking.
 *
 * Once an official privacy-safe solution exists, remove the native exclusions,
 * address ALL of the documented blockers (including early native dispatch and
 * runtime-version compatibility), and configure before mounting ObserveRoot.
 * Flipping this lock by itself is not an activation procedure.
 */
export const OBSERVE_PRIVACY_LOCKED = true;

type ObserveSdk = typeof import("expo-observe");
let sdk: ObserveSdk | null = null;

if (!OBSERVE_PRIVACY_LOCKED) {
  try {
    // Kept behind a hard lock: importing expo-app-metrics installs its global
    // error handler as a side effect. Older binaries may also lack its native
    // module, so a future, reviewed integration must retain a safe fallback.
    const candidate = require("expo-observe") as ObserveSdk;
    candidate.Observe.configure({
      dispatchingEnabled: false,
      dispatchInDebug: false,
      integrations: { "expo-router": false },
    });
    sdk = candidate;
  } catch {
    sdk = null;
  }
}

export function getObserveSdk(): ObserveSdk | null {
  return sdk;
}

const MAX_PER_NAME_PER_LAUNCH = 40;
const eventCounts = new Map<string, number>();

/** Nothing is timed or recorded while the privacy lock is in place. */
export function beginObserveTiming(): number | undefined {
  if (!sdk) return undefined;
  try {
    return typeof performance !== "undefined" && typeof performance.now === "function" ? performance.now() : Date.now();
  } catch {
    return undefined;
  }
}

/** Only a fixed event name/phase and a coarse bounded duration may leave here. */
export function recordObserveEvent<Name extends ObserveEventName>(
  name: Name,
  phase: ObserveEventPhase<Name>,
  startedAt?: number
): void {
  if (!sdk) return;
  try {
    const now = typeof performance !== "undefined" && typeof performance.now === "function" ? performance.now() : Date.now();
    const event = makeSafeObserveEvent(name, phase, startedAt === undefined ? undefined : now - startedAt);
    if (!event) return;
    const count = eventCounts.get(event.name) ?? 0;
    if (count >= MAX_PER_NAME_PER_LAUNCH) return;
    eventCounts.set(event.name, count + 1);
    sdk.Observe.logEvent(event.name, { attributes: event.attributes });
  } catch {
    // Monitoring must never interrupt a user action.
  }
}

/**
 * Existing boundaries and guards keep their recovery UI. Their future Observe
 * report contains only a fixed category, not the thrown value or its stack.
 * The SDK's own automatic raw handler remains a separate activation blocker.
 */
export function reportObserveError(kind: ObserveErrorKind): void {
  if (!sdk) return;
  try {
    const error = makeSafeObserveError(kind);
    if (!error) return;
    const key = `error:${kind}`;
    const count = eventCounts.get(key) ?? 0;
    if (count >= MAX_PER_NAME_PER_LAUNCH) return;
    eventCounts.set(key, count + 1);
    sdk.Observe.reportError(error);
  } catch {
    // Never allow diagnostics to introduce another crash.
  }
}
