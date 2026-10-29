import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { renderableFeedRows } from "../lib/feedRows.ts";
const require = createRequire(import.meta.url);
const loadTsx = require("./helpers/load-tsx.cjs");
const path = (relative) => fileURLToPath(new URL(relative, import.meta.url));

test("plain Supabase transport errors do not masquerade as schema errors", () => {
  const net = loadTsx(path("../lib/net.ts"), {
    "react-native": { AppState: { addEventListener: () => ({ remove() {} }) } },
  });
  for (const error of [
    { message: "TypeError: Network request failed", details: "fetch failed" },
    { message: "Failed to fetch" }, { message: "Network request timed out" },
    new TypeError("network failure"),
  ]) assert.equal(net.isTransportError(error), true);
  for (const error of [{ code: "42703", message: "column does not exist" }, { message: "permission denied" }, null]) {
    assert.equal(net.isTransportError(error), false);
  }
});

test("native haptic promise rejections and synchronous errors are harmless on every press", async () => {
  let synchronous = false, calls = 0;
  const fail = () => { calls++; if (synchronous) throw new Error("native unavailable"); return Promise.reject(new Error("native unavailable")); };
  const haptics = loadTsx(path("../lib/haptics.ts"), {
    "expo-haptics": { notificationAsync: fail, impactAsync: fail, performAndroidHapticsAsync: fail,
      NotificationFeedbackType: { Success: 1, Warning: 2 }, ImpactFeedbackStyle: { Medium: 1, Light: 2 }, AndroidHaptics: { Clock_Tick: 1 } },
    "@react-native-async-storage/async-storage": { __esModule: true, default: { getItem: async () => null, setItem: async () => {} } },
    "react-native": { Platform: { OS: "android" } },
  });
  for (const intent of ["tap", "select", "success", "warning"]) haptics.vibrate(intent);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls, 4);
  synchronous = true;
  assert.doesNotThrow(() => haptics.vibrate("tap"));
});

test("malformed feed rows are filtered without changing valid rows or inventing identities", () => {
  const valid = { id: "one", author_id: "a", body: "hello", created_at: "2026-01-01", extra: 42 };
  assert.deepEqual(renderableFeedRows([valid, null, {}, { ...valid, body: null }, { ...valid, id: "" }]), [valid]);
  assert.equal(renderableFeedRows([valid])[0], valid);
  assert.deepEqual(renderableFeedRows({ data: [valid] }), []);
});
