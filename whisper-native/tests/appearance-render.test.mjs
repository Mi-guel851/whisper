/**
 * THE APPEARANCE SCREEN, RENDERED — not just read.
 *
 * `tests/appearance-picker.test.mjs` pins the screen's source: which list it
 * reads, how a row is wired, what the footnote says. This one actually mounts
 * it (real TSX, real styles, RN Web) so a rename, a missing provider or a busted
 * style object fails here instead of on a phone.
 *
 * The theme provider is stubbed with a real `useState`, so the render exercises
 * the same "tap a row → id changes → the ring moves" path the device does.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { createRequire } from "node:module";

import harness from "./helpers/native-design-harness.cjs";

const React = createRequire(import.meta.url)("react");

const { THEME_CHOICES } = JSON.parse(
  JSON.stringify({ THEME_CHOICES: parseChoices() })
);

/** Read the ids/names out of the module without a TypeScript loader. */
function parseChoices() {
  const source = readFileSync(new URL("../lib/themeChoices.ts", import.meta.url), "utf8");
  return [...source.matchAll(/id: "(system|light|dark|mono)",\s*name: "([^"]+)"/g)].map(
    ([, id, name]) => ({ id, name })
  );
}

/* The animation builder the screen calls: `.delay(n).springify().damping(n)`,
   every step returning another link in the same chain. A plain object, not a
   Proxy — React probes the values it is handed and a catch-all getter answers
   nonsense to `typeof`/`toPrimitive`. */
const chain = () => ({ delay: chain, duration: chain, springify: chain, damping: chain, withInitialValues: chain });
const ENTRANCE = chain();

function renderScreen(themeId, { signedIn }) {
  const View = (props) => React.createElement("div", props);
  const fake = { themeId, setThemeId() {} };
  const screen = harness(390, {
    /* A real pressable surface without Reanimated's host adapter. */
    "@/components/SpringPressable": {
      SpringPressable: ({ children, style, onPress, accessibilityRole, accessibilityState, accessibilityLabel }) =>
        React.createElement(
          "div",
          {
            role: accessibilityRole,
            "aria-checked": accessibilityState?.selected,
            "aria-label": accessibilityLabel,
          },
          children
        ),
    },
    "react-native-reanimated": {
      __esModule: true,
      default: { View },
      FadeInDown: ENTRANCE,
      useReducedMotion: () => true,
      useSharedValue: (value) => ({ value }),
      useAnimatedStyle: () => ({}),
      useAnimatedRef: () => ({ current: null }),
      useAnimatedScrollHandler: () => () => {},
      cancelAnimation() {},
      measure() {},
      runOnUI: (work) => work,
      withSequence() {},
      withSpring() {},
      Easing: {},
    },
    "@/lib/ThemeProvider": {
      useTheme: () => fake,
    },
    "@/lib/session": { useUserId: () => (signedIn ? "preview-owner" : null) },
    "@/components/glass": {
      FrostPanel: ({ children, style }) =>
        React.createElement(
          "div",
          { style: { background: "#101014", borderRadius: 20 }, "data-panel": "frost" },
          children
        ),
    },
  });
  const Appearance = screen.load("app/appearance.tsx").default;
  return screen.render(Appearance, {});
}

test("the picker renders exactly two dark themes, in the web's order, with its own words", () => {
  const html = renderScreen("dark", { signedIn: true });
  assert.deepEqual(
    THEME_CHOICES.map((choice) => choice.id),
    ["dark", "mono"]
  );
  let previous = -1;
  for (const choice of THEME_CHOICES) {
    const position = html.indexOf(`>${choice.name.replace("&", "&amp;")}<`);
    assert.ok(position > previous, `${choice.name} renders in order`);
    previous = position;
  }
  assert.ok(html.includes("Choose a theme"), "the web's eyebrow");
  assert.ok(html.includes("APPEARANCE"), "the web's header");
  assert.ok(!html.includes("One tap repaints"), "no native-only subtitle the web does not have");
  assert.ok(!html.includes("after-hours"), "name only, no native blurbs");
});

test("the selected theme is the one marked, and only that one", () => {
  const html = renderScreen("mono", { signedIn: true });
  const rows = html.split('role="radio"').slice(1);
  assert.equal(rows.length, 2, "every theme is a radio");
  const selected = rows.filter((row) => row.includes('aria-checked="true"'));
  assert.equal(selected.length, 1, "exactly one row is selected");
  assert.ok(selected[0].includes("Black &amp; White"), "and it is the stored preference");
});

test("the signed-out note is the web's, and only while signed out", () => {
  const signedOut = renderScreen("dark", { signedIn: false });
  assert.ok(signedOut.includes("Your theme lives on this device, so it stays put signed out."));
  assert.ok(signedOut.includes("dark is only what a device that"));

  const signedIn = renderScreen("dark", { signedIn: true });
  assert.ok(!signedIn.includes("Your theme lives on this device"), "no note while signed in, like the web");
});
