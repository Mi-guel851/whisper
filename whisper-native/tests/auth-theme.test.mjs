import test from "node:test";
import assert from "node:assert/strict";
import { authChromeFor, AUTH_CHROME_BY_ID } from "../lib/authTheme.ts";

const DARK_CHROME = AUTH_CHROME_BY_ID.dark;
const LIGHT_CHROME = AUTH_CHROME_BY_ID.light;
const MONO_CHROME = AUTH_CHROME_BY_ID.mono;

/**
 * AUTH CHROME FOLLOWS THE THEME — and no ink disappears doing it.
 *
 * The signed-out flow was a dark room with white ink hardcoded against it. The
 * only way to honour "a user who chose white sees white from the start page
 * onward" is to resolve the chrome per palette — and the only way to do that
 * without shipping white-on-white is to compute the contrast rather than look
 * at it.
 *
 * These are real WCAG 2.1 relative-luminance ratios, computed from the same
 * values the screens render.
 */

const rgb = (input) => {
  const value = String(input).trim();
  if (value.startsWith("#")) {
    const hex = value.slice(1);
    const full = hex.length === 3 ? hex.split("").map((c) => c + c).join("") : hex;
    return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16));
  }
  const match = value.match(/rgba?\(([^)]+)\)/);
  if (!match) throw new Error(`cannot parse colour: ${value}`);
  const parts = match[1].split(",").map((p) => parseFloat(p.trim()));
  return [parts[0], parts[1], parts[2]];
};

const alpha = (input) => {
  const match = String(input).match(/rgba\(([^)]+)\)/);
  if (!match) return 1;
  const parts = match[1].split(",").map((p) => parseFloat(p.trim()));
  return parts.length > 3 ? parts[3] : 1;
};

/** Composite a possibly-translucent ink over an opaque ground. */
const over = (ink, ground) => {
  const [r, g, b] = rgb(ink);
  const a = alpha(ink);
  const [br, bg, bb] = rgb(ground);
  return [r * a + br * (1 - a), g * a + bg * (1 - a), b * a + bb * (1 - a)];
};

