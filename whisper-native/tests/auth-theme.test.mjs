import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { authChromeFor, AUTH_CHROME_BY_ID } from "../lib/authTheme.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const read = (relative) => fs.readFileSync(path.join(here, relative), "utf8");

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

test("the dark column is the redesign room; light chrome is untouched", () => {
  /* 2026-12-30 redesign port: flat #050508 ground, solid #0b0b10 fields,
     mockup CTA ramp #06b6d4→#8b5cf6, white Google pill. Mono shares the
     geometry with a neutral ramp. Light keeps its shipped wash/glass. */
  assert.equal(AUTH_CHROME_BY_ID.dark.backgroundTop, "#050508");
  assert.equal(AUTH_CHROME_BY_ID.dark.backgroundBottom, "#050508");
  assert.equal(AUTH_CHROME_BY_ID.dark.textOnAuth, "#ffffff");
  assert.equal(AUTH_CHROME_BY_ID.dark.glass, "#0b0b10");
  assert.equal(AUTH_CHROME_BY_ID.dark.inputRest, "#0b0b10");
  assert.equal(AUTH_CHROME_BY_ID.dark.inputHairline, "rgba(255,255,255,0.16)");
  assert.deepEqual([...AUTH_CHROME_BY_ID.dark.ctaColors], ["#06b6d4", "#8b5cf6"]);
  assert.deepEqual([...AUTH_CHROME_BY_ID.dark.accentColors], ["#22d3ee", "#a855f7"]);
  assert.equal(AUTH_CHROME_BY_ID.dark.cornerGlowTop, "rgba(14,116,144,0.28)");
  assert.equal(AUTH_CHROME_BY_ID.dark.cornerGlowBottom, "rgba(126,34,206,0.24)");
  assert.equal(AUTH_CHROME_BY_ID.dark.googleBackground, "#ffffff");
  assert.equal(AUTH_CHROME_BY_ID.dark.googleText, "#111116");
  assert.equal(AUTH_CHROME_BY_ID.dark.solid, true);
  assert.equal(AUTH_CHROME_BY_ID.mono.backgroundTop, "#050508");
  assert.equal(AUTH_CHROME_BY_ID.mono.solid, true);
  assert.equal(AUTH_CHROME_BY_ID.light.solid, false);
  assert.equal(AUTH_CHROME_BY_ID.light.backgroundTop, "#f7f8fc");
  assert.equal(AUTH_CHROME_BY_ID.light.glass, "rgba(255,255,255,0.78)");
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

test("the inset panels take their ink with them, in every theme", () => {
  /* The phone block and the note strip are drawn ON the card, so their ink is
     measured against the inset's own composite — not against the card, which is
     what made a white-on-white panel possible on the light column. */
  for (const [id, chrome] of Object.entries(AUTH_CHROME_BY_ID)) {
    const card = `rgb(${over(chrome.glass, chrome.backgroundTop).map(Math.round).join(",")})`;
    const insetGround = `rgb(${over(chrome.inset, card).map(Math.round).join(",")})`;
    for (const key of ["insetLabel", "insetText"]) {
      const ratio = contrast(chrome[key], insetGround);
      assert.ok(
        ratio >= BODY_MIN,
        `${id}.${key} is ${ratio.toFixed(2)}:1 on the inset (${insetGround}) — below ${BODY_MIN}:1`,
      );
    }
    /* A placeholder is an affordance, not content: perceptible is enough. */
    const placeholder = contrast(chrome.insetPlaceholder, insetGround);
    assert.ok(placeholder >= 1.6, `${id}.insetPlaceholder is ${placeholder.toFixed(2)}:1`);

    /* And the inset must be *visible as a panel* against the card it sits on.
       This is the specific mistake the light theme invites: 5% white over a
       white card is no panel at all. */
    const edge = contrast(insetGround, card);
    if (chrome.solid) {
      /* Solid redesign: inset and card are the same #0b0b10 material; the
         panel reads by its border against the #050508 ground. */
      assert.notEqual(chrome.inset, chrome.backgroundTop, `${id} inset differs from the ground`);
      assert.ok(alpha(chrome.insetBorder) >= 0.14, `${id} inset border defines the panel`);
    } else {
      assert.ok(edge >= 1.06, `${id} inset panel is ${edge.toFixed(3)}:1 against the card — invisible`);
    }

    /* The recessed well has to read against the inset it is cut into. */
    const wellGround = `rgb(${over(chrome.well, insetGround).map(Math.round).join(",")})`;
    assert.ok(
      contrast(wellGround, insetGround) >= 1.04,
      `${id} well is indistinguishable from its inset`,
    );
    assert.ok(
      contrast(chrome.insetText, wellGround) >= BODY_MIN,
      `${id}.insetText fails on the well`,
    );
  }
});

test("a met password rule is legible green on the card, in every theme", () => {
  /* #22c55e is the obvious success green and it measures about 2.1:1 on a white
     card — visible as a colour, unreadable as text. The light column darkens it. */
  for (const [id, chrome] of Object.entries(AUTH_CHROME_BY_ID)) {
    const card = `rgb(${over(chrome.glass, chrome.backgroundTop).map(Math.round).join(",")})`;
    const ratio = contrast(chrome.successOnAuth, card);
    assert.ok(
      ratio >= BODY_MIN,
      `${id}.successOnAuth is ${ratio.toFixed(2)}:1 on the card — below ${BODY_MIN}:1`,
    );
    /* It must still read as GREEN beside the unmet-rule ink, not as a slightly
       different grey. */
    assert.notEqual(chrome.successOnAuth.toLowerCase(), chrome.subtitleOnAuth.toLowerCase());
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

test("the shell wash, the inset panels and the root are all in the same theme", () => {
  /* A screen can only have ONE theme: if the shell follows the palette while
     the wash behind it, or the panel inside it, stays dark, the result is the
     "washed out / invisible" mix of the report. These read the components that
     paint those layers and assert they take their colour from the live kit
     rather than a literal. */
  const wash = read("../components/ui/AuthBackground.tsx");
  /* Dark/mono: flat ground + static corner glows, no wash/waves. Light keeps
     its wash, vignette and travelling rims untouched. */
  assert.match(wash, /chrome\.solid/, "the solid material gates the redesign ground");
  assert.match(wash, /auth-corner-top/, "cyan corner glow, top-left");
  assert.match(wash, /auth-corner-bottom/, "purple corner glow, bottom-right");
  assert.match(wash, /chrome\.isLight \? LIGHT_WASH : DARK_WASH/, "the light wash is chosen per theme");
  assert.match(wash, /chrome\.isLight \? LIGHT_VIGNETTE : DARK_VIGNETTE/);

  const shell = read("../components/ui/AuthShell.tsx");
  assert.match(shell, /backgroundColor: chrome\.backgroundTop/, "the shell ground is themed");
  assert.match(shell, /chrome\.isLight \? "dark" : "light"/, "the status-bar ink flips");
  assert.ok(
    !/#050208/.test(shell),
    "no hardcoded near-black may survive in the shell",
  );

  const profile = read("../app/complete-profile.tsx");
  assert.match(profile, /backgroundColor: AUTH\.inset/, "the phone panel follows the theme");
  assert.match(profile, /color: AUTH\.insetText/, "and so does the text on it");
  assert.ok(
    !/color: "#ffffff"/.test(profile),
    "no literal white ink in a screen that must work on white",
  );

  const screen = read("../components/Screen.tsx");
  assert.match(screen, /authGround: \{ backgroundColor: COLORS\.background \}/, "the ambient backing is themed");
});
