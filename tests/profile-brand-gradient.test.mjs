/**
 * The profile surfaces wear Whispers brand ramp — and nothing else.
 *
 * `/profile` and `/u/[username]` used to be the one corner of the app with a
 * palette of their own: an accent-purple cover plate (`#0f0a2e → #1a0a3e →
 * #0a1428` on the public page), a violet avatar halo, violet CTAs, violet
 * links, violet tabs. They are the brand ramp now — cyan #22d3ee → blue
 * #3b82f6 → purple #a855f7 — as ONE accent: the cover, the avatar ring, the
 * verified mark, the primary CTAs and the selected tab. Semantic status
 * colours (amber renew-soon, red block, green success) stay semantic.
 *
 * These read source, not pixels, so the second palette cannot creep back in
 * file by file — which is exactly how it got there.
 *
 * The rules it enforces:
 *
 *   1. There is one ramp, declared once, and the profile aliases it.
 *   2. The profile's derived values — cover plate, cover inks, the label ink —
 *      are `color-mix`es of a `--brand-*` stop and a `--theme-*` token.
 *   3. No `--theme-accent-*` accent survives anywhere on the profile surfaces,
 *      in CSS or in the components those pages render.
 *   4. Both profile routes carry the token-carrying class, so a shared link
 *      opens the same-coloured cover the owner sees.
 *   5. Native is the same story told in `lib/theme.ts`: the cover is derived
 *      from `BRAND_GRADIENT` (never its own violet stops) and the profile's
 *      type accents no longer read the legacy violet token.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");
/** Source without its comments — a history note may quote a colour the code
 *  no longer paints, and the guards are about what is painted. */
const code = (source) => source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

let failures = 0;
function ok(label, condition) {
  if (condition) {
    console.log("  ok  ", label);
  } else {
    failures += 1;
    console.log("  FAIL", label);
  }
}

const globals = read("app/globals.css");
const ownPage = read("app/profile/page.tsx");
const publicPage = read("app/people/[profileId]/ClientPage.tsx");
const shared = read("components/profile/ProfileShared.tsx");
const content = read("components/profile/ProfileContent.tsx");
const sendSheet = read("components/profile/SendWhisperSheet.tsx");
const optionsSheet = read("components/profile/ProfileOptionsSheet.tsx");

/* ── 1. one ramp ────────────────────────────────────────────────────────── */

console.log("the profile aliases the brand ramp; it does not declare one");

