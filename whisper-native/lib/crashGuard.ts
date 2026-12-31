import AsyncStorage from "@react-native-async-storage/async-storage";
import { useEffect, useState } from "react";
import { AppState, type AppStateStatus } from "react-native";

import {
  breadcrumbSnapshot,
  classifyIncident,
  createIncidentGate,
  formatBreadcrumbs,
  noteBreadcrumb,
  type BootStage,
  type Breadcrumb,
  type IncidentSeverity,
  type IncidentSource,
} from "./crashGuardCore";
import { reportObserveError } from "./observeBridge";

export type { BootStage, Breadcrumb, IncidentSeverity, IncidentSource } from "./crashGuardCore";
export { noteBreadcrumb } from "./crashGuardCore";

/**
 * THE FLIGHT RECORDER — and why this app needs one.
 *
 * The installed Android build has been dying on the Start tap: launch, welcome
 * art, tap, "Whisper has stopped", back to the home screen. Two passes of
 * static analysis later the honest position is that a release-mode crash
 * without a device attached is guesswork — the dialog never contains the
 * cause, this sandbox has no `adb`, and asking someone to plug their phone
 * into a laptop for `adb logcat` is not a fix.
 *
 * So the app records its own last minutes and reports them itself:
 *
 *   1. **Where it was.** Every launch writes a marker naming the screen it is
 *      on (`boot` → `welcome` → `auth` → `app`) and whether that screen has
 *      survived the first few seconds of being drawn. If the process dies, the
 *      marker is still on disk, and the NEXT launch can say "last time I
 *      stopped while opening the sign-in screen" — which is the one fact the
 *      "has stopped" dialog never gives anyone.
 *
 *   2. **Fatal JS errors never kill the app.** `ErrorUtils.setGlobalHandler` is
 *      the hook React Native itself crashes the process from: in a release
 *      build an uncaught JS exception is rethrown as a native `FATAL
 *      EXCEPTION`, and the OS shows exactly the dialog in the report. Wrapping
 *      it turns "the app has stopped" into a readable card on top of a
 *      still-running app — and the card is screenshot-able, which is how the
 *      next report arrives with a message instead of a symptom.
 *
 *   3. **Non-fatal errors never seize the screen.** Unhandled rejections,
 *      non-fatal JS errors and unconfirmed previous-launch markers are
 *      recorded silently (see `lib/crashGuardCore` for the classification and
 *      dedupe rules). Only a fatal/render error earns recovery UI, and the
 *      same error repeating inside the dedupe window is shown once.
 *
 * Storage is `AsyncStorage` (already a hard dependency, already read during the
 * launch for the theme), every call is wrapped, and nothing here may itself
 * throw: a flight recorder that can crash the plane is worse than none.
 */

export type Incident = {
  /** `js`: captured exception; `hard`: unconfirmed interruption inferred from a marker. */
  kind: "js" | "hard";
  /**
   * Phase-2 split (see `lib/crashGuardCore`): only `fatal` incidents may cover
   * the screen. `nonfatal` ones — unhandled rejections, non-fatal JS errors,
   * unconfirmed previous launches — are silent records. Optional so incident
   * logs written by older builds still parse; treat a missing value as
   * non-blocking history, never as a card.
   */
  severity?: IncidentSeverity;
  source?: IncidentSource;
  stage: BootStage;
  at: number;
  message: string;
  stack?: string;
  /** For `hard`: the run never settled on that stage, i.e. it died soon after arriving. */
  early?: boolean;
  /** Structural trail (stage/route/app/action families only — no content). */
  breadcrumbs?: Breadcrumb[];
  /** Copies of this same error deduped away before this record. */
  suppressed?: number;
};

const RUN_KEY = "whisper:run-marker:v1";
const LOG_KEY = "whisper:incident-log:v1";

/**
 * How long a stage must survive before the recorder calls it settled.
 *
 * Shorter than this and a legitimately fast exit (a user backing straight out
 * of the app, Android reclaiming memory behind a swipe) would be reported as a
 * crash. The whole signed-out launch — splash floor included — is over in about
 * five seconds, so eight comfortably covers "we got there and it was fine".
 */
const SETTLE_MS = 8_000;

/** Kept small on purpose: this is a screenshot aid, not a crash database. */
const LOG_LIMIT = 4;

type RunMarker = {
  stage: BootStage;
  at: number;
  /** The current stage survived `SETTLE_MS`. */
  settled: boolean;
  /** When the process started, so the next launch can say how long it lasted. */
  startedAt: number;
};

const STAGE_LABEL: Record<BootStage, string> = {
  boot: "starting up",
  welcome: "showing the welcome screen",
  auth: "opening the sign-in screen",
  app: "inside the app",
};

