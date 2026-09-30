import assert from "node:assert/strict";
import { test } from "node:test";
import { shareLayout } from "../lib/shareLayout.ts";

for (const width of [240, 280, 320, 360, 390, 430, 768]) {
  test(`share card's five targets fit a ${width}dp screen`, () => {
    const { iconSize, targetWidth, frameWidth } = shareLayout(width, 320);
    const contentWidth = width - 32 - 26;
    assert.ok(iconSize + 8 <= targetWidth, "icon and side gutters fit each target");
    assert.ok(5 * targetWidth <= contentWidth, "all targets fit inside the modal");
    assert.ok(frameWidth <= contentWidth - 4, "preview fits inside the modal");
    assert.ok(frameWidth <= Math.floor(320 * 1080 / 1920), "preview respects available height");
  });
}
