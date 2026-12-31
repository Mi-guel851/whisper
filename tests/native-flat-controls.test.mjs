import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const read = (file) => readFile(path.join(root, file), "utf8");

async function nativeSource(dir) {
  const files = [];
  for (const entry of await readdir(path.join(root, dir), { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...await nativeSource(file));
    else if (/\.(ts|tsx)$/.test(entry.name)) files.push(file);
  }
  return files;
}

// A shadow on an iOS view can silhouette its *contents*. Buttons and labels
// cannot safely rely on useStyles' top-level scrub alone: inline JSX styles and
// StyleSheet.create outside that hook bypass it. Audit all native UI sources.
const uiFiles = (await Promise.all([
  nativeSource("whisper-native/app"),
  nativeSource("whisper-native/components"),
  nativeSource("whisper-native/lib"),
]))
  .flat()
  // `lib/theme.ts` owns the scrubbing helpers themselves, and the one-shot send
  // animation keeps the web's celebration glow (`0 6px 22px
  // rgba(139,92,246,.45)`) on its plane — a transient overlay, not a control.
  // `lib/nativeTabBar.ts` passes `shadowColor` straight to UIKit's own tab host
  // (the dock is drawn by the OS, not by a React view), so its declaration is
  // platform chrome rather than an RN shadow this audit exists to catch.
  .filter((file) => file !== "whisper-native/lib/theme.ts" && file !== "whisper-native/components/PaperPlaneFlight.tsx" && file !== "whisper-native/lib/nativeTabBar.ts");
const shadowDeclaration = /\b(?:shadowColor|shadowOpacity|shadowRadius|shadowOffset|textShadow\w*|elevation)\s*:/;
/* One tiny text-only contrast halo belongs to readable chat content over bare
   media; it is not a control glow and removing it reduces legibility. */
const allowedMessageContrast = new Set([
  'textShadowColor: bubblePaint.ink === "#FFFFFF" || onScrim ? "rgba(0,0,0,0.9)" : "rgba(255,255,255,0.95)",',
  "textShadowOffset: { width: 0, height: 0 },",
  "textShadowRadius: 1.5,",
]);
// A line may raise a surface's z-order without painting a shadow: Android stacks
// by `elevation`, and the overlay layer hosting the drawer needs it. Only
// `elevation` may appear this way, and only when it mirrors a `zIndex`.
const zOrderOnly = /^\s*elevation:\s*\d+,\s*\/\/\s*mirrors zIndex\s*$/;
const isStackingElevation = (line) => {
  if (zOrderOnly.test(line)) return true;
  const zIndex = /\bzIndex:\s*(\d+)/.exec(line)?.[1];
  const elevation = /\belevation:\s*(\d+)/.exec(line)?.[1];
  return zIndex !== undefined && zIndex === elevation && /layer:/.test(line);
};
for (const file of uiFiles) {
  const source = await read(file);
  const offenders = source.split("\n").filter((line) => {
    if (!shadowDeclaration.test(line)) return false;
    if (isStackingElevation(line)) return false;
    if (file === "whisper-native/components/profile/ProfileSurface.tsx" && line.trim() === "? { elevation: 1 }") return false;
    return !(file === "whisper-native/app/conversation.tsx" && allowedMessageContrast.has(line.trim()));
  });
  assert.equal(offenders.length, 0, `${file} reintroduces a text/control shadow: ${offenders.join(" ")}`);
}
// The overlay layer the drawer now lives in is a z-order-only elevation.
const overlayHost = await read("whisper-native/components/OverlayHost.tsx");
assert.match(overlayHost, /zIndex: 90,\n\s*elevation: 90, \/\/ mirrors zIndex/);
assert.match(overlayHost, /pointerEvents="none"/);

const theme = await read("whisper-native/lib/theme.ts");
assert.match(theme, /export const FLAT_CONTROL: ViewStyle = \{[\s\S]*?shadowOpacity: 0,[\s\S]*?elevation: 0,/);
assert.match(theme, /export const FLAT_TEXT: TextStyle = \{[\s\S]*?textShadowColor: "transparent",[\s\S]*?textShadowRadius: 0,/);
assert.match(theme, /export function popupShadow\(\): ViewStyle \{[\s\S]*?shadowOpacity: GLASS\.tint === "dark" \? 0\.14 : 0\.09,[\s\S]*?shadowRadius: 6,[\s\S]*?elevation: 0,/);
assert.match(theme, /return useMemo\(\(\) => \{const styles=scrubGlow\(make\(\)\);return popup\?borderlessPopupStyles\(styles\):styles;\}, \[make, version, popup\]\)/);

for (const file of [
  "whisper-native/components/GradientButton.tsx",
  "whisper-native/components/ui/AuthButton.tsx",
  "whisper-native/components/FabButton.tsx",
  "whisper-native/components/SocialIcon.tsx",
]) {
  assert.match(await read(file), /FLAT_CONTROL/, `${file} must protect caller-supplied styles`);
}
for (const file of [
  "whisper-native/components/GradientText.tsx",
  "whisper-native/components/ui/GlowInput.tsx",
  "whisper-native/components/ui/SparkTextInput.tsx",
]) {
  assert.match(await read(file), /FLAT_TEXT/, `${file} must protect caller-supplied text styles`);
}
for (const file of [
  "whisper-native/components/Sheet.tsx",
  "whisper-native/screens/InboxScreen.tsx",
]) {
  const source = await read(file);
  const popupSurface = file.endsWith("Sheet.tsx")
    ? /borderlessPopupStyle\(\[styles\.dialog, popupShadow\(\)/
    : /pointerEvents="none" style=\{borderlessPopupStyle\(\[styles\.\w+Depth, popupShadow\(\)\]\)\}/;
  assert.match(source, popupSurface, `${file} must keep popup shadow on its surface, not controls`);
}
assert.doesNotMatch(await read("whisper-native/app/(auth)/onboarding.tsx"), /MaskedView|SweepText/,
  "native headline must not paint a moving bright band through text");

// The caret feedback is intentionally OUT OF SCOPE. Check both native startup
// paths and both input variants so a future flat-text pass cannot silence it.
const layout = await read("whisper-native/app/_layout.tsx");
/* One mount point now that the duplicated root PaystackProvider ternary is
   gone: the sparks still render on every screen, once. */
assert.equal(layout.match(/<TypingSparks\s*\/>/g)?.length, 1);
for (const file of ["whisper-native/components/ui/GlowInput.tsx", "whisper-native/components/ui/SparkTextInput.tsx"]) {
  assert.match(await read(file), /emit(?:SparkAtCaret|TypingSpark)\(/, `${file} must keep its caret sparks`);
}

/* ------------------------------------------------------------------ */
/* One brand ramp, shared by the site and the app                     */
/* ------------------------------------------------------------------ */

// The web paints every primary button `.premium-button-primary {
// background: var(--brand-gradient) }` — one token, the welcome artwork's
// Start-button combo, cyan → blue → purple. Native must resolve the *same*
// three stops from `lib/theme.ts`, in both palettes, at the same 135° angle —
// and must not darken its own ramp for light mode to invent a "readable"
// variant.
const webCss = await read("app/globals.css");
/** The nth declaration of a token in globals.css: 1st = dark, 2nd = light. */
const cssHex = (name, occurrence = 1) => {
  const all = [...webCss.matchAll(new RegExp(`--${name}:\\s*(#[0-9a-f]{6})`, "gi"))];
  assert.ok(all.length >= occurrence, `globals.css must declare --${name} ${occurrence}×`);
  return all[occurrence - 1][1].toUpperCase();
};
const premiumRule = webCss.match(/\.premium-button-primary \{[^}]*\}/s);
assert.ok(premiumRule, ".premium-button-primary is gone from the site");
assert.match(premiumRule[0], /background: var\(--brand-gradient\)/,
  "the web's primary button must ride the one brand ramp");
assert.match(premiumRule[0], /color: #ffffff/, "…and its flat white label");

const tokenRamp = webCss.match(/--brand-gradient:\s*linear-gradient\(135deg,\s*(#[0-9a-f]{6}),\s*(#[0-9a-f]{6}),\s*(#[0-9a-f]{6})\)/i);
assert.ok(tokenRamp, "globals.css must declare the three-stop brand ramp");
const webRamp = [tokenRamp[1], tokenRamp[2], tokenRamp[3]].map((hex) => hex.toUpperCase());
assert.deepEqual(webRamp, [cssHex("theme-accent-from"), "#3B82F6", cssHex("theme-accent-to")],
  "the ramp's ends are the dark theme's own accent pair");
const nativeRamp = (name) => {
  const m = theme.match(new RegExp(`export const ${name}: BrandGradient = \\[\\s*"(#[0-9A-Fa-f]{6})",\\s*"(#[0-9A-Fa-f]{6})",\\s*"(#[0-9A-Fa-f]{6})",?\\s*\\]`));
  assert.ok(m, `lib/theme.ts must export ${name} as the three-stop brand ramp`);
  return [m[1].toUpperCase(), m[2].toUpperCase(), m[3].toUpperCase()];
};
assert.deepEqual(nativeRamp("BRAND_GRADIENT"), webRamp,
  "the native brand ramp must equal the web's --brand-gradient");
assert.doesNotMatch(theme, /BRAND_GRADIENT_LIGHT|export const LIGHT/,
  "no light theme remains — dark coloured + mono only");
assert.match(theme, /export const BRAND_LANDING_GRADIENT = BRAND_GRADIENT;/,
  "the landing rides the one ramp too — it is not a second palette");
assert.match(theme, /gradientPrimary: BRAND_GRADIENT,/);
// The ramp is read along the CSS gradient's own line, not horizontally.
assert.match(theme, /export const GRADIENT_START = \{ x: 0, y: 0 \}/);
assert.match(theme, /export const GRADIENT_END = \{ x: 1, y: 1 \}/);
// `applyPalette` rebinds both ramp exports, so a screen cannot keep a stale ramp
// after a theme flip, and the retired `GRADIENT_TEXT` follows the *button* ramp
// rather than carrying an ink of its own.
assert.match(theme, /GRADIENT_COLORS = palette\.gradientPrimary;/);
assert.match(theme, /GRADIENT_TEXT = palette\.gradientPrimary;/);
assert.doesNotMatch(theme, /gradientText:/, "the palette must no longer define a separate text ramp");
// Button ink is the theme's `--…-contrast`, DARK on the coloured ramp:
// white on its cyan stop is 1.81:1, #05050A clears AA on every stop
// (tests/mono-contrast.test.mjs computes the ratios).
for (const palette of ["DARK", "MONO"]) {
  const block = theme.match(new RegExp(`export const ${palette}: [A-Za-z]+ = \\{([\\s\\S]*?)\\n\\};`));
  assert.ok(block, `${palette} palette is missing from lib/theme.ts`);
  assert.match(block[1], palette === "DARK" ? /contrast: "#05050A"/ : /contrast: "#0F1419"/,
    `${palette} must keep AA ink on a brand ramp`);
}
// Shared controls read the ramp from the palette rather than re-declaring it.
// The tab dock is not on this list: since the native-tabs redesign it hands the
// OS control palette-selected/idle colours (tabBarPalette) instead of painting
// a LinearGradient of its own — asserted in the dock section below.
for (const file of [
  "whisper-native/components/GradientButton.tsx",
  "whisper-native/app/friends.tsx",
]) {
  assert.match(await read(file), /colors=\{GRADIENT_COLORS\}|colors=\{inactive \? [^\n]+ : GRADIENT_COLORS\}|colors=\{\.\.\.GRADIENT_COLORS\}/,
    `${file} must paint its controls with the brand ramp`);
}
/* AuthButton is the redesign exception, like web --auth-gradient: the mockup
   ramp #06b6d4→#8b5cf6 on the solid dark material, brand ramp on light. */
assert.match(await read("whisper-native/components/ui/AuthButton.tsx"),
  /colors=\{chrome\.solid \? \[\.\.\.chrome\.ctaColors\] : GRADIENT_COLORS\}/,
  "auth CTA paints the mockup ramp on dark, brand ramp on light");
assert.match(await read("whisper-native/lib/authTheme.ts"), /ctaColors: \["#06b6d4", "#8b5cf6"\]/,
  "the auth ramp stops are the approved mockup stops");
const dockLayout = await read("whisper-native/app/(tabs)/_layout.tsx");
assert.match(dockLayout, /const palette = tabBarPalette\(\);/,
  "the dock's colours come from the shared themed palette");

/* ------------------------------------------------------------------ */
/* Flat ink: text is never painted with a ramp, on native             */
/* ------------------------------------------------------------------ */

// The single lever: `GradientText` is now a plain `<Text>`, and the only painted
// ink left in the app is `AccentText`, which mirrors the web's landing ramp.
const gradientText = await read("whisper-native/components/GradientText.tsx");
assert.match(gradientText, /style=\{\[styles\.text, onLightSurface && styles\.onLightSurface, style, FLAT_TEXT\]\}/);
assert.match(gradientText, /BRAND_LANDING_GRADIENT/);
assert.doesNotMatch(gradientText, /<MaskedView|import MaskedView|interpolateInk|withRepeat/,
  "flat ink must not keep the old masked, sweeping ramp");
// Native never has gradient text — except where the web itself has it, and the
// web only has it for marketing headlines. So no call site renders
// `<GradientText>` any more; the one accent word reads `AccentText`.
for (const file of [...(await nativeSource("whisper-native/app")), ...(await nativeSource("whisper-native/components"))]) {
  if (file.endsWith("components/GradientText.tsx")) continue;
  assert.doesNotMatch(await read(file), /<GradientText/, `${file} must not paint text with a ramp`);
}
// The welcome scene IS the original brand artwork: its pictured Start pill
// and portrait ring are not substitute controls. Its accessible tap target
// still covers the pill's measured WELCOME_BUTTON region; only an emergency
// fallback paints that gradient in code.
assert.match(await read("whisper-native/app/(auth)/onboarding.tsx"), /WELCOME_BUTTON/,
  "the pictured Start pill keeps its measured touch region");

// Every *painted control* must read the brand pair, not a screen-local ramp.
// Literal colour arrays are only allowed where the web itself paints something
// other than the brand: the landing ink (the paper plane), a dark scrim, and a
// share preview. rgba washes are background light, not a button, so they pass.
const ALLOWED_LITERAL_FILLS = new Set([
  "whisper-native/components/PaperPlaneFlight.tsx", // BRAND_INK_GRADIENT, the landing's 3-stop ink
  "whisper-native/components/ShareMessageCard.tsx", // a share preview, painted per message
  "whisper-native/components/ProfileShareStory.tsx", // the profile share artwork
  "whisper-native/components/calls/InCallSheet.tsx", // a dark scrim
  "whisper-native/components/home/HomeHero.tsx", // the web hero's surface (#170a2c → #120722)
  "whisper-native/app/(auth)/onboarding.tsx", // the welcome scene's emergency fallback
]);
for (const file of [...(await nativeSource("whisper-native/app")), ...(await nativeSource("whisper-native/components"))]) {
  const source = await read(file);
  for (const m of source.matchAll(/colors=\{(\[[^\]]*\])\}/g)) {
    if (!m[1].includes("#")) continue;
    assert.ok(ALLOWED_LITERAL_FILLS.has(file), `${file} hard-codes a gradient ramp: colors={${m[1]}}`);
  }
}

// The drawer's token table mirrors CSS custom properties; it must equal the
// theme it claims, in both palettes, so a light drawer cannot drift back to the
// dark theme's cyan.
const drawerTokensSource = await read("whisper-native/components/feed/drawerTokens.ts");
for (const name of ["theme-accent-purple", "theme-accent-pink", "theme-accent-from", "theme-accent-to", "theme-accent-contrast"]) {
  for (const occurrence of [1, 2]) {
    assert.ok(drawerTokensSource.includes(cssHex(name, occurrence).toLowerCase()),
      `drawerTokens must carry ${cssHex(name, occurrence)} for --${name}`);
  }
}
console.log("ONE BRAND RAMP AND FLAT NATIVE INK GUARDS PASSED");

// Web and Capacitor styling stay outside this change; the native-only tokens
// and views above carry the flat controls and the shared ramp instead.
// Pin/read/block must occupy three *horizontal* rows like the web's 192px
// anchored menu. Fixed icon space + explicit label margin avoids Android's
// gap/shrink rendering an icon over the text. The modal remains dismissable
// and Block still goes through confirmation rather than executing on tap.
const webMenu = await read("components/inbox/InboxChatMenu.tsx");
const nativeMenu = await read("whisper-native/screens/InboxScreen.tsx");
assert.match(webMenu, /w-48 overflow-hidden rounded-2xl border p-1/);
assert.match(webMenu, /flex min-h-11 w-full items-center gap-3 rounded-xl px-3 py-2\.5/);
assert.match(nativeMenu, /const menuWidth = 192;/);
// REVERSED 2026-09-30, on the device report: a long press on an inbox row
// flashed a cut sliver that vanished on the next tap. The anchor came from the
// press event's `pageX/pageY`, and a half coordinate turned the placement
// arithmetic into `NaN` — a zero-size card at the screen edge. The row is
// measured instead (`measureInWindow` on an already-mounted view — one native
// call, no layout pass), the pair is validated, and the placement is clamped
// so no anchor can put the card off screen. The latency this guard used to
// protect is unchanged: the menu still opens on the press, not after a wait.
assert.match(nativeMenu, /node\.measureInWindow\(\(x, y, rowWidth, rowHeight\) => \{/);
assert.match(nativeMenu, /(?:if \(Number\.isFinite\(x\) && Number\.isFinite\(y\)\)|const valid = \[x, y, rowWidth, rowHeight\]\.every\(Number\.isFinite\))/);
assert.match(nativeMenu, /const anchored = Boolean\(point && Number\.isFinite\(point\.x\) && Number\.isFinite\(point\.y\)\);/);
assert.doesNotMatch(nativeMenu, /nativeEvent\.page[XY]/, "the menu must not place itself from raw touch coordinates");
assert.match(nativeMenu, /menuSurface: \{[\s\S]*?borderRadius: 16,[\s\S]*?borderWidth: 1,[\s\S]*?padding: 4,[\s\S]*?backgroundColor: COLORS\.surfaceSolid,/);
assert.match(nativeMenu, /menuOption: \{[\s\S]*?minHeight: 44,[\s\S]*?flexDirection: "row",[\s\S]*?paddingHorizontal: 12,/);
assert.match(nativeMenu, /menuIconSlot: \{ width: 16, height: 16, flexShrink: 0,/);
assert.match(nativeMenu, /menuOptionLabel: \{[\s\S]*?flex: 1,[\s\S]*?minWidth: 0,[\s\S]*?marginLeft: 12,/);
// Border + card padding + row padding, then the icon column and gap leave
// 130pt of uninterrupted label space within the web's 192pt card.
const labelSpace = 192 - 2 * (1 + 4 + 12) - 16 - 12;
assert.equal(labelSpace, 130);
assert.match(nativeMenu, /numberOfLines=\{1\}[\s\S]*?style=\{\[styles\.menuOptionLabel/);
assert.doesNotMatch(nativeMenu, /menuBlur|menuWash/);
assert.match(nativeMenu, /icon=\{blocked \? "shield-checkmark-outline" : "shield-outline"\}/);
assert.match(nativeMenu, /const chooseBlockAction[\s\S]*?closeMenu\(\);[\s\S]*?setBlockPrompt\(/);
assert.match(nativeMenu, /onPress=\{onClose\}/);

console.log("NATIVE FLAT SHADOWS, BRAND-RAMP CONTROLS AND INBOX MENU GUARDS PASSED (caret sparks intact)");

// Theme-level secondary fills must be OPAQUE: an unblurred translucent button
// still shows the glass behind it, especially on Android. The surfaces below
// are controls; retain blur on separate, non-interactive cards and popups.
assert.match(theme, /buttonSecondary: \{ intensity: 0, bg: "#111114", border:/);
assert.match(theme, /buttonSecondary: \{ intensity: 0, bg: "#FFFFFF", border:/);
const [buttons, discover, feed, dms, toast, reactions, streak, cover, profileTabs, profileScreen] = await Promise.all([
  read("whisper-native/components/GradientButton.tsx"),
  read("whisper-native/app/(tabs)/discover.tsx"),
  read("whisper-native/app/(tabs)/feed.tsx"),
  read("whisper-native/screens/InboxScreen.tsx"),
  read("whisper-native/lib/toast.tsx"),
  read("whisper-native/components/chat/MessageActionMenu.tsx"),
  read("whisper-native/components/home/StreakChip.tsx"),
  read("whisper-native/components/profile/CoverBanner.tsx"),
  read("whisper-native/components/profile/ProfileTabBar.tsx"),
  read("whisper-native/screens/profile/ProfileScreen.tsx"),
]);
assert.doesNotMatch(buttons, /<BlurView|import \{ BlurView \}/);
assert.match(buttons, /<(?:View|GlassSurface).*?style=\{styles\.glass\}>/);
assert.doesNotMatch(discover, /<BlurView|<GlassCard|<SoftGlow/);
assert.match(discover, /<Text style=\{styles\.featureLabel\}/);
assert.match(discover, /<Text style=\{styles\.legalLabel\}/);
/* 2026-12-27 — the home carries no gradient chrome at all: the section-head
   "View all" pill was the last ramp on this screen and it is now a muted
   footer link drawn with plain text. */
assert.doesNotMatch(feed, /<LinearGradient/);
assert.doesNotMatch(feed, /fabBlur|fabIcon/);
assert.match(dms, /<View style=\{styles\.card\}>/);
assert.doesNotMatch(dms, /<BlurView/);
/* The toast is one Apple-style short opaque capsule (2026-12-24): matches the
   web's compact frosted pill, with a popup shadow, never a BlurView. */
assert.match(toast, /<View style=\{\[styles\.pill,[\s\S]{0,160}?popupShadow\(\)\]\}>/);
assert.doesNotMatch(toast, /<BlurView|pillSheen/);
/* The reaction strip and the menu card are OPAQUE controls (the fast-popup
   pass): a live blur behind every glyph cost a second full-window pass on top
   of the backdrop, so the pill and the card are plain Views — the menu's only
   BlurView is the backdrop layer, mounted behind them one frame late. */
assert.match(reactions, /<View style=\{\[styles\.emojiPill/);
assert.match(reactions, /<View style=\{\[styles\.card/);
assert.doesNotMatch(reactions.slice(reactions.indexOf("const pill ="), reactions.indexOf("const card =")), /<BlurView/);
assert.doesNotMatch(reactions.slice(reactions.indexOf("const card ="), reactions.indexOf("if (!mounted)")), /<BlurView/);
assert.doesNotMatch(streak + cover + profileTabs, /<BlurView/);
/* Labels that used to be painted with a ramp are the theme's own ink now. The
   daily-streak chip was rebuilt to the web dashboard's own (`StreakChip` +
   `StreakCard`), so what this pins is the contract that survived that port: the
   day count is a flat literal on the hero card, never a gradient fill. */
assert.match(streak, /<Text style=\{styles\.chipDay\}>/);
/* The chip's ink is the theme's now — a flat token, still never a gradient
   fill — because the hero card it sits on follows the theme too. */
assert.match(streak, /chipDay: \{ color: COLORS\.text,/);
assert.match(cover, /<Text style=\{styles\.editText\}/);
assert.match(cover, /editText: \{[\s\S]*?color: "#ffffff",/);
assert.match(profileTabs, /<Text style=\{\[styles\.tabText, isActive && styles\.tabTextActive,[\s\S]*?isActive && appearance === "own" && \{ color: COLORS\.contrast \}\]\}/);
assert.match(profileTabs, /tabTextActive: \{[\s\S]*?color: COLORS\.text,/);
assert.match(profileScreen, /profileEmptyCard: \{[\s\S]*?backgroundColor: "transparent"/,
  "the profile empty state stays a flat, non-interactive surface");
console.log("OPAQUE NATIVE CONTROL SURFACES AND FLAT LABEL GUARDS PASSED");

// Expo's drawer is the web's width, and it is mounted for the life of the app.
// The panel takes `min(22rem, 100vw − 0.75rem)` from `.feed-drawer` — the same
// 352pt the site caps at, with a 12pt gutter left tappable on a 320pt phone —
// and it opens on the tap itself rather than after a modal window appears.
const drawer = await read("whisper-native/components/feed/FeedDrawer.tsx");
const constant = (name) => {
  const match = drawer.match(new RegExp(`(?:export )?const ${name} = (\\d+);`));
  assert.ok(match, `${name} is missing`);
  return Number(match[1]);
};
const maxWidth = constant("DRAWER_MAX_WIDTH");
const edgeGap = constant("DRAWER_EDGE_GAP");
assert.equal(maxWidth, 352, "the drawer is the web's 22rem, not a native rail");
assert.equal(edgeGap, 12, "…less the site's 0.75rem gutter");
assert.match(drawer, /const panelWidth = Math\.max\(0, Math\.min\(DRAWER_MAX_WIDTH, windowWidth - DRAWER_EDGE_GAP\)\);/);
const widthFor = (screenWidth) => Math.max(0, Math.min(maxWidth, screenWidth - edgeGap));
assert.deepEqual([320, 360, 390, 430, 768].map(widthFor), [308, 348, 352, 352, 352]);
for (const width of [320, 360, 390, 430, 768]) {
  const panelWidth = widthFor(width);
  assert.ok(panelWidth <= maxWidth);
  assert.ok(width - panelWidth >= edgeGap, `${width}pt needs a tappable dismissal strip`);
}
assert.match(drawer, /const compact = panelWidth <= COMPACT_MAX_WIDTH;/);
assert.match(drawer, /<FeedDiscovery[\s\S]*?compact=\{compact\}/);
// No Modal, no deferred mount: the layer is always there, and `visible` only
// retargets a shared value that already exists.
assert.doesNotMatch(drawer, /from "react-native"[^;]*?Modal|<Modal|onShow=|setMounted|mountedRef/,
  "a native Modal window is what made the drawer arrive late and stop short");
assert.match(drawer, /const dragStart = useSharedValue\(0\);/);
assert.match(drawer, /transform: \[\{ translateX: drawerSlide\.value \}\]/);
// THE TRAVEL IS NOT THE COMPONENT'S TO START (2026-10): the panel's x lives in
// a module the store retargets synchronously — on the tap's own turn, before
// React re-renders the panel — so no render sits between the tap and the first
// animated frame. Still a shared value on the UI thread, still no Modal.
assert.match(drawer, /import \{[\s\S]*?drawerScrim,[\s\S]*?drawerSeated,[\s\S]*?drawerSlide,[\s\S]*?setDrawerPanelWidth,[\s\S]*?setDrawerReducedMotion,[\s\S]*?\} from "@\/lib\/feedDrawerMotion";/);
// The seated gate: the panel stays invisible until the motion module has
// parked it shut once — and since the 2026-10-24 fix the slide is also BORN
// parked far off-screen (`drawerRestingX(false, 0)`), never at the open x, so
// a cold start can never paint the panel standing open (that was the
// "drawer shows itself at launch / refuses to go away" glitch).
assert.match(drawer, /opacity: drawerSeated\.value/);
assert.match(await read("whisper-native/lib/feedDrawerMotion.ts"), /if \(next > 0\) drawerSeated\.value = 1;/);
assert.match(drawer, /setDrawerPanelWidth\(panelWidth\)/);
const drawerMotion = await read("whisper-native/lib/feedDrawerMotion.ts");
assert.match(drawerMotion, /export const drawerSlide = makeMutable\(drawerRestingX\(false, 0\)\);/);
assert.match(await read("whisper-native/lib/feedDrawerMotionCore.ts"), /return width > 0 \? -width : -DRAWER_PARK_FAR;/);
assert.match(drawerMotion, /withSpring\(plan\.x, \{ \.\.\.SPRINGS\.sheet, velocity \}/);
assert.match(await read("whisper-native/lib/feedDrawerStore.ts"), /retargetMotion\(true\);/);
// Native tracks the finger within the panel bounds, then uses the web's
// release thresholds and shared spring/tween motion to settle the drawer.
assert.equal(constant("DRAWER_DISMISS_DISTANCE"), 80);
assert.equal(constant("DRAWER_DISMISS_VELOCITY"), 420);
assert.match(drawer, /drawerSlide\.value = Math\.max\(-panelWidth, Math\.min\(0, dragStart\.value \+ event\.translationX\)\);/);
assert.match(drawer, /drawerSlide\.value < -DRAWER_DISMISS_DISTANCE \|\| event\.velocityX < -DRAWER_DISMISS_VELOCITY/);
assert.match(drawer, /animateDrawer\(!dismiss, panelWidth, reducedMotion, event\.velocityX\)/);
// A closed drawer is inert and invisible to a screen reader, and Back closes it.
// Task 34: the LAYER intercepts for the whole engagement (open + the exit
// travel), so the second tap of a double-tap can never fall through to the
// feed under the sliding panel; the PANEL itself gates on `visible`, so its
// rows cannot fire twice mid-exit.
assert.match(drawer, /<Animated\.View pointerEvents=\{engaged \? "auto" : "none"\} style=\{\[styles\.layer, !engaged && \{ display: "none" \}\]\}>/);
assert.match(drawer, /pointerEvents=\{visible \? "auto" : "none"\}\s*\n\s*accessibilityViewIsModal=\{visible\}/);
assert.match(drawer, /accessibilityViewIsModal=\{visible\}/);
assert.match(drawer, /BackHandler\.addEventListener\("hardwareBackPress"/);
// The root layout owns the single instance, and the feed only writes to the
// store — that is what keeps the panel above the tab bar it can't escape from.
assert.match(layout, /<OverlayLayer>[\s\S]*?<FeedDrawer[\s\S]*?<\/OverlayLayer>/);
assert.match(layout, /import \{ FeedDrawer \} from "@\/components\/feed\/FeedDrawer";/);
assert.doesNotMatch(await read("whisper-native/app/(tabs)/feed.tsx"), /<FeedDrawer\b/,
  "the drawer is hosted once at the root, not by the screen it covers");
assert.match(await read("whisper-native/app/(tabs)/feed.tsx"), /openFeedDrawer\(\{ userId, question: dailyQuestion, spotlight, onOpenPost: focusPost \}\)/);
assert.match(await read("whisper-native/lib/feedDrawerStore.ts"), /export function openFeedDrawer/);
assert.match(await read("whisper-native/lib/feedDrawerStore.ts"), /export function closeFeedDrawer/);
assert.match(drawer, /if \(!settledOpen \|\| !userId\) return undefined;/);
assert.doesNotMatch(drawer, /badgeGlow|CssBoxShadow/, "drawer controls stay flat, as `[data-native]` makes them");
console.log("NATIVE FEED DRAWER WIDTH, ALWAYS-MOUNTED ENTRANCE AND SWIPE GUARDS PASSED");

// Native-stack screens render above root siblings on device. The button must
// live *inside* each focused screen (including the Profile tab), while the
// panel is owned once at the root so its transcript survives navigation.
const [rootLayout, globalAi, launcher, panel, profile] = await Promise.all([
  read("whisper-native/app/_layout.tsx"),
  read("whisper-native/components/GlobalWhispersAi.tsx"),
  read("whisper-native/components/WhispersAiLauncher.tsx"),
  read("whisper-native/components/WhispersAi.tsx"),
  read("whisper-native/screens/profile/ProfileScreen.tsx"),
]);
assert.equal((rootLayout.match(/<GlobalWhispersAiProvider>/g) ?? []).length, 1);
assert.match(rootLayout, /<GlobalWhispersAiProvider>[\s\S]*?<RootShell \/>/);
assert.match(rootLayout, /screenLayout=\{screenWithAssistant\}/);
assert.match(rootLayout, /<GlobalWhispersAiScreen>\{route\?\.name === "\(tabs\)" \? <TabSwipeNavigator>\{children\}<\/TabSwipeNavigator> : pushed\}<\/GlobalWhispersAiScreen>/);
assert.match(rootLayout, /<SwipeDownDismiss routeName=\{route\?\.name\}>[\s\S]{0,200}<SwipeBackScreen routeName=\{route\?\.name\}>[\s\S]{0,120}<SpringScreen instant/);
assert.doesNotMatch(rootLayout, /<GlobalWhispersAi \/>/, "the FAB must not be behind the stack");
assert.match(globalAi, /const focused = useIsFocused\(\);/);
assert.match(globalAi, /focused && userId && openAssistant && !assistantHiddenOn\(pathname\)/);
assert.match(globalAi, /<WhispersAiLauncher bottomOffset=\{bottomOffset\} onOpen=\{openAssistant\}/);
assert.match(globalAi, /<WhispersAi\s+key=\{\`\$\{userId\}:\$\{postContext\?\.postId \?\? "help"\}\`\}\s+postContext=\{postContext\}[\s\S]*?showLauncher=\{false\}\s+open=\{open && active\}/);
assert.match(globalAi, /if \(!active\) setOpen\(false\)/);
assert.match(globalAi, /"\/profile"/);
assert.match(globalAi, /const onFeed = [^;]+/);
assert.match(globalAi, /onTabs \? TAB_BAR_SPACE \+ 16/);
assert.doesNotMatch(globalAi, /if \(path === "\/profile"|if \(path === "\/\(tabs\)\/profile"/);
assert.match(launcher, /accessibilityRole="button"\s+accessibilityLabel="Ask Whispers AI"/);
assert.match(launcher, /colors=\{GRADIENT_COLORS\}/);
assert.match(launcher, /AsyncStorage\.setItem\(DRAG_KEY, JSON\.stringify\(next\)\)/);
assert.match(panel, /context: \{ \.\.\.\(contextPage \? \{ page: contextPage \} : \{\}\), \.\.\.\(postContext \? \{ postId: postContext\.postId \} : \{\}\) \}/);
assert.doesNotMatch(panel, /context: \{ page: "feed" \}/, "settings must not be described to the AI as the feed");
assert.doesNotMatch(profile, /aiOpen|<WhispersAi|accessibilityLabel="Open Whispers AI"|onAskAi=/,
  "Profile must not render a second launcher or panel");
// Exercise the actual route policy without importing React Native into Node.
const policySource = globalAi.slice(globalAi.indexOf("const HIDDEN_EXACT"), globalAi.indexOf("// Route labels exclude"))
  .replaceAll("pathname: string | null", "pathname")
  .replaceAll("): string", ")")
  .replaceAll("): boolean", ")")
  .replace("export function assistantHiddenOn", "function assistantHiddenOn");
const hiddenOn = new Function(`${policySource}\nreturn assistantHiddenOn;`)();
for (const route of [null, "/", "/login", "/(auth)/onboarding", "/create-whisper", "/conversation", "/call"]) {
  assert.equal(hiddenOn(route), true, `${route} must have no assistant launcher`);
}
for (const route of ["/feed", "/discover", "/dms", "/profile", "/(tabs)/profile", "/coins", "/settings", "/u"]) {
  assert.equal(hiddenOn(route), false, `${route} must allow a signed-in launcher`);
}
console.log("SIGNED-IN GLOBAL NATIVE WHISPERS AI SCREEN LAYER AND PROFILE DEDUP GUARDS PASSED");

/* ------------------------------------------------------------------ */
/* Bottom docks use themed chrome without sampling the backdrop        */
/* ------------------------------------------------------------------ */

const blurLib = await read("whisper-native/lib/blur.ts");
/* Real blur returned on 2026-10-06: the pop-up black screen was a material
   bug (three full-card compositing passes), not blur itself — the native
   popup-opacity suite now guarantees every pop-up paints an opaque surface
   underneath, so the blur is a layer, never the shell. What must NOT return
   is a dock sampling the Android backdrop on its own schedule (NAV_BLUR_METHOD)
   or a surface picking a different method than the central policy. */
assert.match(blurLib, /export const BLUR_METHOD: BlurMethod = "dimezisBlurView";/,
  "the blur policy stays the one real method, centrally declared");
assert.match(blurLib, /export const SHEET_BLUR_METHOD = BLUR_METHOD;/);
assert.match(blurLib, /export const POPUP_BLUR_METHOD = BLUR_METHOD;/);
assert.match(blurLib, /export const MODAL_BLUR_METHOD = BLUR_METHOD;/);
assert.doesNotMatch(blurLib, /NAV_BLUR_METHOD/,
  "docks must not opt back into Android backdrop sampling");
const tabLayout = await read("whisper-native/app/(tabs)/_layout.tsx");
/* THE DOCK IS THE PLATFORM'S OWN CONTROL (the native-tabs redesign):
   UITabBarController on iOS and BottomNavigationView on Android draw their own
   material; JS supplies only the palette colours and the shared platform props
   (`tabBarPlatformProps` — systemChromeMaterial on iOS, the opaque/native-host
   colors on Android). The Android blur arrives through the native host module
   (WhisperNativeTabBlur), never through a JS-side backdrop sampler. What stays
   banned is the raw `experimentalBlurMethod` sampling this suite exists to
   prevent — the old GlassSurface/activeScreenTarget dock is gone with the
   JS-drawn bar. */
assert.match(tabLayout, /const platformProps = tabBarPlatformProps\(Platform\.OS, translucent, nativeBlur\);/,
  "the dock's chrome comes from the shared platform props");
assert.match(tabLayout, /\{\.\.\.platformProps\}/,
  "the dock hands the platform host its own material props");
assert.match(tabLayout, /NativeModules\.WhisperNativeTabBlur/,
  "the Android blur is the shared native host module, not a JS sampler");
assert.doesNotMatch(tabLayout, /experimentalBlurMethod/,
  "the dock must not opt into Android backdrop sampling — raw Dimezis stays banned app-wide");
const friendsSource = await read("whisper-native/app/friends.tsx");
assert.doesNotMatch(friendsSource, /<BlurView|blurMethod=/,
  "the friends screen does not add a competing backdrop blur surface");

// No call site smuggles a blur method back as an inline string or a dock-only
// override: every BlurView reads the one shared policy in lib/blur.ts.
const nativeUiFiles = [
  ...(await nativeSource("whisper-native/app")),
  ...(await nativeSource("whisper-native/components")),
  ...(await nativeSource("whisper-native/screens")),
];
for (const file of nativeUiFiles) {
  const source = await read(file);
  assert.doesNotMatch(source, /experimentalBlurMethod=(?!\{)/,
    `${file} must read the blur method from @/lib/blur, not inline it`);
  assert.doesNotMatch(source, /experimentalBlurMethod=\{\s*NAV_BLUR_METHOD\s*\}/,
    `${file} must not opt into dock-only backdrop sampling`);
}
console.log("NATIVE BOTTOM DOCK NO-SAMPLING AND FLAT-GLASS SCOPE GUARDS PASSED");
