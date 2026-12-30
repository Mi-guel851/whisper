import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import vm from "node:vm";
import { test } from "node:test";

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

function guard(marker) {
  const data = new Map(marker ? [["whisper:run-marker:v1", JSON.stringify(marker)]] : []);
  /* Phase 2 split the pure policy into crashGuardCore; load it into the same
     VM first so the guard's classification/dedupe/breadcrumb calls resolve. */
  const core = stripTypeScriptTypes(read("lib/crashGuardCore.ts"))
    .replace(/\bexport\s+(?=(?:async\s+)?(?:function|const|let))/g, "");
  let source = stripTypeScriptTypes(read("lib/crashGuard.ts"));
  source = source.replace(/^import\s[\s\S]*?;\s*$/gm, "")
    .replace(/^export\s*\{[^}]*\}(?:\s*from\s*"[^"]*")?;\s*$/gm, "")
    .replace(/\bexport\s+(?=(?:async\s+)?(?:function|const|let))/g, "");
  const context = vm.createContext({
    console: { error() {} },
    AsyncStorage: { getItem: async key => data.get(key) ?? null, setItem: async (key, value) => { data.set(key, value); } },
    AppState: { addEventListener() {} }, setTimeout: () => 1, clearTimeout() {}, reportObserveError() {},
    useEffect() {}, useState: init => [typeof init === "function" ? init() : init, () => {}],
  });
  vm.runInContext(core + "\n" + source + "\nglobalThis.api = { beginGuardedRun, captureUnhandledRejection, subscribeIncident, latestIncident };", context);
  return { api: context.api, data };
}

test("unfinished app marker is retained as uncertain history, not a confirmed crash", async () => {
  const at = Date.parse("2026-10-31T07:51:27.771Z");
  const { api, data } = guard({ stage: "app", at, startedAt: at - 5100, settled: false });
  const previous = await api.beginGuardedRun();
  assert.equal(previous.kind, "hard");
  assert.equal(previous.severity, "nonfatal", "unconfirmed marker is silent history, never a card");
  assert.equal(api.latestIncident(), null, "and never becomes the blocking incident");
  assert.equal(previous.stage, "app");
  assert.match(previous.message, /5\.1s/);
  assert.match(previous.message, /does not confirm a crash/);
  assert.doesNotMatch(previous.message, /The app stopped/);
  assert.equal(JSON.parse(data.get("whisper:incident-log:v1")).length, 1);
});

test("fresh and clean launches have no previous incident", async () => {
  assert.equal(await guard(null).api.beginGuardedRun(), null);
  assert.equal(await guard({ stage: "app", at: 1, startedAt: 0, settled: true }).api.beginGuardedRun(), null);
});

async function announce(previous) {
  const layout = read("app/_layout.tsx");
  const start = layout.indexOf("    void bootReport.then((previous) => {");
  const end = layout.indexOf("\n  }, [showToast]);", start);
  assert.ok(start >= 0 && end > start);
  let toasts = 0, copies = 0;
  const context = vm.createContext({
    bootReport: Promise.resolve(previous), announced: { current: false },
    Clipboard: { setStringAsync: async () => { copies++; } },
    showToast: () => { toasts++; }, formatIncident: x => x.message,
    safeErrorMessage: x => x, developerModeEnabled: () => false,
  });
  vm.runInContext(layout.slice(start, end), context);
  await Promise.resolve();
  return { toasts, copies };
}

test("an uncertain previous launch never warns or overwrites the clipboard during splash", async () => {
  assert.deepEqual(await announce({ kind: "hard", message: "old marker" }), { toasts: 0, copies: 0 });
  assert.deepEqual(await announce(null), { toasts: 0, copies: 0 });
});

test("confirmed fatal errors still announce; rejections record silently", async () => {
  /* Phase 2: only a fatal incident announces. A non-fatal record (including
     every unhandled rejection) must not toast, copy, or publish a card. */
  assert.deepEqual(await announce({ kind: "js", severity: "fatal", message: "captured error" }), { toasts: 1, copies: 1 });
  assert.deepEqual(await announce({ kind: "js", severity: "nonfatal", message: "background failure" }), { toasts: 0, copies: 0 });
  const { api, data } = guard(null);
  let incident;
  api.subscribeIncident(value => { incident = value; });
  api.captureUnhandledRejection(new Error("real failure"));
  await new Promise(resolve => setTimeout(resolve, 0)); // async incident-log write
  assert.equal(incident, undefined, "a rejection never publishes a blocking incident");
  assert.equal(api.latestIncident(), null);
  const log = JSON.parse(data.get("whisper:incident-log:v1"));
  assert.equal(log[0].severity, "nonfatal");
  assert.match(log[0].message, /real failure/);
});
