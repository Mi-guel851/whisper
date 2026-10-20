/*
 * BACKEND CONTRACT — the native app is only as working as the database it
 * calls. This test compares every `supabase.rpc("…")` and every
 * `supabase.from("…")` in the app against `supabase/migrations/`, and fails
 * when the two disagree.
 *
 * Why it exists: a renamed parameter is invisible to TypeScript (the client is
 * `as never`-cast at several call sites and the generated types are loose), it
 * survives `tsc`, it survives the whole test suite, and it fails only on a
 * real phone with `PGRST202: Could not find the function …`. Same for a table
 * that was renamed in a migration. Neither failure is reproducible here — no
 * database, no credentials — so the repository is checked instead.
 *
 * The check is static, so it proves the *shape* of the contract, not that the
 * live project matches it. Two things it cannot see, both documented:
 *   - `profiles`, `messages`, `conversations`, `direct_messages` and
 *     `profile_views` were created in the Supabase dashboard before
 *     `supabase/migrations/` existed. Their policies live only in the live
 *     database; `supabase/scripts/rls-audit.sql` is the read-only script that
 *     checks them there.
 *   - Everything a migration does at run time (triggers, grants, RLS) is
 *     asserted by the migration files, not by this file.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const appRoot = join(here, "..");
const migrationsDir = join(appRoot, "..", "supabase", "migrations");

/*
 * Tables that predate the migrations folder. Keep this list short and explain
 * every entry: it is the set of relations this repository cannot create from
 * scratch, and therefore cannot verify.
 */
const LEGACY_TABLES = new Map([
  ["profiles", "dashboard-era table; policies checked by supabase/scripts/rls-audit.sql"],
  ["messages", "dashboard-era table; policies checked by supabase/scripts/rls-audit.sql"],
  ["conversations", "dashboard-era table; checked by the same script"],
  ["direct_messages", "dashboard-era table; checked by supabase/scripts/send-path-audit.sql"],
  ["profile_views", "dashboard-era table; write path is a definer RPC"],
]);

const skip = !existsSync(migrationsDir)
  ? "supabase/migrations is not next to whisper-native (standalone checkout)"
  : false;

/* ------------------------------------------------------------------ */
/* Source scanning                                                     */
/* ------------------------------------------------------------------ */

/** Every .ts/.tsx file in the app, excluding generated/vendored trees. */
function appSources(dir = appRoot, out = []) {
  for (const entry of readdirSync(dir)) {
    if (["node_modules", "android", "ios", ".git", ".expo", "dist"].includes(entry)) continue;
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) appSources(path, out);
    else if (/\.(ts|tsx)$/.test(entry)) out.push(path);
  }
  return out;
}

/**
 * Top-level keys of the object literal that starts at `from`, or null when the
 * call passes no object. Handles `{ ids }` shorthand and single-line objects,
 * which is how most of this app calls RPCs.
 */
function objectKeys(src, from) {
  let i = from;
  const space = () => { while (i < src.length && /\s/.test(src[i])) i += 1; };
  space();
  if (src[i] === ",") { i += 1; space(); }
  if (src[i] !== "{") return null;

  const keys = [];
  let depth = 0;
  let segment = "";
  for (; i < src.length; i += 1) {
    const ch = src[i];
    if (ch === "{") { depth += 1; if (depth === 1) continue; }
    if (ch === "}") {
      depth -= 1;
      if (depth === 0) {
        if (segment.trim()) keys.push(segment);
        return keys;
      }
    }
    if (depth === 0) continue;
    if (depth === 1 && ch === ",") { keys.push(segment); segment = ""; continue; }
    if (depth >= 1) segment += ch;
  }
  return keys; // unterminated: let the caller see what it can
}

function keyName(segment) {
  const trimmed = segment.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("...")) return { spread: true };
  const named = trimmed.match(/^([A-Za-z_$][\w$]*)\s*:/);
  if (named) return { name: named[1].toLowerCase() };
  const shorthand = trimmed.match(/^([A-Za-z_$][\w$]*)$/);
  if (shorthand) return { name: shorthand[1].toLowerCase() };
  return { name: null }; // a computed key, e.g. `[x]: y`
}

