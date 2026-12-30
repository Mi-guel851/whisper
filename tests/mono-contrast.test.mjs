/**
 * CONTRAST GUARD — Black & White (mono) and dark coloured, web + native.
 *
 * The screenshot that prompted this: mono home painted "Share Link" white on
 * white and "Copy Anonymous Link" near-black on black, because brand fills
 * turn white in mono while their ink stayed hardcoded white, and one mono
 * override forced dark ink onto a surface another sheet repainted dark.
 * Muted copy was also sub-AA on cards in both themes (#71767b = 3.88:1).
 *
 * This test computes real WCAG ratios from the shipped tokens — CSS custom
 * properties parsed out of globals.css / coins.css, and the native palettes
 * parsed out of lib/theme.ts / lib/authTheme.ts — so a token edit that drops
 * a pair below AA fails here instead of on a user's phone.
 *
 * Thresholds: 4.5:1 body text, 3:1 large text / icons / badges.
 * On-brand ink is dark in BOTH themes and asserted against every ramp stop:
 * white on the coloured ramp's cyan stop was 1.81:1 (blue 3.68, purple
 * 3.96); #05050a clears 4.5:1 on all three while the ramp itself — the
 * brand look — is unchanged.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const read = (rel) => readFileSync(path.join(root, rel), "utf8");

/* ---- colour math ------------------------------------------------------- */
function parseColor(value) {
  const v = value.trim().toLowerCase();
  if (v === "white") return [255, 255, 255, 1];
  if (v === "black") return [0, 0, 0, 1];
  let m = /^#([0-9a-f]{6})$/.exec(v);
  if (m) return [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16)).concat(1);
  m = /^#([0-9a-f]{3})$/.exec(v);
  if (m) return [...m[1]].map((c) => parseInt(c + c, 16)).concat(1);
  m = /^rgba?\(([^)]+)\)$/.exec(v);
  if (m) {
    const parts = m[1].split(",").map((x) => parseFloat(x));
    return [parts[0], parts[1], parts[2], parts[3] ?? 1];
  }
  throw new Error(`unparseable colour: ${value}`);
}
const blend = ([r, g, b, a], [br, bg, bb]) => [
  r * a + br * (1 - a),
  g * a + bg * (1 - a),
  b * a + bb * (1 - a),
  1,
];
function luminance([r, g, b]) {
  const f = (c) => {
    c /= 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}
function ratio(fgValue, bgValue) {
  const bg = parseColor(bgValue);
  const fg = blend(parseColor(fgValue), bg);
  const [hi, lo] = [luminance(fg), luminance(bg)].sort((a, b) => b - a);
  return (hi + 0.05) / (lo + 0.05);
}

let pairs = 0;
const failures = [];
function check(label, fg, bg, min) {
  assert.ok(fg && bg, `${label}: missing token (fg=${fg}, bg=${bg})`);
  pairs += 1;
  const r = ratio(fg, bg);
  if (r < min) failures.push(`${label}: ${fg} on ${bg} = ${r.toFixed(2)}:1 (< ${min})`);
}

/* ---- web tokens -------------------------------------------------------- */
const globals = read("app/globals.css");
function cssBlock(source, selector, mustContain) {
  let index = 0;
  for (;;) {
    index = source.indexOf(selector, index);
    assert.notEqual(index, -1, `selector not found: ${selector}`);
    const open = source.indexOf("{", index);
    /* Brace-match: token blocks contain comments and layered gradients. */
    let depth = 0;
    let close = open;
    for (; close < source.length; close++) {
      if (source[close] === "{") depth++;
      else if (source[close] === "}" && --depth === 0) break;
    }
    const block = source.slice(open, close);
    if (!mustContain || block.includes(mustContain)) return block;
    index = close;
  }
}
function cssVars(block) {
  const vars = {};
  for (const m of block.matchAll(/(--[\w-]+):\s*([^;]+);/g)) vars[m[1]] = m[2].trim();
  return vars;
}
const webDark = cssVars(cssBlock(globals, ':root,\n[data-surface="dark"]', "--theme-text-muted:"));
const webMono = {
  ...webDark,
  ...cssVars(cssBlock(globals, ':root[data-theme="mono"] {', "--theme-text-muted:")),
};
const coinsMono = cssVars(cssBlock(read("app/premium/coins.css"), ':root[data-theme="mono"] .coins-page'));

for (const [name, t] of [["web dark", webDark], ["web mono", webMono]]) {
  for (const surface of ["--theme-bg", "--theme-surface", "--theme-card", "--theme-elevated"]) {
    for (const ink of ["--theme-text", "--theme-text-secondary", "--theme-text-muted"]) {
      check(`${name} ${ink} on ${surface}`, t[ink], t[surface], 4.5);
    }
  }
  check(`${name} nav inactive`, t["--theme-nav-inactive"], t["--theme-nav-solid"], 4.5);
  check(`${name} nav active`, t["--theme-nav-active-text"], t["--theme-nav-solid"], 4.5);
  for (const ink of ["--theme-accent-purple", "--theme-accent-pink", "--theme-success", "--theme-warning", "--theme-error", "--theme-info"]) {
    check(`${name} ${ink} on bg`, t[ink], t["--theme-bg"], 4.5);
    check(`${name} ${ink} on card`, t[ink], t["--theme-card"], 3);
  }
  check(`${name} accent-contrast on accent-from`, t["--theme-accent-contrast"], t["--theme-accent-from"], 4.5);
  check(`${name} accent-contrast on accent-to`, t["--theme-accent-contrast"], t["--theme-accent-to"], 4.5);
}
/* Mono brand ramp is white: on-brand ink must clear AA on every stop. */
for (const stop of ["#ffffff", "#eff3f4", "#d6d9db"]) {
  check(`web mono --on-brand on brand stop ${stop}`, webMono["--on-brand"], stop, 4.5);
  check(`web mono --profile-brand-ink on ${stop}`, webMono["--profile-brand-ink"], stop, 4.5);
}
for (const [ink, bg, min] of [
  ["--chat-meta", "--chat-canvas", 4.5],
  ["--chat-icon", "--chat-canvas", 3],
  ["--chat-bubble-text", "--chat-bubble-in", 4.5],
  ["--chat-bubble-text", "--chat-bubble-out", 4.5],
  ["--chat-chip-text", "--theme-card", 4.5],
  ["--chat-quote-text", "--theme-card", 4.5],
  ["--dash-ink", "--dash-card", 4.5],
]) {
  check(`web mono ${ink} on ${bg}`, webMono[ink], webMono[bg], min);
}
check("web mono wallet muted on card", coinsMono["--wallet-muted"], coinsMono["--wallet-card"], 4.5);
check("web mono wallet ink on card", coinsMono["--wallet-ink"], coinsMono["--wallet-card"], 4.5);
check("web mono wallet on-hero on white ramp", coinsMono["--wallet-on-hero"], "#d6d9db", 4.5);

/* Coloured ramp: on-brand ink must clear AA on EVERY stop, cyan included.
   The tokens live in the unthemed brand block, so parse them from there. */
const brandBlock = cssVars(cssBlock(globals, ":root {", "--brand-gradient:"));
for (const stop of ["#22d3ee", "#3b82f6", "#a855f7"]) {
  check(`web dark --on-brand on brand stop ${stop}`, brandBlock["--on-brand"], stop, 4.5);
  check(`web dark --profile-brand-ink on ${stop}`, brandBlock["--profile-brand-ink"], stop, 4.5);
}
/* Auth CTA ramp (#06b6d4 → #8b5cf6) and the wallet action gradient
   (#21c6df → #a14ff4) get the same every-stop treatment below with the
   native/auth/wallet tokens. */

/* The screenshot pair, pinned at the source: Share is the brand fill with
   on-brand ink; Copy is a dark elevated surface with theme text — and the
   mono override list must not force dark ink back onto Copy. */
const dashboardNative = read("app/dashboard-native.css");
assert.match(dashboardNative, /\.home-hero-actions \.home-hero-share \{[^}]*background: var\(--brand-gradient\); color: var\(--on-brand\)/);
assert.match(dashboardNative, /\.home-hero-actions \.home-hero-copy \{[^}]*background: var\(--theme-elevated\); color: var\(--theme-text\)/);
assert.doesNotMatch(globals, /data-theme="mono"\] \.dashboard-shell \.home-hero-copy/);
/* No brand-fill rule may hardcode white ink again. */
for (const m of globals.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
  if (/background[^;]*(--brand-gradient|--dash-cta|--auth-gradient\b)/.test(m[2]) && !m[2].includes("background-clip")) {
    assert.doesNotMatch(m[2], /color\s*:\s*(#fff\b|#ffffff\b|white\b)/i,
      `white ink on brand fill: ${m[1].trim().split("\n").pop()}`);
  }
}

/* ---- native palettes --------------------------------------------------- */
const themeTs = read("whisper-native/lib/theme.ts");
function paletteSlice(exportName, endMarker) {
  const start = themeTs.indexOf(`export const ${exportName}`);
  assert.notEqual(start, -1, exportName);
  return themeTs.slice(start, themeTs.indexOf(endMarker, start));
}
function tsColors(slice) {
  const colors = {};
  for (const m of slice.matchAll(/(\w+):\s*"([^"]+)"/g)) {
    if (!(m[1] in colors)) colors[m[1]] = m[2];
  }
  return colors;
}
const nativeDark = tsColors(paletteSlice("DARK", "export const MONO"));
const nativeMono = tsColors(paletteSlice("MONO", "/* ------------------------------------------------------------------ */\n/* Live exports"));
/* Chat values are the second occurrence of shared keys; slice them apart. */
function chatColors(exportName, endMarker) {
  const slice = paletteSlice(exportName, endMarker);
  return tsColors(slice.slice(slice.indexOf("chat: {")));
}
const chatDark = chatColors("DARK", "export const MONO");
const chatMono = chatColors("MONO", "/* ------------------------------------------------------------------ */\n/* Live exports");

