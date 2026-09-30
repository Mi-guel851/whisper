/**
 * Guards for the landing page wearing the app's ONE global gradient.
 *
 * The product has a single brand ramp — the welcome artwork's Start-button
 * combo, cyan `#22d3ee` → blue `#3b82f6` → purple `#a855f7`, declared once as
 * `--brand-gradient` in globals.css and once as `BRAND_GRADIENT` in
 * whisper-native/lib/theme.ts. The landing used to be the exception: it
 * declared a campaign palette of its own (violet `#6c3bff`, magenta `#d946ef`,
 * ember `#f97316`) on `.landing-dark-theme`, so the first page a visitor saw
 * ran a different ramp from every screen behind the login.
 *
 * The contract now: the landing keeps its always-dark surfaces, and inherits
 * the global accent set and blobs untouched. Every assertion below pins one
 * clause of that, so a future edit cannot quietly reintroduce a second ramp.
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

const [globals, landing, hero, features, phoneMockup, nativeTheme, gradientText] = await Promise.all([
  read("app/globals.css"),
  read("app/page.tsx"),
  read("components/Hero.tsx"),
  read("components/Features.tsx"),
  read("components/PhoneMockup.tsx"),
  read("whisper-native/lib/theme.ts"),
  read("whisper-native/components/GradientText.tsx"),
]);

function ok(name, check) {
  assert.ok(check, name);
  console.log(`  ok   ${name}`);
}

/* The block body of the first rule that declares the landing scope. The landing
   is scoped twice in globals.css — the shared `.public-profile-theme,
   .landing-dark-theme` token block, and the handful of landing-only rules that
   follow it. Both are checked. */
function blockAfter(marker) {
  const start = globals.indexOf(marker);
  assert.ok(start >= 0, `${marker} is in globals.css`);
  const open = globals.indexOf("{", start);
  let depth = 0;
  for (let i = open; i < globals.length; i += 1) {
    if (globals[i] === "{") depth += 1;
    if (globals[i] === "}") depth -= 1;
    if (depth === 0) return globals.slice(open, i + 1);
  }
  throw new Error(`unterminated block for ${marker}`);
}

console.log("the brand ramp is declared once, at the root");

ok(
  "there is exactly one --brand-gradient, 135deg over cyan, blue and purple",
  /--brand-gradient: linear-gradient\(135deg, #22d3ee, #3b82f6, #a855f7\);/.test(globals)
);
ok(
  "the primary button rides it",
  /\.premium-button-primary \{[^}]*background: var\(--brand-gradient\);/.test(globals)
);
ok(
  "the marketing surfaces — accent fills and gradients — ride it too",
  /\.theme-accent-gradient,\n\.premium-gradient \{\n  background: var\(--brand-gradient\);/.test(globals)
);

console.log("\nthe landing declares no ramp of its own");

const landingTokens = blockAfter(".public-profile-theme,\n.landing-dark-theme {");
for (const token of ["--theme-accent-purple", "--theme-accent-pink", "--theme-accent-from", "--theme-accent-to", "--brand-cyan", "--theme-blob-1", "--theme-blob-2", "--theme-blob-3"]) {
  ok(
    `the landing does not override ${token}`,
    !landingTokens.includes(`${token}:`)
  );
}
ok(
  "…so it inherits the dark island set, which is the global set",
  /:root,\n\[data-surface="dark"\] \{/.test(globals) &&
    /--theme-accent-from:    #22d3ee;/.test(globals) &&
    /--theme-accent-to:      #a855f7;/.test(globals)
);
ok(
  "the landing is still signed up as an always-dark island",
  /data-surface="dark"/.test(landing) && /landing-dark-theme/.test(landing)
);
ok(
  "the campaign ramp is gone from globals.css",
  !/#6c3bff/i.test(globals) && !/#d946ef/i.test(globals) && !/linear-gradient\(95deg, #6c3bff/.test(globals)
);
ok(
  "the landing keeps its surfaces (it is not simply the app's black)",
  /--theme-bg: #08080f;/.test(landingTokens) && /--theme-surface: #0e0e1a;/.test(landingTokens)
);
ok(
  "the eyebrow takes the ramp's leading stop, not a second palette",
  /\.landing-dark-theme \.eyebrow \{ color: var\(--theme-accent-from\); \}/.test(globals)
);

console.log("\nthe landing art is painted from the global ramp");

ok(
  "the trust pill's avatars are the ramp's three stops",
  /\{ letter: "A", background: "#22d3ee" \}/.test(hero) &&
    /\{ letter: "R", background: "#3b82f6" \}/.test(hero) &&
    /\{ letter: "M", background: "#a855f7" \}/.test(hero)
);
ok(
  "the device bloom behind the hero is cyan into the ramp's purple",
  /radial-gradient\(closest-side, rgba\(34, 211, 238, 0\.22\), rgba\(139, 92, 246, 0\.10\) 55%, transparent 75%\)/.test(hero)
);
ok(
  "the notification chip's ghost is cyan, not the old violet",
  /rgba\(34, 211, 238, 0\.16\)/.test(hero) && !/rgba\(108, 59, 255/.test(hero)
);
ok(
  "the anonymous-images tile is painted blue into the ramp's purple",
  /linear-gradient\(180deg, #0b1c3f 0%, #2563eb 45%, #7c3aed 78%, #0b0a1f 100%\)/.test(features)
);
ok(
  "the hero's device send control rides --brand-gradient",
  /\.phone-app-mic \{[\s\S]*?background: var\(--brand-gradient\);/.test(globals)
);
ok(
  "the device's outgoing bubble rides the ramp",
  /linear-gradient\(135deg, rgba\(34, 211, 238, 0\.95\), rgba\(59, 130, 246, 0\.9\) 55%, rgba\(168, 85, 247, 0\.85\)\)/.test(phoneMockup)
);

console.log("\nthe native landing ink is the same ramp");

ok(
  "BRAND_LANDING_GRADIENT is the global ramp, not a second palette",
  /export const BRAND_LANDING_GRADIENT = BRAND_GRADIENT;/.test(nativeTheme) &&
    !/"#6C3BFF"/i.test(nativeTheme)
);
ok(
  "the accent word still reads BRAND_LANDING_GRADIENT — as a ramp alias",
  /BRAND_LANDING_GRADIENT/.test(gradientText)
);

console.log("\nLANDING BRAND GRADIENT GUARDS PASSED");
