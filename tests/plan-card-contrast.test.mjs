/**
 * CONTRAST GUARD FOR THE THREE PLAN CARDS.
 *
 * The requirement was "text is readable in both themes" on the redesigned Free,
 * Premium and Gold cards. That is measurable, so it is measured here instead of
 * being trusted to a screenshot: every ink the card paints on its slab — the
 * primary copy, the feature labels, the icon wells' glyphs and the action
 * button's label — is resolved from the real `app/globals.css` tokens and
 * checked against the slab's two gradient ends with the WCAG 2.1 formula.
 *
 * Thresholds: 4.5:1 (AA, normal text) everywhere. The cards are small type —
 * 9.5px eyebrow, 11.5px captions, 12.5px rows — so 3:1 (AA large) would be the
 * wrong bar to hold them to.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const css = read("app/globals.css");

const blockFor = (startMarker, endMarker) => {
  const start = css.indexOf(startMarker);
  assert.ok(start >= 0, `${startMarker} exists`);
  const end = css.indexOf(endMarker, start + startMarker.length);
  return css.slice(start, end >= 0 ? end : undefined);
};

const DARK = blockFor("/* Membership tier tokens", ':root[data-theme="light"] {');
const LIGHT = blockFor(':root[data-theme="light"] {', "@media (prefers-color-scheme: light)");

function token(block, name) {
  const m = block.match(new RegExp(`--${name}:\\s*([^;]+);`));
  assert.ok(m, `--${name} is declared`);
  return m[1].trim();
}

function parseHex(value) {
  const m = value.match(/^#([0-9a-f]{6})$/i);
  assert.ok(m, `expected a flat hex colour, got "${value}"`);
  const h = m[1];
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

function luminance([r, g, b]) {
  const lin = (c) => {
    const v = c / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function contrast(a, b) {
  const la = luminance(a);
  const lb = luminance(b);
  const hi = Math.max(la, lb);
  const lo = Math.min(la, lb);
  return (hi + 0.05) / (lo + 0.05);
}

/* Alpha-tinted `color-mix(..., transparent)` wells are composited over the slab
   before the glyph is measured, because that is what the browser paints. */
function tintedOverTint(rgba, slab) {
  const m = rgba.match(/rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+))?\s*\)/);
  assert.ok(m, `expected an rgb()/rgba() colour, got "${rgba}"`);
  const a = m[4] === undefined ? 1 : Number(m[4]);
  return [0, 1, 2].map((i) => Number(m[i + 1]) * a + slab[i] * (1 - a));
}

for (const [theme, block] of [
  ["dark", DARK],
  ["light", LIGHT],
]) {
  test(`${theme}: every plan-card ink clears WCAG AA on both ends of its slab`, () => {
    for (const tier of ["free", "premium", "gold"]) {
      const slabs = [
        ["surface-1", parseHex(token(block, `membership-${tier}-surface-1`))],
        ["surface-2", parseHex(token(block, `membership-${tier}-surface-2`))],
      ];
      const ink = parseHex(token(block, `membership-${tier}-ink`));
      const muted = parseHex(token(block, `membership-${tier}-muted`));
      const icon = parseHex(token(block, `membership-${tier}-icon`));

      for (const [label, slab] of slabs) {
        assert.ok(contrast(ink, slab) >= 4.5, `${theme}/${tier}: primary copy on ${label} is ${contrast(ink, slab).toFixed(2)}:1`);
        assert.ok(contrast(muted, slab) >= 4.5, `${theme}/${tier}: feature labels on ${label} are ${contrast(muted, slab).toFixed(2)}:1`);
        /* The glyph sits inside a tier-tinted well, not on the bare slab. */
        const well = tintedOverTint(token(block, `membership-${tier}-tint`), slab);
        assert.ok(contrast(icon, well) >= 4.5, `${theme}/${tier}: icons in their well on ${label} are ${contrast(icon, well).toFixed(2)}:1`);
      }

      /* The action button's own gradient in both directions. */
      const ctaInk = parseHex(token(block, `membership-${tier}-cta-ink`));
      for (const end of ["cta-1", "cta-2"]) {
        const c = parseHex(token(block, `membership-${tier}-${end}`));
        assert.ok(contrast(ctaInk, c) >= 4.5, `${theme}/${tier}: CTA label on ${end} is ${contrast(ctaInk, c).toFixed(2)}:1`);
      }
    }
  });
}

test("the dark and light blocks define the same contract — no tier is half-themed", () => {
    /* Hyphens and digits live in the same name components (`surface-1`,
     `cta-1`, `glow-mid`), so the character class has to allow digits. */
  const names = (block) => new Set([...block.matchAll(/--(membership-[a-z0-9-]+):/g)].map((m) => m[1]));
  const dark = names(DARK);
  const light = names(LIGHT);
  for (const tier of ["free", "premium", "gold"]) {
    for (const part of ["surface-1", "surface-2", "pedestal", "ambient", "divider", "icon", "tint", "ink", "muted", "cta-1", "cta-2", "cta-ink"]) {
      const key = `membership-${tier}-${part}`;
      assert.ok(dark.has(key), `the dark block defines ${key}`);
      assert.ok(light.has(key), `the light block defines ${key}`);
    }
  }
});
