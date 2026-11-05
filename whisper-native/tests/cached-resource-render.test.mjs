import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";

const require = createRequire(import.meta.url);
const React = require("react");
const Renderer = require("react-test-renderer");
const loadTsx = require("./helpers/load-tsx.cjs");
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const tick = () => new Promise((resolve) => setImmediate(resolve));
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};

function harness() {
  // The schema marker is read from the source so a cache-version bump (which
  // deliberately wipes old snapshots) does not silently break this harness.
  const cacheSource = readFileSync(fileURLToPath(new URL("../lib/offlineCache.ts", import.meta.url)), "utf8");
  const schemaVersion = cacheSource.match(/const VERSION = (\d+);/)?.[1];
  assert.ok(schemaVersion, "offlineCache declares a cache schema VERSION");
  const kv = new Map([["whisper-cache-schema", schemaVersion]]);
  const network = { online: true };
  const module = loadTsx(fileURLToPath(new URL("../lib/offlineCache.ts", import.meta.url)), {
    "./storage": {
      kvGet: (key) => kv.get(key), kvGetAsync: async (key) => kv.get(key),
      kvSet: (key, value) => kv.set(key, value), kvSetAsync: async (key, value) => kv.set(key, value),
      kvDelete: (key) => kv.delete(key), kvDeleteAsync: async (key) => kv.delete(key),
      kvKeys: (prefix = "") => [...kv.keys()].filter((key) => key.startsWith(prefix)),
      kvKeysAsync: async (prefix = "") => [...kv.keys()].filter((key) => key.startsWith(prefix)),
    },
    "./cacheIds": { guardJsonSafety: () => (_key, value) => value },
    "./net": { isOnline: () => network.online, isTransportError: () => true, reportReachable: () => {}, reportUnreachable: () => {} },
    "./errors": { reportError: (_context, error) => error },
    "./uiWork": { scheduleUiWork: (work) => { work(); return { cancel() {} }; } },
  });
  let latest;
  const renders = [];
  function Probe({ resourceKey, load }) {
    latest = module.useCachedResource({ key: resourceKey, load, enabled: Boolean(resourceKey) });
    renders.push({ key: resourceKey, data: latest.data, loading: latest.loading, stale: latest.stale });
    return React.createElement("Probe", { value: latest.data });
  }
  return { ...module, network, Probe, renders, latest: () => latest };
}

async function create(h, props) {
  let view;
  await Renderer.act(async () => { view = Renderer.create(React.createElement(h.Probe, props)); await tick(); });
  return view;
}

const oldError = console.error;
console.error = (...args) => { if (!String(args[0]).includes("react-test-renderer is deprecated")) oldError(...args); };

test("account switches synchronously mask old rows and discard stale loads and cache writes", async () => {
  const h = harness(), a = deferred(), b = deferred();
  await h.writeCache("a", ["cached A"]);
  let view;
  try {
    view = await create(h, { resourceKey: "a", load: () => a.promise });
    assert.deepEqual(h.latest().data, ["cached A"]);
    await Renderer.act(async () => { view.update(React.createElement(h.Probe, { resourceKey: "b", load: () => b.promise })); await tick(); });
    assert.equal(h.renders.find((entry) => entry.key === "b").data, null, "no frame from the previous account");
    await Renderer.act(async () => { a.resolve(["late A"]); await tick(); });
    assert.equal(h.latest().data, null);
    assert.deepEqual(h.peekCache("a").data, ["cached A"], "a superseded request cannot poison its cache");
    await Renderer.act(async () => { b.resolve(["fresh B"]); await tick(); });
    assert.deepEqual(h.latest().data, ["fresh B"]);
  } finally { if (view) await Renderer.act(async () => view.unmount()); }
});

test("newer refreshes and optimistic changes win over delayed replies, including failed refresh cache fallback", async () => {
  const h = harness(), first = deferred(), older = deferred(), newer = deferred(), optimistic = deferred(), failure = deferred();
  const queue = [first, older, newer, optimistic, failure];
  await h.writeCache("one", ["disk"]);
  let view;
  try {
    view = await create(h, { resourceKey: "one", load: () => queue.shift().promise });
    assert.deepEqual(h.latest().data, ["disk"]);
    await Renderer.act(async () => { first.resolve(["server"]); await tick(); });
    await Renderer.act(async () => { h.latest().refresh(); await tick(); h.latest().refresh(); await tick(); });
    await Renderer.act(async () => { newer.resolve(["newest"]); await tick(); });
    await Renderer.act(async () => { older.resolve(["obsolete"]); await tick(); });
    assert.deepEqual(h.latest().data, ["newest"]);
    assert.deepEqual(h.peekCache("one").data, ["newest"]);
    await Renderer.act(async () => { h.latest().refresh(); await tick(); h.latest().setLocal(["optimistic"]); });
    await Renderer.act(async () => { optimistic.resolve(["old response"]); await tick(); });
    assert.deepEqual(h.latest().data, ["optimistic"]);
    assert.deepEqual(h.peekCache("one").data, ["optimistic"]);
    await Renderer.act(async () => { h.latest().refresh(); await tick(); failure.reject(new Error("offline")); await tick(); });
    assert.deepEqual(h.latest().data, ["optimistic"]);
    assert.equal(h.latest().refreshing, false);
    assert.ok(h.latest().error);
  } finally { if (view) await Renderer.act(async () => view.unmount()); }
});

test("offline cache hydrates without a needless network request and refresh works on reconnect", async () => {
  const h = harness(); h.network.online = false;
  await h.writeCache("offline", ["saved"]);
  let calls = 0, view;
  try {
    view = await create(h, { resourceKey: "offline", load: async () => { calls++; return ["online"]; } });
    assert.deepEqual(h.latest().data, ["saved"]);
    assert.equal(h.latest().stale, true);
    assert.equal(calls, 0);
    h.network.online = true;
    await Renderer.act(async () => { h.latest().refresh(); await tick(); });
    assert.deepEqual(h.latest().data, ["online"]);
    assert.equal(calls, 1);
  } finally { if (view) await Renderer.act(async () => view.unmount()); }
});
