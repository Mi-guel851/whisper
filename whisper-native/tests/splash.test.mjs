import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import {
  WELCOME_ART, WELCOME_BUTTON, WELCOME_ORBIT, SPLASH_ART, SPLASH_DASH,
  SPLASH_MAX_PROGRESS_MS, containArtwork, imageRegion,
  isSplashDestination, isWelcomeRoute, splashProgressLimit,
  SPLASH_COPY, SPLASH_FOOTER, SPLASH_MARK_ASSET_CORE, SPLASH_MARK_CORE,
  SPLASH_MARK_FIELD, SPLASH_RAMP, SPLASH_STARS, SPLASH_TAGLINE,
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

test("the launch and welcome rasters are gone: both scenes are drawn, not decoded", () => {
  /* 2026-10-28: the welcome screen stretched two photographic WebP layers
     (1576x3264 + 1576x1576, ~28 MB decoded) over the first panel a phone
     opens; the splash retired its own flat PNG earlier. Both scenes are now
     vectors, text and downsampled stickers measured out of the comps, so no
     launch bitmap ships at all — and a 3 GB phone's first paint waits on no
     decoder. The error-path copies died with the layers they fell back for. */
  for (const dead of [
    "boot-art.png", "boot-fallback.jpg",
    "welcome-base.webp", "welcome-orbit.webp", "welcome-fallback.jpg",
    "splash.png",
  ]) {
    assert.ok(!existsSync(new URL(`../assets/${dead}`, import.meta.url)), `${dead} must not ship`);
  }
  /* What still ships is what the OS frame and the drawn scenes share: the
     padded wordmark, at the one size both agree on. */
  assert.deepEqual(imageSize("splash-logo.png"), [
    SPLASH_MARK_FIELD.width,
    SPLASH_MARK_FIELD.height,
  ]);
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
    /* The mark is painted on a square field wider than the lettering inside it, so
       the field — not just the ink — has to stay inside the contained frame. */
    const mark = imageRegion(splash, SPLASH_MARK_FIELD);
    assert.ok(mark.left >= splash.x - 0.001 && mark.left + mark.width <= splash.x + splash.width + 0.001,
      `${width}x${height}: the wordmark's square frame fits the panel`);
    assert.ok(mark.top >= splash.y - 0.001 && mark.top + mark.height <= splash.y + splash.height + 0.001,
      `${width}x${height}: the wordmark does not run past the frame`);
    for (const [name, band] of [["taglines", SPLASH_TAGLINE], ["footer", SPLASH_FOOTER]]) {
      const box = imageRegion(splash, band);
      assert.ok(box.top >= splash.y - 0.001 && box.top + box.height <= splash.y + splash.height + 0.001,
        `${width}x${height}: the ${name} stay inside the contained frame`);
    }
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
  assert.match(index, /Redirect href="\/\(tabs\)\/feed"/);
  /* Home first, always (2026-10-24): the launch fork carries no setup eject. */
  assert.doesNotMatch(index, /Redirect href="\/complete-profile"/);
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

  /* The scene's background is the panel rather than a picture sized to it, and
     `slice` is what lets the light bleed past an edge instead of stopping at one —
     the guarantee that used to be a `cover` fit on a bitmap. */
  /* The sky is full black by owner decision (2026-10-24): no coloured blooms,
     no slice-bleeding SVG field — one opaque View in the OS frame's own ink,
     with the stars' glow-up carrying the bloom timing. */
  assert.match(boot, /sky: \{ \.\.\.StyleSheet\.absoluteFill, backgroundColor: SPLASH_BACKGROUND \}/);
  assert.match(boot, /<LaunchSky \/>/);
  assert.match(boot, /StyleSheet\.absoluteFill/);
  assert.match(boot, /onLoad=\{announce\}/);
  assert.match(boot, /hideNativeSplash\(\)/);
  assert.doesNotMatch(boot, /requestAnimationFrame\(\(\) => \{\s*void SplashScreen\.hideAsync/);

  assert.match(welcome, /router\.replace\(ROUTES\.SIGNUP\)/);
  assert.match(welcome, /!visible/);
  assert.match(welcome, /accessibilityRole="button"/);
  assert.match(welcome, /void markOnboarded\(\)/);
});

test("the launch scene is drawn from the comp's own measurements, not from a picture of it", () => {
  /* THE PICTURE IS NOW A DESIGN REFERENCE, NOT A RUNTIME ASSET. Nothing may
     `require()` a launch bitmap: an 878 px wide comp on a 1440 px phone is a
     1.64x upscale of every letter in it, which is exactly the softness the
     composition was built to remove — and the welcome screen's two
     photographic layers decoded ~28 MB on first paint. */
  const boot = readFileSync(new URL("../components/BootSplash.tsx", import.meta.url), "utf8");
  const layout = readFileSync(new URL("../lib/splashLayout.ts", import.meta.url), "utf8");
  /* Prose may talk about the comp — code may not load it, or the softness is
     back with an apology note attached. */
  assert.doesNotMatch(boot, /require\([^)]*boot-art/, "the full-screen comp must not be loaded at runtime");
  assert.doesNotMatch(boot, /require\([^)]*boot-fallback/, "there is no bitmap left to fall back to");
  assert.match(boot, /require\("\.\.\/assets\/splash-logo\.png"\)/);

  /* The welcome scene: no photographic layer, no decode gate. Its readiness is
     layout, its orbit still turns once per 64 s, and the Start pill keeps the
     comp's measured region. */
  const welcome = readFileSync(new URL("../app/(auth)/onboarding.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(welcome, /require\([^)]*welcome-(base|orbit|fallback)/, "the welcome rasters are retired");
  assert.doesNotMatch(
    welcome,
    /import \{[^}]*\bImage\b[^}]*\} from "react-native"/,
    "onboarding imports no react-native Image — expo-image downsamples instead"
  );
  assert.match(welcome, /import \{ Image \} from "expo-image"/);
  assert.doesNotMatch(welcome, /onLoad=|setBaseLoaded|setOrbitLoaded/, "no decode gates the handoff");
  assert.match(welcome, /WELCOME_ORBIT_TURN_MS/);
  assert.match(welcome, /WELCOME_BUTTON/);

  /* The wordmark in the scene and the wordmark in the OS frame are the same
     artwork at the same size — the 475x116 core measured out of the comp is the
     core measured out of the padded asset. Two files could have been made to look
     alike; instead there is one, so the handoff cannot drift. */
  assert.deepEqual(
    { w: SPLASH_MARK_CORE.width, h: SPLASH_MARK_CORE.height },
    { w: SPLASH_MARK_ASSET_CORE.width, h: SPLASH_MARK_ASSET_CORE.height }
  );
  assert.deepEqual(SPLASH_MARK_FIELD, { x: 73, y: 611, width: 700, height: 700 });
  /* …and the arithmetic that produced it is visible, not re-typed. */
  assert.match(layout, /x: SPLASH_MARK_CORE\.x - SPLASH_MARK_ASSET_CORE\.x/);

  /* The sky has exactly the lights the comp has. */
  assert.equal(SPLASH_STARS.length, 12);
  for (const star of SPLASH_STARS) {
    assert.ok(star.x > 0 && star.x < SPLASH_ART.width, "stars sit inside the canvas width");
    assert.ok(star.y > 0 && star.y < SPLASH_ART.height, "stars sit inside the canvas height");
    assert.ok(star.o > 0 && star.o <= 1, "a star's brightness is an opacity, not a colour");
  }

  /* Type is type again: the copy is readable from the source, it wraps to one
     line so a large font setting cannot push it over the panel, and its scaling
     is bounded instead of frozen. */
  assert.deepEqual(SPLASH_COPY.lines.map(([lead, accent]) => lead + accent), [
    "Say What You Feel",
    "Stay Who You Are",
  ]);
  assert.match(SPLASH_COPY.footer, /^WHSPR \u2022 ANONYMOUS$/);
  assert.match(boot, /numberOfLines=\{1\}/);
  assert.match(boot, /maxFontSizeMultiplier=\{1\.15\}/);
  assert.match(boot, /fontSize: SPLASH_TYPE\.tagline \* art\.scale/);

  /* The accents are the loader's own ramp, restated nowhere. Four hexes live in
     `lib/splashLayout.ts` and every surface that needs them reads them. */
  for (const stop of SPLASH_RAMP) {
    assert.ok((layout.match(new RegExp(stop, "g")) ?? []).length === 1, `${stop} is declared once`);
    assert.doesNotMatch(boot, new RegExp(stop), "the scene reads the ramp instead of copying it");
  }

  /* THE OS FRAME, and why it cannot be more than this.
     Android 12 gives the platform-owned splash a colour and one centred image
     that it then masks — no layout, no text, no progress bar; those are the app's
     first frame, which is what this file is about. So the frame's job is to match
     the scene: the same mark, the same ink, and `contain` so a small phone
     letterboxes in brand colour rather than cropping a side off. */
  const appJson = JSON.parse(readFileSync(new URL("../app.json", import.meta.url), "utf8"));
  const splash = appJson.expo.splash;
  const plugin = appJson.expo.plugins.find((entry) => Array.isArray(entry) && entry[0] === "expo-splash-screen");
  assert.equal(splash.resizeMode, "contain", "the OS frame must letterbox, never crop");
  assert.equal(splash.image, "./assets/splash-logo.png", "the OS frame shows the mark the scene continues");
  assert.equal(splash.backgroundColor, "#000000", "…on the ink the scene wears");
  assert.equal(plugin[1].image, splash.image);
  assert.equal(plugin[1].backgroundColor, splash.backgroundColor);
  assert.equal(plugin[1].dark.backgroundColor, splash.backgroundColor, "the dark variant wears the same ink, so neither theme flashes a band");
});