export function stageLabel(stage: BootStage): string {
  return STAGE_LABEL[stage] ?? STAGE_LABEL.boot;
}

let stage: BootStage = "boot";
let settleTimer: ReturnType<typeof setTimeout> | null = null;
/** The blocking (fatal) incident currently covering the screen, if any.
 *  Non-fatal records never land here — that is the phase-2 guarantee. */
let latest: Incident | null = null;
/** Dedupe/throttle for recording + publishing; rules in `crashGuardCore`. */
const incidentGate = createIncidentGate();
let startedAtRef = Date.now();
let jsErrorGuardInstalled = false;

/* ---------------------------------------------------------------------------
 * Writing the marker
 * ------------------------------------------------------------------------ */

function writeMarker(settled: boolean) {
  const marker: RunMarker = { stage, at: Date.now(), settled, startedAt: startedAtRef };
  void AsyncStorage.setItem(RUN_KEY, JSON.stringify(marker)).catch(() => {});
}

/** (Re)arms the "this stage was fine" timer. Called on every stage change. */
function armSettle() {
  if (settleTimer) clearTimeout(settleTimer);
  settleTimer = setTimeout(() => {
    settleTimer = null;
    writeMarker(true);
  }, SETTLE_MS);
}

/* ---------------------------------------------------------------------------
 * CLEAN EXITS — the false-positive fix.
 *
 * The marker can only be settled by a JS timer, and JS timers stop when the
 * app leaves the foreground. The old rule therefore cried wolf constantly:
 * open the app, glance at the feed, press Home (or swipe it away, or let
 * Android reclaim it an hour later) and the marker on disk was still
 * "unsettled" — so the NEXT launch announced a crash that never happened,
 * full-screen. That is the recurring "Whisper hit a bump" card.
 *
 * A crash the recorder exists to catch happens while the app is IN USE.
 * Leaving for the background is a clean exit by definition: whatever the OS
 * does to a backgrounded process — recents swipe, low-memory kill, reboot —
 * is the platform closing the app, not the app stopping. So the marker is
 * settled the moment the app backgrounds, and re-armed (unsettled) when it
 * returns to the foreground, which keeps a genuine in-use death detectable.
 * ------------------------------------------------------------------------ */

let appStateWatchInstalled = false;

function installAppStateWatch() {
  if (appStateWatchInstalled) return;
  appStateWatchInstalled = true;
  try {
    AppState.addEventListener("change", (next: AppStateStatus) => {
      try {
        noteBreadcrumb("app", next);
        if (next === "active") {
          /* Back in use: a death from here is a death worth reporting. */
          writeMarker(false);
          armSettle();
        } else {
          /* background / inactive: a clean exit. Settle now, while JS can
             still write — a process killed from here never runs code again. */
          if (settleTimer) {
            clearTimeout(settleTimer);
            settleTimer = null;
          }
          writeMarker(true);
        }
      } catch {
        /* The recorder never throws. */
      }
    });
  } catch {
    /* No AppState on this platform: the settle timer alone still applies. */
  }
}

/**
 * Names the screen the app is on. Called from the auth stack and the tab shell.
 *
 * Cheap and idempotent: a repeat of the current stage does nothing, so a screen
 * that re-renders on every keystroke costs one string compare.
 */
export function noteStage(next: BootStage) {
  if (next === stage) return;
  stage = next;
  noteBreadcrumb("stage", next);
  writeMarker(false);
  armSettle();
}

/** Route-family breadcrumb from the root layout (pathname is sanitised to a
 *  family in the core — ids/params never enter the trail). */
export function noteRoute(pathname: string) {
  noteBreadcrumb("route", pathname);
}

/* ---------------------------------------------------------------------------
 * Reading the previous run
 * ------------------------------------------------------------------------ */

async function persistIncident(incident: Incident): Promise<void> {
  try {
    const raw = await AsyncStorage.getItem(LOG_KEY);
    const log: Incident[] = raw ? JSON.parse(raw) : [];
    const next = [incident, ...(Array.isArray(log) ? log : [])].slice(0, LOG_LIMIT);
    await AsyncStorage.setItem(LOG_KEY, JSON.stringify(next));
  } catch {
    /* Storage denied or corrupt: a blocking incident still reaches the UI
       through the in-memory publish below. */
  }
}

/**
 * The one door every captured failure goes through. The gate dedupes repeats
 * and throttles card repaints; `blocking` (fatal/render only, per
 * `classifyIncident`) is the sole path to `publish`, so a non-fatal record
 * can never cover the screen no matter which capture site produced it.
 * `recorded` is false for a deduped repeat; `persisted` settles when the log
 * write lands (the previous-launch path awaits it, as it did before).
 */
