import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";
import ts from "typescript";

// Exercise the actual TypeScript module without starting Next.js or connecting
// to a live Vercel project. Supply ONLY the process.env and imports it uses.
function load(path, dependencies = {}, env = {}) {
  const file = new URL(path, import.meta.url);
  const code = ts.transpileModule(readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports = {};
  const call = vm.runInNewContext(`(function(exports,require,process,Intl){ ${code}\n })`);
  call(exports, (name) => {
    if (!(name in dependencies)) throw new Error(`Unexpected dependency: ${name}`);
    return dependencies[name];
  }, { env }, Intl);
  return exports;
}
const sender = load("../lib/senderContext.ts");
const request = new Headers({
  "x-vercel-ip-country": "NG",
  "x-vercel-ip-country-region": "RI",
  "user-agent": "Mozilla/5.0 (Linux; Android 13; Pixel 6) AppleWebKit/537.36 Chrome/112.0 Mobile Safari/537.36",
});
function observe(headers, platform, env) {
  return load("../lib/whisperObservation.ts", { "@/lib/senderContext": sender }, env)
    .observeWhisper(headers, platform);
}

test("untrusted headers never become an IP location estimate", () => {
  const none = observe(request, null, {});
  assert.equal(none.country, null);
  assert.equal(none.region, null);
  assert.equal(none.location_source, "unavailable");
  assert.equal(none.device, "Android phone");
  assert.equal(none.browser, "Chrome");
  assert.equal(none.device_source, "request-user-agent");
  assert.equal(observe(request, null, { VERCEL: "1" }).country, null);
  assert.equal(observe(request, null, { WHISPER_TRUST_VERCEL_GEO: "1" }).country, null);
});

test("provider headers become only coarse, explicitly configured estimates", () => {
  const estimate = observe(request, null, { VERCEL: "1", WHISPER_TRUST_VERCEL_GEO: "1" });
  assert.equal(estimate.country, "Nigeria");
  assert.equal(estimate.region, "NG-RI");
  assert.equal(estimate.location_source, "vercel-edge");
  assert.deepEqual(Object.keys(estimate).sort(), [
    "browser", "country", "device", "device_source", "location_source", "region",
  ]);
  const invalid = new Headers({ "x-vercel-ip-country": "XX", "x-vercel-ip-country-region": "RI" });
  assert.equal(observe(invalid, null, { VERCEL: "1", WHISPER_TRUST_VERCEL_GEO: "1" }).country, null);
});

test("client platform is expressly reported, not device attestation", () => {
  const result = observe(request, "ios", {});
  assert.equal(result.device, "iOS device");
  assert.equal(result.browser, "App (reported)");
  assert.equal(result.device_source, "client-reported");
  assert.equal(result.country, null);
  assert.equal(observe(new Headers(), null, {}).device_source, "unavailable");
});