for (const [name, c, chat] of [
  ["native dark", nativeDark, chatDark],
  ["native mono", nativeMono, chatMono],
]) {
  for (const surface of ["background", "card", "elevated"]) {
    for (const ink of ["text", "textSoft", "muted", "subtle", "placeholder"]) {
      check(`${name} ${ink} on ${surface}`, c[ink], c[surface], 4.5);
    }
  }
  for (const ink of ["cyan", "purple", "pink", "info", "success", "warning", "danger"]) {
    check(`${name} ${ink} on background`, c[ink], c.background, 4.5);
    check(`${name} ${ink} on card (icon/large)`, c[ink], c.card, 3);
  }
  check(`${name} chat bubbleText on bubbleIn`, chat.bubbleText, chat.bubbleIn, 4.5);
  check(`${name} chat bubbleText on bubbleOut`, chat.bubbleText, chat.bubbleOut, 4.5);
  check(`${name} chat meta on canvas`, chat.meta, chat.canvas, 4.5);
  check(`${name} chat icon on canvas`, chat.icon, chat.canvas, 3);
  check(`${name} chat chipText on card`, chat.chipText, c.card, 4.5);
  check(`${name} chat ctrlText on elevated`, chat.ctrlText, c.elevated, 4.5);
  check(`${name} chat quoteText on card`, chat.quoteText, c.card, 4.5);
}
/* Mono gradient stops are white: contrast/brandInk must clear AA on each. */
for (const stop of ["#FFFFFF", "#EFF3F4", "#D6D9DB"]) {
  check(`native mono contrast on gradient ${stop}`, nativeMono.contrast, stop, 4.5);
  check(`native mono brandInk on gradient ${stop}`, nativeMono.brandInk, stop, 4.5);
}
for (const stop of ["#22D3EE", "#3B82F6", "#A855F7"]) {
  check(`native dark contrast on gradient ${stop}`, nativeDark.contrast, stop, 4.5);
  check(`native dark brandInk on gradient ${stop}`, nativeDark.brandInk, stop, 4.5);
}

