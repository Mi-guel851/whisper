/**
 * THE PREMIUM BRAND MARK (2026-12-28), WEB.
 *
 * Three things were reported:
 *   1. the illustrated ghost PNG is toy-like — replace it with the new
 *      gradient speech-bubble mark everywhere it appears;
 *   2. the loader and the public feed's top bar should show the new mark;
 *   3. auth pages must show the mark WITHOUT the dark gradient tile around it.
 *
 * Plus the standing rule that goes with it: no gradient ring around a profile
 * picture anywhere, because that ring is the language a story ring will need.
 *
 * The app ICON (favicon, PWA manifest, launcher) is deliberately untouched, so
 * this file also pins that the mark is not what the icons point at.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { readdirSync } from "node:fs";
import path from "node:path";

const root = new URL("../", import.meta.url).pathname;
const read = (file) => readFileSync(path.join(root, file), "utf8");

/** Files under app/ and components/ that actually ship UI. */
const uiFiles = [];
const walk = (dir) => {
  for (const entry of readdirSync(path.join(root, dir), { withFileTypes: true })) {
    const rel = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(rel);
    else if (/\.(tsx|ts)$/.test(entry.name)) uiFiles.push(rel);
  }
};
walk("app");
walk("components");

test("the mark ships as a transparent PNG at the sizes the UI asks for", () => {
  const big = statSync(path.join(root, "public/brand-mark.png"));
  const small = statSync(path.join(root, "public/brand-mark-256.png"));
  assert.ok(big.size > 1000, "public/brand-mark.png exists and is a real image");
  assert.ok(small.size > 1000, "public/brand-mark-256.png exists for notifications/SHELL");

  /* PNG magic + alpha: the mark must sit on black chrome, a white card and the
     auth ground unchanged, so it cannot carry a baked background. */
  const header = readFileSync(path.join(root, "public/brand-mark.png")).subarray(0, 8);
  assert.equal(header.subarray(0, 4).toString("hex"), "89504e47", "PNG signature");
  const body = readFileSync(path.join(root, "public/brand-mark.png"));
  assert.equal(body[25], 6, "colour type 6 = truecolour with alpha");
});

test("no shipped UI still draws the illustrated ghost", () => {
  const offenders = uiFiles.filter((file) => read(file).includes("/ghost.png"));
  assert.deepEqual(offenders, [], "every UI reference points at /brand-mark.png");
});

test("the mark is where the brand speaks: header, loader, auth — never an account avatar", () => {
  assert.match(read("components/feed/FeedTopBar.tsx"), /src="\/brand-mark\.png"/);
  assert.match(read("components/BrandedLoader.tsx"), /src="\/brand-mark\.png"/);
  assert.match(read("components/Logo.tsx"), /src="\/brand-mark\.png"/);
  assert.match(read("components/SplashScreen.tsx"), /src="\/brand-mark\.png"/);
  /* The Creator Console identity that wore the mark as its avatar is
     deleted (202612310007/8): the official account is an ordinary profile
     and no account's face is the brand mark. */
  assert.equal(existsSync(path.join(root, "lib/creator.ts")), false, "creator identity constants are gone");
  /* The loader is the mark, sized to read inside the ring. */
  assert.match(read("components/BrandedLoader.tsx"), /src="\/brand-mark\.png" alt="" width=\{36\} height=\{36\}/);
});

test("the auth lockup has no dark gradient container around the mark", () => {
  const shell = read("components/auth/AuthShell.tsx");
  assert.match(shell, /src="\/brand-mark\.png"[\s\S]{0,200}className="auth-brand-mark"/);
  assert.doesNotMatch(shell, /auth-brand-mark-inner/, "the #0b0716 inner plate is gone");

  const css = read("app/globals.css");
  const mark = css.slice(css.indexOf(".auth-brand-mark {"), css.indexOf(".auth-brand-word {"));
  assert.doesNotMatch(mark, /background|border-radius|padding/, "`.auth-brand-mark` is the image, not a tile");
  assert.match(mark, /width: 44px/);
});

test("profile pictures are plain: no gradient ring on any avatar", () => {
  const css = read("app/globals.css");

  const feedRing = css.slice(css.indexOf(".feed-avatar-ring {"), css.indexOf(".feed-avatar-img {"));
  assert.doesNotMatch(feedRing, /gradient/, ".feed-avatar-ring carries no gradient");
  assert.match(feedRing, /background: transparent/);
  assert.match(feedRing, /padding: 1\.5px/, "the 1.5px geometry is kept so no face moves");

  const identityRing = css.slice(css.indexOf(".avatar-ring {"), css.indexOf(".avatar-core {"));
  assert.doesNotMatch(identityRing, /gradient/, ".avatar-ring (and its [data-online] state) has no gradient");

  const homeRing = css.slice(css.indexOf(".home-feed-avatar-ring {"), css.indexOf(".dashboard-feed-name {"));
  assert.doesNotMatch(homeRing, /gradient/, ".home-feed-avatar-ring has no gradient");

  assert.doesNotMatch(
    css.slice(css.indexOf(".chat-profile-avatar {"), css.indexOf(".chat-profile-avatar {") + 400),
    /var\(--brand-gradient\)/,
    "the in-chat profile sheet's face is plain"
  );

  /* The official-avatar chip styling went with the Creator Console: no
     avatar anywhere gets a special-case plate for one account. */
  assert.doesNotMatch(css, /\.feed-avatar-official|\.official-badge/, "official avatar styling is gone");
});

test("the discover rail and the profile header are plain too", () => {
  const discover = read("app/discover/page.tsx");
  const ring = discover.slice(discover.indexOf('className="rounded-full p-[2.5px]"'), discover.indexOf('className="rounded-full p-[2.5px]"') + 300);
  assert.match(ring, /background: "transparent"/);
  assert.doesNotMatch(ring, /brand-gradient/);

  const profile = read("components/profile/ProfileShared.tsx");
  const ringStart = profile.indexOf("profile-avatar-ring");
  const ringBlock = profile.slice(ringStart, ringStart + 600);
  assert.match(ringBlock, /style=\{\{ background: "transparent" \}\}/, "the profile avatar's 3px band is transparent");
  assert.doesNotMatch(ringBlock, /--profile-avatar-accent/, "no brand-gradient pad around the face");
  /* The camera button keeps the brand ramp — it is a control, not a face. */
  assert.match(profile, /--profile-avatar-accent, var\(--profile-brand-gradient\)/, "the camera control still reads as the brand");
});

test("app icons are untouched", () => {
  const manifest = read("app/manifest.ts");
  assert.doesNotMatch(manifest, /brand-mark/);
  const layout = read("app/layout.tsx");
  assert.doesNotMatch(layout, /brand-mark/, "no icon metadata was repointed at the mark");
});
