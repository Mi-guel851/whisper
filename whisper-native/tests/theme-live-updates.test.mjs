import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const read = (relative) => fs.readFileSync(path.join(here, relative), "utf8");

/**
 * A THEME CHANGE HAS TO LAND ON THE NEXT FRAME.
 *
 * Two ways it did not:
 *
 *  1. A style sheet built at MODULE SCOPE from the live palette. `COLORS` and the
 *     `AUTH` kit are rebound in place on every palette change, but a
 *     `StyleSheet.create` that already ran captured the values of whichever theme
 *     was active the first time that module was imported — so the screen kept
 *     the old colours and only caught up on the next app launch, when the module
 *     was imported again in the new theme. That is the report exactly.
 *
 *  2. A component that reads the palette WITHOUT subscribing to it. Every screen
 *     gets a re-render from `useStyles`; the native tab bar reads
 *     `tabBarPalette()` and never subscribed, so it repainted only when
 *     something else forced a render.
 */

const THEME_FILES = (() => {
  const roots = ["app", "components"];
  const out = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(path.join(here, "..", dir), { withFileTypes: true })) {
      const rel = path.posix.join(dir, entry.name);
      if (entry.isDirectory()) walk(rel);
      else if (/\.tsx?$/.test(entry.name)) out.push(rel);
    }
  };
  roots.forEach(walk);
  return out;
})();

test("no style sheet reads the live palette at module scope", () => {
  const offenders = [];
  for (const rel of THEME_FILES) {
    const source = read(path.join("..", rel));
    /* Top-level `const x = StyleSheet.create(` only — inside a factory it is fine,
       because the factory runs per render. */
    const re = /^const \w+ = StyleSheet\.create\(/gm;
    let match;
    while ((match = re.exec(source))) {
      let depth = 0;
      const open = source.indexOf("(", match.index);
      let i = open;
      for (; i < source.length; i += 1) {
        if (source[i] === "(") depth += 1;
        else if (source[i] === ")") {
          depth -= 1;
          if (depth === 0) break;
        }
      }
      const block = source.slice(open, i);
      if (/\b(COLORS|GLASS|AUTH|GRADIENT_COLORS|GRADIENT_TEXT)\./.test(block)) {
        offenders.push(rel);
      }
    }
  }
  assert.deepEqual(
    offenders,
    [],
    `these freeze the first theme at import and only update on relaunch: ${offenders.join(", ")}`
  );
});

test("the native tab bar subscribes to the palette it reads", () => {
  /* Comments are stripped first: the explanation above the call names both
     functions, so a naive `indexOf` would compare the comment against the code
     and report the wrong order. */
  const tabs = read("../app/(tabs)/_layout.tsx")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");
  assert.match(tabs, /tabBarPalette\(\)/, "the dock reads the palette");
  assert.match(
    tabs,
    /usePaletteSubscription\(\)/,
    "…and must subscribe, or it keeps the colours of its last render"
  );
  /* The subscription has to come BEFORE the read, otherwise the value is
     captured on a render that is not subscribed to the change. */
  assert.ok(
    tabs.indexOf("usePaletteSubscription()") < tabs.indexOf("tabBarPalette()"),
    "subscribe first, then read"
  );
});

test("the palette store can be subscribed to without building a style sheet", () => {
  const theme = read("../lib/theme.ts");
  assert.match(theme, /export function usePaletteSubscription\(\)/);
  assert.match(theme, /useSyncExternalStore\(subscribePalette, getPaletteVersion/);
});

test("a crash card follows the theme it is shown in", () => {
  const boundary = read("../components/RouteErrorBoundary.tsx");
  /* A class component: it subscribes by hand and rebuilds the sheet per render,
     because it cannot call `useStyles`. */
  assert.match(boundary, /subscribePalette\(\(\) => this\.forceUpdate\(\)\)/);
  assert.match(boundary, /const styles = makeStyles\(\);/, "the sheet is built per render");
  const unsub = boundary.split("componentWillUnmount()")[1] ?? "";
  assert.match(unsub.slice(0, 220), /unsubscribePalette/, "and released on unmount");
});

test("the auth frame does not freeze its first theme", () => {
  for (const file of ["../components/ui/AuthShell.tsx", "../components/ui/AuthBackground.tsx"]) {
    const source = read(file);
    assert.match(source, /const makeStyles = \(\) => StyleSheet\.create\(/, `${file} uses a factory`);
    assert.match(source, /const styles = useStyles\(makeStyles\)/, `${file} rebuilds on palette change`);
  }
});
