/**
 * Guards for the native feed drawer being a port of the web one.
 *
 * whisper-native/components/feed/FeedDrawer.tsx (with FeedDiscovery,
 * FeedQuestionSparks and drawerTokens) copies the web drawer's values rather
 * than deriving them — React Native cannot read globals.css or lucide-react.
 * Copies drift silently when the original changes, so each copied value is
 * checked against its source here:
 *
 *   1. shared theme tokens still match globals.css, both themes; native labels
 *      use the site's flat ink, native controls skip only the button glow;
 *   2. the scrim matches the web's native-shell scrim, and the panel takes the
 *      site's own `min(22rem, 100vw − 0.75rem)`, opening on the tap itself;
 *   3. the rows, their order, icons and destinations match the web's
 *      PRIMARY_ROWS / FOOTER_ROWS, and the footer group follows the nav
 *      directly, as it does on the web (margin-top: auto in a block container);
 *   4. the sparks' slots — position, size, colour, delay, glyphs — match;
 *   5. every Lucide glyph the port draws is lucide-react's own path data;
 *   6. native entry runs the web's `spring.gentle` on an always-mounted panel,
 *      while drag/dismiss thresholds and the die's pressed animation match;
 *   7. the copy matches, nothing the web drawer does not have (a title, a
 *      close button, the compose button) has crept back in, Surprise me draws
 *      from the same pool the same way, and Whisper of the day and Surprise
 *      me put the reader on the post in the feed with the web's highlight;
 *   8. the account button keeps the web's generated avatar, glyph, ring and
 *      press geometry, but native flattens its shadow and paints the dot blue.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

let failures = 0;
function ok(label, condition) {
  if (condition) {
    console.log("  ok  ", label);
  } else {
    failures += 1;
    console.log("  FAIL", label);
  }
}

const css = read("app/globals.css");
const webDrawer = read("components/feed/FeedDrawer.tsx");
const webDiscovery = read("components/feed/FeedDiscovery.tsx");
const webSparks = read("components/feed/FeedQuestionSparks.tsx");
const webMotion = read("lib/motion.ts");
const nativeDrawer = read("whisper-native/components/feed/FeedDrawer.tsx");
const nativeDiscovery = read("whisper-native/components/feed/FeedDiscovery.tsx");
const nativeSparks = read("whisper-native/components/feed/FeedQuestionSparks.tsx");
const nativeTokens = read("whisper-native/components/feed/drawerTokens.ts");
const nativeLucide = read("whisper-native/components/icons/Lucide.tsx");
const webTopBar = read("components/feed/FeedTopBar.tsx");
const nativeButton = read("whisper-native/components/feed/FeedDrawerButton.tsx");
const nativeAvatar = read("whisper-native/components/feed/FeedAvatar.tsx");
const nativeFeed = read("whisper-native/app/(tabs)/feed.tsx");
const nativeDrawerMotion = read("whisper-native/lib/feedDrawerMotion.ts");
const nativeDrawerMotionCore = read("whisper-native/lib/feedDrawerMotionCore.ts");
const nativeDrawerStore = read("whisper-native/lib/feedDrawerStore.ts");

/* --- helpers -------------------------------------------------------------- */

/** The body of the first top-level rule for `selector`. */
function cssBlock(selector) {
  const start = css.indexOf(`\n${selector} {`);
  assert.ok(start >= 0, `globals.css has a ${selector} block`);
  return css.slice(start, css.indexOf("\n}", start));
}

function cssVar(block, name) {
  const match = block.match(new RegExp(`--${name}:\\s*([^;]+);`));
  assert.ok(match, `--${name} is defined`);
  return match[1].trim();
}

/** "#rgb", "#rrggbb" or "rgb[a](r, g, b[, a])" → [r, g, b, a]. */
function rgba(color) {
  const value = color.trim().toLowerCase();
  const hex = value.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/);
  if (hex) {
    const digits = hex[1].length === 3 ? hex[1].replace(/./g, "$&$&") : hex[1];
    return [0, 2, 4].map((i) => parseInt(digits.slice(i, i + 2), 16)).concat(1);
  }
  const fn = value.match(/^rgba?\(([^)]+)\)$/);
  assert.ok(fn, `a colour: ${color}`);
  const parts = fn[1].split(/[\s,/]+/).filter(Boolean).map(Number);
  return [parts[0], parts[1], parts[2], parts[3] ?? 1];
}

const sameColor = (a, b) => rgba(a).every((part, i) => Math.abs(part - rgba(b)[i]) < 0.001);

