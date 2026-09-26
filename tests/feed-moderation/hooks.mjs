/**
 * Module-resolution bridge for the feed-moderation test.
 *
 * Same idea as tests/verification/hooks.mjs — Node 22 strips the types from
 * .ts natively and `@/` resolves out of tsconfig.json — with two doubles:
 *
 *   @supabase/supabase-js  replaced by an in-memory client, so the LIVE route
 *                          handlers in app/api/** can be imported and called
 *                          without a database. Every insert into
 *                          public_feed_posts is recorded, which is how the
 *                          test proves a blocked post never reaches the table.
 *   next/server           Next ships this as `next/server.js`; the route files
 *                          import it without the extension, which plain Node
 *                          ESM will not resolve.
 */
import { pathToFileURL, fileURLToPath } from "node:url";
import { existsSync, statSync } from "node:fs";
import path from "node:path";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, "..", "..");

const SUPABASE_STUB = path.join(HERE, "stubs", "supabase-js.mjs");
/* lib/admin/auth cannot be loaded by Node's strip-only TypeScript mode (it uses
   a constructor parameter property), and the feed routes only want one
   constant out of it. */
const ADMIN_AUTH_STUB = path.join(HERE, "stubs", "admin-auth.mjs");

export async function resolve(specifier, context, nextResolve) {
  if (specifier === "@supabase/supabase-js") {
    return { url: pathToFileURL(SUPABASE_STUB).href, shortCircuit: true };
  }

  if (specifier === "@/lib/admin/auth") {
    return { url: pathToFileURL(ADMIN_AUTH_STUB).href, shortCircuit: true };
  }

  /* The route files import "next/server"; Node needs the extension. */
  if (specifier === "next/server") {
    return nextResolve("next/server.js", context);
  }

  if (specifier.startsWith("@/")) {
    const base = path.join(REPO, specifier.slice(2));
    if (existsSync(base)) {
      const stat = statSync(base);
      if (stat.isFile()) {
        return { url: pathToFileURL(base).href, shortCircuit: true };
      }
      for (const ext of [".ts", ".mjs", ".js"]) {
        const index = path.join(base, "index" + ext);
        if (existsSync(index)) {
          return { url: pathToFileURL(index).href, shortCircuit: true };
        }
      }
      return null;
    }
    for (const ext of [".ts", ".mjs", ".js", ".tsx"]) {
      if (existsSync(base + ext)) {
        return { url: pathToFileURL(base + ext).href, shortCircuit: true };
      }
    }
    return null;
  }

  /* Node's strip-only TypeScript mode cannot resolve extensionless imports the
     way the bundler does ("@/lib/cooldownText", "./feed"). Retry with the
     extension the bundler would have added. */
  try {
    return await nextResolve(specifier, context);
  } catch (err) {
    if (err?.code !== "ERR_MODULE_NOT_FOUND" || !specifier.startsWith(".")) throw err;
    const parent = context.parentURL ? fileURLToPath(context.parentURL) : null;
    if (!parent || !parent.endsWith(".ts")) throw err;
    const base = path.resolve(path.dirname(parent), specifier);
    for (const ext of [".ts", ".tsx", ".mjs", ".js", "/index.ts", "/index.mjs", "/index.js"]) {
      if (existsSync(base + ext)) {
        return { url: pathToFileURL(base + ext).href, shortCircuit: true };
      }
    }
    throw err;
  }
}
