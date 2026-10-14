/*
 * The glass coverage matrix is generated from source. This test fails when the
 * committed doc is stale, so the matrix cannot drift from the code it describes.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

import { buildRows, render } from "../scripts/glass-coverage.mjs";

const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");

test("docs/GLASS-COVERAGE.md is current with the source", () => {
  const target = new URL("../docs/GLASS-COVERAGE.md", import.meta.url);
  assert.ok(existsSync(target), "run npm run glass:coverage");
  assert.equal(readFileSync(target, "utf8"), render(buildRows()), "stale: run npm run glass:coverage");
});

test("the matrix lists every route file under app/", () => {
  const doc = read("../docs/GLASS-COVERAGE.md");
  for (const row of buildRows()) assert.ok(doc.includes(`\`${row.route}\``), row.route);
});

test("the feed card's glass wrapper and its inner press target are both present", () => {
  const card = read("../components/home/AppHomePostCard.tsx");
  assert.match(card, /<FrostPanel variant="subtle"/);
  assert.match(card, /<Pressable\s+onPress=\{onOpen\}/);
});
