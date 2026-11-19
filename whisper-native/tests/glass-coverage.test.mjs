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

test("the feed card's flat wrapper and its inner press target are both present", () => {
  /* 2026-11-19 — the home post card is an OPAQUE plate, not a frost: a live
     blur per card in a scrolling list was one of the costs behind "the
     dashboard feels heavy", and the user asked for the active-people / card
     surfaces to be "plain opaque like other cards". The wrapper is the shared
     PlainPanel (theme plate + hairline, no BlurView, no target); the press
     target inside it is unchanged. */
  const card = read("../components/home/AppHomePostCard.tsx");
  assert.match(card, /<PlainPanel variant="subtle"/);
  assert.match(card, /<Pressable\s+onPress=\{onOpen\}/);
  assert.doesNotMatch(card, /FrostPanel|BlurView|blurReductionFactor/);
});
