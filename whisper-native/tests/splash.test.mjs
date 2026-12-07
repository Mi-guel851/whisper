import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { createHash } from "node:crypto";
import { test } from "node:test";
import {
  WELCOME_ART, WELCOME_BUTTON, WELCOME_ORBIT, WELCOME_ORBIT_START_DEG, WELCOME_ORBIT_TURN_MS, SPLASH_ART, SPLASH_DASH,
  SPLASH_MAX_PROGRESS_MS, containArtwork, imageRegion,
  isSplashDestination, isWelcomeRoute, splashDestinationReady, splashProgressLimit,
  SPLASH_COPY, SPLASH_FOOTER, SPLASH_MARK_ASSET_CORE, SPLASH_MARK_CORE,
  SPLASH_MARK_FIELD, SPLASH_RAMP, SPLASH_STARS, SPLASH_TAGLINE,
} from "../lib/splashLayout.ts";

/** Read dimensions without a native image decoder dependency. */
function imageSize(name) {
  const bytes = readFileSync(new URL(`../assets/${name}`, import.meta.url));
  if (bytes.toString("ascii", 1, 4) === "PNG") {
    return [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    let offset = 2;
    while (offset < bytes.length - 8) {
      if (bytes[offset++] !== 0xff) continue;
      const marker = bytes[offset++];
      if (marker === 0xd8 || marker === 0xd9 || marker === 0x01) continue;
      const length = bytes.readUInt16BE(offset);
      if ([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(marker)) {
        return [bytes.readUInt16BE(offset + 5), bytes.readUInt16BE(offset + 3)];
      }
      offset += length;
    }
    throw new Error(`No JPEG size for ${name}`);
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

function assetHash(name) {
  return createHash("sha256").update(readFileSync(new URL(`../assets/${name}`, import.meta.url))).digest("hex");
}

test("welcome restores the exact original art and a compact complete fallback; the launch splash remains drawn", () => {
  // The two WebP hashes are the actual historical artwork, not a recreation.
  assert.equal(assetHash("welcome-base.webp"), "e697d1444e173a4a74f9a908326c4b04976a6a67171f6cb74d4663232522811d");
  assert.equal(assetHash("welcome-orbit.webp"), "f6f91b8f06856a05a9760826b887953c12b4cafc0bd368b3910e894a2b5eb77c");
  // The fallback is a 61° composite of those same layers, not the old ghost design.
  assert.equal(assetHash("welcome-fallback.jpg"), "55e9532ad21fc6eab934fbe114b3fccadcf6856108f435c053e5b72c648649ae");
  assert.deepEqual(imageSize("welcome-dark.webp"), [872, 1804]);
  assert.ok(statSync(new URL("../assets/welcome-dark.webp", import.meta.url)).size < 150_000);
  assert.deepEqual(imageSize("welcome-base.webp"), [1576, 3264]);
  assert.deepEqual(imageSize("welcome-orbit.webp"), [1576, 1576]);
  assert.deepEqual(imageSize("welcome-fallback.jpg"), [1024, 2121]);
  for (const name of ["welcome-base.webp", "welcome-orbit.webp", "welcome-fallback.jpg"]) {
    assert.ok(statSync(new URL(`../assets/${name}`, import.meta.url)).size < 250_000, `${name} stays compact`);
  }
  for (const dead of ["boot-art.png", "boot-fallback.jpg", "splash.png"]) {
    assert.ok(!existsSync(new URL(`../assets/${dead}`, import.meta.url)), `${dead} must not ship`);
  }
  assert.deepEqual(imageSize("splash-logo.png"), [SPLASH_MARK_FIELD.width, SPLASH_MARK_FIELD.height]);
  assert.equal(WELCOME_ORBIT_START_DEG, 61);
  assert.equal(WELCOME_ORBIT_TURN_MS, 64_000);
  // Actual blue/purple pill pixels are x 246..1333, y 2671..2889.
  assert.ok(WELCOME_BUTTON.x <= 246 && WELCOME_BUTTON.x + WELCOME_BUTTON.width >= 1333);
  assert.ok(WELCOME_BUTTON.y <= 2671 && WELCOME_BUTTON.y + WELCOME_BUTTON.height >= 2889);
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
  assert.equal(splashDestinationReady(["(auth)", "onboarding"], false, true, false), false);
  assert.equal(splashDestinationReady(["(auth)", "onboarding"], false, true, true), true);
  assert.equal(splashDestinationReady(["(tabs)", "feed"], true, true, false), true);
  assert.equal(splashDestinationReady(["(auth)", "login"], false, true, false), true);
  assert.equal(splashDestinationReady(["(auth)", "login"], false, false, true), false);
  assert.equal(splashDestinationReady(["index"], false, true, true), false);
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
  assert.match(root, /const destinationReady = splashDestinationReady\(segments, Boolean\(userId\), shellReady, welcomeArtworkReady\)/);
  assert.match(root, /<WelcomeArtworkReady\.Provider value=\{welcomeArtwork\}>/);
  assert.match(root, /visible: splashPhase === "done"/);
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
  assert.match(welcome, /mode === "artwork"/);
  assert.match(welcome, /accessibilityRole="button"/);
  assert.match(welcome, /void markOnboarded\(\)/);
});

test("the launch scene is drawn from the comp's own measurements, not from a picture of it", () => {
  /* THE PICTURE IS NOW A DESIGN REFERENCE, NOT A RUNTIME ASSET. Nothing may
     `require()` a launch bitmap: an 878 px wide comp on a 1440 px phone is a
     1.64x upscale of every letter in it, which is exactly the softness the
     composition was built to remove. The welcome scene is deliberately
     different: the owner requested the exact photographic reference back. */
  const boot = readFileSync(new URL("../components/BootSplash.tsx", import.meta.url), "utf8");
  const layout = readFileSync(new URL("../lib/splashLayout.ts", import.meta.url), "utf8");
  /* Prose may talk about the comp — code may not load it, or the softness is
     back with an apology note attached. */
  assert.doesNotMatch(boot, /require\([^)]*boot-art/, "the full-screen comp must not be loaded at runtime");
  assert.doesNotMatch(boot, /require\([^)]*boot-fallback/, "there is no bitmap left to fall back to");
  assert.match(boot, /require\("\.\.\/assets\/splash-logo\.png"\)/);

  /* The requested welcome reference is the original photographic artwork,
     not the ghost-sticker redesign. Expo-image can downscale it to the view;
     a bounded fallback keeps a failed decoder from blocking startup. */
  const welcome = readFileSync(new URL("../app/(auth)/onboarding.tsx", import.meta.url), "utf8");
  /* THE WELCOME IS THE BASE PAIR, NOT THE FLATTENED PLATE.
     `welcome-base.webp` (1576×3264) + `welcome-orbit.webp` (1576²) are the two
     layers the artwork was drawn as, and they share one canvas so one scale fits
     both. `welcome-dark.webp` (872×1804) is a single image of that same scene:
     pairing it with the orbit paints two ghosts and two Start pills, and scales
     the ring by 1576/872 = 1.81 so it fills the screen. It is not a runtime
     layer at all — see tests/welcome-scene-geometry.test.mjs. */
  for (const name of ["welcome-base.webp", "welcome-orbit.webp"]) {
    assert.ok(welcome.includes(`require("../../assets/${name}")`), `${name} is a runtime layer`);
  }
  assert.ok(
    !welcome.includes('require("../../assets/welcome-dark.webp")'),
    "the flattened plate must not be composited with the orbit"
  );
  assert.doesNotMatch(welcome, /assets\/stickers\/whisp\//);
  assert.doesNotMatch(welcome, /import \{[^}]*\bImage\b[^}]*\} from "react-native"/);
  assert.match(welcome, /import \{ Image \} from "expo-image"/);
  assert.match(welcome, /contentFit="contain"/);
  assert.match(welcome, /allowDownscaling/);
  assert.match(welcome, /enforceEarlyResizing/);
  /* BOTH layers must display before the reveal: the base plate and the orbit.
     The orbit used to be deleted (see the next assertion's history), which is
     why this counted exactly one handler; it is back, so two. */
  assert.equal((welcome.match(/onDisplay=/g) ?? []).length, 2, "both artwork layers must display before reveal");
  assert.match(welcome, /LAYER_TIMEOUT_MS/);
  /* THE ROTATION IS BACK, AND IT IS ONE TRANSFORM.
     A previous revision dropped `withRepeat` entirely to avoid a "full-canvas
     perpetual rotation", which left the circular portrait wall static. The
     distinction that matters is WHAT turns: an earlier animation drove the whole
     canvas, while this one turns a single pre-rasterised annulus inside a
     circular clip. So the assertions are now about the shape of the animation,
     not about its absence. */
  assert.match(welcome, /withRepeat/, "the orbit turns");
  assert.match(welcome, /WELCOME_ORBIT_TURN_MS/, "at the measured 64s rate");
  assert.match(welcome, /easing: Easing\.linear/, "linear, so the turn never visibly steps");
  /* The spinning square must be clipped by a circle sized to the annulus, or
     its corners sweep outside the ring — the "not aligned in the circle" bug. */
  assert.match(welcome, /borderRadius: orbit\.width \/ 2/, "the frame is the annulus's own circle");
  assert.match(welcome, /orbitFrame: \{ overflow: "hidden" \}/);
  assert.match(welcome, /<StatusBar style="light"/);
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
