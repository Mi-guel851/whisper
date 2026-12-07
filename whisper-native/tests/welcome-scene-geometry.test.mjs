import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  WELCOME_ART,
  WELCOME_ORBIT,
  WELCOME_SCENE,
  WELCOME_SCENE_BUTTON,
  containArtwork,
  imageRegion,
} from "../lib/splashLayout.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const read = (relative) => fs.readFileSync(path.join(here, relative), "utf8");

/**
 * THE WELCOME IS TWO LAYERS ON ONE CANVAS.
 *
 * `welcome-base.webp` (1576×3264) paints the background, the ghost, the wordmark,
 * the copy, the Start pill and the corner waves. `welcome-orbit.webp` (1576²) is
 * transparent except for the nine portraits, and turns around the ghost.
 *
 * `welcome-dark.webp` (872×1804) is a SINGLE flattened composite of that same
 * scene. Pairing it with the orbit paints the scene twice — two ghosts, two Start
 * pills — and, because the orbit's 1576² box was being scaled by the 872-wide
 * plate's scale, blows the ring up to 1576/872 = 1.81× so it fills the screen.
 * That is the 2026-12-06 report, and these assertions are what stop it returning.
 */

test("both welcome layers are drawn on the same canvas, so one scale fits both", () => {
  assert.equal(WELCOME_SCENE.base.width, WELCOME_ART.width);
  assert.equal(WELCOME_SCENE.base.height, WELCOME_ART.height);
  assert.equal(WELCOME_ART.width, 1576);
  assert.equal(WELCOME_ART.height, 3264);
  assert.equal(WELCOME_ORBIT.width, WELCOME_ORBIT.height, "the orbit is square");
  assert.equal(
    WELCOME_ORBIT.width,
    WELCOME_ART.width,
    "the orbit is cut from the BASE canvas, not a second canvas with its own scale"
  );
  /* It sits inside the base's height, starting below the top edge. */
  assert.ok(WELCOME_ORBIT.y > 0);
  assert.ok(WELCOME_ORBIT.y + WELCOME_ORBIT.height <= WELCOME_ART.height);
});

test("the ring stays inside the screen at every aspect ratio and angle", () => {
  /* The ring's frame is the orbit's box mapped through the scene. On a phone it
     must be a fraction of the width — never the whole screen. A 1.81× mapping
     produced a frame wider than the window on every device. */
  for (const [w, h] of [[360, 746], [390, 844], [412, 915], [800, 1100], [320, 568]]) {
    const art = containArtwork(w, h, WELCOME_ART.width, WELCOME_ART.height);
    const orbit = imageRegion(art, WELCOME_ORBIT);
    assert.ok(orbit.width <= w + 0.001, `${w}×${h}: the ring is not wider than the screen`);
    assert.ok(orbit.width > w * 0.5, `${w}×${h}: the ring is not squashed`);
    /* Square, because the clip radius is half the width. */
    assert.ok(Math.abs(orbit.width - orbit.height) < 0.001, "the frame is square");
    /* And it is confined to the scene's own top region. */
    assert.ok(orbit.top >= -0.001);
    assert.ok(orbit.top + orbit.height <= h + 0.001);
  }
});

test("the screen composites the base pair, never the flattened plate", () => {
  const screen = read("../app/(auth)/onboarding.tsx");

  assert.match(
    screen,
    /require\("\.\.\/\.\.\/assets\/welcome-base\.webp"\)/,
    "the standing layer is the 1576×3264 base"
  );
  assert.match(screen, /require\("\.\.\/\.\.\/assets\/welcome-orbit\.webp"\)/);
  assert.ok(
    !/require\("\.\.\/\.\.\/assets\/welcome-dark\.webp"\)/.test(screen),
    "the flattened 872×1804 plate must not be paired with the orbit — it contains the whole scene"
  );

  /* The geometry is derived from the SCENE canvas, which is what gives both
     layers the same scale. */
  assert.match(
    screen,
    /containArtwork\(bounds\.width, bounds\.height, WELCOME_SCENE\.base\.width, WELCOME_SCENE\.base\.height\)/
  );
  assert.ok(
    !/containArtwork\([^)]*872/.test(screen),
    "no 872-wide mapping may drive the scene"
  );

  /* The Start target and the ring are mapped through that one canvas. */
  assert.match(screen, /imageRegion\(art, WELCOME_SCENE_BUTTON\)/);
  assert.match(screen, /imageRegion\(art, WELCOME_ORBIT\)/);

  /* The pill is measured in the scene canvas. */
  assert.ok(WELCOME_SCENE_BUTTON.x > 0 && WELCOME_SCENE_BUTTON.y > 1500);
});

test("the Start pill is covered in the scene canvas on phone and tablet", () => {
  /* The painted pill in welcome-base.webp spans x 246..1333, y 2671..2889. */
  const painted = { x: 246, y: 2671, width: 1333 - 246, height: 2889 - 2671 };
  for (const [w, h] of [[360, 746], [412, 915], [800, 1100]]) {
    const art = containArtwork(w, h, WELCOME_ART.width, WELCOME_ART.height);
    const hit = imageRegion(art, WELCOME_SCENE_BUTTON);
    const ink = imageRegion(art, painted);
    assert.ok(hit.left <= ink.left + 0.5, `${w}×${h}: hit target reaches the pill's left edge`);
    assert.ok(hit.left + hit.width >= ink.left + ink.width - 0.5, "…and its right edge");
    assert.ok(hit.top <= ink.top + 0.5, "…and its top edge");
    assert.ok(hit.top + hit.height >= ink.top + ink.height - 0.5, "…and its bottom edge");
  }
});
