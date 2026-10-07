import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const sourceRoots = ["app", "components", "lib", "screens"];
const sourceExtensions = new Set([".ts", ".tsx", ".js", ".jsx"]);

function sourceFiles(directory) {
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return sourceExtensions.has(path.slice(path.lastIndexOf("."))) ? [path] : [];
  });
}

function withoutComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");
}

test("all direct Supabase Auth requests use the ten-second wrapper", () => {
  const calls = /supabase\.auth\.(getSession|getUser|signInWithPassword|signInWithIdToken|signUp|signOut)\s*\(/g;
  const unwrapped = [];

  for (const path of sourceRoots.flatMap((name) => sourceFiles(join(root, name)))) {
    const source = withoutComments(readFileSync(path, "utf8"));
    for (const match of source.matchAll(calls)) {
      const prefix = source.slice(Math.max(0, match.index - 280), match.index);
      if (!/\b(?:authRequest|withAuthTimeout)\s*\(/.test(prefix)) {
        unwrapped.push(`${relative(root, path)}:${source.slice(0, match.index).split("\n").length}`);
      }
    }
  }

  assert.deepEqual(unwrapped, [], `unbounded Supabase Auth calls: ${unwrapped.join(", ")}`);

  const timeout = readFileSync(join(root, "lib/authTimeout.ts"), "utf8");
  assert.match(timeout, /AUTH_REQUEST_TIMEOUT_MS = 10_000/);
  assert.match(timeout, /Promise\.race\(\[Promise\.resolve\(\)\.then\(request\), timedOut\]\)/);
});

test("every auth-state listener goes through the guarded registration helper", () => {
  const authModule = readFileSync(join(root, "lib/supabase.ts"), "utf8");
  const directRegistrations = (authModule.match(/supabase\.auth\.onAuthStateChange\(/g) || []).length;
  assert.equal(directRegistrations, 1, "only the shared helper registers Supabase listeners");
  assert.match(authModule, /export function subscribeToAuthChanges/);
  assert.match(authModule, /try \{\s*\n\s*const result = supabase\.auth\.onAuthStateChange/);
  assert.match(authModule, /observeAuthCallback\("onAuthStateChange callback"/);
  assert.match(authModule, /onAuthStateChange registration failed/);
});