/** `{ file, line, name, args: string[] | null, spread }` for every .rpc call. */
function rpcCalls() {
  const calls = [];
  for (const file of appSources()) {
    const src = readFileSync(file, "utf8");
    const re = /\.rpc\(\s*(["'`])([a-z0-9_]+)\1/g;
    let match;
    while ((match = re.exec(src))) {
      const raw = objectKeys(src, re.lastIndex) ?? [];
      const args = [];
      let spread = false;
      for (const segment of raw) {
        const parsed = keyName(segment);
        if (!parsed) continue;
        if (parsed.spread) spread = true;
        else if (parsed.name) args.push(parsed.name);
      }
      calls.push({
        file: relative(appRoot, file),
        line: src.slice(0, match.index).split("\n").length,
        name: match[2].toLowerCase(),
        args,
        spread,
      });
    }
  }
  return calls;
}

/** Every relation read or written through PostgREST (`.from("x")`). */
function relationCalls() {
  const calls = [];
  for (const file of appSources()) {
    const src = readFileSync(file, "utf8");
    const re = /\.from\(\s*["']([a-z0-9_]+)["']\s*\)/g;
    let match;
    while ((match = re.exec(src))) {
      const before = src.slice(Math.max(0, match.index - 40), match.index);
      if (/storage\s*$/.test(before)) continue; // a bucket, not a table
      calls.push({
        file: relative(appRoot, file),
        line: src.slice(0, match.index).split("\n").length,
        name: match[1],
      });
    }
  }
  return calls;
}

/* ------------------------------------------------------------------ */
/* Migration scanning                                                  */
/* ------------------------------------------------------------------ */

function migrations() {
  return readdirSync(migrationsDir)
    .filter((f) => f.endsWith(".sql"))
    .sort()
    .map((f) => ({ file: f, sql: readFileSync(join(migrationsDir, f), "utf8") }));
}

/** name → [{ params, required, file }] in migration order. */
function functionSignatures(files) {
  const out = new Map();
  for (const { file, sql } of files) {
    const re = /create\s+(?:or\s+replace\s+)?function\s+(?:public\.)?([a-z0-9_]+)\s*\(([\s\S]*?)\)\s*returns/gi;
    let match;
    while ((match = re.exec(sql))) {
      const name = match[1].toLowerCase();
      const body = match[2].trim();
      const parts = body ? body.split(",").map((p) => p.trim()).filter(Boolean) : [];
      const params = new Set();
      const required = new Set();
      for (const part of parts) {
        const ident = (part.split(/\s+/)[0] ?? "").toLowerCase();
        if (!ident || ["in", "out", "inout", "variadic"].includes(ident)) continue;
        params.add(ident);
        if (!/\bdefault\b/i.test(part)) required.add(ident);
      }
      if (!out.has(name)) out.set(name, []);
      out.get(name).push({ params, required, file });
    }
  }
  return out;
}

function relations(files) {
  const out = new Set();
  for (const { sql } of files) {
    const re = /create\s+(?:table|view)\s+(?:if\s+not\s+exists\s+)?(?:public\.)?([a-z0-9_]+)/gi;
    let match;
    while ((match = re.exec(sql))) out.add(match[1].toLowerCase());
  }
  return out;
}

const files = skip ? [] : migrations();
const signatures = skip ? new Map() : functionSignatures(files);
const knownRelations = skip ? new Set() : relations(files);

/* ------------------------------------------------------------------ */
/* Tests                                                               */
/* ------------------------------------------------------------------ */

test("every RPC the app calls is defined in a migration", { skip }, () => {
  const undefinedCalls = rpcCalls().filter((call) => !signatures.has(call.name));
  assert.deepEqual(
    undefinedCalls.map((c) => `${c.name} (${c.file}:${c.line})`),
    [],
    "a call to a function no migration creates fails at runtime with PGRST202"
  );
});

test("every RPC argument name exists in the function signature", { skip }, () => {
  const problems = [];
  for (const call of rpcCalls()) {
    const definitions = signatures.get(call.name);
    if (!definitions) continue; // reported by the test above
    if (call.spread) continue; // `...args` cannot be checked statically
    const allowed = new Set();
    for (const definition of definitions) for (const p of definition.params) allowed.add(p);
    const unknown = call.args.filter((arg) => !allowed.has(arg));
    if (unknown.length) {
      problems.push(`${call.name} (${call.file}:${call.line}) passes ${unknown.join(", ")}`);
    }
  }
  assert.deepEqual(problems, [], "a renamed parameter is a runtime 404, not a type error");
});

test("every RPC call supplies the arguments the definition requires", { skip }, () => {
  const problems = [];
  for (const call of rpcCalls()) {
    const definitions = signatures.get(call.name);
    if (!definitions || call.spread) continue;
    const newest = definitions[definitions.length - 1];
    const missing = [...newest.required].filter((p) => !call.args.includes(p));
    if (missing.length) {
      problems.push(`${call.name} (${call.file}:${call.line}) omits ${missing.join(", ")}`);
    }
  }
  assert.deepEqual(problems, [], "a required parameter with no default makes the call fail");
});

test("every relation the app touches exists, or is a documented legacy table", { skip }, () => {
  const unknown = relationCalls()
    .filter((call) => !knownRelations.has(call.name) && !LEGACY_TABLES.has(call.name))
    .map((call) => `${call.name} (${call.file}:${call.line})`);
  assert.deepEqual(unknown, [], "an unknown relation is a PGRST205 at runtime");
});

test("the scanner actually sees the app", { skip }, () => {
  // A scanner that finds nothing would make every assertion above vacuous.
  const calls = rpcCalls();
  const relationsFound = relationCalls();
  assert.ok(calls.length >= 60, `expected the app's RPC calls, found ${calls.length}`);
  assert.ok(relationsFound.length >= 20, `expected the app's table calls, found ${relationsFound.length}`);
  assert.ok(new Set(calls.map((c) => c.name)).size >= 40, "expected a broad spread of functions");
});

test("the legacy-table allowlist has not grown silently", { skip }, () => {
  assert.deepEqual(
    [...LEGACY_TABLES.keys()].sort(),
    ["conversations", "direct_messages", "messages", "profile_views", "profiles"],
    "adding a table here means the repository cannot rebuild the schema; justify it in the comment"
  );
});