const rampDeclarations = globals.match(/--brand-gradient:\s*linear-gradient\(/g) ?? [];
ok("there is exactly one --brand-gradient", rampDeclarations.length === 1);
ok(
  "…and it is cyan → blue → purple at 135deg",
  /--brand-gradient: linear-gradient\(135deg, #22d3ee, #3b82f6, #a855f7\);/.test(globals)
);
ok(
  "the profile gradient is an alias of it, not a second ramp",
  /--profile-brand-gradient: var\(--brand-gradient\);/.test(globals)
);
ok(
  "the ink that sits on the ramp is one token",
  /--profile-brand-ink: #ffffff;/.test(globals)
);
ok(
  "the label ink folds the ramp's blue into the theme's text colour",
  /--profile-brand-blue-ink: color-mix\(in srgb, var\(--brand-blue\) 80%, var\(--theme-text\)\);/.test(
    globals
  )
);
/* The old violet plate and every hand-mixed wash it needed are gone. */
for (const dead of [
  "--profile-brand-cyan-wash",
  "--profile-brand-blue-wash",
  "--profile-brand-purple-wash",
  "--profile-brand-purple-ink",
  "--profile-brand-line",
]) {
  ok(`${dead} is not left behind as a dead token`, !globals.includes(`${dead}:`));
}
ok(
  "no fixed violet cover stops survive anywhere",
  !/#0f0a2e|#1a0a3e|#0a1428/.test(globals)
);

/* ── 2. the profile's tokens live on the profile, for both routes ───────── */

console.log("\nthe cover contract is declared on the surfaces that use it");

const tokenBlock = globals.slice(
  globals.indexOf(".own-profile-page,\n.profile-page {"),
  globals.indexOf(':root[data-theme="light"] .own-profile-page,')
);
ok("the shared block exists", tokenBlock.length > 0);
for (const token of [
  "--own-profile-brand-gradient: var(--profile-brand-gradient)",
  "--own-profile-brand-ink: var(--profile-brand-ink)",
  "--profile-cover-bg:",
  "--profile-cover-glow:",
  "--profile-cover-glow-secondary:",
  "--profile-cover-control-bg:",
  "--profile-cover-control-border:",
  "--profile-cover-control-ink:",
]) {
  ok(`the shared block carries ${token.split(":")[0]}`, tokenBlock.includes(token));
}
/* The own-profile rules below still read the older names — they are aliases of
   the shared block, not a second definition. */
for (const legacy of [
  "own-profile-cover-bg",
  "own-profile-cover-glow",
  "own-profile-cover-glow-secondary",
  "own-profile-cover-control-bg",
  "own-profile-cover-control-border",
  "own-profile-cover-control-ink",
]) {
  ok(
    `--${legacy} is an alias of the shared token`,
    tokenBlock.includes(`--${legacy}: var(--profile-cover-`)
  );
}
ok(
  "the cover plate is a mix of brand stops, in ramp order",
  /--profile-cover-bg:[\s\S]*?var\(--brand-purple\)[\s\S]*?var\(--brand-cyan\)[\s\S]*?var\(--brand-blue\)[\s\S]*?linear-gradient\(118deg,[\s\S]*?var\(--brand-blue\)[\s\S]*?var\(--brand-purple\)[\s\S]*?var\(--brand-cyan\)/.test(
    tokenBlock
  )
);
ok(
  "the light theme restates it rather than inheriting a night plate",
  /:root\[data-theme="light"\] \.own-profile-page,\s*:root\[data-theme="light"\] \.profile-page \{[\s\S]*?--profile-cover-control-ink:/.test(
    globals
  )
);
ok("the own page carries the class", /own-profile-page/.test(ownPage));
ok(
  "the public page carries the shared profile class",
  /className=\{`profile-page /.test(publicPage)
);
ok(
  "the profile ground is the app's canvas, not a bespoke plate",
  /\.own-profile-page,\n\.profile-page \{\n  position: relative;\n  min-height: 100dvh;\n  overflow-x: clip;\n  background: transparent;\n\}/.test(
    globals
  )
);
ok(
  "the public cover is the shared one, not its own gradient",
  !/linear-gradient\(120deg, #0f0a2e/.test(shared)
);
ok(
  "both appearances of the cover read --profile-cover-bg",
  (shared.match(/background: "var\(--profile-cover-bg\)"/g) ?? []).length === 1
);

/* ── 3. no accent purple on the profile surfaces ────────────────────────── */

console.log("\nthe old accent palette is gone from the profile");

/* Stop at the next named CSS section. The old end-marker never existed, so
   slice(..., -1) accidentally swept every later surface into a profile-only
   assertion (including the feed's new guest/signup popup). */
const profileStart = globals.indexOf("Owner profile refresh — local to /profile");
const profileEnd = globals.indexOf("LIGHT THEME: PAPER, NOT A COLOUR WASH", profileStart);
const profileSection = globals.slice(profileStart, profileEnd);
ok("the profile section is findable", profileStart >= 0 && profileEnd > profileStart && profileSection.length > 2000);
for (const dead of ["--theme-accent-purple", "--theme-accent-from", "--theme-accent-to"]) {
  ok(
    `${dead} is not referenced in the profile CSS`,
    !profileSection.includes(dead)
  );
}
ok(
  "the accent purple has no hand-written violet left behind it",
  !/#9c8bff|#7046e5|#7850e9|#8d5cf1/.test(profileSection)
);

for (const [name, source] of [
  ["ProfileShared", shared],
  ["ProfileContent", content],
  ["SendWhisperSheet", sendSheet],
  ["ProfileOptionsSheet", optionsSheet],
  ["the public profile", publicPage],
  ["the own profile", ownPage],
]) {
  ok(
    `${name} paints no --theme-accent-* accent`,
    !source.includes("var(--theme-accent-purple)") &&
      !source.includes("var(--theme-accent-from)") &&
      !source.includes("var(--theme-accent-to)")
  );
}
ok(
  "the avatar ring defaults to the ramp",
  shared.includes("var(--profile-avatar-accent, var(--profile-brand-gradient))")
);
ok(
  "the selected own-profile tab is the ramp fill",
  /background: isOwn[\s\S]{0,80}\? active[\s\S]{0,60}\? "var\(--own-profile-brand-gradient\)"/.test(
    content
  )
);
ok(
  "the verified row's badge is the ramp, and its wash is a brand mix",
  /state === "verified" \? "var\(--profile-brand-gradient\)"/.test(shared) &&
    /var\(--brand-blue\) 32%, transparent/.test(shared)
);

/* ── 4. the status colours are still status colours ─────────────────────── */

console.log("\nsemantic colour stays semantic");

ok(
  "renew-soon is still amber",
  /expiringSoon[\s\S]{0,120}var\(--theme-warning\)/.test(shared)
);
ok(
  "a block is still red",
  /theme-error/.test(optionsSheet)
);

/* ── 5. native tells the same story ─────────────────────────────────────── */

console.log("\nnative derives its cover from the shared ramp");

const nativeTheme = read("whisper-native/lib/theme.ts");
const nativeCover = read("whisper-native/components/profile/CoverBanner.tsx");
const nativeCoverArtwork = read("whisper-native/components/profile/ProfileCoverArtwork.tsx");
const nativeProfile = read("whisper-native/screens/profile/ProfileScreen.tsx");
const nativeBadge = read("whisper-native/components/VerifiedBadge.tsx");
const nativeTabs = read("whisper-native/components/profile/ProfileTabBar.tsx");
const nativeStats = read("whisper-native/components/profile/StatRow.tsx");

ok(
  "the native ramp is the web's ramp",
  /export const BRAND_GRADIENT: BrandGradient = \["#22D3EE", "#3B82F6", "#A855F7"\];/.test(
    nativeTheme
  )
);
ok(
  "alpha is derived from a token, so a tint cannot become a second palette",
  /export function withAlpha\(color: string, alpha: number\): string/.test(nativeTheme)
);
ok(
  "the cover artwork uses the shared brand ramp and adapts to the palette",
  /<ProfileCoverArtwork avatarUrl=\{avatarUrl\} \/>/.test(nativeCover) &&
    /BRAND_GRADIENT\[2\]/.test(nativeCoverArtwork) &&
    /const light = GLASS\.tint === "light";/.test(nativeCoverArtwork) &&
    /const mono = PALETTE_ID === "mono";/.test(nativeCoverArtwork)
);
ok(
  "the cover keeps no violet stops of its own",
  !/#0f0a2e|#1a0a3e|#0a1428/.test(code(nativeCoverArtwork))
);
ok(
  "the cover's base plate adapts for light, dark and monochrome themes",
  /const colors = mono \? \[[\s\S]*?light \? \[[\s\S]*?: \[/.test(nativeCoverArtwork)
);
ok(
  "the profile's type accents read the brand cyan, not the legacy violet",
  !/COLORS\.violet/.test(code(nativeProfile)) && !/COLORS\.violet/.test(code(nativeTabs))
);
ok(
  "the verified mark beside the name uses the shared seal with a legible check",
  /verifiedBadge \? <VerifiedBadge size=\{18\} official=\{officialIdentity\} userId=\{resolvedId\} \/>/.test(nativeProfile) &&
    /d=\{VERIFIED_MARK_PATH\}/.test(nativeBadge) && /fillRule="evenodd"/.test(nativeBadge) &&
    /fill=\{badgeType === "white" \? VERIFIED_WHITE : VERIFIED_BLUE\}/.test(nativeBadge)
);
ok(
  "the selected profile tab is a brand wash with the theme's own ink",
  /tabActive: \{[\s\S]{0,120}backgroundColor: COLORS\.cyanSoft[\s\S]{0,60}borderColor: COLORS\.cyan/.test(
    nativeTabs
  ) && /tabTextActive: \{[\s\S]{0,60}color: COLORS\.text,/.test(nativeTabs)
);
ok(
  "the stat separators are a brand tint",
  /withAlpha\(COLORS\.cyan, 0\.16\)/.test(nativeStats)
);

if (failures > 0) {
  console.log(`\n${failures} GUARD(S) FAILED`);
  process.exit(1);
}
console.log("\nPROFILE BRAND-GRADIENT GUARDS PASSED");

