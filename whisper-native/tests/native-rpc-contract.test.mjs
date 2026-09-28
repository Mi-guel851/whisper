import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

/**
 * EVERY `.rpc()` CALL IN THE NATIVE APP, CHECKED AGAINST THE DATABASE.
 *
 * Why this exists: unlocking a hint did not work. The function is
 * `unlock_hint_with_coins(target_message_id uuid)` and the app was calling it
 * with `{ p_message_id }`. PostgREST resolves an RPC by argument name, so the
 * two never met — the call came back as "could not find the function … in the
 * schema cache", no coins were spent, no reveal was written, and the button
 * simply appeared to do nothing. Nothing in the type system can catch that:
 * `supabase.rpc` takes a string and an object it types loosely, and a mismatch
 * is a *runtime* failure on a screen that was never wired to a test.
 *
 * So this suite reads the real parameter names out of the migrations and checks
 * every call site against them. It is deliberately careful about three things a
 * naive version gets wrong:
 *
 *   • `grant execute on function f(uuid, text)` lists the signature with TYPES
 *     where the parameters would be. Only `create function` statements define
 *     parameter names.
 *   • A parameter may be `p_message_ids uuid[]` or `p_user_id uuid default
 *     auth.uid()`. `uuid[]` is still a type, a defaulted parameter may legally
 *     be omitted by the caller.
 *   • In `{ p_user_id: userId }` the *value* must never be mistaken for a key —
 *     the first draft of this test did exactly that and accused ten call sites
 *     of being wrong.
 */

const here = fileURLToPath(new URL("../", import.meta.url));
const migrationsDir = join(here, "..", "supabase", "migrations");

/** The SQL words a parameter's type can begin with. */
const TYPES = new Set([
  "uuid", "text", "citext", "integer", "int", "int4", "int8", "bigint", "smallint", "boolean", "bool",
  "json", "jsonb", "timestamptz", "timestamp", "date", "time", "interval", "numeric", "decimal",
  "real", "double", "bytea", "void", "record", "inet", "cidr", "macaddr", "money", "character",
  "char", "varchar", "serial", "bigserial", "public",
]);

/** `create [or replace] function public.<name>(<params>)` → { name, type, required } per parameter. */
function signaturesFrom(sql) {
  const found = new Map();
  const pattern = /create\s+(?:or\s+replace\s+)?function\s+public\.([a-z0-9_]+)\s*\(([^)]*)\)/gi;

  for (const match of sql.matchAll(pattern)) {
    const [, name, rawParams] = match;
    const params = new Map();

    for (const piece of rawParams.split(",")) {
      const tokens = piece.trim().split(/\s+/);
      if (tokens.length < 2) continue;
      const [param, rawType] = tokens;
      /* `uuid[]` and `public.foo` are types too. */
      const type = rawType.toLowerCase().replace(/\[\]$/, "").replace(/^public\./, "");
      if (!/^[a-z_][a-z0-9_]*$/.test(param) || !TYPES.has(type)) continue;
      params.set(param, { type, required: !/\bdefault\b/i.test(piece) });
    }

    const existing = found.get(name) ?? new Map();
    for (const [param, meta] of params) existing.set(param, meta);
    found.set(name, existing);
  }
  return found;
}

/**
 * Source without comments.
 *
 * Not cosmetic: an apostrophe in prose — `the sender's real voice` in a block
 * comment above the voice-note RPC — opens a phantom string, and everything
 * after it is skipped as string content, including the closing brace of the call.
 * That is a scanner that silently under-reports, which is the one failure mode
 * this suite cannot afford.
 */
function stripComments(source) {
  let out = "";
  let quote = null;
  for (let i = 0; i < source.length; i += 1) {
    const char = source[i];
    if (quote) {
      out += char;
      if (char === quote && source[i - 1] !== "\\") quote = null;
      continue;
    }
    if (char === '"' || char === "'" || char === "`") {
      quote = char;
      out += char;
      continue;
    }
    if (char === "/" && source[i + 1] === "/") {
      while (i < source.length && source[i] !== "\n") i += 1;
      out += "\n";
      continue;
    }
    if (char === "/" && source[i + 1] === "*") {
      const end = source.indexOf("*/", i + 2);
      i = end === -1 ? source.length : end + 1;
      out += " ";
      continue;
    }
    out += char;
  }
  return out;
}

