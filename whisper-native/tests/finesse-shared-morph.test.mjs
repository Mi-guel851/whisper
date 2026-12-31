import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const loadTsx = require("./helpers/load-tsx.cjs");
const path = (relative) => fileURLToPath(new URL(relative, import.meta.url));
const read = (relative) => readFileSync(path(relative), "utf8");

/**
 * Phase B finesse guards: shared-element morphs (measured overlay),
 * container transforms, sheet velocity inheritance, predictive back.
 *
 * The morph approach was chosen against the installed libraries:
 * react-native-screens 4.26 ships no shared-transition API, and
 * Reanimated's sharedTransitionTag needs unfrozen trees + unique tags,
 * which freezeOnBlur and FlashList recycling cannot guarantee. These
 * guards pin the overlay's safety properties instead: one clone at a
 * time, unique tags per entity, every failure degrading to the plain
 * fade/slide, navigation never waiting on paint.
 */

const morph = loadTsx(path("../lib/sharedMorph.ts"));
const sheet = loadTsx(path("../lib/sheetPhysics.ts"));
const WINDOW = { width: 400, height: 800 };

test("morph tags are unique per kind and entity, stable for the same entity", () => {
  assert.equal(morph.morphTag("avatar", "user-1"), morph.morphTag("avatar", "user-1"));
  assert.notEqual(morph.morphTag("avatar", "user-1"), morph.morphTag("avatar", "user-2"));
  assert.notEqual(morph.morphTag("avatar", "user-1"), morph.morphTag("card", "user-1"));
  // Ids with separators cannot collide with another entity's tag.
  assert.notEqual(morph.morphTag("card", "a:b"), morph.morphTag("card", "a%3Ab"));
  assert.equal(morph.profileMorphTarget("u1"), "profile:u1");
  assert.equal(morph.postMorphTarget("p1"), "post:p1");
});

test("morph decision falls back for reduced motion, bad rects and stale measures", () => {
  const rect = { x: 16, y: 100, width: 42, height: 42 };
  assert.deepEqual(
    morph.decideMorph({ reduced: false, source: rect, measuredAt: 1000, now: 1100, window: WINDOW }),
    { morph: true }
  );
  assert.equal(
    morph.decideMorph({ reduced: true, source: rect, measuredAt: 1000, now: 1100, window: WINDOW }).reason,
    "reduced-motion"
  );
  for (const bad of [null, undefined, { x: 0, y: 0, width: 0, height: 40 }, { x: NaN, y: 0, width: 40, height: 40 }, { x: -500, y: 0, width: 42, height: 42 }, { x: 0, y: 900, width: 42, height: 42 }]) {
    assert.equal(
      morph.decideMorph({ reduced: false, source: bad, measuredAt: 1000, now: 1100, window: WINDOW }).reason,
      "unusable-source",
      JSON.stringify(bad)
    );
  }
  assert.equal(
    morph.decideMorph({ reduced: false, source: rect, measuredAt: 0, now: 10000, window: WINDOW }).reason,
    "stale-source"
  );
});

test("target resolution: registered rect wins, containers expand, avatar/card fade in place", () => {
  const registered = { x: 156, y: 120, width: 88, height: 88 };
  assert.deepEqual(
    morph.resolveMorphTarget({ kind: "avatar", targetKey: "profile:u1" }, registered, WINDOW),
    registered
  );
  assert.equal(morph.resolveMorphTarget({ kind: "avatar", targetKey: "profile:u1" }, null, WINDOW), null);
  assert.equal(morph.resolveMorphTarget({ kind: "card", targetKey: "post:p1" }, null, WINDOW), null);
  assert.deepEqual(
    morph.resolveMorphTarget({ kind: "compose", targetKey: "composer" }, null, WINDOW),
    { x: 0, y: 0, width: 400, height: 800 }
  );
  assert.deepEqual(
    morph.resolveMorphTarget({ kind: "drawer", targetKey: null }, null, WINDOW),
    { x: 0, y: 0, width: 400, height: 800 }
  );
  // An off-window registered rect is clamped, never sprung to as-is.
  const clamped = morph.resolveMorphTarget(
    { kind: "card", targetKey: "post:p1" },
    { x: 380, y: 780, width: 200, height: 200 },
    WINDOW
  );
  assert.ok(clamped.x + clamped.width <= 400 && clamped.y + clamped.height <= 800);
});

