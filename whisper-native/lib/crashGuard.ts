import AsyncStorage from "@react-native-async-storage/async-storage";
import { useEffect, useState } from "react";
import { AppState, type AppStateStatus } from "react-native";

import { reportObserveError } from "./observeBridge";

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
 *   2. **JS errors never kill the app.** `ErrorUtils.setGlobalHandler` is the
 *      hook React Native itself crashes the process from: in a release build
 *      an uncaught JS exception is rethrown as a native `FATAL EXCEPTION`, and
 *      the OS shows exactly the dialog in the report. Wrapping it turns "the
 *      app has stopped" into a readable card on top of a still-running app —
 *      and the card is screenshot-able, which is how the next report arrives
 *      with a message instead of a symptom.
 *
 * Storage is `AsyncStorage` (already a hard dependency, already read during the
 * launch for the theme), every call is wrapped, and nothing here may itself
 * throw: a flight recorder that can crash the plane is worse than none.
 */

/** The screens the recorder distinguishes, in the order a cold start visits them. */
export type BootStage = "boot" | "welcome" | "auth" | "app";

export type Incident = {
  /** `js`: captured exception; `hard`: unconfirmed interruption inferred from a marker. */
  kind: "js" | "hard";
  stage: BootStage;
  at: number;
  message: string;
  stack?: string;
  /** For `hard`: the run never settled on that stage, i.e. it died soon after arriving. */
  early?: boolean;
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
let latest: Incident | null = null;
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
  writeMarker(false);
  armSettle();
}

/* ---------------------------------------------------------------------------
 * Reading the previous run
 * ------------------------------------------------------------------------ */

async function appendIncident(incident: Incident): Promise<void> {
  latest = incident;
  try {
    const raw = await AsyncStorage.getItem(LOG_KEY);
    const log: Incident[] = raw ? JSON.parse(raw) : [];
    const next = [incident, ...(Array.isArray(log) ? log : [])].slice(0, LOG_LIMIT);
    await AsyncStorage.setItem(LOG_KEY, JSON.stringify(next));
  } catch {
    /* Storage denied or corrupt: the in-memory copy still reaches the UI. */
  }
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
  const incident: Incident = {
    kind: "hard",
    stage: previous.stage ?? "boot",
    at: previous.at,
    /* Unsettled by construction: a settled marker was returned on above. */
    early: true,
    /* `at` is when that stage was entered, not when the process died (that
       moment runs no code), so the honest claim is how far into the launch
       the app got — not how long the screen was open. */
    message: `The previous launch reached ${stageLabel(previous.stage ?? "boot")} about ${(lasted / 1000).toFixed(1)}s after starting, but startup completion was not recorded. This does not confirm a crash.`,
  };
  await appendIncident(incident);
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
  return [`${head}`, `when: ${when}`, `stage: ${incident.stage}`, frames].filter(Boolean).join("\n");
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

/** Record a rejected promise that no caller handled before it escaped. */
export function captureUnhandledRejection(reason: unknown): void {
  reportObserveError("unhandled_rejection");
  const error = normaliseError(reason);
  const incident: Incident = {
    kind: "js",
    stage,
    at: Date.now(),
    message: `Unhandled promise rejection: ${error.message || "Something went wrong."}`,
    stack: error.stack ?? "",
  };
  void appendIncident(incident);
  publish(incident);
  console.error("[whisper] unhandled promise rejection:", error.message, error.stack);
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
 * usual warnings are untouched; in a release build the error is recorded, shown
 * on the app's own crash card, and **not** rethrown. React Native's default
 * handler is what escalates an uncaught exception to a native `FATAL
 * EXCEPTION`; leaving it in place is what puts "Whisper has stopped" on the
 * screen.
 *
 * The incident is published through `subscribeIncident`, so the root layout can
 * paint it — see `useIncident`.
 */
export function installJsErrorGuard(): void {
  if (jsErrorGuardInstalled) return;
  const utils = (globalThis as { ErrorUtils?: ErrorUtilsLike }).ErrorUtils;
  if (!utils?.setGlobalHandler || !utils.getGlobalHandler) return;

  try {
    const previous = utils.getGlobalHandler();
    utils.setGlobalHandler((error: unknown, isFatal?: boolean) => {
      reportObserveError("unhandled_js");
      const asError = normaliseError(error);

      if (__DEV__) {
        previous(error, isFatal);
        return;
      }

      const incident: Incident = {
        kind: "js",
        stage,
        at: Date.now(),
        message: asError.message || "Something went wrong.",
        stack: asError.stack ?? "",
      };
      void appendIncident(incident);
      publish(incident);
      console.error("[whisper] caught:", asError.message, asError.stack);
    });
    jsErrorGuardInstalled = true;
  } catch (error) {
    console.warn("[whisper] could not install the JS error guard:", error);
  }
}

