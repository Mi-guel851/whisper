import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import vm from "node:vm";
import { test } from "node:test";

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

function guard(marker) {
  const data = new Map(marker ? [["whisper:run-marker:v1", JSON.stringify(marker)]] : []);
  let source = stripTypeScriptTypes(read("lib/crashGuard.ts"));
  source = source.replace(/^import\s[\s\S]*?;\s*$/gm, "")
    .replace(/\bexport\s+(?=(?:async\s+)?(?:function|const|let))/g, "");
  const context = vm.createContext({
    console: { error() {} },
    AsyncStorage: { getItem: async key => data.get(key) ?? null, setItem: async (key, value) => { data.set(key, value); } },
    AppState: { addEventListener() {} }, setTimeout: () => 1, clearTimeout() {}, reportObserveError() {},
  });
  vm.runInContext(source + "\nglobalThis.api = { beginGuardedRun, captureUnhandledRejection, subscribeIncident };", context);
  return { api: context.api, data };
}

test("unfinished app marker is retained as uncertain history, not a confirmed crash", async () => {
  const at = Date.parse("2026-10-31T07:51:27.771Z");
  const { api, data } = guard({ stage: "app", at, startedAt: at - 5100, settled: false });
  const previous = await api.beginGuardedRun();
  assert.equal(previous.kind, "hard");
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

test("confirmed errors still announce and runtime rejection reporting remains active", async () => {
  assert.deepEqual(await announce({ kind: "js", message: "captured error" }), { toasts: 1, copies: 1 });
  const { api } = guard(null);
  let incident;
  api.subscribeIncident(value => { incident = value; });
  api.captureUnhandledRejection(new Error("real failure"));
  assert.equal(incident.kind, "js");
  assert.match(incident.message, /real failure/);
});
