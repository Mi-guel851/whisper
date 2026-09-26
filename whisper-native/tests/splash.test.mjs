import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  WELCOME_ART, WELCOME_BUTTON, WELCOME_ORBIT, SPLASH_ART, SPLASH_DASH,
  SPLASH_MAX_PROGRESS_MS, containArtwork, imageRegion,
  isSplashDestination, isWelcomeRoute, splashProgressLimit,
} from "../lib/splashLayout.ts";

function pngSize(name) {
  const bytes = readFileSync(new URL(`../assets/${name}`, import.meta.url));
  assert.equal(bytes.toString("ascii", 1, 4), "PNG");
  return [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
}

test("derived layers use the uploaded JPG dimensions, with unchanged captions", () => {
  assert.deepEqual(pngSize("boot-art.png"), [SPLASH_ART.width, SPLASH_ART.height]);
  assert.deepEqual(pngSize("welcome-base.png"), [WELCOME_ART.width, WELCOME_ART.height]);
  assert.deepEqual(pngSize("welcome-orbit.png"), [WELCOME_ORBIT.width, WELCOME_ORBIT.height]);
  assert.ok(readFileSync(new URL("../img_20260925_232634.jpg", import.meta.url)).length > 200_000);
  assert.ok(readFileSync(new URL("../img_20260926_003758.jpg", import.meta.url)).length > 1_000_000);
});

test("both pictures and their live controls fit phones, iPads and tablet split view without cropping", () => {
  for (const [width, height, safeBottom] of [
    [320, 568, 20], [360, 640, 24], [390, 844, 34], [430, 932, 34],
    [768, 1024, 20], [1024, 768, 20], [1366, 1024, 0], [320, 1024, 0],
  ]) {
    for (const source of [SPLASH_ART, WELCOME_ART]) {
      const art = containArtwork(width, height, source.width, source.height);
      assert.ok(art.x >= -0.001 && art.y >= -0.001, `${width}x${height}: top-left fits`);
      assert.ok(art.x + art.width <= width + 0.001, `${width}x${height}: right fits`);
      assert.ok(art.y + art.height <= height + 0.001, `${width}x${height}: bottom fits`);
      assert.ok(Math.abs(art.width / art.height - source.width / source.height) < 1e-8, "no stretching");
    }
    const splash = containArtwork(width, height, SPLASH_ART.width, SPLASH_ART.height);
    const dash = imageRegion(splash, SPLASH_DASH);
    assert.ok(dash.left >= splash.x && dash.left + dash.width <= splash.x + splash.width);
    assert.ok(dash.top >= splash.y && dash.top + dash.height <= splash.y + splash.height);
    const welcome = containArtwork(width, height, WELCOME_ART.width, WELCOME_ART.height);
    const button = imageRegion(welcome, WELCOME_BUTTON);
    assert.ok(button.left >= welcome.x && button.left + button.width <= welcome.x + welcome.width);
    assert.ok(button.top >= welcome.y && button.top + button.height <= welcome.y + welcome.height);
    assert.ok(button.height + 12 >= 44, `${width}x${height}: Start has a 44-point touch target`);
    assert.ok(button.top + button.height < height - safeBottom, `${width}x${height}: Start clears home indicator`);
    const orbit = imageRegion(welcome, WELCOME_ORBIT);
    assert.ok(orbit.top + orbit.height < button.top, `${width}x${height}: rotating faces don't cover Start`);
  }
});

test("the dash completes only for a painted screen, and signed-out opens welcome", () => {
  assert.equal(SPLASH_MAX_PROGRESS_MS, 5000);
  assert.equal(splashProgressLimit(false, false, false), 0.48);
  assert.equal(splashProgressLimit(true, false, false), 0.74);
  assert.equal(splashProgressLimit(true, true, false), 0.94);
  assert.equal(splashProgressLimit(true, true, true), 1);
  assert.equal(isSplashDestination([], false), false);
  assert.equal(isSplashDestination(["index"], true), false);
  assert.equal(isSplashDestination(["(auth)", "login"], true), false);
  assert.equal(isSplashDestination(["admin"], false), false);
  assert.equal(isSplashDestination(["(auth)", "onboarding"], false), true);
  assert.equal(isWelcomeRoute(["(auth)", "onboarding"]), true);
  assert.equal(isSplashDestination(["(tabs)", "feed"], true), true);
  assert.equal(isSplashDestination(["conversation"], true), true);
  const index = readFileSync(new URL("../app/index.tsx", import.meta.url), "utf8");
  const root = readFileSync(new URL("../app/_layout.tsx", import.meta.url), "utf8");
  const welcome = readFileSync(new URL("../app/(auth)/onboarding.tsx", import.meta.url), "utf8");
  assert.match(index, /Redirect href="\/\(auth\)\/onboarding"/);
  assert.match(root, /isWelcomeRoute\(segments\) && !welcomeArtLoaded/);
  assert.match(root, /<FullWindowOverlay>/);
  assert.match(root, /const bootOverlayStyles = StyleSheet\.create/);
  assert.match(welcome, /router\.replace\("\/\(auth\)\/signup"\)/);
  assert.match(welcome, /!visible/);
  assert.match(welcome, /accessibilityRole="button"/);
  assert.match(welcome, /void markOnboarded\(\)/);
});
