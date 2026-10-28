/**
 * THE FCM CONFIG FAILURE MODES MUST BE LABELED, SAFE, AND PINNED.
 *
 * Production 2026-10-28: notify-on-notification answered 500 with
 * `SyntaxError: Expected property name or '}' in JSON at position 1` — the
 * V8 message for JSON.parse("{"), i.e. the FCM_SERVICE_ACCOUNT_JSON secret
 * held the first line of a multi-line .env file. The log named a position but
 * not the setting, so a deployment-config fault read like a code bug for a
 * whole night. _shared/fcm.ts now classifies every config failure under a
 * stable FCM_CONFIG_* label and the handler returns those labels with honest
 * status codes. This suite exercises the REAL module (Node strip-types plus
 * the globalThis.Deno env stub the module was designed around) and pins the
 * handler's response contract statically:
 *
 *   1. missing / malformed / incomplete config each get their own label, and
 *      a thrown message NEVER contains the stored value (a private key);
 *   2. a valid config reports no issue;
 *   3. the handler answers 400 (not 500) for unparseable request JSON, keeps
 *      the service-role gate BEFORE any body parsing, answers 502 when every
 *      device rejected, and flattens unexpected errors to "internal error";
 *   4. the runbook carries the one-line-secret remedy for the exact failure
 *      that happened.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");

/** The stub the module's envValue() was built to honour. */
function stubSecret(value) {
  globalThis.Deno = { env: { get: (key) => (key === "FCM_SERVICE_ACCOUNT_JSON" ? value : undefined) } };
}

const fcm = await import("../supabase/functions/_shared/fcm.ts");

test("missing firebase config is labeled, not a bare TypeError", async () => {
  stubSecret(undefined);
  assert.equal(fcm.fcmConfigIssue(), "FCM_CONFIG_MISSING");
  await assert.rejects(() => fcm.fcmAccessToken(), /FCM_CONFIG_MISSING: FCM_SERVICE_ACCOUNT_JSON is not configured/);
});

test("the production failure — a secret truncated to '{' — is labeled and leak-free", async () => {
  stubSecret("{");
  assert.equal(fcm.fcmConfigIssue(), "FCM_CONFIG_MALFORMED_JSON");
  const err = await fcm.fcmAccessToken().then(() => null, (e) => e);
  assert.match(err.message, /FCM_CONFIG_MALFORMED_JSON/);
  assert.match(err.message, /stored length 1/, "the length diagnoses the truncation without quoting the value");
  assert.match(err.message, /ONE line/, "the remedy travels with the error");
});

test("a malformed secret never echoes the stored value", async () => {
  const leak = "SUPERSECRET-PRIVATE-KEY-MATERIAL";
  stubSecret(`{"private_key":"${leak}"`); // unterminated on purpose
  assert.equal(fcm.fcmConfigIssue(), "FCM_CONFIG_MALFORMED_JSON");
  const err = await fcm.fcmAccessToken().then(() => null, (e) => e);
  assert.ok(!err.message.includes(leak), "the thrown message must not contain the secret");
});

test("the android client config is rejected by name, not by syntax", async () => {
  stubSecret(JSON.stringify({ project_info: { project_id: "whisper" }, client: [] }));
  assert.equal(fcm.fcmConfigIssue(), "FCM_CONFIG_INCOMPLETE");
  const err = await fcm.fcmAccessToken().then(() => null, (e) => e);
  assert.match(err.message, /FCM_CONFIG_INCOMPLETE/);
  assert.match(err.message, /google-services\.json/, "names the file people actually paste by mistake");
});

test("a well-formed admin-sdk key reports no issue", () => {
  stubSecret(JSON.stringify({
    type: "service_account",
    client_email: "firebase-adminsdk@whisper.iam.gserviceaccount.com",
    private_key: "-----BEGIN PRIVATE KEY-----\nZZZ\n-----END PRIVATE KEY-----\n",
  }));
  assert.equal(fcm.fcmConfigIssue(), null);
});

test("the handler's response contract: 400 bad request json, gate first, 502 all-rejected", () => {
  const handler = read("../supabase/functions/notify-on-notification/index.ts");
  assert.match(handler, /category: "REQUEST_JSON_INVALID"/);
  assert.match(handler, /status: 400/, "unparseable request json is a client error");
  assert.ok(
    handler.indexOf("isServiceRoleRequest(req)") < handler.indexOf("req.json()"),
    "the service-role gate stays before any body parsing"
  );
  assert.match(handler, /category: "FCM_DELIVERY_REJECTED"/);
  assert.match(handler, /status: allRejected \? 502 : 200/, "an all-rejected dispatch must not wear a 2xx");
  assert.match(handler, /category = "FCM_OAUTH_FAILED"/);
  assert.match(handler, /category = "SUPABASE_QUERY_FAILED"/);
  assert.match(handler, /\? "internal error"/, "unexpected errors are flattened in the response");
});

test("the shared sender keeps its labels and never logs the raw secret", () => {
  const source = read("../supabase/functions/_shared/fcm.ts");
  assert.match(source, /export function fcmConfigIssue\(\)/);
  for (const label of ["FCM_CONFIG_MISSING", "FCM_CONFIG_MALFORMED_JSON", "FCM_CONFIG_INCOMPLETE"]) {
    assert.ok(source.includes(label), `label ${label} must exist`);
  }
  assert.ok(!/console\.(log|error|warn)\([^)]*\braw\b/.test(source), "no log call may take the raw secret");
});

test("the runbook carries the remedy for the failure that happened", () => {
  const runbook = read("../docs/push-delivery-runbook.md");
  assert.match(runbook, /FCM_CONFIG_MALFORMED_JSON/);
  assert.match(runbook, /ConvertTo-Json -Compress/, "the one-line collapse command is documented");
});