function recordIncident(
  incident: Incident,
  blocking: boolean
): { recorded: boolean; persisted: Promise<void> } {
  const verdict = incidentGate.consider({
    source: incident.source ?? (blocking ? "fatal-js" : "nonfatal-js"),
    message: incident.message,
    blocking,
    now: incident.at,
  });
  if (!verdict.record) return { recorded: false, persisted: Promise.resolve() };
  if (verdict.suppressed > 0) incident.suppressed = verdict.suppressed;
  if (!incident.breadcrumbs) incident.breadcrumbs = breadcrumbSnapshot();
  const persisted = persistIncident(incident);
  if (verdict.publish) publish(incident);
  return { recorded: true, persisted };
}

/**
 * Opens a guarded run. Returns the incident left behind by the previous one, or
 * `null` when the last launch ended cleanly (or is unknowable).
 *
 * The rule: a marker that is still on disk means the previous process never
 * got to overwrite it with a settled one — either it was killed mid-launch, or
 * it died. Only the unsettled case is reported as a crash, because a settled
 * marker is a run that was demonstrably working and may simply have been
 * swiped away from the recents screen.
 */
export async function beginGuardedRun(): Promise<Incident | null> {
  startedAtRef = Date.now();
  stage = "boot";
  noteBreadcrumb("stage", "boot");

  let previous: RunMarker | null = null;
  try {
    const raw = await AsyncStorage.getItem(RUN_KEY);
    previous = raw ? (JSON.parse(raw) as RunMarker) : null;
  } catch {
    previous = null;
  }

  installAppStateWatch();
  writeMarker(false);
  armSettle();

  if (!previous || typeof previous.at !== "number" || previous.settled) return null;

  const lasted = Math.max(0, previous.at - (previous.startedAt ?? previous.at));
  const decision = classifyIncident({ kind: "hard" });
  const incident: Incident = {
    kind: "hard",
    /* Unconfirmed by construction: silent history, never a card or toast. */
    severity: decision.severity,
    source: decision.source,
    stage: previous.stage ?? "boot",
    at: previous.at,
    /* This launch's trail says nothing about the previous one. */
    breadcrumbs: [],
    /* Unsettled by construction: a settled marker was returned on above. */
    early: true,
    /* `at` is when that stage was entered, not when the process died (that
       moment runs no code), so the honest claim is how far into the launch
       the app got — not how long the screen was open. */
    message: `The previous launch reached ${stageLabel(previous.stage ?? "boot")} about ${(lasted / 1000).toFixed(1)}s after starting, but startup completion was not recorded. This does not confirm a crash.`,
  };
  /* Recorded, not published, and `latest` is untouched: the returned value is
     diagnostics for the caller, not something to announce. */
  await recordIncident(incident, decision.blocking).persisted;
  return incident;
}

/** The most recent incident this process knows about, for a synchronous render. */
export function latestIncident(): Incident | null {
  return latest;
}

/* ---------------------------------------------------------------------------
 * Telling the UI
 *
 * One tiny store, the same shape as `lib/feedDrawerStore`: the guard runs
 * outside React (it is called from the JS error hook), so it publishes and the
 * root layout subscribes. Nothing here may throw.
 * ------------------------------------------------------------------------ */

const listeners = new Set<(incident: Incident | null) => void>();

function publish(incident: Incident | null) {
  latest = incident;
  for (const listener of [...listeners]) {
    try {
      listener(incident);
    } catch {
      /* A subscriber in a bad state must not re-raise the caught error. */
    }
  }
}

/** Puts the app back in front of the user after a caught error's card. */
export function dismissIncident() {
  noteBreadcrumb("action", "dismiss-crash-card");
  /* A distinct fatal after this may publish immediately; the same error
     stays deduped, so dismissal cannot restart an error loop's card. */
  incidentGate.noteDismissed();
  publish(null);
}

