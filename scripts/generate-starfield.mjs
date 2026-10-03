/**
 * Starfield tile generator — Whisper global theme background.
 *
 * Generates the seamless star tiles consumed by `app/starfield.css` as
 * `url("data:image/svg+xml,...")` values on `--starfield-{far,mid,near}`.
 *
 * Visual direction (from the product reference):
 *  - A dense glitter field of tiny white dots, brightest/densest toward the
 *    top and thinning toward the bottom. The top→bottom fade is applied as a
 *    CSS mask on the whole layer (see starfield.css), NOT baked into tiles —
 *    a baked gradient would seam every tile height, while a viewport mask
 *    stays perfectly smooth and keeps every tile seamless.
 *  - Many 4-point sparkle stars with long thin cross flares, in three sizes.
 *    A few large haloed ones, more medium, most small.
 *  - Natural randomness: a seeded PRNG (mulberry32) so every build emits the
 *    exact same sky — reviewable, diffable, and identical for both themes.
 *  - ONE distribution, TWO inks: dark theme gets white stars, light theme gets
 *    dark-ink stars at the SAME positions. Both themes therefore share the same
 *    design language; only the ink token differs.
 *  - No visible tiling: three layers at mutually-prime-ish tile sizes
 *    (1180×760, 941×641, 1433×901). A repeat only becomes visible where ALL
 *    three layers align, which is effectively never on a real viewport.
 *
 * Usage: `node scripts/generate-starfield.mjs` — rewrites
 * `app/starfield-tiles.css`. No dependencies.
 */

import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "app", "starfield-tiles.css");

/* Deterministic PRNG — same seed, same sky, every run. */
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const r1 = (n) => Math.round(n * 10) / 10;
const r2 = (n) => Math.round(n * 100) / 100;

/* Inks. Dark-theme stars are pure white; light-theme stars are a deep
   blue-black that reads as ink against the pale canvas without going muddy. */
const INK = { dark: "#ffffff", light: "#1f2440" };

/**
 * Layer recipe: [tileW, tileH, seed, starCount, minR, maxR, minO, maxO].
 * Radii are CSS px at 1x — the tiles repeat at natural size so stars stay
 * crisp (1 unit == 1px, no scaling blur).
 */
const LAYERS = {
  far: { w: 1180, h: 760, seed: 1337, count: 420, minR: 0.5, maxR: 1.1, minO: 0.2, maxO: 0.62 },
  mid: { w: 941, h: 641, seed: 7217, count: 170, minR: 0.8, maxR: 1.7, minO: 0.3, maxO: 0.82 },
  near: { w: 1433, h: 901, seed: 9021, count: 40, minR: 1.3, maxR: 2.3, minO: 0.55, maxO: 1 },
};

/* Near-layer dressing: soft glowing stars + flared sparkles in three sizes.
   Counts are per tile (≈ one desktop viewport); a phone viewport shows
   roughly a third of a tile. */
const NEAR_GLOWS = 8;
const NEAR_SPARKLES = { large: 4, medium: 8, small: 12 };

/** Four-point sparkle path centred on (cx, cy) with radius s. */
function sparklePath(cx, cy, s) {
  const k = r1(s * 0.16);
  const x0 = r1(cx - s), x1 = r1(cx - k), x2 = r1(cx + k), x3 = r1(cx + s);
  const y0 = r1(cy - s), y1 = r1(cy - k), y2 = r1(cy + k), y3 = r1(cy + s);
  const cxr = r1(cx), cyr = r1(cy);
  return (
    `M${cxr} ${y0}Q${x2} ${y1} ${x3} ${cyr}` +
    `Q${x2} ${y2} ${cxr} ${y3}` +
    `Q${x1} ${y2} ${x0} ${cyr}` +
    `Q${x1} ${y1} ${cxr} ${y0}Z`
  );
}