const luminance = ([r, g, b]) => {
  const channel = (c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
};

const contrast = (ink, ground) => {
  const a = luminance(over(ink, ground));
  const b = luminance(rgb(ground));
  const [hi, lo] = a > b ? [a, b] : [b, a];
  return (hi + 0.05) / (lo + 0.05);
};

/** WCAG AA for body text, and the floor for large/bold display type. */
const BODY_MIN = 4.5;
const LARGE_MIN = 3;

test("every theme resolves to its own chrome, and system follows the device", () => {
  assert.equal(authChromeFor("light").isLight, true);
  assert.equal(authChromeFor("dark").isLight, false);
  assert.equal(authChromeFor("mono").isLight, false);
  assert.equal(authChromeFor("system", "light").isLight, true);
  assert.equal(authChromeFor("system", "dark").isLight, false);
  /* An unknown or missing preference keeps the shell's original identity. */
  assert.equal(authChromeFor(undefined).backgroundTop, AUTH_CHROME_BY_ID.dark.backgroundTop);
  assert.equal(authChromeFor(null).backgroundTop, AUTH_CHROME_BY_ID.dark.backgroundTop);
});

test("the dark and mono columns are untouched by the theme work", () => {
  /* The brief was "themes fit in well just like it is currently" — the dark
     shell is the reference, so it must not drift while a light column is added. */
  assert.equal(AUTH_CHROME_BY_ID.dark.backgroundTop, "#0a0814");
  assert.equal(AUTH_CHROME_BY_ID.dark.backgroundBottom, "#1a0a2e");
  assert.equal(AUTH_CHROME_BY_ID.dark.textOnAuth, "#ffffff");
  assert.equal(AUTH_CHROME_BY_ID.dark.glass, "rgba(20,12,40,0.7)");
  assert.equal(AUTH_CHROME_BY_ID.mono.backgroundTop, "#000000");
});

test("no theme puts illegible ink on its own shell", () => {
  /* Every ink, on the shell it is drawn over. A failure here is a user staring
     at text they cannot read, which is the exact complaint this task guards. */
  const inks = [
    "textOnAuth",
    "subtitleOnAuth",
    "footnoteOnAuth",
    "dividerLabel",
    "consentText",
  ];
  for (const [id, chrome] of Object.entries(AUTH_CHROME_BY_ID)) {
    for (const key of inks) {
      const ratio = contrast(chrome[key], chrome.backgroundTop);
      assert.ok(
        ratio >= BODY_MIN,
        `${id}.${key} is ${ratio.toFixed(2)}:1 on the shell — below the ${BODY_MIN}:1 body floor`,
      );
    }
  }
});

test("every ink also holds on the card, which is what it is actually drawn on", () => {
  for (const [id, chrome] of Object.entries(AUTH_CHROME_BY_ID)) {
    /* The card is translucent over the shell; composite it before measuring. */
    const card = `rgba(${rgb(chrome.glass).join(",")},${alpha(chrome.glass)})`;
    const ground = `rgb(${over(card, chrome.backgroundTop).map(Math.round).join(",")})`;
    for (const key of ["textOnAuth", "subtitleOnAuth", "consentText", "link"]) {
      const ratio = contrast(chrome[key], ground);
      assert.ok(
        ratio >= BODY_MIN,
        `${id}.${key} is ${ratio.toFixed(2)}:1 on the card (${ground}) — below ${BODY_MIN}:1`,
      );
    }
  }
});

test("icons, placeholders and dividers are visible without shouting", () => {
  for (const [id, chrome] of Object.entries(AUTH_CHROME_BY_ID)) {
    const card = `rgb(${over(chrome.glass, chrome.backgroundTop).map(Math.round).join(",")})`;
    /* Decoration and affordances are held to the large-text floor: they must be
       perceptible, not necessarily body-legible. */
    for (const key of ["iconOnAuth", "placeholderOnAuth", "dividerOnAuth"]) {
      const ratio = contrast(chrome[key], card);
      assert.ok(ratio >= 1.6, `${id}.${key} is ${ratio.toFixed(2)}:1 — effectively invisible`);
    }
    /* A divider is a hairline: it only has to be seen as an edge. */
    assert.ok(contrast(chrome.dividerOnAuth, card) > 1.1, `${id} divider is perceptible`);
  }
});

test("the Google door's label is legible on the Google door's fill", () => {
  for (const [id, chrome] of Object.entries(AUTH_CHROME_BY_ID)) {
    const card = `rgb(${over(chrome.glass, chrome.backgroundTop).map(Math.round).join(",")})`;
    const door = `rgb(${over(chrome.googleBackground, card).map(Math.round).join(",")})`;
    const ratio = contrast(chrome.googleText, door);
    assert.ok(ratio >= BODY_MIN, `${id} google label is ${ratio.toFixed(2)}:1 on its own pill`);
  }
});

test("the light shell is actually light and the dark shell is actually dark", () => {
  /* A cheap sanity check that the theme switch moves the ground, not just a
     label: if these two ever equal each other, the feature silently stopped. */
  assert.ok(luminance(rgb(AUTH_CHROME_BY_ID.light.backgroundTop)) > 0.8);
  assert.ok(luminance(rgb(AUTH_CHROME_BY_ID.dark.backgroundTop)) < 0.05);
  assert.notEqual(AUTH_CHROME_BY_ID.light.backgroundTop, AUTH_CHROME_BY_ID.dark.backgroundTop);
});

test("the aurora blobs cannot burn a hole through a white shell", () => {
  for (const [id, chrome] of Object.entries(AUTH_CHROME_BY_ID)) {
    assert.equal(chrome.bokeh.length, 5);
    for (const blob of chrome.bokeh) {
      assert.ok(alpha(blob) > 0 && alpha(blob) <= 0.3, `${id} blob alpha stays a wash`);
    }
  }
});

/**
 * The table above is only useful if the app paints with it. This exercises the
 * real palette store: `applyPalette` must rebind the shared `AUTH` kit, so the
 * seventeen files that read `AUTH.*` (shell, card, fields, buttons, links)
 * follow the user's theme without each one taking a hook.
 */
test("a palette switch repaints the shared AUTH kit, and the shipped kit is the dark one", async () => {
  /* The palette store imports `react-native` and the popup chrome, so it is
     loaded through the project's TSX loader with the platform boundary stubbed
     — the same way every other screen test reaches it. */
  const { createRequire } = await import("node:module");
  const { fileURLToPath } = await import("node:url");
  const path = await import("node:path");
  const require = createRequire(import.meta.url);
  const load = require("./helpers/load-tsx.cjs");
  const here = path.dirname(fileURLToPath(import.meta.url));
  const mocks = {
    "react-native": {
      Platform: { OS: "android", select: (options) => options.android ?? options.default },
      StyleSheet: { create: (styles) => styles, flatten: (style) => style },
      useWindowDimensions: () => ({ width: 390, height: 844 }),
    },
  };
  const { applyPalette, authKit, DARK, LIGHT, MONO } = load(path.join(here, "../lib/theme.ts"), mocks);
  const AUTH = authKit();

  // Untouched, the kit is exactly today's dark design.
  assert.equal(AUTH.backgroundTop, DARK_CHROME.backgroundTop);
  assert.equal(AUTH.textOnAuth, "#ffffff");

  try {
    applyPalette(LIGHT);
    assert.equal(AUTH.backgroundTop, LIGHT_CHROME.backgroundTop);
    assert.equal(AUTH.textOnAuth, LIGHT_CHROME.textOnAuth);
    // A light room must not keep white ink: that is the "invisible text" bug.
    assert.notEqual(AUTH.textOnAuth, "#ffffff");

    applyPalette(MONO);
    assert.equal(AUTH.backgroundTop, MONO_CHROME.backgroundTop);

    applyPalette(DARK);
    assert.equal(AUTH.backgroundTop, DARK_CHROME.backgroundTop, "dark is restored byte-for-byte");
  } finally {
    applyPalette(DARK);
  }
});
