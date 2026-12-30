import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { test } from "node:test";
import vm from "node:vm";

import {
  AUTO_RETRY_LIMIT,
  AUTO_RETRY_STABLE_MS,
  classifyIncident,
  createBreadcrumbTrail,
  createIncidentGate,
  decideAutoRetry,
  formatBreadcrumbs,
  sanitiseBreadcrumbLabel,
} from "../lib/crashGuardCore.ts";
import { formatScreenCrashReport } from "../lib/screenCrashReport.ts";

/**
 * PHASE-2 CRASH SPLIT — fatal vs non-fatal.
 *
 * The card ("Whisper hit a bump") is for errors that broke the screen: fatal
 * JS errors and render throws. Unhandled rejections, non-fatal JS errors and
 * an unconfirmed previous-launch marker are silent records. These tests pin
 * that split at the policy core and through the real guard (loaded in a VM
 * with native modules stubbed, the same harness style as
 * startup-marker-warning.test.mjs), plus dedupe and the retry budget.
 */

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
/* The incident log write is async (AsyncStorage); let it land before asserting. */
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function guard(marker) {
  const data = new Map(marker ? [["whisper:run-marker:v1", JSON.stringify(marker)]] : []);
  const core = stripTypeScriptTypes(read("lib/crashGuardCore.ts"))
    .replace(/\bexport\s+(?=(?:async\s+)?(?:function|const|let))/g, "");
  const source = stripTypeScriptTypes(read("lib/crashGuard.ts"))
    .replace(/^import\s[\s\S]*?;\s*$/gm, "")
    .replace(/^export\s*\{[^}]*\}(?:\s*from\s*"[^"]*")?;\s*$/gm, "")
    .replace(/\bexport\s+(?=(?:async\s+)?(?:function|const|let))/g, "");
  let handler = null;
  const context = vm.createContext({
    console: { error() {}, warn() {} },
    AsyncStorage: {
      getItem: async (key) => data.get(key) ?? null,
      setItem: async (key, value) => { data.set(key, value); },
    },
    AppState: { addEventListener() {} },
    setTimeout: () => 1,
    clearTimeout() {},
    reportObserveError() {},
    useEffect() {},
    useState: (init) => [typeof init === "function" ? init() : init, () => {}],
    __DEV__: false,
    ErrorUtils: {
      getGlobalHandler: () => () => {},
      setGlobalHandler: (next) => { handler = next; },
    },
  });
  vm.runInContext(
    core + "\n" + source +
      "\nglobalThis.api = { beginGuardedRun, captureUnhandledRejection, installJsErrorGuard," +
      " subscribeIncident, latestIncident, dismissIncident, formatIncident, noteStage, noteRoute };",
    context
  );
  const log = () => JSON.parse(data.get("whisper:incident-log:v1") ?? "[]");
  return { api: context.api, data, log, fireJsError: (error, isFatal) => handler(error, isFatal) };
}

test("classification: only fatal JS and render errors block", () => {
  assert.deepEqual(classifyIncident({ kind: "rejection" }),
    { severity: "nonfatal", source: "unhandled-rejection", blocking: false });
  assert.deepEqual(classifyIncident({ kind: "hard" }),
    { severity: "nonfatal", source: "previous-launch", blocking: false });
  assert.deepEqual(classifyIncident({ kind: "js", isFatal: false }),
    { severity: "nonfatal", source: "nonfatal-js", blocking: false });
  assert.deepEqual(classifyIncident({ kind: "js", isFatal: true }),
    { severity: "fatal", source: "fatal-js", blocking: true });
  /* Unknown verdict = uncaught until proven otherwise: still fatal. */
  assert.equal(classifyIncident({ kind: "js" }).blocking, true);
  assert.deepEqual(classifyIncident({ kind: "render" }),
    { severity: "fatal", source: "render", blocking: true });
});

test("an unhandled rejection is recorded silently and never publishes", async () => {
  const { api, log } = guard(null);
  const published = [];
  api.subscribeIncident((incident) => published.push(incident));
  api.captureUnhandledRejection(new Error("background sync failed"));
  await flush();
  assert.deepEqual(published, [], "no card for a rejection");
  assert.equal(api.latestIncident(), null);
  assert.equal(log().length, 1, "but the failure is on record");
  assert.equal(log()[0].severity, "nonfatal");
  assert.equal(log()[0].source, "unhandled-rejection");
});

test("a non-fatal JS error is recorded silently; a fatal one publishes", async () => {
  const { api, log, fireJsError } = guard(null);
  api.installJsErrorGuard();
  const published = [];
  api.subscribeIncident((incident) => published.push(incident));

  fireJsError(new Error("reported, not fatal"), false);
  await flush();
  assert.deepEqual(published, []);
  assert.equal(api.latestIncident(), null);
  assert.equal(log()[0].severity, "nonfatal");

  fireJsError(new Error("uncaught boom"), true);
  await flush();
  assert.equal(published.length, 1);
  assert.equal(published[0].severity, "fatal");
  assert.equal(published[0].source, "fatal-js");
  assert.equal(api.latestIncident().message, "uncaught boom");
});

test("an unconfirmed previous launch neither publishes nor becomes latest", async () => {
  const at = Date.now() - 60_000;
  const { api, log } = guard({ stage: "app", at, startedAt: at - 5_000, settled: false });
  const published = [];
  api.subscribeIncident((incident) => published.push(incident));
  const previous = await api.beginGuardedRun();
  assert.equal(previous.kind, "hard");
  assert.equal(previous.severity, "nonfatal");
  assert.equal(previous.source, "previous-launch");
  assert.deepEqual(published, [], "no card for an unconfirmed marker");
  assert.equal(api.latestIncident(), null);
  assert.equal(log().length, 1, "retained as silent history");
});