/* Native auth chrome, both rooms. */
const authTs = read("whisper-native/lib/authTheme.ts");
const authDark = tsColors(authTs.slice(authTs.indexOf("const DARK_CHROME"), authTs.indexOf("const MONO_CHROME")));
const authMono = {
  ...authDark,
  ...tsColors(authTs.slice(authTs.indexOf("const MONO_CHROME"), authTs.indexOf("const BY_ID"))),
};
for (const [name, a] of [["auth dark", authDark], ["auth mono", authMono]]) {
  for (const ink of ["textOnAuth", "subtitleOnAuth", "footnoteOnAuth", "placeholderOnAuth", "dividerLabel", "consentText", "link", "insetLabel", "insetPlaceholder", "successOnAuth"]) {
    check(`${name} ${ink} on glass`, a[ink], a.glass, 4.5);
  }
  check(`${name} iconOnAuth on glass`, a.iconOnAuth, a.glass, 3);
  check(`${name} googleText on googleBackground`, a.googleText, a.googleBackground, 4.5);
  check(`${name} insetText on inset`, a.insetText, a.inset, 4.5);
}
for (const stop of ["#ffffff", "#d6d9db"]) {
  check(`auth mono ctaText on cta stop ${stop}`, authMono.ctaText, stop, 4.5);
}
for (const stop of ["#06b6d4", "#8b5cf6"]) {
  check(`auth dark ctaText on cta stop ${stop}`, authDark.ctaText, stop, 4.5);
}

