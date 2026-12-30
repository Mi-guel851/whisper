/**
 * THE BATTERY RULE, ENFORCED.
 *
 * A bare `setInterval` keeps firing while the app sits in the background: JS is
 * still alive behind the app switcher, so every tick wakes the CPU, sends a
 * request and burns radio time for a UI nobody is looking at. That is the single
 * most visible battery difference between this app and a chat app that pushes
 * instead of polls.
 *
 * `lib/foregroundInterval.ts` is the sanctioned way to repeat work. This file
 * does two jobs:
 *
 *   1. Executes the helper against a fake `AppState` and fake timers, so the
 *      "stops in the background, one catch-up read on return" contract is proven
 *      rather than asserted by reading source.
 *   2. Audits every remaining `setInterval(` in `lib/` and `app/` and fails
 *      unless it is foreground-gated or on a short, justified allow-list.
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const read = (rel) => readFileSync(path.join(root, rel), "utf8");

/* ---------------------------------------------------------------------------
 * A tiny harness: fake AppState, fake timers, the real helper.
 * ------------------------------------------------------------------------ */

async function loadHelper() {
  const { stripTypeScriptTypes } = await import("node:module");
  const vm = await import("node:vm");

  const listeners = new Set();
  const appState = { currentState: "active" };
  const intervals = new Map();
  let nextId = 1;

  const setIntervalFake = (fn, ms) => {
    const id = nextId++;
    intervals.set(id, { fn, ms });
    return id;
  };
  const clearIntervalFake = (id) => void intervals.delete(id);

  const applyState = (state) => {
    appState.currentState = state;
    for (const listener of listeners) listener(state);
  };

  const source = stripTypeScriptTypes(read("lib/foregroundInterval.ts"), { mode: "transform" })
    .replace(/import \{[^}]*\} from "react";/, "")
    .replace(/import \{[^}]*\} from "react-native";/, "")
    .replace(/export function/g, "function")
    .replace(/export const/g, "const");

  const context = vm.createContext({
    AppState: {
      get currentState() {
        return appState.currentState;
      },
      addEventListener: (_event, listener) => {
        listeners.add(listener);
        return { remove: () => listeners.delete(listener) };
      },
    },
    setInterval: setIntervalFake,
    clearInterval: clearIntervalFake,
    Promise,
    console,
  });

  /* `useForegroundInterval` is a hook, so `react`'s `useEffect` is needed. The
     service-side `armForegroundInterval` is what this harness exercises — it is
     the same implementation, just without the hook wrapper. */
  vm.runInContext(
    `${source}\n;globalThis.__api = { armForegroundInterval, FOREGROUND_POLL_MIN_MS };`,
    context
  );

  return {
    api: context.__api,
    applyState,
    tickAll: () => {
      for (const { fn } of [...intervals.values()]) fn();
    },
    get intervalCount() {
      return intervals.size;
    },
    get intervals() {
      return [...intervals.values()];
    },
  };
}

test("a foreground interval stops in the background and resumes with one catch-up", async () => {
  const harness = await loadHelper();
  let runs = 0;
  const disarm = harness.api.armForegroundInterval(() => {
    runs += 1;
  }, 60_000);

  /* Armed immediately while active. */
  assert.equal(harness.intervalCount, 1);
  harness.tickAll();
  assert.equal(runs, 1);

  /* Backgrounded: the timer is torn down — not merely ignored inside the tick,
     which is the bug this replaces (the wake-up had already happened). */
  harness.applyState("background");
  assert.equal(harness.intervalCount, 0);

  /* Returning to active: exactly one immediate catch-up, then the cadence. */
  harness.applyState("active");
  assert.equal(runs, 2, "one catch-up read on return");
  assert.equal(harness.intervalCount, 1);
  harness.tickAll();
  assert.equal(runs, 3);

  disarm();
  assert.equal(harness.intervalCount, 0);
});

test("an iOS `inactive` blip does not tear the interval down", async () => {
  /* iOS reports `inactive` during an app-switcher gesture or a system alert. If
     that tore the interval down, a *cancelled* swipe would trigger a full
     re-read on return — the exact jitter users notice as "it reloaded for no
     reason". Only `background` disarms. */
  const harness = await loadHelper();
  let runs = 0;
  const disarm = harness.api.armForegroundInterval(() => {
    runs += 1;
  }, 30_000);

  harness.applyState("inactive");
  assert.equal(harness.intervalCount, 1, "still armed during `inactive`");
  harness.applyState("active");
  assert.equal(harness.intervalCount, 1);
  disarm();
});

test("starting while already backgrounded arms nothing at all", async () => {
  const harness = await loadHelper();
  harness.applyState("background");
  let runs = 0;
  const disarm = harness.api.armForegroundInterval(() => {
    runs += 1;
  }, 10_000);
  assert.equal(harness.intervalCount, 0, "no timer allocated for a hidden app");
  assert.equal(runs, 0);
  harness.applyState("active");
  assert.equal(harness.intervalCount, 1);
  assert.equal(runs, 1, "the first read happens when it can be seen");
  disarm();
});

test("a throwing or rejecting task never escapes the interval", async () => {
  const harness = await loadHelper();
  const disarm = harness.api.armForegroundInterval(() => {
    throw new Error("boom");
  }, 10_000);
  assert.doesNotThrow(() => harness.tickAll());

  const runSync = () => {
    throw new Error("sync boom");
  };
  const disarmAsync = harness.api.armForegroundInterval(
    async () => runSync(),
    10_000
  );
  assert.doesNotThrow(() => harness.tickAll());
  disarm();
  disarmAsync();
});