/** A CSS shadow list → [{ x, y, blur, rgba }]. */
function cssShadows(value) {
  return value
    .split(/,(?![^(]*\))/)
    .map((layer) => layer.trim())
    .map((layer) => {
      const color = layer.match(/rgba?\([^)]+\)|#[0-9a-f]{3,6}/i)[0];
      const [x, y, blur] = layer.replace(color, "").trim().split(/\s+/).map((n) => parseFloat(n));
      return { x, y, blur, rgba: rgba(color) };
    });
}

/** The literal object assigned to `const NAME: … = { … };` in a TS source. */
function objectLiteral(source, name) {
  const start = source.indexOf(`const ${name}`);
  assert.ok(start >= 0, `${name} is declared`);
  const open = source.indexOf("{", source.indexOf("=", start));
  let depth = 0;
  for (let i = open; i < source.length; i += 1) {
    if (source[i] === "{") depth += 1;
    if (source[i] === "}") depth -= 1;
    if (depth === 0) return source.slice(open, i + 1);
  }
  throw new Error(`unterminated ${name}`);
}

/** `key: "string"` pairs of a native token object. */
function stringFields(literal) {
  return Object.fromEntries([...literal.matchAll(/(\w+): "([^"]+)"/g)].map((m) => [m[1], m[2]]));
}

/** A native `elevN: [{ x, y, blur, color, opacity }, …]` array. */
function nativeShadows(literal, key) {
  const body = literal.match(new RegExp(`${key}: \\[([\\s\\S]*?)\\]`))[1];
  return [...body.matchAll(/\{ x: ([\d.-]+), y: ([\d.-]+), blur: ([\d.]+), color: "([^"]+)", opacity: ([\d.]+) \}/g)].map(
    (m) => ({ x: +m[1], y: +m[2], blur: +m[3], rgba: [...rgba(m[4]).slice(0, 3), +m[5]] }),
  );
}

const kebab = (name) => name.replace(/([a-z0-9])([A-Z])/g, "$1-$2").replace(/([A-Za-z])(\d)/g, "$1-$2").toLowerCase();

/* ------------------------------------------------------------------------ */
console.log("the drawer's colours are the site's tokens");

const themes = {
  // The dark set is declared once for the root and for any dark-surface subtree.
  dark: { css: cssBlock(':root,\n[data-surface="dark"]'), native: objectLiteral(nativeTokens, "DARK_TOKENS") },
  light: { css: cssBlock(':root[data-theme="light"]'), native: objectLiteral(nativeTokens, "LIGHT_TOKENS") },
};
const TOKEN_VARS = {
  surface: "theme-surface-solid",
  themeSurface: "theme-surface",
  card: "theme-card",
  border: "theme-border",
  borderStrong: "theme-border-strong",
  text: "theme-text",
  textSecondary: "theme-text-secondary",
  textMuted: "theme-text-muted",
  purple: "theme-accent-purple",
  pink: "theme-accent-pink",
  accentFrom: "theme-accent-from",
  accentTo: "theme-accent-to",
  contrast: "theme-accent-contrast",
  fill1: "fill-1",
  fill2: "fill-2",
  hairline: "hairline",
};
for (const [theme, { css: block, native }] of Object.entries(themes)) {
  const fields = stringFields(native);
  for (const [key, variable] of Object.entries(TOKEN_VARS)) {
    ok(`${theme}: ${key} is --${variable}`, fields[key] && sameColor(fields[key], cssVar(block, variable)));
  }
  const rim = cssVar(block, "elev-rim").match(/inset 0 1px 0 (.+)$/)[1];
  ok(`${theme}: rim is --elev-rim`, sameColor(fields.rim, rim));
  // color-mix(in srgb, purple 24%, border), rounded as the browser rounds it.
  const purple = rgba(cssVar(block, "theme-accent-purple"));
  const border = rgba(cssVar(block, "theme-border"));
  const mixed = [0, 1, 2].map((i) => Math.round(0.24 * purple[i] + 0.76 * border[i]));
  ok(`${theme}: the discovery border is the 24% purple mix`, rgba(fields.discoveryBorder).slice(0, 3).every((v, i) => v === mixed[i]));
  for (const elev of ["elev-1", "elev-2", "elev-5"]) {
    const web = cssShadows(cssVar(block, elev));
    const port = nativeShadows(native, elev.replace("-", ""));
    ok(
      `${theme}: --${elev} layers match`,
      web.length === port.length &&
        web.every((layer, i) =>
          layer.x === port[i].x &&
          layer.y === port[i].y &&
          layer.blur === port[i].blur &&
          layer.rgba.every((v, c) => Math.abs(v - port[i].rgba[c]) < 0.001),
        ),
    );
  }
}

/* ------------------------------------------------------------------------ */
console.log("the scrim and the panel");

const nativeScrim = css.match(/\[data-native="true"\] \.feed-drawer-scrim \{[^}]*background: rgb\(0 0 0 \/ ([\d.]+)\)/);
ok("the scrim is the web's native-shell scrim", nativeScrim && sameColor(nativeTokens.match(/DRAWER_SCRIM = "([^"]+)"/)[1], `rgba(0, 0, 0, ${nativeScrim[1]})`));
// Web geometry stays untouched. Expo always leaves a reachable dismissal strip
// instead of taking over a narrow phone (e.g. 210pt panel at 320pt width).
// The panel is the site's width, to the point: 22rem with the web's 0.75rem
// gutter, so the strip left for a dismissal tap is the same 12pt the browser
// leaves. (It used to be capped at 232pt to dodge the compose button — which is
// what made it look like it had only come out a quarter of the way.)
ok("web is 22rem; native is 22rem too, minus the same 12pt gutter",
  /width: min\(22rem, calc\(100vw - 0\.75rem\)\)/.test(css) &&
  /@media \(max-width: 24rem\)/.test(css) &&
  /const DRAWER_MAX_WIDTH = 352;/.test(nativeDrawer) &&
  /const DRAWER_EDGE_GAP = 12;/.test(nativeDrawer) &&
  /const panelWidth = Math\.max\(0, Math\.min\(DRAWER_MAX_WIDTH, windowWidth - DRAWER_EDGE_GAP\)\);/.test(nativeDrawer) &&
  /const compact = panelWidth <= COMPACT_MAX_WIDTH;/.test(nativeDrawer) &&
  /COMPACT_MAX_WIDTH = 384/.test(nativeTokens));

/* ------------------------------------------------------------------------ */
console.log("the same rows, in the same order, to the same places");

function webRows(name) {
  const body = webDrawer.slice(webDrawer.indexOf(`const ${name}`), webDrawer.indexOf("];", webDrawer.indexOf(`const ${name}`)));
  return [...body.matchAll(/\{ href: "([^"]+)", label: "([^"]+)", icon: (\w+) \}/g)].map((m) => ({ href: m[1], label: m[2], icon: kebab(m[3]) }));
}
function nativeRows(name) {
  const body = nativeDrawer.slice(nativeDrawer.indexOf(`const ${name}`), nativeDrawer.indexOf("];", nativeDrawer.indexOf(`const ${name}`)));
  return [...body.matchAll(/\{ label: "([^"]+)", icon: "([^"]+)", route: "([^"]+)" \}/g)].map((m) => ({ label: m[1], icon: m[2], href: m[3] }));
}
/**
 * The app's canonical route for a web path.
 *
 * Two kinds of difference, both deliberate:
 *   • a renamed route — `/saved-posts` is the profile's `/saved` screen;
 *   • a tab route — `/profile` and `/discover` live inside `(tabs)` in the
 *     app (`app/profile.tsx` and `app/discover.tsx` are redirects into it), which
 *     is the same destination expressed with the segment the navigator needs.
 * Comparing the raw strings marked correct rows as broken, on every checkout,
 * for a reason that has nothing to do with the drawer.
 */
const TAB_PATHS = { "/profile": "/(tabs)/profile", "/discover": "/(tabs)/discover" };
const nativeRoute = (href) =>
  href === "/saved-posts" ? "/saved" : TAB_PATHS[href] ?? href;
for (const name of ["PRIMARY_ROWS", "FOOTER_ROWS"]) {
  const web = webRows(name);
  const port = nativeRows(name);
  ok(`${name}: ${web.length} rows on both`, web.length > 0 && web.length === port.length);
  web.forEach((row, i) => {
    ok(
      `${name}[${i}] ${row.label}: same label, icon and destination`,
      port[i] && port[i].label === row.label && port[i].icon === row.icon && port[i].href === nativeRoute(row.href),
    );
  });
}
ok("the footer group follows the nav directly, as on the web", /\.feed-drawer-nav\.is-footer \{ margin-top: auto; \}/.test(css) && !/\.feed-drawer-scroll \{[^}]*display: flex/.test(css) && /footer: \{ marginTop: 0 \}/.test(nativeDrawer));

/* ------------------------------------------------------------------------ */
console.log("the sparks");

const webSlots = [...webSparks.matchAll(/top: "([\d.]+)rem",\s*right: "([\d.]+)rem",\s*size: (\d+),\s*color: "var\(--theme-([a-z-]+)\)",\s*delay: ([\d.]+),\s*icons: \[([^\]]+)\]/g)].map((m) => ({
  top: +m[1] * 16,
  right: +m[2] * 16,
  size: +m[3],
  tone: { "accent-purple": "purple", "accent-pink": "pink", "accent-from": "accentFrom" }[m[4]],
  delay: +m[5],
  icons: m[6].split(",").map((icon) => kebab(icon.trim())),
}));
const nativeSlots = [...nativeSparks.matchAll(/\{ top: (\d+), right: (\d+), size: (\d+), tone: "(\w+)", delay: ([\d.]+), icons: \[([^\]]+)\] \}/g)].map((m) => ({
  top: +m[1],
  right: +m[2],
  size: +m[3],
  tone: m[4],
  delay: +m[5],
  icons: m[6].split(",").map((icon) => icon.trim().replace(/"/g, "")),
}));
ok("three slots on both", webSlots.length === 3 && nativeSlots.length === 3);
webSlots.forEach((slot, i) => ok(`slot ${i}: same place, size, colour, delay and glyphs`, JSON.stringify(slot) === JSON.stringify(nativeSlots[i])));
ok("the same 9s cycle and 2.2 stroke", /const CYCLE_S = 9;/.test(webSparks) && /const CYCLE_S = 9;/.test(nativeSparks) && /strokeWidth=\{2\.2\}/.test(webSparks) && /const STROKE = 2\.2;/.test(nativeSparks));
const keyframes = css.match(/@keyframes feedSparkPop \{([\s\S]*?)\n\}/)[1];
ok("feedSparkPop's keyframes are the port's tracks", /0%\s+\{ opacity: 0; transform: scale\(0\.4\) rotate\(-14deg\); \}/.test(keyframes) && /5%\s+\{ opacity: 1; transform: scale\(1\.08\) rotate\(0deg\); \}/.test(keyframes) && /9%\s+\{ transform: scale\(1\) rotate\(0deg\); \}/.test(keyframes) && /22%\s+\{ opacity: 1;/.test(keyframes) && /30%\s+\{ opacity: 0; transform: scale\(0\.55\) rotate\(12deg\); \}/.test(keyframes) && /OPACITY_AT = \[0, 0\.05, 0\.22, 0\.3, 1\]/.test(nativeSparks) && /SCALE = \[0\.4, 1\.08, 1, 1, 0\.55, 0\.4\]/.test(nativeSparks) && /ROTATE = \[-14, 0, 0, 0, 12, -14\]/.test(nativeSparks));

/* ------------------------------------------------------------------------ */
console.log("the glyphs are lucide-react's own");

const lucideDir = path.join(root, "node_modules/lucide-react/dist/esm/icons");
const ALIASES = { "bar-chart-3": "chart-column" };
const table = nativeLucide.slice(nativeLucide.indexOf("export const LUCIDE_NODES"), nativeLucide.indexOf("} as const"));
const glyphNames = [...table.matchAll(/^  "?([a-z0-9-]+)"?: \[/gm)].map((m) => m[1]);
ok("the table holds the drawer's glyphs", glyphNames.length >= 20);
for (const name of glyphNames) {
  const file = path.join(lucideDir, `${ALIASES[name] ?? name}.mjs`);
  const source = fs.readFileSync(file, "utf8");
  // lucide-react 1.x ships `const __iconData = { name, size, node: [...],
  // aliases: [...] };` where 0.x shipped `const __iconNode = [...];`. The
  // node array always closes on its own `  ]` line (inner elements indent
  // deeper), which is what keeps the capture out of `aliases`. Accept both
  // formats so the geometry comparison tracks the format, not the version.
  const nodeSource =
    source.match(/node: (\[[\s\S]*?\n  \]),?\n/)?.[1] ??
    source.match(/const __iconNode = (\[[\s\S]*?\]);\n/)?.[1];
  if (!nodeSource) throw new Error(`${name}: no icon node found in ${file}`);
  // A plain array literal of [element, attributes] pairs; `key` is React's, not geometry.
  const upstream = new Function(`return ${nodeSource}`)().map(
    ([tag, { key, ...attrs }]) => [tag, attrs],
  );
  const start = table.search(new RegExp(`^  "?${name}"?: \\[`, "m"));
  const entry = table.slice(start, table.indexOf("\n  ],", start));
  const ported = [...entry.matchAll(/\["(\w+)", \{ ([^}]*) \}\]/g)].map((m) => [
    m[1],
    Object.fromEntries([...m[2].matchAll(/(\w+): ("[^"]*"|[\d.-]+)/g)].map(([, k, v]) => [k, v.replace(/"/g, "")])),
  ]);
  const same =
    upstream.length === ported.length &&
    upstream.every(([tag, attrs], i) => ported[i][0] === tag && Object.entries(attrs).every(([k, v]) => String(ported[i][1][k]) === String(+v === +v && k !== "d" ? +v : v)));
  ok(`${name}${ALIASES[name] ? ` (${ALIASES[name]})` : ""}`, same);
}

/* ------------------------------------------------------------------------ */
console.log("the motion");

// `transition={reducedMotion ? { duration: 0.14 } : spring.gentle}` on the web's
// `motion.aside`. Native diverges on the TYPE of that travel, deliberately: a
// spring leaves rest at zero velocity, so even a perfectly timed entrance reads
// as the panel being dragged out — the panel moves on the site's own ease
// instead. What it keeps is the important part: started on the tap's own turn
// (the store retargets the shared value before React is told anything), on a
// panel that is already mounted, with no Modal in the way.
const gentle = webMotion.match(/gentle: \{ type: "spring", stiffness: (\d+), damping: (\d+), mass: ([\d.]+) \}/);
ok("entry is retargeted on the opening tap, on the site's ease, with no Modal in the way",
  gentle &&
    /export const DRAWER_EASE = \[0\.22, 1, 0\.36, 1\] as const;/.test(nativeDrawerMotionCore) &&
    /easing: Easing\.bezier\(\.\.\.DRAWER_EASE\)/.test(nativeDrawerMotion) &&
    /drawerSlide\.value = withTiming\(plan\.x, \{/.test(nativeDrawerMotion) &&
    /retargetMotion\(true\);\s*\n\s*emit\(\);/.test(nativeDrawerStore) &&
    /const \{ visible, payload, openCount \} = useFeedDrawer\(\);/.test(read("whisper-native/app/_layout.tsx")) &&
    /* Task 36: the per-open key remount is gone — rebuilding the card's
       subtree mid-slide is what made it blink before appearing. The cycle
       is a prop now; the card resets its frame clock in place and loads
       through its skeleton. */
    /openCycle=\{openCycle\}/.test(nativeDrawer) &&
    /clockBase\.value = null;/.test(nativeDiscovery) &&
    !/key=\{openCycle\}/.test(nativeDrawer) &&
    !/<Modal|onShow=|setMounted|mountedRef/.test(nativeDrawer));
/* A spring overshoots a quarter turn and reads as a rattle; both apps turn the
   die on a short tween instead. */
ok(
  "the die turns on a short tween, not a spring",
  /const DICE_TURN_MS = \d+;/.test(nativeDiscovery) &&
    /withTiming\(180, \{ duration: DICE_TURN_MS/.test(nativeDiscovery) &&
    /tween\.fast/.test(webDiscovery) &&
    !/spring\.bouncy/.test(webDiscovery)
);
const drag = webDrawer.match(/dragElastic=\{\{ left: ([\d.]+), right: 0 \}\}[\s\S]*?info\.offset\.x < -(\d+) \|\| info\.velocity\.x < -(\d+)/);
ok(
  "native drag matches the web dismissal distance and velocity and clamps at the panel edge",
  drag &&
    new RegExp(`DRAWER_DISMISS_DISTANCE = ${drag[2]};`).test(nativeDrawer) &&
    new RegExp(`DRAWER_DISMISS_VELOCITY = ${drag[3]};`).test(nativeDrawer) &&
    /Math\.max\(-panelWidth, Math\.min\(0, dragStart\.value \+ event\.translationX\)\)/.test(nativeDrawer),
);
ok("reduced motion uses a short tween on both; native drag is disabled",
  /reducedMotion \? \{ duration: 0\.14 \} : spring\.gentle/.test(webDrawer) &&
  /export const DRAWER_REDUCED_MS = 140;/.test(nativeDrawerMotionCore) &&
  /duration: reducedMotion \? DRAWER_REDUCED_MS : open \? DRAWER_ENTER_MS : DRAWER_EXIT_MS,/.test(nativeDrawerMotionCore) &&
  /setDrawerReducedMotion\(reducedMotion\)/.test(nativeDrawer) &&
  /Gesture\.Pan\(\)\s*\.enabled\(visible && !reducedMotion\)/.test(nativeDrawer));

/* ------------------------------------------------------------------------ */
console.log("the copy, and nothing extra");

for (const text of ["Answer anonymously", "Surprise me", "Whisper of the day", "reactions"]) {
  ok(`"${text}" on both`, webDiscovery.includes(text) && nativeDiscovery.includes(text));
}
ok(`"Today's question" on both`, /Today&apos;s question/.test(webDiscovery) && /Today&apos;s question/.test(nativeDiscovery));
for (const text of ["Start a poll", "Ask the feed to pick a side", "Create official post", "Publish an announcement as Whisper", "Creator"]) {
  ok(`"${text}" on both`, webDrawer.includes(text) && nativeDrawer.includes(text));
}
const webPage = read("app/public-feed/FeedClient.tsx");
const webFeedApi = read("lib/feedApi.ts");
const nativeFeedLib = read("whisper-native/lib/feed.ts");
ok(
  "Surprise me: the web's public_feed_random pool, skipping what this session has seen",
  /supabase\.rpc\("public_feed_random", \{ p_exclude: exclude \}\)/.test(webFeedApi) &&
    /supabase\.rpc\("public_feed_random", \{ p_exclude: exclude \}\)/.test(nativeFeedLib) &&
    /fetchRandomPost\(seenRandom\.current\)/.test(webPage) && /fetchRandomPost\(seenRandom\.current\)/.test(nativeDrawer) &&
    /seenRandom\.current = \[\];/.test(nativeDrawer),
);
ok(
  "Surprise me: the web's empty-state message",
  /showToast\("Nothing new to surprise you with yet\."\)/.test(webPage) && /showToast\("Nothing new to surprise you with yet\."\)/.test(nativeDrawer),
);
const nativeHighlight = read("whisper-native/components/feed/PostHighlight.tsx");
ok(
  "Spotlight opens the conversation; Surprise me and native drawer focus the selected post",
  /onOpenSpotlight=\{\(post\) => router\.push\(`\/post\/\$\{encodeURIComponent\(post\.id\)\}`\)\}/.test(webPage) && /await focusPost\(row\.id, row\)/.test(webPage) &&
    /openFeedDrawer\(\{ userId, question: dailyQuestion, spotlight, onOpenPost: focusPost \}\)/.test(nativeFeed) &&
    /onOpenPost\?: \(post: FeedPost\) => void;/.test(nativeDrawer) &&
    /onOpenPostRef\.current = onOpenPost;/.test(nativeDrawer) &&
    /closeThen\(\(\) => showPost\(post\)\)/.test(nativeDrawer) && /showPost\(row\);/.test(nativeDrawer) &&
    /if \(!latest\.visible && latest\.openCount === cycle\) task\(\)/.test(nativeDrawer) &&
    /applyRows\(\[post\], false, true\)/.test(nativeFeed) && /scrollToIndex\(\{ index, viewPosition: 0\.5, animated: true \}\)/.test(nativeFeed),
);
const highlightRule = cssBlock(".feed-post.is-highlighted");
const highlightKeys = css.match(/@keyframes feedHighlight \{([\s\S]*?)\n\}/)[1];
ok(
  "the post's highlight: --radius-lg, a 3px inset purple bar, 20% → 14% at 70% → clear over 2.6s, ease-soft",
  /border-radius: var\(--radius-lg\);/.test(highlightRule) && /box-shadow: inset 3px 0 0 var\(--theme-accent-purple\);/.test(highlightRule) &&
    /animation: feedHighlight 2\.6s var\(--ease-soft\) forwards;/.test(highlightRule) &&
    /0%\s+\{ background: color-mix\(in srgb, var\(--theme-accent-purple\) 20%, transparent\); \}/.test(highlightKeys) &&
    /70%\s+\{ background: color-mix\(in srgb, var\(--theme-accent-purple\) 14%, transparent\); \}/.test(highlightKeys) &&
    /100%\s+\{ background: transparent; \}/.test(highlightKeys) &&
    /--radius-lg:\s+1rem;/.test(css) && /HIGHLIGHT_RADIUS = 16;/.test(nativeHighlight) && /const BAR = 3;/.test(nativeHighlight) &&
    /HIGHLIGHT_MS = 2600;/.test(nativeHighlight) && /useSharedValue\(reducedMotion \? 0 : 0\.2\)/.test(nativeHighlight) &&
    /withTiming\(0\.14, \{ duration: HIGHLIGHT_MS \* 0\.7, easing: EASE_SOFT \}\)/.test(nativeHighlight) &&
    /withTiming\(0, \{ duration: HIGHLIGHT_MS \* 0\.3, easing: EASE_SOFT \}\)/.test(nativeHighlight) &&
    /Easing\.bezier\(0\.65, 0, 0\.35, 1\)/.test(nativeHighlight) && /--ease-soft:\s+cubic-bezier\(0\.65, 0, 0\.35, 1\)/.test(css) &&
    /backgroundColor: t\.purple/.test(nativeHighlight),
);
ok("the highlight clears after 2.6s on both", /setTimeout\(\(\) => setHighlight\(null\), 2600\)/.test(webPage) && /setTimeout\(\(\) => setHighlight\(null\), HIGHLIGHT_MS\)/.test(nativeFeed));
ok(
  "closing without a row: the web's Escape is VoiceOver's escape scrub and Android's Back key",
  /if \(event\.key === "Escape"\) \{\s*event\.stopPropagation\(\);\s*onClose\(\);/.test(webDrawer) &&
    /onAccessibilityEscape=\{requestClose\}/.test(nativeDrawer) &&
    /BackHandler\.addEventListener\("hardwareBackPress"/.test(nativeDrawer) &&
    /if \(!visible\) return undefined;/.test(nativeDrawer),
);
ok(
  "the scrim is invisible to screen readers on both (a bare div on the web)",
  /className="feed-drawer-scrim"\s+initial=\{\{ opacity: 0 \}\}\s+animate=\{\{ opacity: 1 \}\}\s+exit=\{\{ opacity: 0 \}\}\s+transition=\{tween\.base\}\s+onClick=\{onClose\}\s+\/>/.test(webDrawer) &&
    /accessibilityElementsHidden\s+importantForAccessibility="no-hide-descendants"\s*>\s*<Pressable style=\{StyleSheet\.absoluteFill\} onPress=\{requestClose\} accessible=\{false\} \/>/.test(nativeDrawer),
);
const nativeCompose = read("whisper-native/app/create-whisper.tsx");
const answeredRule = (src, me) =>
  new RegExp(
    `if \\(!${me}\\) return false;\\s*const dayStart = new Date\\(\\);\\s*dayStart\\.setUTCHours\\(0, 0, 0, 0\\);\\s*const cutoff = dayStart\\.getTime\\(\\);\\s*` +
      `return posts\\.some\\(\\s*\\(post\\) =>\\s*post\\.author_id === ${me} &&\\s*post\\.topic === "question" &&\\s*new Date\\(post\\.created_at\\)\\.getTime\\(\\) >= cutoff\\s*\\);`,
  ).test(src);
ok(
  "the drawer button's dot is the web's answeredToday, worked out from the loaded posts",
  answeredRule(webPage, "myId") && answeredRule(nativeFeed, "userId") &&
    /hasDiscovery=\{Boolean\(spotlight\) \|\| !answeredToday\}/.test(webPage) &&
    /const discoveryDot = Boolean\(spotlight\) \|\| !answeredToday;/.test(nativeFeed) &&
    !/markQuestionAnswered|onAnswerQuestion=\{/.test(nativeFeed),
);
ok(
  "a published whisper goes first in the timeline, as the web's composer puts it",
  /setRootOrder\(\(current\) => \[tempIdValue, \.\.\.current\]\);/.test(webPage) &&
    /if \(!isReply && result\.post\) emitOwnPost\(sanitizePost\(result\.post\)\);/.test(nativeCompose) &&
    /subscribeOwnPosts\(\(post\) => \{\s*applyRows\(\[post\], false, true\);/.test(nativeFeed),
);
ok(
  "a fresh row is kept the way the web's sanitize keeps it",
  /delete copy\.image_path;\s*copy\.has_image = row\.has_image \?\? Boolean\(row\.image_preview\);/.test(webPage) &&
    /delete copy\.image_path;\s*copy\.has_image = row\.has_image \?\? Boolean\(row\.image_preview\);/.test(nativeFeedLib),
);
ok("no compose button, close button or title in the native drawer", !/Write a whisper/.test(nativeDrawer) && !/name="x"|"close"/i.test(nativeDrawer) && !/Ionicons/.test(nativeDrawer));

/* ------------------------------------------------------------------------ */
console.log("the button that opens it");

const account = cssBlock(".feed-topbar-account");
const glyph = cssBlock(".feed-topbar-account-glyph");
const dot = cssBlock(".feed-topbar-dot");
const ring = cssBlock(".feed-avatar-ring");
const face = cssBlock(".feed-avatar-img");
ok(
  "44px square, pulled 6px onto the gutter",
  /height: 2\.75rem;/.test(account) && /width: 2\.75rem;/.test(account) && /margin-inline-start: -0\.375rem;/.test(account) &&
    /width: 44,\s*height: 44,\s*marginLeft: -6,/.test(nativeButton),
);
ok("pressed, it shrinks to 0.92", /\.feed-topbar-account:active \{ transform: scale\(0\.92\); \}/.test(css) && /pressedScale=\{0\.92\}/.test(nativeButton));
ok(
  "the same 32px generated avatar the drawer opens on, never an uploaded picture",
  /<FeedAvatar authorId=\{authorId\} size=\{32\} \/>/.test(webTopBar) && /<FeedAvatar userId=\{userId\} size=\{32\}/.test(nativeButton) &&
    /generatedAvatarUrl\(authorId\)/.test(read("components/feed/FeedAvatar.tsx")) && /generatedAvatarUrl\(userId \?\? "anonymous"\)/.test(nativeAvatar) &&
    !/imageUrl|avatar_url/.test(nativeAvatar + nativeButton),
);
ok(
  "avatar: web-sized ring and gap, but native uses a flat blue→purple ramp without its web shadow",
  /padding: 1\.5px;/.test(ring) && /linear-gradient\(140deg, var\(--theme-accent-from\), var\(--theme-accent-to\)\)/.test(ring) &&
    /border: 1\.5px solid var\(--theme-card\)/.test(face) &&
    /const RING = 1\.5;/.test(nativeAvatar) && /const GAP = snapBorder\(1\.5\);/.test(nativeAvatar) &&
    /angle=\{140\}/.test(nativeAvatar) && /color: GRADIENT_COLORS\[0\]/.test(nativeAvatar) &&
    /color: GRADIENT_COLORS\[1\]/.test(nativeAvatar) && !/CssBoxShadow/.test(nativeAvatar),
);
ok(
  "the menu glyph: lucide Menu at 9px, stroke 3.5, surface on text",
  /<Menu size=\{9\} strokeWidth=\{3\.5\} \/>/.test(webTopBar) && /name="menu" size=\{9\} strokeWidth=\{3\.5\} color=\{t\.themeSurface\}/.test(nativeButton) &&
    /background: var\(--theme-text\);/.test(glyph) && /color: var\(--theme-surface\);/.test(glyph) && /backgroundColor: t\.text,/.test(nativeButton),
);
ok(
  "the glyph's badge: 0.875rem at −2px, ringed 1.5px in --theme-surface",
  /right: -2px;/.test(glyph) && /bottom: -2px;/.test(glyph) && /height: 0\.875rem;/.test(glyph) && /box-shadow: 0 0 0 1\.5px var\(--theme-surface\);/.test(glyph) &&
    /const GLYPH = 14;/.test(nativeButton) && /const GLYPH_RING = 1\.5;/.test(nativeButton) && /right: -2 - /.test(nativeButton) && /bottom: -2 - /.test(nativeButton),
);
ok(
  "the discovery dot keeps the web's size/placement, but native paints it blue",
  /top: -1px;/.test(dot) && /right: -1px;/.test(dot) && /height: 0\.5rem;/.test(dot) &&
    /const DOT = 8;/.test(nativeButton) && /const DOT_RING = 2;/.test(nativeButton) &&
    /top: -1 - DOT_RING,/.test(nativeButton) && /right: -1 - DOT_RING,/.test(nativeButton) &&
    /backgroundColor: GRADIENT_COLORS\[0\]/.test(nativeButton),
);
ok("\"Open menu\" on both", /aria-label="Open menu"/.test(webTopBar) && /accessibilityLabel="Open menu"/.test(nativeButton));
ok("the feed opens the drawer from this button", /<FeedDrawerButton\b/.test(nativeFeed) && /onPress=\{showDrawer\}/.test(nativeFeed) &&
  /* showDrawer refreshes the day/spotlight, THEN opens with the fresh payload. */
  /const showDrawer = useCallback\(\(\) => \{[\s\S]{0,240}?openFeedDrawer\(\{/.test(nativeFeed) &&
  /\<FeedDrawer\b/.test(read("whisper-native/app/_layout.tsx")) &&
  !/<FeedDrawer\b/.test(nativeFeed));

const nativeAnswer = nativeDiscovery.slice(nativeDiscovery.indexOf("function AnswerButton"), nativeDiscovery.indexOf("function SurpriseButton"));
ok("native drawer controls have no painted glow or shadow; drawer labels are flat ink; the question's decorative sparks stay intact",
  // `nativeAnswer` is the pills only, so the discovery card's own `--elev-2`
  // `CssBoxShadow` — which the web does paint on `.feed-discovery` — is not
  // mistaken for a glowing control.
  !/CssBoxShadow|badgeGlow/.test(nativeDrawer + nativeAnswer + nativeAvatar + nativeButton) &&
  /CssLinearGradient/.test(nativeAnswer) &&
  !/<GradientText/.test(nativeDrawer + nativeDiscovery) &&
  /<DrawerText style=\{styles\.rowLabel\}/.test(nativeDrawer) &&
  /rowLabel: \{[^}]*color: t\.text \}/.test(nativeDrawer) &&
  /<DrawerText style=\{styles\.quietLabel\}/.test(nativeDrawer) &&
  /quietLabel: \{[^}]*color: t\.textSecondary \}/.test(nativeDrawer) &&
  /<DrawerText style=\{styles\.actionTitle\}/.test(nativeDrawer) &&
  /<DrawerText style=\{styles\.surpriseLabel\}/.test(nativeDiscovery) &&
  /surpriseLabel: \{[^}]*color: t\.textSecondary \}/.test(nativeDiscovery) &&
  /FeedQuestionSparks tokens=\{t\}/.test(nativeDiscovery));

console.log(failures === 0 ? "FEED DRAWER PARITY GUARDS PASSED (web width, spring entry, flat labels, matte controls)" : `${failures} GUARD(S) FAILED`);
if (failures > 0) process.exit(1);
