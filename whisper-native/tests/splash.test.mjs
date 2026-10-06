import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  WELCOME_ART, WELCOME_BUTTON, WELCOME_ORBIT, SPLASH_ART, SPLASH_DASH,
  SPLASH_MAX_PROGRESS_MS, containArtwork, imageRegion,
  isSplashDestination, isWelcomeRoute, splashProgressLimit,
} from "../lib/splashLayout.ts";

/**
 * Pixel dimensions straight out of the file header. The welcome layers are WebP
 * (a lossy re-encode of the derived PNGs: same pixels to the eye, ~4.6 MB
 * smaller in the APK — see BUILD-ANDROID.md). The full-screen launch layer is
 * currently PNG and the square native wordmark is also PNG, so this reader
 * understands both containers: WebP keeps its size in the VP8X/VP8L/VP8 chunk,
 * PNG in the IHDR.
 */
function imageSize(name) {
  const bytes = readFileSync(new URL(`../assets/${name}`, import.meta.url));
  if (bytes.toString("ascii", 1, 4) === "PNG") {
    return [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
  }
  assert.equal(bytes.toString("ascii", 0, 4), "RIFF");
  assert.equal(bytes.toString("ascii", 8, 12), "WEBP");
  const chunk = bytes.toString("ascii", 12, 16);
  if (chunk === "VP8X") {
    const width = 1 + (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16));
    const height = 1 + (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16));
    return [width, height];
  }
  if (chunk === "VP8L") {
    const bits = bytes.readUInt32LE(21);
    return [(bits & 0x3fff) + 1, ((bits >> 14) & 0x3fff) + 1];
  }
  assert.equal(chunk, "VP8 ");
  return [bytes.readUInt16LE(26) & 0x3fff, bytes.readUInt16LE(28) & 0x3fff];
}

test("derived layers use the uploaded JPG dimensions, with unchanged captions", () => {
  assert.deepEqual(imageSize("boot-art.png"), [SPLASH_ART.width, SPLASH_ART.height]);
  assert.deepEqual(imageSize("welcome-base.webp"), [WELCOME_ART.width, WELCOME_ART.height]);
  assert.deepEqual(imageSize("welcome-orbit.webp"), [WELCOME_ORBIT.width, WELCOME_ORBIT.height]);
  assert.ok(readFileSync(new URL("../img_20260925_232634.jpg", import.meta.url)).length > 200_000);
  assert.ok(readFileSync(new URL("../img_20260926_003758.jpg", import.meta.url)).length > 1_000_000);
  // The error-path copies exist but must stay small: together they are allowed
  // less than a fifth of the originals, because they only ever appear when the
  // processed layer above them fails to decode.
  assert.ok(readFileSync(new URL("../assets/boot-fallback.jpg", import.meta.url)).length < 60_000);
  assert.ok(readFileSync(new URL("../assets/welcome-fallback.jpg", import.meta.url)).length < 200_000);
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
  /* The launch floor: the bar finishes with the user's requested five-second
     choreography. The first real route gates the reveal, and the 9s MAX still
     bounds a stuck launch. */
  assert.equal(SPLASH_MAX_PROGRESS_MS, 5000);
  assert.equal(splashProgressLimit(false, false, false), 0.48);
  assert.equal(splashProgressLimit(true, false, false), 0.74);
  assert.equal(splashProgressLimit(true, true, false), 0.94);
  assert.equal(splashProgressLimit(true, true, true), 1);
  assert.equal(isSplashDestination([], false), false);
  assert.equal(isSplashDestination(["index"], true), false);
  assert.equal(isSplashDestination(["app"], true), false);
  assert.equal(isSplashDestination(["(auth)", "login"], true), false);
  assert.equal(isSplashDestination(["admin"], false), false);
  assert.equal(isSplashDestination(["(auth)", "onboarding"], false), true);
  assert.equal(isWelcomeRoute(["(auth)", "onboarding"]), true);
  assert.equal(isSplashDestination(["(tabs)", "feed"], true), true);
  assert.equal(isSplashDestination(["conversation"], true), true);
  const index = readFileSync(new URL("../app/index.tsx", import.meta.url), "utf8");
  const root = readFileSync(new URL("../app/_layout.tsx", import.meta.url), "utf8");
  const welcome = readFileSync(new URL("../app/(auth)/onboarding.tsx", import.meta.url), "utf8");
  const startup = readFileSync(new URL("../lib/startup.ts", import.meta.url), "utf8");
  const boot = readFileSync(new URL("../components/BootSplash.tsx", import.meta.url), "utf8");

  assert.match(index, /Redirect href="\/\(auth\)\/onboarding"/);
  assert.match(index, /Redirect href="\/app"/);
  assert.match(index, /Redirect href="\/complete-profile"/);
  assert.match(index, /remainingLaunchFloor = Math\.max\(0, MIN_SPLASH_MS - \(Date\.now\(\) - launchStartedAt\(\)\)\)/);

  /* THE LAUNCH SURFACE BELONGS TO THE ROOT ALONE.
     A second splash rendered by the index route is what made a signed-out cold
     start play the animation twice; the index must therefore never mention it. */
  assert.doesNotMatch(index, /BootSplash/);

  /* ...and the root must render exactly one, gated by module state rather than
     by a route, so no navigation, login, modal return or provider remount can
     replay it (the old structure gated it on `isWelcomeRoute(segments)`). */
  assert.match(root, /const splashPhase = useSplashPhase\(\)/);
  assert.match(root, /splashPhase !== "done" && \(\s*<LaunchOverlay/);
  /* ...and that overlay is an absolute, elevated layer over the navigator —
     not a flex sibling competing with it for the screen, which is what made the
     launch art occupy part of the panel instead of all of it. */
  assert.match(root, /const bootOverlayStyles = StyleSheet\.create/);
  assert.match(root, /zIndex: 1000/);
  assert.match(root, /elevation: 1000/);
  assert.match(root, /<BootSplash onComplete=\{onComplete\} readyToReveal=\{readyToReveal\} progressLimit=\{progressLimit\} \/>/);
  assert.match(root, /const destinationReady = shellReady && isSplashDestination\(segments, Boolean\(userId\)\)/);
  assert.match(root, /const progressLimit = splashProgressLimit\(sessionReady, themeReady, destinationReady\)/);
  assert.match(root, /markLaunch\(\)/);
  assert.match(startup, /MIN_SPLASH_MS = 5_000/);
  assert.match(startup, /MAX_SPLASH_MS = 9_000/);
  assert.match(startup, /export function splashCanFinish/);
  assert.match(boot, /readyToReveal = true/);
  assert.match(boot, /splashCanFinish\(!readyToReveal\)/);
  assert.match(boot, /MAX_SPLASH_MS/);
  assert.match(boot, /Math\.min\(progress\.value, progressLimitValue\.value\)/);

  /* Full-device-size art: the cover fit is what removes letterboxing bars on
     tall phones and iPads alike. */
  assert.match(boot, /resizeMode="cover"/);
  assert.match(boot, /StyleSheet\.absoluteFill/);
  assert.match(boot, /onLoad=\{announce\}/);
  assert.match(boot, /hideNativeSplash\(\)/);
  assert.doesNotMatch(boot, /requestAnimationFrame\(\(\) => \{\s*void SplashScreen\.hideAsync/);

  assert.match(welcome, /router\.replace\(ROUTES\.SIGNUP\)/);
  assert.match(welcome, /!visible/);
  assert.match(welcome, /accessibilityRole="button"/);
  assert.match(welcome, /void markOnboarded\(\)/);
});