/**
 * Every `.rpc("name", { … })` in the native source, with only the object's TOP-LEVEL
 * KEYS — brace-counted rather than regexed, because a regex that insists on `})`
 * runs past the call into the next statement and reads its identifiers as keys.
 */
function callsFrom(dir) {
  const calls = [];
  const walk = (path) => {
    for (const entry of readdirSync(path)) {
      if (entry === "node_modules" || entry.startsWith(".")) continue;
      const full = join(path, entry);
      if (statSync(full).isDirectory()) {
        walk(full);
        continue;
      }
      if (!/\.(ts|tsx)$/.test(entry)) continue;

      const source = stripComments(readFileSync(full, "utf8"));
      for (const match of source.matchAll(/\.rpc\(\s*"([a-z0-9_]+)"/g)) {
        const after = match.index + match[0].length;
        const body = callArguments(source, after);
        calls.push({ file: full.slice(here.length), name: match[1], keys: topLevelKeys(body) });
      }
    }
  };
  walk(dir);
  return calls;
}

/** The `{ … }` argument object of a call whose name ends at `from`, if any. */
function callArguments(source, from) {
  let i = from;
  const skipSpace = () => {
    while (i < source.length && /\s/.test(source[i])) i += 1;
  };

  skipSpace();
  if (source[i] === ")") return "";      // called with no arguments
  if (source[i] !== ",") return "";
  i += 1;
  skipSpace();
  if (source[i] !== "{") return "";      // a variable, or an array — invalid here

  const start = i;
  let depth = 0;
  let quote = null;
  for (; i < source.length; i += 1) {
    const char = source[i];
    if (quote) {
      if (char === quote && source[i - 1] !== "\\") quote = null;
      continue;
    }
    if (char === '"' || char === "'" || char === "`") {
      quote = char;
      continue;
    }
    if (char === "{") depth += 1;
    else if (char === "}") {
      depth -= 1;
      if (depth === 0) return source.slice(start + 1, i);
    }
  }
  return "";
}

/**
 * The keys of an argument object.
 *
 * A property is either `name: value` or the shorthand `name`, so the scanner
 * works segment by segment — a segment running from one top-level comma to the
 * next — and takes the segment's first word as its key. Everything after the
 * colon in a segment is a value and is ignored, which is what keeps
 * `{ p_call_id: callId }` from reporting `callId`. Nesting counts braces,
 * brackets *and* parentheses, because a call inside a value can carry commas of
 * its own (`duration_ms: Math.max(a, b)`).
 */
function topLevelKeys(body) {
  const keys = [];
  let depth = 0;
  let parens = 0;
  let quote = null;
  let word = "";
  let seenColon = false;

  const endSegment = () => {
    if (!seenColon && word) keys.push(word);
    word = "";
    seenColon = false;
  };

  for (let i = 0; i < body.length; i += 1) {
    const char = body[i];
    if (quote) {
      if (char === quote && body[i - 1] !== "\\") quote = null;
      else if (!seenColon && depth === 0 && parens === 0) word += char;
      continue;
    }
    if (char === '"' || char === "'" || char === "`") {
      /* A quoted key is still a key: capture its text as the segment's word. */
      quote = char;
      if (!seenColon) word = "";
      continue;
    }
    if (char === "{" || char === "[") {
      depth += 1;
      continue;
    }
    if (char === "}" || char === "]") {
      depth -= 1;
      continue;
    }
    if (char === "(") {
      parens += 1;
      continue;
    }
    if (char === ")") {
      parens -= 1;
      continue;
    }
    if (depth > 0 || parens > 0) continue;
    if (char === ",") {
      endSegment();
      continue;
    }
    if (char === ":") {
      if (!seenColon && word) keys.push(word);
      seenColon = true;
      word = "";
      continue;
    }
    if (/[A-Za-z0-9_$]/.test(char)) {
      if (!seenColon) word += char;
      continue;
    }
    /* Whitespace and punctuation end a word but not a segment — `ids }` and
       `p_user_id : x` are both real shapes. */
  }
  endSegment();

  return [...new Set(keys)];
}

const signatures = (() => {
  const all = new Map();
  for (const file of readdirSync(migrationsDir)) {
    if (!file.endsWith(".sql")) continue;
    for (const [name, params] of signaturesFrom(readFileSync(join(migrationsDir, file), "utf8"))) {
      const existing = all.get(name) ?? new Map();
      for (const [param, meta] of params) existing.set(param, meta);
      all.set(name, existing);
    }
  }
  return all;
})();

const namesOf = (name) => [...(signatures.get(name)?.keys() ?? [])];

const calls = callsFrom(join(here, "lib"))
  .concat(callsFrom(join(here, "app")), callsFrom(join(here, "components")));

/* -------------------------------------------------------------------------- */

test("the signature reader finds the functions it is meant to (and not the grants)", () => {
  assert.deepEqual(namesOf("unlock_hint_with_coins"), ["target_message_id"]);
  /* `p_message_ids uuid[]` — an array type, the shape a naive reader drops. */
  assert.deepEqual(namesOf("whisper_hints_for"), ["p_message_ids"]);
  assert.deepEqual(namesOf("edit_own_feed_post"), ["p_post_id", "p_body"]);
  /* One of the multi-line signatures that a naive reader mistakes for its own types. */
  const voice = signatures.get("send_voice_note");
  for (const param of ["target_conversation_id", "storage_path", "duration_ms", "waveform", "mime_type", "caption", "reply_to", "view_once"]) {
    assert.ok(voice?.has(param), `send_voice_note should expose ${param}`);
  }
  /* `is_whisper_creator(p_user_id uuid default auth.uid())` may be called with no
     arguments at all — the reader has to know a parameter is optional. */
  assert.equal(signatures.get("is_whisper_creator")?.get("p_user_id")?.required, false);
  assert.equal(signatures.get("block_user")?.get("p_user_id")?.required, true);
  /* Never a bare type standing in for a name. */
  for (const [name, params] of signatures) {
    for (const param of params.keys()) {
      assert.ok(!TYPES.has(param), `${param} (${name}) is a type, not a parameter name`);
    }
  }
});

test("every RPC the native app calls is defined by a migration", () => {
  const missing = calls.filter((call) => !signatures.has(call.name)).map((call) => `${call.name} (${call.file})`);
  assert.deepEqual(missing, [], `no migration defines: ${missing.join(", ")}`);
});

test("every argument the native app passes is a real parameter name", () => {
  const wrong = [];
  for (const call of calls) {
    const params = signatures.get(call.name);
    if (!params) continue;
    for (const key of call.keys) {
      if (!params.has(key)) {
        wrong.push(`${call.name}(…${key}: …) in ${call.file} — the server's parameters are: ${namesOf(call.name).join(", ")}`);
      }
    }
  }
  assert.deepEqual(wrong, [], `RPC argument names must match the database exactly:\n${wrong.join("\n")}`);
});

test("every required parameter is supplied", () => {
  const missing = [];
  for (const call of calls) {
    const params = signatures.get(call.name);
    if (!params || params.size === 0) continue;
    for (const [param, meta] of params) {
      if (meta.required && !call.keys.includes(param)) missing.push(`${call.name} (${call.file}) is missing ${param}`);
    }
  }
  assert.deepEqual(missing, [], `a call that omits a required argument fails at runtime:\n${missing.join("\n")}`);
});

test("the key scanner reads the shapes the app actually writes", () => {
  const cases = [
    [" p_user_id: userId ", ["p_user_id"]],
    [" ids ", ["ids"]],
    [" p_call_id: callId, p_outcome: outcome ", ["p_call_id", "p_outcome"]],
    [" caption: input.caption?.trim() ? input.caption.trim() : null, view_once: true ", ["caption", "view_once"]],
    [" duration_ms: Math.max(0, Math.round(x)), storage_path: path ", ["duration_ms", "storage_path"]],
    [" waveform: input.recording.waveform, mime_type: input.recording.mimeType || \"audio/mp4\" ", ["waveform", "mime_type"]],
    [" 'p_x': 1, p_y: { nested: 2 } ", ["p_x", "p_y"]],
  ];
  for (const [body, expected] of cases) {
    assert.deepEqual(topLevelKeys(body), expected, `body: ${body}`);
  }
});

test("the hint unlock — the bug this suite was written for — is pinned", () => {
  const unlock = calls.filter((call) => call.name === "unlock_hint_with_coins");
  assert.ok(unlock.length > 0, "the app must still be able to unlock a hint");
  for (const call of unlock) {
    assert.deepEqual(call.keys, ["target_message_id"], `${call.file} must name the server's own parameter`);
  }
  /* And the wrong name must not come back, anywhere the unlock is called from. */
  const whispers = readFileSync(join(here, "lib", "whispers.ts"), "utf8");
  assert.doesNotMatch(whispers, /unlock_hint_with_coins",\s*\{\s*p_message_id/);
});