export function subscribeIncident(listener: (incident: Incident | null) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The incident to paint, if any — re-renders the caller when one arrives. */
export function useIncident(): Incident | null {
  const [incident, setIncident] = useState<Incident | null>(() => latestIncident());
  useEffect(() => subscribeIncident(setIncident), []);
  return incident;
}

export async function readIncidents(): Promise<Incident[]> {
  try {
    const raw = await AsyncStorage.getItem(LOG_KEY);
    const log = raw ? JSON.parse(raw) : [];
    return Array.isArray(log) ? (log as Incident[]) : [];
  } catch {
    return latest ? [latest] : [];
  }
}

/**
 * The text a user can copy and send. Deliberately plain: the person reading it
 * is holding a phone, and the point is to name the screen and the message.
 */
export function formatIncident(incident: Incident): string {
  const when = new Date(incident.at).toISOString();
  const head =
    incident.kind === "js"
      ? `Whisper hit a JS error while ${stageLabel(incident.stage)}.`
      : incident.message;
  const frames = (incident.stack ?? "")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, 6)
    .join("\n");
  const trail = incident.breadcrumbs?.length ? `trail: ${formatBreadcrumbs(incident.breadcrumbs)}` : "";
  const repeats = incident.suppressed ? `repeats suppressed: ${incident.suppressed}` : "";
  return [
    `${head}`,
    `when: ${when}`,
    `stage: ${incident.stage}`,
    incident.severity ? `severity: ${incident.severity}${incident.source ? ` (${incident.source})` : ""}` : "",
    trail,
    repeats,
    frames,
  ]
    .filter(Boolean)
    .join("\n");
}

/* ---------------------------------------------------------------------------
 * The JS error guard
 * ------------------------------------------------------------------------ */

function normaliseError(error: unknown): Error {
  if (error instanceof Error) return error;
  if (typeof error === "string") return new Error(error);
  if (error && typeof error === "object" && "message" in error) {
    return new Error(String((error as { message?: unknown }).message ?? "Unknown error"));
  }
  return new Error(String(error ?? "Unknown error"));
}

/**
 * Record a rejected promise that no caller handled before it escaped.
 *
 * Non-fatal by policy: a rejection proves some async work failed, not that
 * the screen is broken — background sync/upload rejections used to cover the
 * app full-screen. Silent record only (incident log + console + the fixed
 * Observe category); the owning feature surfaces its own failure in context.
 * Deduped like everything else, so a rejecting retry loop writes once.
 */
export function captureUnhandledRejection(reason: unknown): void {
  reportObserveError("unhandled_rejection");
  const error = normaliseError(reason);
  const decision = classifyIncident({ kind: "rejection" });
  const incident: Incident = {
    kind: "js",
    severity: decision.severity,
    source: decision.source,
    stage,
    at: Date.now(),
    message: `Unhandled promise rejection: ${error.message || "Something went wrong."}`,
    stack: error.stack ?? "",
  };
  if (recordIncident(incident, decision.blocking).recorded) {
    console.error("[whisper] unhandled promise rejection:", error.message, error.stack);
  }
}

type GlobalHandler = (error: unknown, isFatal?: boolean) => void;
type ErrorUtilsLike = {
  getGlobalHandler?: () => GlobalHandler;
  setGlobalHandler?: (handler: GlobalHandler) => void;
};

/**
 * Installs the handler that keeps a JS error from becoming a process death.
 *
 * In development the previous handler is forwarded to, so the red box and the
 * usual warnings are untouched; in a release build a **fatal** error is
 * recorded, shown on the app's own crash card, and **not** rethrown. React
 * Native's default handler is what escalates an uncaught exception to a native
 * `FATAL EXCEPTION`; leaving it in place is what puts "Whisper has stopped" on
 * the screen. A **non-fatal** error (`isFatal === false`) is recorded silently
 * and never covers the screen.
 *
 * A fatal incident is published through `subscribeIncident`, so the root layout
 * can paint it — see `useIncident`. Repeats inside the dedupe window publish
 * once (see `lib/crashGuardCore`).
 */
export function installJsErrorGuard(): boolean {
  if (jsErrorGuardInstalled) return true;
  const utils = (globalThis as { ErrorUtils?: ErrorUtilsLike }).ErrorUtils;
  if (!utils?.setGlobalHandler || !utils.getGlobalHandler) return false;

  try {
    const previous = utils.getGlobalHandler();
    utils.setGlobalHandler((error: unknown, isFatal?: boolean) => {
      reportObserveError("unhandled_js");
      const asError = normaliseError(error);

      if (__DEV__) {
        previous(error, isFatal);
        return;
      }

      const decision = classifyIncident({ kind: "js", isFatal });
      const incident: Incident = {
        kind: "js",
        severity: decision.severity,
        source: decision.source,
        stage,
        at: Date.now(),
        message: asError.message || "Something went wrong.",
        stack: asError.stack ?? "",
      };
      if (recordIncident(incident, decision.blocking).recorded) {
        console.error(
          decision.blocking ? "[whisper] caught fatal:" : "[whisper] caught non-fatal:",
          asError.message,
          asError.stack
        );
      }
    });
    jsErrorGuardInstalled = true;
    return true;
  } catch (error) {
    console.warn("[whisper] could not install the JS error guard:", error);
    return false;
  }
}