test("the same fatal repeating publishes once; dismissal does not reopen the loop", async () => {
  const { api, log, fireJsError } = guard(null);
  api.installJsErrorGuard();
  const published = [];
  api.subscribeIncident((incident) => { if (incident) published.push(incident); });

  fireJsError(new Error("looping boom 1"), true);
  fireJsError(new Error("looping boom 2"), true); // same error, volatile counter
  fireJsError(new Error("looping boom 3"), true);
  await flush();
  assert.equal(published.length, 1, "one card for the loop");
  assert.equal(log().length, 1, "one record for the loop");

  api.dismissIncident();
  fireJsError(new Error("looping boom 4"), true);
  await flush();
  assert.equal(published.length, 1, "dismissing does not let the same loop re-seize the screen");

  fireJsError(new Error("a different fatal"), true);
  await flush();
  assert.equal(published.length, 2, "a distinct fatal after dismissal still shows");
});

test("gate: distinct blocking errors are throttled, non-fatal records are not published", () => {
  const gate = createIncidentGate();
  const first = gate.consider({ source: "fatal-js", message: "a", blocking: true, now: 0 });
  assert.deepEqual(first, { record: true, publish: true, suppressed: 0 });
  const second = gate.consider({ source: "fatal-js", message: "b", blocking: true, now: 100 });
  assert.equal(second.record, true, "distinct fatal is still history");
  assert.equal(second.publish, false, "but does not repaint the card instantly");
  const third = gate.consider({ source: "fatal-js", message: "c", blocking: true, now: 2_000 });
  assert.equal(third.publish, true);
  const quiet = gate.consider({ source: "unhandled-rejection", message: "d", blocking: false, now: 3_000 });
  assert.deepEqual(quiet, { record: true, publish: false, suppressed: 0 });
  const repeat = gate.consider({ source: "unhandled-rejection", message: "d", blocking: false, now: 4_000 });
  assert.equal(repeat.record, false, "repeating rejection is deduped out of the log too");
  assert.equal(repeat.suppressed, 1);
});

test("breadcrumbs keep route families only — no ids, params or content", async () => {
  assert.equal(sanitiseBreadcrumbLabel("/conversation/9f2c-secret-id?draft=hello"), "conversation/:id");
  assert.equal(sanitiseBreadcrumbLabel("/(tabs)/feed"), "tabs/feed");
  assert.equal(sanitiseBreadcrumbLabel("/u/someone@example.com"), "u/:id");
  assert.equal(sanitiseBreadcrumbLabel("/"), "root");

  const trail = createBreadcrumbTrail(3);
  trail.note("stage", "app", 0);
  trail.note("route", "/feed", 1);
  trail.note("route", "/feed", 2); // repeat: not news
  trail.note("action", "retry-screen", 3);
  trail.note("app", "background", 4); // evicts the oldest
  assert.equal(formatBreadcrumbs(trail.snapshot()), "route:feed > action:retry-screen > app:background");

  const { api, fireJsError } = guard(null);
  api.installJsErrorGuard();
  await api.beginGuardedRun();
  api.noteStage("app");
  api.noteRoute("/conversation/12345-secret");
  let incident = null;
  api.subscribeIncident((value) => { incident = value; });
  fireJsError(new Error("boom"), true);
  const report = api.formatIncident(incident);
  assert.match(report, /severity: fatal \(fatal-js\)/);
  assert.match(report, /trail: stage:boot > stage:app > route:conversation\/:id/);
  assert.doesNotMatch(report, /12345|secret/);
});

test("screen crash report carries the sanitised trail and drops anything else", () => {
  const report = formatScreenCrashReport({
    route: "conversation-uuid",
    error: new TypeError("Cannot read properties of undefined (reading 'x')"),
    breadcrumbs: ["stage:app", "route:conversation/:id", "action:screen-crash", "route:/u/alice", "free text secret"],
  });
  assert.match(report, /Trail: stage:app > route:conversation\/:id > action:screen-crash/);
  assert.doesNotMatch(report, /alice|secret|uuid/);
});

test("auto-retry budget: bounded with backoff, refilled after a stable spell", () => {
  const first = decideAutoRetry({ attempts: 0, stableSince: 0, now: 100 });
  assert.deepEqual(first, { retry: true, delayMs: 0, attempts: 1 });
  const second = decideAutoRetry({ attempts: first.attempts, stableSince: null, now: 200 });
  assert.deepEqual(second, { retry: true, delayMs: 400, attempts: 2 });
  const exhausted = decideAutoRetry({ attempts: second.attempts, stableSince: null, now: 700 });
  assert.equal(exhausted.retry, false);
  assert.equal(exhausted.attempts, AUTO_RETRY_LIMIT);

  /* A screen that then ran fine for a while starts over with a full budget,
     even though its launch-time attempts were spent. */
  const afterStable = decideAutoRetry({
    attempts: AUTO_RETRY_LIMIT,
    stableSince: 1_000,
    now: 1_000 + AUTO_RETRY_STABLE_MS,
  });
  assert.deepEqual(afterStable, { retry: true, delayMs: 0, attempts: 1 });

  /* …but a throw inside the stability window does not refill it. */
  const tooSoon = decideAutoRetry({
    attempts: AUTO_RETRY_LIMIT,
    stableSince: 1_000,
    now: 1_000 + AUTO_RETRY_STABLE_MS - 1,
  });
  assert.equal(tooSoon.retry, false);
});
