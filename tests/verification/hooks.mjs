/**
 * Module-resolution hooks for the verification/moderation test.
 *
 * Same bridge as tests/harness/hooks.mjs — Node 22 strips types from .ts
 * natively and `@/` comes from tsconfig.json — with one double: the Supabase
 * admin client, replaced by an in-memory blocklist so the moderation engine
 * runs against real code and fake data.
 */
import { pathToFileURL, fileURLToPath } from "node:url";
import { existsSync, statSync } from "node:fs";
import path from "node:path";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, "..", "..");

const STUBS = {
  "@/lib/supabase/admin": path.join(HERE, "stubs", "admin.mjs"),
};

export async function resolve(specifier, context, nextResolve) {
  if (STUBS[specifier]) {
    return { url: pathToFileURL(STUBS[specifier]).href, shortCircuit: true };
  }

  if (specifier.startsWith("@/")) {
    const base = path.join(REPO, specifier.slice(2));
    const resolved = withExtension(base);
    if (resolved) {
      return { url: pathToFileURL(resolved).href, shortCircuit: true };
    }
  }

  return nextResolve(specifier, context);
}

function withExtension(base) {
  if (existsSync(base)) {
    const stat = statSync(base);
    if (stat.isFile()) return base;
    for (const ext of [".ts", ".mjs", ".js"]) {
      if (existsSync(path.join(base, "index" + ext))) return path.join(base, "index" + ext);
    }
    return null;
  }
  for (const ext of [".ts", ".mjs", ".js", ".tsx"]) {
    if (existsSync(base + ext)) return base + ext;
  }
  return null;
}