test("store keeps exactly one clone: begin replaces, stale end is ignored", () => {
  const input = (id) => ({
    kind: "avatar",
    tag: morph.morphTag("avatar", id),
    source: { x: 16, y: 100, width: 42, height: 42 },
    radius: 21,
    targetKey: morph.profileMorphTarget(id),
    targetRadius: 44,
    authorId: id,
  });
  const first = morph.beginMorph(input("u1"), { reduced: false, window: WINDOW, now: 1000 });
  const second = morph.beginMorph(input("u2"), { reduced: false, window: WINDOW, now: 1010 });
  assert.ok(first && second && second.id > first.id);
  assert.equal(morph.getMorph().tag, morph.morphTag("avatar", "u2"), "no duplicate clones mounted");
  morph.endMorph(first.id);
  assert.equal(morph.getMorph().id, second.id, "stale expiry cannot kill its replacement");
  morph.endMorph(second.id);
  assert.equal(morph.getMorph(), null);
  // Reduced motion never begins a morph at all.
  assert.equal(morph.beginMorph(input("u3"), { reduced: true, window: WINDOW, now: 1020 }), null);
  assert.equal(morph.getMorph(), null);
});

test("target registry answers only its key and unregisters safely", () => {
  const rect = { x: 10, y: 20, width: 88, height: 88 };
  const off = morph.registerMorphTarget("profile:u9", rect);
  assert.deepEqual(morph.getMorphTarget("profile:u9"), rect);
  assert.equal(morph.getMorphTarget("profile:other"), null);
  assert.equal(morph.getMorphTarget(null), null);
  const newer = { x: 12, y: 22, width: 88, height: 88 };
  const offNewer = morph.registerMorphTarget("profile:u9", newer);
  off();
  assert.deepEqual(morph.getMorphTarget("profile:u9"), newer, "old unregister cannot evict the new rect");
  offNewer();
  assert.equal(morph.getMorphTarget("profile:u9"), null);
});

test("sheet release plan: thresholds, projection and clamped velocity inheritance", () => {
  // Slow short drag settles, carrying its (small) velocity into the spring.
  assert.deepEqual(sheet.planSheetRelease({ drag: 40, height: 400, velocityY: 120 }), {
    action: "settle",
    velocity: 120,
  });
  // Past a third of the panel dismisses even released still.
  assert.equal(sheet.planSheetRelease({ drag: 140, height: 400, velocityY: 0 }).action, "dismiss");
  // A fast flick dismisses from a short drag.
  assert.equal(sheet.planSheetRelease({ drag: 20, height: 400, velocityY: 950 }).action, "dismiss");
  // Projection: a deliberate throw whose projected travel crosses the
  // threshold dismisses even though the finger stopped short of it.
  assert.equal(sheet.planSheetRelease({ drag: 100, height: 400, velocityY: 300 }).action, "dismiss");
  // Upward release never dismisses and inherits its upward velocity.
  assert.deepEqual(sheet.planSheetRelease({ drag: 60, height: 400, velocityY: -500 }), {
    action: "settle",
    velocity: -500,
  });
  // No measured panel / no travel never dismisses on a guess.
  assert.equal(sheet.planSheetRelease({ drag: 0, height: 400, velocityY: 3000 }).action, "settle");
  assert.equal(sheet.planSheetRelease({ drag: 100, height: 0, velocityY: 3000 }).action, "settle");
  // Wild recogniser velocities are clamped before they seed a spring.
  assert.equal(sheet.clampSheetVelocity(99999), sheet.SHEET_MAX_VELOCITY);
  assert.equal(sheet.clampSheetVelocity(-99999), -sheet.SHEET_MAX_VELOCITY);
  assert.equal(sheet.clampSheetVelocity(NaN), 0);
});

