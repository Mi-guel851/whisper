import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

const path = (r) => fileURLToPath(new URL(r, import.meta.url));
const doc = readFileSync(path("../docs/NATIVE-FABRIC-SURFACE.md"), "utf8");

test("Phase D: native Fabric surface deferred with explicit rationale", () => {
  assert.match(doc, /deferred by design/i);
  assert.match(doc, /text-only feed cell/i);
  assert.match(doc, /Trigger criteria/);
  assert.match(doc, /janky frames > 5%/);
  assert.match(doc, /Fallback, rollout, rollback/);
  assert.match(doc, /store-build gated/);
});

test("Phase D: no unverifiable native component code shipped", () => {
  assert.equal(existsSync(path("../modules/whisper-feed-cell")), false);
});
