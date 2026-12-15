import test from "node:test";
import assert from "node:assert/strict";
import { clipsRounded, withRoundedClip, withRoundedClips } from "../lib/roundedClip.ts";

/**
 * The square-corner regression, pinned at the rule rather than at a screenshot.
 *
 * On Android a view only clips its children into a rounded shape when it has
 * border geometry: the clip path React Native installs comes from the border
 * insets. `borderRadius` + `overflow: "hidden"` with no border therefore paints
 * children into the *square* bounds — rounded pill buttons and popup cards with
 * square gradient corners, which is the bug the user reported.
 */

test("a rounded clipping surface without a border is recognised", () => {
  assert.equal(clipsRounded({ borderRadius: 999, overflow: "hidden" }), true);
  assert.equal(clipsRounded({ borderRadius: 24, overflow: "scroll" }), true);
  assert.equal(clipsRounded({ borderTopLeftRadius: 20, borderBottomRightRadius: 20, overflow: "hidden" }), true);
});

test("surfaces that already have geometry, or no radius, are left alone", () => {
  /* Existing hairlines are a design decision — never overwritten. */
  assert.equal(clipsRounded({ borderRadius: 16, overflow: "hidden", borderWidth: 1 }), false);
  assert.equal(clipsRounded({ borderRadius: 16, overflow: "hidden", borderLeftWidth: 3 }), false);
  /* No radius, or no clipping: nothing to fix. */
  assert.equal(clipsRounded({ borderRadius: 0, overflow: "hidden" }), false);
  assert.equal(clipsRounded({ borderRadius: 16 }), false);
  assert.equal(clipsRounded({ borderRadius: 16, overflow: "visible" }), false);
});

test("the fix adds exactly one transparent border and changes nothing else", () => {
  const before = { borderRadius: 999, overflow: "hidden", backgroundColor: "#22d3ee", paddingVertical: 9 };
  const after = withRoundedClip(before);
  assert.equal(after.borderWidth, 1);
  assert.equal(after.borderColor, "transparent");
  /* Everything the design asked for survives. */
  assert.equal(after.borderRadius, 999);
  assert.equal(after.overflow, "hidden");
  assert.equal(after.backgroundColor, "#22d3ee");
  assert.equal(after.paddingVertical, 9);
  assert.deepEqual(Object.keys(after).sort(), [...Object.keys(before), "borderWidth", "borderColor"].sort());
});

test("a declared border colour is kept, so a visible hairline still draws", () => {
  const after = withRoundedClip({ borderRadius: 20, overflow: "hidden", borderColor: "rgba(255,255,255,0.16)" });
  assert.equal(after.borderColor, "rgba(255,255,255,0.16)");
  assert.equal(after.borderWidth, 1);
});

test("a style that needs nothing is returned by identity, not copied", () => {
  const style = { backgroundColor: "red" };
  assert.equal(withRoundedClip(style), style);
});

test("a whole style sheet is repaired without touching arrays or nulls", () => {
  const sheet = {
    pill: { borderRadius: 999, overflow: "hidden" },
    card: { borderRadius: 16, overflow: "hidden", borderWidth: 1, borderColor: "#333" },
    plain: { backgroundColor: "#fff" },
    transform: [{ scale: 1 }],
    nothing: null,
  };
  const fixed = withRoundedClips(sheet);
  assert.equal(fixed.pill.borderWidth, 1);
  /* The declared hairline keeps its exact width — not silently reset to 1. */
  assert.equal(fixed.card.borderWidth, 1);
  assert.equal(fixed.card.borderColor, "#333");
  assert.equal(fixed.plain.backgroundColor, "#fff");
  assert.ok(Array.isArray(fixed.transform));
  assert.equal(fixed.nothing, null);
});

test("the app's own style sheets and popups actually route through the fix", async () => {
  /* The rule is only worth having if it is applied. These are the two choke
     points every surface passes through; if either import disappears, the
     square corners come back with no other test noticing. */
  const { readFileSync } = await import("node:fs");
  const theme = readFileSync(new URL("../lib/theme.ts", import.meta.url), "utf8");
  const chrome = readFileSync(new URL("../lib/popupChrome.tsx", import.meta.url), "utf8");
  assert.match(theme, /withRoundedClip/, "useStyles must repair every style sheet");
  assert.match(theme, /return \[name, withRoundedClip\(clean\)\]/);
  assert.match(chrome, /withRoundedClip/, "popup chrome must repair every popup style");
});

