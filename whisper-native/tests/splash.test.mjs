import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { createHash } from "node:crypto";
import { test } from "node:test";
import {
  WELCOME_ART, WELCOME_BUTTON, WELCOME_ORBIT, WELCOME_ORBIT_START_DEG, WELCOME_ORBIT_TURN_MS, SPLASH_ART, SPLASH_DASH,
  containArtwork, imageRegion,
  SPLASH_FOOTER, SPLASH_MARK_ASSET_CORE, SPLASH_MARK_CORE,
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

test("welcome restores the exact original art and a compact complete fallback", () => {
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

test("instant open: no JS splash, no floor; signed-out opens welcome, signed-in opens feed", () => {
  const index = readFileSync(new URL("../app/index.tsx", import.meta.url), "utf8");
  const root = readFileSync(new URL("../app/_layout.tsx", import.meta.url), "utf8");
  const welcome = readFileSync(new URL("../app/(auth)/onboarding.tsx", import.meta.url), "utf8");
  const authLayout = readFileSync(new URL("../app/(auth)/_layout.tsx", import.meta.url), "utf8");

  /* The splash machinery is deleted, not shortened. */
  for (const dead of ["../components/BootSplash.tsx", "../lib/startup.ts", "../lib/WelcomeArtworkReady.ts", "../components/ChatLaunchSurface.tsx"]) {
    assert.ok(!existsSync(new URL(dead, import.meta.url)), `${dead} must not ship`);
  }
  for (const source of [index, root, welcome, authLayout]) {
    assert.doesNotMatch(source, /MIN_SPLASH_MS|MAX_SPLASH_MS|BootSplash|useSplashPhase|splashPhase|LaunchOverlay/);
  }

  /* The fork routes immediately on a known session. */
  assert.match(index, /Redirect href="\/\(auth\)\/onboarding"/);
  assert.match(index, /Redirect href="\/\(tabs\)\/feed"/);
  /* Home first, always (2026-10-24): the launch fork carries no setup eject. */
  assert.doesNotMatch(index, /Redirect href="\/complete-profile"/);
  assert.match(index, /if \(loading\) return null;/);

  /* The navigator mounts immediately — no shellReady gate — and the OS frame
     hides on the destination's first painted frame with a fail-safe. */
  assert.match(root, /<AppNavigator contentStyle=\{navigatorStyle\} \/>/);
  assert.doesNotMatch(root, /const shellReady|showShell &&|gateExpired/);
  assert.match(root, /SplashScreen\.preventAutoHideAsync\(\)/);
  assert.match(root, /markFirstFramePainted\(\);\s*void SplashScreen\.hideAsync\(\)/);
  assert.match(root, /\}, 1_200\);/, "OS-frame fail-safe");

  /* The auth stack's loading state is a themed blank, not a second splash. */
  assert.match(authLayout, /backgroundColor: chrome\.backgroundTop/);

  assert.match(welcome, /router\.replace\(ROUTES\.SIGNUP\)/);
  assert.doesNotMatch(welcome, /welcome-(base|orbit|dark)\.webp/, "start page always dark, no artwork");
  assert.match(welcome, /accessibilityLabel="Start"/);
  assert.match(welcome, /void markOnboarded\(\)/);
});

test("the welcome scene and OS frame keep the comp's own measurements", () => {
  /* THE PICTURE IS NOW A DESIGN REFERENCE, NOT A RUNTIME ASSET. Nothing may
     `require()` a launch bitmap: an 878 px wide comp on a 1440 px phone is a
     1.64x upscale of every letter in it, which is exactly the softness the
     composition was built to remove. The welcome scene is deliberately
     different: the owner requested the exact photographic reference back. */
  const layout = readFileSync(new URL("../lib/splashLayout.ts", import.meta.url), "utf8");

  const welcome = readFileSync(new URL("../app/(auth)/onboarding.tsx", import.meta.url), "utf8");
  /* Two dark themes only: start page rebuilds the artwork as real
     components (9 portrait tiles + ghost logo), never the flat scene. */
  assert.doesNotMatch(welcome, /welcome-(base|orbit|dark)\.webp/);
  assert.match(welcome, /WELCOME_FACES/, "real portrait tiles from embedded module");
  const faces = readFileSync(new URL("../lib/welcomeFaces.ts", import.meta.url), "utf8");
  assert.equal((faces.match(/data:image\/webp;base64,/g) || []).length, 18, "9 colour + 9 mono faces");
  assert.match(welcome, /brand-mark\.png/);
  assert.match(welcome, /Welcome to Whisper/);
  assert.match(welcome, /<StatusBar style="light"/);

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

  /* The accents are the welcome ramp, restated nowhere. Four hexes live in
     `lib/splashLayout.ts` and every surface that needs them reads them. */
  for (const stop of SPLASH_RAMP) {
    assert.ok((layout.match(new RegExp(stop, "g")) ?? []).length === 1, `${stop} is declared once`);
  }

  /* THE OS FRAME, and why it cannot be more than this.
     Android 12 gives the platform-owned splash a colour and one centred image
     that it then masks — no layout, no text, no progress bar; those are the app's
     first frame, which is what this file is about. So the frame's job is to match
     the first destination frame: the same mark, the same ink, and `contain`
     so a small phone letterboxes in brand colour rather than cropping. */
  const appJson = JSON.parse(readFileSync(new URL("../app.json", import.meta.url), "utf8"));
  const splash = appJson.expo.splash;
  const plugin = appJson.expo.plugins.find((entry) => Array.isArray(entry) && entry[0] === "expo-splash-screen");
  assert.equal(splash.resizeMode, "contain", "the OS frame must letterbox, never crop");
  assert.equal(splash.image, "./assets/splash-logo.png", "the OS frame shows the wordmark");
  assert.equal(splash.backgroundColor, "#000000", "…on black");
  assert.equal(plugin[1].image, splash.image);
  assert.equal(plugin[1].backgroundColor, splash.backgroundColor);
  assert.equal(plugin[1].dark.backgroundColor, splash.backgroundColor, "the dark variant wears the same ink, so neither theme flashes a band");
});
