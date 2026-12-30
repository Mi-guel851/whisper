import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { clampCropRect } from "../lib/photoEdit.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const read = (relative) => readFile(path.join(here, "..", relative), "utf8");
const readRoot = (relative) => readFile(path.join(here, "..", "..", relative), "utf8");

/* ------------------------------------------------------------------ *
 * TASK-28 BATCH PINS                                                  *
 * ------------------------------------------------------------------ */

test("the chat long-press overlay frosts the real chat (in-tree, not a Modal window)", async () => {
  const menu = await read("components/chat/MessageActionMenu.tsx");
  /* A native Modal is its own window: the Android blur engine can only
     sample what is inside it, so behind a transparent Modal there was
     nothing to frost — only a flat dim. The overlay is in-tree now. */
  assert.doesNotMatch(menu, /<Modal/);
  assert.match(menu, /BackHandler\.addEventListener\("hardwareBackPress"/);
  /* The intensity is deliberately gentle now (the scrim carries the dim), so the
     intent is checked as a ceiling rather than a frozen literal. */
  const intensity = Number(menu.match(/const CONTEXT_BLUR_INTENSITY = (\d+);/)[1]);
  assert.ok(intensity > 0 && intensity <= 50,
    `intensity ${intensity}: a defocus, not a privacy wall — the transcript stays readable under the frost`);
  /* Live-sampling: the backdrop frosts the real chat through the screen's own
     BlurTargetView, which is the whole reason it is in-tree. */
  assert.match(menu, /<BlurView\s+allowLiveBlur\s+intensity=\{CONTEXT_BLUR_INTENSITY\}/);
  assert.match(menu, /blurTarget=\{blurTarget\}\s+blurMethod=\{BLUR_METHOD\}\s+autoUpdate=\{false\}\s+style=\{StyleSheet\.absoluteFill\}/);
  assert.doesNotMatch(menu, /blurReductionFactor=\{BLUR_REDUCTION\}/, "a single backdrop is not a repeated card");
  assert.match(menu, /overlayZ: \{ zIndex: 900 \}/);
  /* the shared wash for in-tree frosted backdrops, both platforms */
  const blur = await read("lib/blur.ts");
  assert.match(blur, /export function contextScrim\(isDark: boolean\): string/);
  assert.match(blur, /return isDark \? "rgba\(2,2,10,0\.30\)" : "rgba\(22,23,44,0\.16\)";/,
    "the context wash stays gentle: the conversation must read through the frost");
});

test("crop rects are clamped to the bitmap before the native call (behaviour)", () => {
  /* Rounding disagreements between origin and span used to land one pixel
     outside the bitmap — a native abort, not a rejection. */
  assert.deepEqual(clampCropRect({ originX: 90, originY: 0, width: 11, height: 100 }, 100, 100), {
    originX: 90,
    originY: 0,
    width: 10,
    height: 100,
  });
  assert.deepEqual(clampCropRect({ originX: -3, originY: -3, width: 50, height: 50 }, 40, 40), {
    originX: 0,
    originY: 0,
    width: 40,
    height: 40,
  });
  assert.equal(clampCropRect({ originX: NaN, originY: 0, width: 10, height: 10 }, 100, 100), null);
  assert.equal(clampCropRect({ originX: 0, originY: 0, width: 0, height: 0 }, 0, 0), null);
});

test("huge picks are budgeted at intake — the crop can never OOM-abort the process", async () => {
  const editor = await read("components/chat/PhotoSendPreview.tsx");
  /* Task 36: 2048, the upload tier ceiling — at 4096 a hand crop doubled a
   64MB bitmap into a native OOM abort (force-close to the home screen). */
  assert.match(editor, /export const EDITOR_MAX_SIDE = 2048;/);
  assert.match(editor, /prepareEditorImage\(photo\.uri, w, h, EDITOR_MAX_SIDE\)/);
  const prep = await read("lib/prepareEditorImageCore.ts");
  assert.match(prep, /Math\.max\(width, height\) <= maxSide/);
  assert.match(prep, /deps\.prepareAndroid\(uri, maxSide\)/);
  assert.match(editor, /baselineUriRef/);
  /* every crop that reaches manipulateAsync passed the clamp */
  assert.match(editor, /const clamped = clampCropRect\(action\.crop, dims\.w, dims\.h\);/);
  /* hasEdits compares against the (possibly capped) baseline, not the raw pick */
  assert.match(editor, /baseUri !== baselineUriRef\.current/);
});

test("in-app people surfaces never carry a fellow user's real name or photo", async () => {
  const nativeRail = await read("components/home/HomePeopleRail.tsx");
  assert.doesNotMatch(nativeRail, /display_name|avatar_url|imageUrl/);
  assert.match(nativeRail, /const friendNames = useAnonNames\(/);
  assert.match(nativeRail, /const circleNames = useAnonNames\(/);
  assert.match(nativeRail, /\.select\("id,username"\)/);

  const webRail = await readRoot("components/dashboard/HomePeopleRail.tsx");
  assert.doesNotMatch(webRail, /display_name|avatarUrl/);
  assert.match(webRail, /const anonName = useAnonNames\(railIds\);/);
  assert.match(webRail, /<FeedAvatar authorId=\{friend\.id\} size=\{48\} \/>/);
  assert.match(webRail, /\{anonName\(person\.id\)\}/);

  /* The timeline module was already anon; keep it that way. */
  const module = await read("components/feed/WhoToFollowModule.tsx");
  assert.match(module, /useAnonNames/);
  assert.doesNotMatch(module, /imageUrl=/);
});

test("notifications ring on the channel the reader chose, per device", async () => {
  const route = await readRoot("app/api/send-push/route.ts");
  /* Same resolver the notify-* edge functions use — imported, not copied. */
  assert.match(route, /from "\.\.\/\.\.\/\.\.\/supabase\/functions\/_shared\/pushPayload"/);
  assert.match(route, /soundChannelFor\(\s*notificationType,/);
  assert.match(route, /\.select\("fcm_token, platform, notification_sounds, custom_sound_version"\)/);
  /* the per-device channel is what both the data bundle and the android
     config name — the hardcoded v1 map is only the last fallback */
  assert.match(route, /channelId,\s*vibrate: "true",/);
  assert.match(route, /channel_id: channelId,/);
});

test("the light hero owns a clean surface; the night art is dark-theme only", async () => {
  const hero = await read("components/home/AnonymousLinkHero.tsx");
  assert.match(hero, /const HERO_LIGHT_SURFACE = \["#ffffff", "#f6f2ff"\] as const;/);
  assert.match(hero, /const HERO_LIGHT_ORB = "rgba\(124, 58, 237, 0\.10\)";/);
  /* artwork branch is gated, and the dusty wash is gone for good */
  assert.match(hero, /\{GLASS\.tint === "dark" \? \(/);
  assert.match(hero, /PALETTE_ID === "mono" \? "rgba\(0, 0, 0, 0\.42\)" : "rgba\(8, 4, 22, 0\.42\)"/);
  assert.doesNotMatch(hero, /rgba\(250, 248, 255, 0\.66\)/);
  /* 2026-12-16 — the dotted star field rides the same gate: painted over the
     art inside the dark branch, below the copy, never touchable, and seeded
     once at module scope so the sky cannot re-roll between renders. */
  assert.match(hero, /const HERO_STARS = buildHeroStars\(64\);/);
  assert.match(hero, /function HeroStarField\(\)/);
  assert.match(
    hero,
    /\{GLASS\.tint === "dark" \? \([\s\S]*?rgba\(8, 4, 22, 0\.42\)[\s\S]*?<HeroStarField \/>/
  );
  const seed = hero.slice(hero.indexOf("function buildHeroStars"), hero.indexOf("const HERO_STARS"));
  assert.ok(!/Math\.random/.test(seed), "the sky must not shuffle between renders");
  assert.match(hero, /pointerEvents="none"[\s\S]{0,200}accessibilityElementsHidden/);
});
