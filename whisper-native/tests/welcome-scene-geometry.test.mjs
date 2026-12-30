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

test("the start screen rebuilds the artwork as a real page in both dark themes", () => {
  const screen = read("../app/(auth)/onboarding.tsx");
  assert.doesNotMatch(screen, /welcome-(base|orbit|dark)\.webp/, "no flat artwork scene");
  assert.match(screen, /WELCOME_FACES/, "real portrait tiles");
  assert.match(screen, /WELCOME_FACES_MONO/, "mono portrait tiles");
  const faces = read("../lib/welcomeFaces.ts");
  assert.equal((faces.match(/data:image\/webp;base64,/g) || []).length, 18, "9 colour + 9 mono embedded faces");
  assert.match(screen, /brand-mark\.png/, "real ghost logo centre");
  assert.match(screen, /Welcome to Whisper/);
  assert.match(screen, /WELCOME_TAGLINE_COPY/);
  assert.match(screen, /WELCOME_ORBIT_TURN_MS/, "64s orbit turn");
  assert.match(screen, /useReducedMotion/, "reduced motion respected");
  assert.match(screen, /<StatusBar style="light" \/>/, "light ink on the dark ground");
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