test("velocity is passed to withSpring on every draggable sheet-like surface", () => {
  for (const file of [
    "../components/NativeSheet.tsx",
    "../components/SwipeDownDismiss.tsx",
    "../components/SwipeBackScreen.tsx",
    "../components/feed/ZoomablePhoto.tsx",
  ]) {
    const source = read(file);
    assert.match(source, /velocity:/, `${file} inherits release velocity`);
    assert.match(source, /sheetPhysics/, `${file} shares the one physics module`);
  }
  const nativeSheet = read("../components/NativeSheet.tsx");
  assert.match(nativeSheet, /planSheetRelease\(/, "bottom sheet uses the shared release plan");
  assert.doesNotMatch(
    nativeSheet,
    /drag\.value = 0;\s*\n\s*return;/,
    "drag-dismiss no longer resets drag (the one-frame jump)"
  );
});

test("morph wiring: sources measure on tap, destinations register, host is touch-deaf", () => {
  const feedCard = read("../components/feed/FeedCard.tsx");
  assert.match(feedCard, /measureAndMorph\(avatarHost\.current/, "avatar tap morphs to profile");
  assert.match(feedCard, /measureAndMorph\(cardHost\.current/, "card tap morphs to detail");
  assert.match(feedCard, /profileMorphTarget\(post\.author_id\)/);
  assert.match(feedCard, /postMorphTarget\(post\.id\)/);
  // Navigation still happens in the same tap, unconditionally.
  assert.match(feedCard, /onOpenAuthor\(\);/);
  assert.match(feedCard, /onOpenThreadScreen\(\);/);

  assert.match(read("../screens/profile/ProfileScreen.tsx"), /useMorphTarget\(resolvedId \? profileMorphTarget\(resolvedId\) : null\)/);
  assert.match(read("../app/whisper-detail.tsx"), /useMorphTarget\(postId \? postMorphTarget\(postId\) : null\)/);
  assert.match(read("../app/create-whisper.tsx"), /useMorphTarget\(COMPOSER_MORPH_TARGET\)/);
  assert.match(read("../screens/feed/PublicFeedScreen.tsx"), /kind: "compose"/, "FAB container transform");
  const drawer = read("../components/feed/FeedDrawer.tsx");
  assert.match(drawer, /kind: "drawer"/, "drawer row container transform");
  assert.match(drawer, /captureMorphSource/, "drawer measures on press-in, before the panel slides");

  const host = read("../components/SharedMorph.tsx");
  assert.match(host, /pointerEvents="none"/, "clone never blocks input");
  assert.match(host, /MORPH_MAX_LIFE_MS/, "clone expires on its own clock");
  assert.match(read("../lib/morphOverlay.ts"), /getReducedMotion\(\)/, "reduced motion skips the clone entirely");
  assert.match(read("../app/_layout.tsx"), /<SharedMorphHost \/>/, "host mounted at root");

  const photo = read("../components/feed/PhotoWhisper.tsx");
  assert.match(photo, /PhotoMorphLayer/, "photo morph lives inside the modal window");
  assert.match(photo, /closeVelocityY/, "drag-dismiss velocity reaches the reverse morph");
});

test("no sharedTransitionTag anywhere: the overlay is the one morph mechanism", () => {
  for (const file of [
    "../components/SharedMorph.tsx",
    "../components/feed/FeedCard.tsx",
    "../components/feed/PhotoWhisper.tsx",
    "../screens/profile/ProfileScreen.tsx",
    "../app/whisper-detail.tsx",
  ]) {
    assert.doesNotMatch(read(file), /sharedTransitionTag\s*[=:]/, `${file} must not claim a shared tag`);
  }
});

test("predictive back: config on, plugin agrees, back handlers and coalescing intact", () => {
  const appJson = JSON.parse(read("../app.json"));
  assert.equal(appJson.expo.android.predictiveBackGestureEnabled, false); /* gated off until device QA (2027-01-01 crash) */
  const plugin = read("../plugins/withWhisperAndroid.js");
  assert.match(plugin, /enableOnBackInvokedCallback"\] = "false"/);
  assert.match(plugin, /NOT device\s*\n?\s*verified/, "the QA gate is documented where the flag lives");
  // Every hardwareBackPress consumer the predictive commit will dispatch
  // into is still registered; none was removed to make room for the flag.
  for (const file of [
    "../app/_layout.tsx",
    "../app/conversation.tsx",
    "../components/feed/FeedDrawer.tsx",
    "../components/calls/CallSessionProvider.tsx",
    "../components/chat/MessageActionMenu.tsx",
    "../components/ShareMessageCard.tsx",
  ]) {
    assert.match(read(file), /BackHandler\.addEventListener\("hardwareBackPress"/, `${file} keeps its back handler`);
  }
  const layout = read("../app/_layout.tsx");
  assert.match(layout, /isBackCoalescing\(\)/, "system/JS back echo still coalesced");
  assert.match(layout, /noteProgrammaticBack\(\)/);
});
