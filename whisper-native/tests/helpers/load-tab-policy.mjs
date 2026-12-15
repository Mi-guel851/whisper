/**
 * Loads `lib/nativeTabBar.ts` without a device, a bundler or a navigation host.
 *
 * The file is plain data and pure functions except for three module-scope reads
 * (`COLORS`, `GLASS`, `PALETTE_ID` from the theme, and `Platform.OS`). This
 * helper strips the types, substitutes exactly those three boundaries, and
 * evaluates the real source — so the fixture is the app's own tab policy, not a
 * copy of it that could disagree.
 *
 * Everything else in the app's test harness (`tests/helpers/load-tsx.cjs`)
 * compiles TSX through Babel and stubs React Native wholesale; that is the
 * wrong tool for a pure module, and Node's own type stripping is enough here.
 */
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import path from "node:path";
import vm from "node:vm";

/** The theme values the policy reads. Kept in one place so a theme change is a
 *  one-line edit here and the assertions below still describe behaviour. */
export const THEME_STUB = {
  COLORS: {
    purple: "#8B5CF6",
    pink: "#EC4899",
    contrast: "#FFFFFF",
    cyanSoft: "rgba(34,211,238,0.12)",
  },
  GLASS: { tint: "dark" },
  PALETTE_ID: "dark",
  withAlpha: (color) => color,
};

export function loadTabPolicy(root = process.cwd()) {
  let source = stripTypeScriptTypes(readFileSync(path.join(root, "lib/nativeTabBar.ts"), "utf8"));

  /* `import type { … }` carries no runtime value. */
  source = source.replace(/import\s+type\s+\{[^}]*\}\s+from\s+["'][^"']+["'];?/g, "");
  /* Value imports become reads from the stub table. */
  source = source.replace(/import\s+\{([^}]*)\}\s+from\s+["'][^"']+["'];?/g, (_, names) => {
    const locals = names
      .split(",")
      .map((name) => name.trim())
      .filter((name) => name && !name.startsWith("type "))
      .map((name) => {
        const [original, alias] = name.split(/\s+as\s+/);
        return `${(alias ?? original).trim()} = globalThis.__stub[${JSON.stringify(original.trim())}] ?? undefined`;
      });
    return locals.length ? locals.join("; ") + ";" : "";
  });
  source = source.replace(/export\s+/g, "");

  const context = vm.createContext({
    __stub: {
      ...THEME_STUB,
      Platform: { OS: "android" },
      TAB_NAMES: ["feed", "discover", "dms", "notifications", "profile"],
    },
    require: () => ({}),
    console: { warn() {} },
  });

  vm.runInContext(
    source +
      `
globalThis.api = {
  NATIVE_TABS, NATIVE_TAB_BY_NAME, NATIVE_TAB_NAMES,
  badgeValueFor, supportsTranslucentTabBar, tabBarPalette,
  tabBarPlatformProps, missingRoutes, TAB_NAMES,
};`,
    context,
    { filename: "lib/nativeTabBar.ts" }
  );
  return context.api;
}