/* Drawer + wallet mono muted (the copies of the palette that drift). */
const drawer = read("whisper-native/components/feed/drawerTokens.ts");
const drawerMono = tsColors(drawer.slice(drawer.indexOf("MONO_TOKENS")));
check("drawer mono textMuted on card", drawerMono.textMuted, drawerMono.card, 4.5);
check("drawer mono textSecondary on card", drawerMono.textSecondary, drawerMono.card, 4.5);
check("drawer mono contrast on accentFrom", drawerMono.contrast, drawerMono.accentFrom, 4.5);
const drawerDark = tsColors(drawer.slice(drawer.indexOf("DARK_TOKENS"), drawer.indexOf("MONO_TOKENS")));
for (const stop of ["#22d3ee", "#3b82f6", "#a855f7"]) {
  check(`drawer dark brandInk on ${stop}`, drawerDark.brandInk, stop, 4.5);
}
const wallet = read("whisper-native/lib/walletTheme.ts");
assert.match(wallet, /PALETTE_ID === "mono"\) return "#8b949e"/, "wallet mono muted lifted");
assert.match(wallet, /walletOnGradient\(\)[\s\S]{0,120}mono" \? "#0f1419" : "#05050a"/, "wallet on-gradient ink is dark in both themes");
const coinsCss = read("app/premium/coins.css");
const coinsDark = cssVars(cssBlock(coinsCss, ".coins-page {", "--wallet-on-gradient:"));
for (const stop of ["#21c6df", "#a14ff4"]) {
  check(`web wallet --wallet-on-gradient on ${stop}`, coinsDark["--wallet-on-gradient"], stop, 4.5);
}
assert.doesNotMatch(coinsCss, /background: var\(--wallet-grad-action\);\s*color: var\(--wallet-on-hero\)/,
  "no grad-action rule may take hero (white) ink");

assert.deepEqual(failures, [], `sub-AA pairs:\n${failures.join("\n")}`);
console.log(`mono-contrast: ${pairs} token pairs checked, all at/above threshold`);