test("the cadence has a floor, so a caller cannot spin", async () => {
  const harness = await loadHelper();
  const disarm = harness.api.armForegroundInterval(() => {}, 1);
  assert.equal(harness.intervals[0].ms, harness.api.FOREGROUND_POLL_MIN_MS);
  disarm();
});

test("a visible UI clock can opt out of the poll floor explicitly", async () => {
  /* The in-call timer asks for 1s; the poll floor used to clamp it to 5s, so
     the elapsed time advanced in 5-second steps. The opt-out is explicit and
     per-caller — polls above keep the floor. */
  const harness = await loadHelper();
  const disarm = harness.api.armForegroundInterval(() => {}, 1_000, { minIntervalMs: 1_000 });
  assert.equal(harness.intervals[0].ms, 1_000);
  disarm();
  const sheet = read("components/calls/InCallSheet.tsx");
  assert.match(sheet, /armForegroundInterval\(\(\) => setNow\(Date\.now\(\)\), 1_000, \{ minIntervalMs: 1_000 \}\)/);
});

/* ---------------------------------------------------------------------------
 * The audit: no unguarded repeating timer may exist in the app.
 * ------------------------------------------------------------------------ */

/**
 * Files that legitimately own a `setInterval` that is NOT the foreground helper.
 *
 * Each entry names the reason. Adding one means answering "why is it safe for
 * this timer to fire while the app is in the background?" — and for most, the
 * answer is that they guard themselves with `AppState.currentState` inside the
 * tick, which is weaker than disarming but acceptable for a 1.5s call-receipt
 * poll that must not miss a state change while a call is ringing.
 */
const ALLOWED = new Map([
  ["lib/calls/callSession.ts", "call receipt/ring state: must keep polling while a call is live, and it is only live when the user is in the call UI"],
  ["lib/messageNotificationActions.ts", "notification action nudge: bounded, self-clearing, and only runs while a collapsed notification exists"],
  ["lib/presence.ts", "presence re-affirm: guarded inside the tick by AppState.currentState"],
  /* Sub-second UI clocks. These tick an on-screen readout while a gesture or a
     ceremony is in progress; they cannot outlive their visible surface, and
     disarming them on `background` would freeze a timer the user returns to
     mid-animation. */
  ["components/calls/InCallPill.tsx", "in-call elapsed readout: self-clearing, only mounted during a live call"],
  ["components/hint/HintUnlockCeremony.tsx", "ceremony progress ticker: 250ms while the ceremony is on screen"],
  ["components/membership/VerificationCenter.tsx", "verification refresh: guarded inside the tick by AppState.currentState"],
  ["components/verification/EligibilityCheck.tsx", "eligibility countdown: elapsed derived from wall clock, mounted only while waiting"],
  ["components/WordWall.tsx", "word-wall rotation: decorative, stops with the screen"],
  ["lib/useVoiceRecorder.ts", "recorder metering: only exists while a recording is live"],
  ["app/analytics.tsx", "analytics reconcile: already foreground-gated with its own AppState listener"],
  ["screens/feed/PublicFeedScreen.tsx", "feed feedback flush: guarded inside the tick by isScreenActive()/isOnline()/isUiWorkPaused()"],
]);

function sources(dir = ".", files = []) {
  for (const entry of readdirSync(path.join(root, dir))) {
    if (entry === "node_modules" || entry.startsWith(".")) continue;
    const relative = path.join(dir, entry);
    const absolute = path.join(root, relative);
    if (statSync(absolute).isDirectory()) {
      if (["android", "ios", "tests", "assets", "docs", "plugins", "supabase", "scripts"].includes(entry)) continue;
      sources(relative, files);
    } else if (/\.(ts|tsx)$/.test(entry)) {
      files.push(relative);
    }
  }
  return files;
}

test("every repeating timer is foreground-gated or explicitly justified", () => {
  const offenders = [];
  for (const file of sources()) {
    const text = read(file);
    if (!/setInterval\(/.test(text)) continue;
    if (file === "lib/foregroundInterval.ts") continue;
    /* The helper is the gate; its callers are therefore fine. */
    if (/armForegroundInterval|useForegroundInterval/.test(text)) continue;
    if (ALLOWED.has(file)) continue;
    offenders.push(file);
  }
  assert.deepEqual(
    offenders,
    [],
    "an unguarded setInterval keeps waking the CPU while the app is backgrounded — " +
      "use lib/foregroundInterval.ts, or add an entry to ALLOWED with the reason it is safe"
  );
});

test("the allow-list does not rot: every justification still has a timer", () => {
  for (const [file, reason] of ALLOWED) {
    assert.ok(read(file).includes("setInterval("), `${file} still owns a timer (${reason})`);
  }
});

test("the two screens that used to poll without a guard now use the helper", () => {
  /* These are the concrete regressions this pass fixed. */
  assert.match(read("lib/bans.ts"), /useForegroundInterval\(load, RECHECK_MS\)/);
  assert.match(read("lib/useFeedImpressions.ts"), /armForegroundInterval\(/);
  assert.match(read("lib/paystack.ts"), /armForegroundInterval\(/);
});