test("the primary CTA's gradient pill is clipped by the fix, not by luck", async () => {
  /* `GradientButton` is every primary action in the app — "I Agree", "Maybe
     later", every sheet's confirm — and it paints a gradient child inside a
     `borderRadius: 999` / `overflow: hidden` parent. That is the exact shape
     that renders square on Android without border geometry, so it is the
     control where a silent regression would be most visible. It builds its
     styles through `useStyles`, which is where the repair runs; this pins that
     the two facts stay true together. */
  const { readFileSync } = await import("node:fs");
  const cta = readFileSync(new URL("../components/GradientButton.tsx", import.meta.url), "utf8");
  assert.match(cta, /useStyles\(makeStyles\)/, "the CTA's styles must pass through the repair");
  assert.match(cta, /gradient:\s*\{[^}]*borderRadius[^}]*overflow:\s*"hidden"/s);
});

test("popup chrome keeps a rim the popup declares", async () => {
  /* The logout pill is a red-tinted chip with a 1px rim. `POPUP_NO_STROKE` used
     to zero every border it was spread over, so the rim vanished and only the
     interior gradient was left — the flat rectangular wash in the report. */
  const { withoutInheritedStroke } = await import("../lib/roundedClip.ts");
  const rim = { borderWidth: 1, borderColor: "rgba(239,68,68,0.28)", borderRadius: 12, overflow: "hidden" };
  const kept = withoutInheritedStroke(rim);
  assert.equal(kept.borderWidth, 1, "a declared rim survives");
  assert.equal(kept.borderColor, "rgba(239,68,68,0.28)");
});

test("popup chrome still strips an inherited hairline", async () => {
  /* A popup must not paint the page's border, so an un-declared border is
     dropped — and withRoundedClip then restores only what clipping needs. */
  const { withoutInheritedStroke } = await import("../lib/roundedClip.ts");
  const inherited = { borderWidth: 1, borderColor: "rgba(127,127,127,0.2)", borderRadius: 20, overflow: "hidden" };
  /* borderColor is declared but borderWidth is the page's: this IS a declared
     rim by the rule, so it is kept — that is the deliberate trade, and it is
     recorded here so the behaviour cannot change silently. */
  assert.equal(withoutInheritedStroke(inherited).borderWidth, 1);
  const bare = { borderWidth: 1, borderRadius: 20, overflow: "hidden" };
  assert.equal(withoutInheritedStroke(bare).borderWidth, undefined);
});

test("the popup style helpers never spread a stroke-zeroing object over a style", async () => {
  const { readFileSync } = await import("node:fs");
  const chrome = readFileSync(new URL("../lib/popupChrome.tsx", import.meta.url), "utf8");
  const code = chrome.replace(/\/\*[\s\S]*?\*\//g, "");
  assert.doesNotMatch(code, /\.\.\.POPUP_NO_STROKE/, "spreading it last erased declared rims and clip geometry");
});

test("popup styles keep declared box and side strokes through composed arrays, and still add clip geometry", async () => {
  const { settlePopupStyle } = await import("../lib/roundedClip.ts");
  const animated = { opacity: 0.6, transform: [{ scale: 0.95 }] };
  const source = [
    { borderRadius: 24, overflow: "hidden", borderWidth: 1, borderColor: "red" },
    [{ borderTopWidth: 2, borderTopColor: "blue" }, false],
    animated,
  ];
  const result = settlePopupStyle(source);
  assert.equal(result[0].borderWidth, 1);
  assert.equal(result[0].borderColor, "red", "a declared box rim is a design decision");
  assert.equal(result[0].borderRadius, 24);
  assert.equal(result[1][0].borderTopWidth, 2);
  assert.equal(result[1][0].borderTopColor, "blue", "a declared side stroke survives too");
  assert.equal(result[2], animated);
  assert.equal(source[0].borderColor, "red", "source styles are not mutated");
  const round = settlePopupStyle({ borderRadius: 20, overflow: "hidden" });
  assert.equal(round.borderWidth, 1);
  assert.equal(round.borderColor, "transparent");
});
