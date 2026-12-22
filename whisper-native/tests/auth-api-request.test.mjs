import test from "node:test";
import assert from "node:assert/strict";
import { loadStripped } from "./helpers/load-stripped.mjs";
import { withAuthTimeout } from "../lib/authTimeout.ts";
const { authApiRequest } = loadStripped(new URL("../lib/authApiRequest.ts", import.meta.url), {
  "./authTimeout": { withAuthTimeout, AUTH_REQUEST_TIMEOUT_MS: 10000 },
}, ["authApiRequest"], { AbortController, fetch: (...args) => globalThis.fetch(...args) });

test("auth API mutations time out and abort even when the transport never settles", async () => {
  const original = globalThis.fetch;
  let signal, requests = 0;
  globalThis.fetch = (_url, options) => { requests++; signal = options.signal; return new Promise(() => {}); };
  try {
    await assert.rejects(authApiRequest("reset password", "https://api.test/reset", { method: "POST" }, 15), error => error.name === "AuthRequestTimeoutError");
    assert.equal(signal.aborted, true); assert.equal(requests, 1, "security mutations must not be automatically retried");
  } finally { globalThis.fetch = original; }
});

test("the timeout also covers a stalled response body, not just response headers", async () => {
  const original = globalThis.fetch;
  let signal;
  globalThis.fetch = async (_url, options) => {
    signal = options.signal;
    return { ok: true, status: 200, json: () => new Promise(() => {}) };
  };
  try {
    await assert.rejects(authApiRequest("save recovery phrase", "https://api.test/recovery", {}, 15), /timed out/);
    assert.equal(signal.aborted, true);
  } finally { globalThis.fetch = original; }
});

test("auth API success and rejection remain server-authoritative with safe error text", async () => {
  const original = globalThis.fetch;
  try {
    for (const [status, body, expected] of [[200, {}, null], [403, { error: "Invalid phrase" }, "Invalid phrase"], [500, { error: {} }, null]]) {
      globalThis.fetch = async () => new Response(JSON.stringify(body), { status });
      const result = await authApiRequest("auth mutation", "https://api.test/auth", {});
      assert.equal(result.ok, status === 200); assert.equal(result.error, expected);
    }
  } finally { globalThis.fetch = original; }
});