function buildTile(layerName, ink) {
  const L = LAYERS[layerName];
  const rand = mulberry32(L.seed);
  const parts = [];

  for (let i = 0; i < L.count; i++) {
    const cx = r1(rand() * L.w);
    const cy = r1(rand() * L.h);
    /* Bias toward the small end: most stars are distant dust. r^2 falloff. */
    const t = rand();
    const radius = r2(L.minR + (L.maxR - L.minR) * t * t);
    const opacity = r2(L.minO + (L.maxO - L.minO) * rand());
    parts.push(
      `<circle cx='${cx}' cy='${cy}' r='${radius}' fill='${ink}' fill-opacity='${opacity}'/>`
    );
  }

  if (layerName === "near") {
    /* Soft halos. One shared radial gradient; each glow star is a halo disc
       plus a bright core. Inset from the tile edges so halos never clip
       mid-glow at a seam (the seam would still tile seamlessly, but a clipped
       halo reads as a hard dot — the one artifact worth avoiding). */
    parts.push(
      `<defs><radialGradient id='g' cx='50%' cy='50%' r='50%'>` +
        `<stop offset='0%' stop-color='${ink}' stop-opacity='.85'/>` +
        `<stop offset='35%' stop-color='${ink}' stop-opacity='.28'/>` +
        `<stop offset='100%' stop-color='${ink}' stop-opacity='0'/>` +
        `</radialGradient></defs>`
    );
    for (let i = 0; i < NEAR_GLOWS; i++) {
      const cx = r1(20 + rand() * (L.w - 40));
      const cy = r1(20 + rand() * (L.h - 40));
      const halo = r1(7 + rand() * 6);
      const core = r2(1.4 + rand() * 0.9);
      parts.push(`<circle cx='${cx}' cy='${cy}' r='${halo}' fill='url(#g)'/>`);
      parts.push(`<circle cx='${cx}' cy='${cy}' r='${core}' fill='${ink}'/>`);
    }

    /* Flared sparkles, like the reference: a 4-point star with long thin
       cross flares. Large ones also sit in a soft halo. Each tier keeps its
       flares inside the tile (inset > flare length) so no half-flare dangles
       at a seam. */
    const tiers = [
      { n: NEAR_SPARKLES.large, sMin: 10, sMax: 15, flare: 2.8, halo: true, inset: 50 },
      { n: NEAR_SPARKLES.medium, sMin: 6, sMax: 9, flare: 2.6, halo: false, inset: 32 },
      { n: NEAR_SPARKLES.small, sMin: 3.5, sMax: 5.5, flare: 2.2, halo: false, inset: 20 },
    ];
    for (const tier of tiers) {
      for (let i = 0; i < tier.n; i++) {
        const cx = r1(tier.inset + rand() * (L.w - tier.inset * 2));
        const cy = r1(tier.inset + rand() * (L.h - tier.inset * 2));
        const s = r1(tier.sMin + rand() * (tier.sMax - tier.sMin));
        const f = r1(s * tier.flare);
        if (tier.halo) {
          parts.push(`<circle cx='${cx}' cy='${cy}' r='${r1(s * 1.7)}' fill='url(#g)'/>`);
        }
        parts.push(
          `<line x1='${r1(cx - f)}' y1='${cy}' x2='${r1(cx + f)}' y2='${cy}' ` +
            `stroke='${ink}' stroke-width='0.9' stroke-opacity='.7'/>`
        );
        parts.push(
          `<line x1='${cx}' y1='${r1(cy - f)}' x2='${cx}' y2='${r1(cy + f)}' ` +
            `stroke='${ink}' stroke-width='0.9' stroke-opacity='.7'/>`
        );
        parts.push(
          `<path d='${sparklePath(cx, cy, s)}' fill='${ink}' fill-opacity='.95'/>`
        );
        parts.push(`<circle cx='${cx}' cy='${cy}' r='1.6' fill='${ink}'/>`);
      }
    }
  }

  const L_ = LAYERS[layerName];
  return (
    `<svg xmlns='http://www.w3.org/2000/svg' width='${L_.w}' height='${L_.h}' ` +
    `viewBox='0 0 ${L_.w} ${L_.h}'>${parts.join("")}</svg>`
  );
}

/* Minimal data-URI encoding: escape only what breaks a quoted CSS url(). */
function toDataUri(svg) {
  return (
    'url("data:image/svg+xml,' +
    svg.replace(/</g, "%3C").replace(/>/g, "%3E").replace(/#/g, "%23") +
    '")'
  );
}

const lines = [
  "/* AUTO-GENERATED by scripts/generate-starfield.mjs — do not edit by hand. */",
  "/* Run `node scripts/generate-starfield.mjs` to regenerate deterministically. */",
  "",
  "/* Dark theme: white stars. Also the default before [data-theme] resolves. */",
  ":root {",
];
for (const name of Object.keys(LAYERS)) {
  lines.push(`  --starfield-${name}: ${toDataUri(buildTile(name, INK.dark))};`);
}
lines.push("}", "", "/* Light theme: same sky, dark ink. */", ':root[data-theme="light"] {');
for (const name of Object.keys(LAYERS)) {
  lines.push(`  --starfield-${name}: ${toDataUri(buildTile(name, INK.light))};`);
}
lines.push("}", "");

writeFileSync(OUT, lines.join("\n"));
console.log(`wrote ${OUT} (${lines.join("\n").length} bytes)`);
