import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  isMissingVoipRpc,
  normalizeVoipEnvironment,
  normalizeVoipToken,
} from "../lib/calls/voipPushTokenCore.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

test("voip token normalisation matches the migration CHECK shape", () => {
  const token = "ab".repeat(32);
  assert.equal(normalizeVoipToken(token), token);
  assert.equal(normalizeVoipToken(`  ${token.toUpperCase()} `), token);
  assert.equal(normalizeVoipToken("ab".repeat(16)), token.slice(0, 32));
  for (const bad of ["", "xyz", "ab".repeat(15), "gh".repeat(32), null, undefined, 42, {}]) {
    assert.equal(normalizeVoipToken(bad), null, String(bad));
  }
  assert.equal(normalizeVoipToken("a".repeat(256)), null);
});

test("environment degrades to production exactly like the RPC", () => {
  assert.equal(normalizeVoipEnvironment("sandbox"), "sandbox");
  for (const other of ["production", "Sandbox", "", null, undefined]) {
    assert.equal(normalizeVoipEnvironment(other), "production");
  }
});

test("missing-RPC detection is the two migration-not-applied codes only", () => {
  assert.equal(isMissingVoipRpc({ code: "PGRST202" }), true);
  assert.equal(isMissingVoipRpc({ code: "42883" }), true);
  for (const other of [{ code: "42501" }, { code: "23514" }, {}, null, undefined]) {
    assert.equal(isMissingVoipRpc(other), false);
  }
});

test("upload path is guarded: iOS-only bridge, session re-check, no token logging", () => {
  const source = read("../lib/calls/voipPushToken.ts");
  assert.match(source, /Platform\?\.OS !== "ios"/);
  assert.match(source, /WhisperVoipToken/);
  assert.match(source, /data\.session\?\.\user\?\.\id !== userId/);
  assert.match(source, /rpcMissing = true/);
  assert.doesNotMatch(source, /console\.(warn|log|error)\([^)]*found\.token/);
  assert.doesNotMatch(source, /console\.(warn|log|error)\([^)]*error\.message/);
});

test("migration keeps tokens own-only with definer registration", () => {
  const sql = read("../../supabase/migrations/202612310003_voip_push_tokens.sql");
  assert.match(sql, /create table if not exists public\.voip_push_tokens/);
  assert.match(sql, /enable row level security/);
  assert.match(sql, /for select to authenticated using \(auth\.uid\(\) = user_id\)/);
  assert.match(sql, /security definer/);
  assert.match(sql, /on conflict \(token\) do update/);
  assert.doesNotMatch(sql, /for insert to authenticated/);
  assert.doesNotMatch(sql, /for update to authenticated/);
  assert.match(sql, /revoke all on function public\.register_voip_push_token\(text, text, text\) from public, anon/);
});
