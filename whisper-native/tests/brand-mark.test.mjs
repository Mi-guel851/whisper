/**
 * THE PREMIUM BRAND MARK (2026-12-28), NATIVE — the web's twin.
 *
 * Same three reports as `tests/brand-mark.test.mjs` on the site: replace the
 * illustrated ghost bitmap with the gradient speech-bubble mark wherever it
 * stands for the brand, make the loader show the mark, drop the gradient tile
 * around the mark on the auth screens, and make every profile picture plain.
 *
 * There is one native decision the web does not need: a bitmap cannot be tinted.
 * Row glyphs that must inherit an ink — the activity medallions, the tab bar, an
 * in-button spinner — now use the vector `NotificationGhost`, which is the same
 * ghost drawn as geometry. Everything that stands for the brand uses
 * `assets/brand-mark.png`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync, readdirSync } from "node:fs";
import path from "node:path";

const root = new URL("../", import.meta.url).pathname;
const read = (file) => readFileSync(path.join(root, file), "utf8");

const sources = [];
const walk = (dir) => {
  for (const entry of readdirSync(path.join(root, dir), { withFileTypes: true })) {
    const rel = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== "node_modules") walk(rel);
    } else if (/\.(tsx|ts)$/.test(entry.name)) sources.push(rel);
  }
};
walk("app");
walk("components");
walk("screens");

test("the native mark ships as a transparent PNG", () => {
  const asset = path.join(root, "assets/brand-mark.png");
  assert.ok(statSync(asset).size > 1000, "assets/brand-mark.png exists");
  const header = readFileSync(asset).subarray(0, 8);
  assert.equal(header.subarray(0, 4).toString("hex"), "89504e47", "PNG signature");
  assert.equal(readFileSync(asset)[25], 6, "colour type 6 = truecolour with alpha");
});

test("nothing renders the old illustrated ghost bitmap any more", () => {
  const offenders = sources.filter((file) => read(file).includes("ghost-mark.png"));
  assert.deepEqual(offenders, [], "no source asks for assets/ghost-mark.png");
});

test("the mark is behind every brand surface: logo, header, loader — never an avatar face", () => {
  const logo = read("components/Logo.tsx");
  assert.match(logo, /require\("\.\.\/assets\/brand-mark\.png"\)/);
  assert.match(logo, /export function BrandMark/);
  /* The public feed's top-of-page mark and the home header. */
  assert.match(read("screens/feed/PublicFeedScreen.tsx"), /<BrandMark size=\{26\} \/>/);
  assert.match(read("app/(tabs)/feed.tsx"), /<BrandMark size=\{23\} \/>/);
  /* The loader: the spinner's centre is the mark, and only tinted contexts fall
     back to the vector glyph. */
  const spinner = read("components/Spinner.tsx");
  assert.match(spinner, /<BrandMark size=\{ghost\} \/>/);
  assert.match(spinner, /<NotificationGhost size=\{ghost\} color=\{color\} \/>/);
  /* No account wears the ghost as its face: avatars are ordinary profile
     data or the generated face, the official account included. */
  assert.doesNotMatch(read("components/Avatar.tsx"), /brand-mark\.png/);
});

test("tinted glyphs use the vector ghost, because a bitmap cannot be tinted", () => {
  const notifications = read("app/(tabs)/notifications.tsx");
  assert.doesNotMatch(notifications, /GhostMark/);
  assert.match(notifications, /<NotificationGhost size=\{20\} color=\{COLORS\.pink\} \/>/);
  assert.match(read("components/TabIcon.tsx"), /<NotificationGhost size=\{22\} color=\{COLORS\.muted\}\/>/);
  assert.match(read("components/NotificationGhost.tsx"), /fill=\{color \?\? `url\(#\$\{gradientId\}\)`\}/);
});

test("the auth screens show the mark plainly — no gradient tile, no dark inner plate", () => {
  const auth = read("components/ui/AuthBrand.tsx");
  assert.match(auth, /<BrandMark size=\{38\} \/>/);
  assert.doesNotMatch(auth, /compactMarkInner/, "the #0b0716 inner plate is gone");
  assert.doesNotMatch(auth, /compactMark:/, "and so is the 42px gradient tile");
  /* The onboarding treatment: the mark alone, not inside a circular plate. */
  assert.match(auth, /<BrandMark size=\{markSize\} \/>/);
});

test("profile pictures are plain everywhere: no gradient ring", () => {
  const avatar = read("components/Avatar.tsx");
  assert.doesNotMatch(avatar, /LinearGradient/, "the identity chip paints no gradient ring");
  assert.match(avatar, /styles\.ring : styles\.plain/);

  const rail = read("components/home/HomePeopleRail.tsx");
  assert.doesNotMatch(rail.slice(rail.indexOf("orderedFriends.map"), rail.indexOf("profiles.map")), /GRADIENT_COLORS/, "the rail's friend faces are plain");
  assert.match(rail, /styles\.storyRingPlain/);

  const profile = read("screens/profile/ProfileScreen.tsx");
  /* Up to the camera badge — that badge IS a brand-ramp control and stays one. */
  const start = profile.indexOf("style={styles.avatarRingWrap}");
  const identity = profile.slice(start, profile.indexOf("<LinearGradient", start));
  assert.doesNotMatch(identity, /GRADIENT_COLORS|LinearGradient/, "the profile header's face is not ringed in the brand ramp");
  assert.match(identity, /styles\.avatarInner/, "the 3px geometry is kept for a future story ring");
  assert.match(profile, /style=\{styles\.cameraBadge\}/, "the change-photo control keeps the brand ramp");

  const drawerAvatar = read("components/feed/FeedAvatar.tsx");
  assert.doesNotMatch(drawerAvatar, /CssLinearGradient/);
});
