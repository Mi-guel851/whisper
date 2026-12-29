/**
 * PUBLIC-FEED REACTIONS, NATIVE — the web's twin (2026-12-29).
 *
 * Same five kinds, same 380 ms hold, same strip rule, and the same refusal to
 * show a reaction the database does not have. The vocabulary is imported from
 * `shared/feedReactions.ts` rather than copied, so the two clients cannot drift;
 * this file proves that import is real and then drives the native I/O module
 * against a scripted gateway.
 *
 * Run: node tests/feed-reactions.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const require = createRequire(import.meta.url);
const Module = require("node:module");
const root = fileURLToPath(new URL("../", import.meta.url));
const resolve = Module._resolveFilename;

const calls = [];
let rpcRespond = () => ({ data: null, error: null });
let respond = () => ({ data: null, error: null });

function builder(table) {
  const call = { table, op: "select", payload: null, filters: [], options: null };
  calls.push(call);
  const chain = {
    select() { return chain; },
    eq(column, value) { call.filters.push([column, value]); return chain; },
    in() { return chain; },
    upsert(payload, options) { call.op = "upsert"; call.payload = payload; call.options = options; return chain; },
    delete() { call.op = "delete"; return chain; },
    then(done, fail) { return Promise.resolve(respond(call)).then(done, fail); },
    catch(fail) { return Promise.resolve(respond(call)).catch(fail); },
    finally(fn) { return Promise.resolve(respond(call)).finally(fn); },
  };
  return chain;
}

const STUB = path.join(root, "tests", "helpers", "reaction-supabase.cjs");
Module._resolveFilename = function (id, ...args) {
  if (id === "./supabase" || id === "@/lib/supabase") return STUB;
  if (id.startsWith("@/")) return resolve.call(this, path.join(root, id.slice(2)), ...args);
  return resolve.call(this, id, ...args);
};
for (const ext of [".ts", ".tsx"]) {
  Module._extensions[ext] = (module, filename) => {
    const { outputText } = ts.transpileModule(readFileSync(filename, "utf8"), {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
    });
    module._compile(outputText, filename);
  };
}
globalThis.__reactionSupabase = {
  from: (table) => builder(table),
  rpc: (name, args) => { calls.push({ op: "rpc", name, args }); return Promise.resolve(rpcRespond(name, args)); },
};

const read = (file) => readFileSync(path.join(root, file), "utf8");
const core = require("../../shared/feedReactions.ts");
const api = require("../lib/feedReactions.ts");

test("the vocabulary is the shared one, not a copy", () => {
  assert.deepEqual(core.FEED_REACTION_KINDS, ["like", "funny", "wow", "sad", "fire"]);
  assert.equal(core.DEFAULT_REACTION, "like", "the column default is still a plain like");
  const source = read("lib/feedReactions.ts");
  assert.match(source, /from "\.\.\/\.\.\/shared\/feedReactions"/, "the native module imports the shared vocabulary");
  assert.ok(!/export const FEED_REACTIONS = \[/.test(source), "and does not redefine it");
});

test("the tally and the strip rule match the web exactly", () => {
  const tallies = core.summariseReactions([{ reaction: "sad" }, { reaction: "sad" }, { reaction: "fire" }]);
  assert.deepEqual(tallies, [{ kind: "sad", count: 2 }, { kind: "fire", count: 1 }]);
  assert.equal(core.shouldShowReactionSummary([{ kind: "like", count: 12 }]), false);
  assert.equal(core.shouldShowReactionSummary([{ kind: "sad", count: 2 }]), true);
  assert.equal(core.nextReaction("fire", "fire"), null, "a second press is the undo");
});

test("native writes the kind on the like row and degrades to a heart", async () => {
  api.__setReactionsAvailable(null);
  calls.length = 0;
  respond = () => ({ data: [{ post_id: "p1", reaction: "wow" }], error: null });
  const result = await api.writeFeedReaction("p1", "u1", "wow");
  const upsert = calls.find((call) => call.op === "upsert");
  assert.equal(upsert.payload.reaction, "wow");
  assert.deepEqual(upsert.options.onConflict, "post_id,user_id", "one row per person per post");
  assert.equal(result.changed, true);

  api.__setReactionsAvailable(null);
  calls.length = 0;
  rpcRespond = () => ({ data: null, error: { code: "42883", message: "function does not exist" } });
  assert.deepEqual(await api.fetchReactionSummaries(["p1"]), {});
  assert.equal(api.areReactionsAvailable(), false, "a schema error switches the feature off");
  respond = () => ({ data: [{ post_id: "p1" }], error: null });
  const downgraded = await api.writeFeedReaction("p1", "u1", "funny");
  const fallback = calls.filter((call) => call.op === "upsert").pop();
  assert.equal(fallback.payload.reaction, undefined, "without the column the press is still a like");
  assert.equal(downgraded.downgraded, true);
});

test("a transient failure never disables the feature", async () => {
  api.__setReactionsAvailable(null);
  rpcRespond = () => ({ data: null, error: { code: "57014", message: "statement timeout" } });
  await api.fetchReactionSummaries(["p1"]);
  assert.equal(api.areReactionsAvailable(), null);
});

test("the card holds, the tray is a radio group, and the hook owns the state", () => {
  const card = read("components/feed/FeedCard.tsx");
  assert.match(card, /delayLongPress=\{380\}/, "the same 380 ms hold as web");
  assert.match(card, /onLongPress=/, "the hold opens the tray");
  assert.match(card, /shouldShowReactionSummary/, "the strip obeys the shared rule");
  assert.match(card, /reactionEmoji\(reaction\)/, "the row wears the reader's kind");
  assert.match(card, /accessibilityHint=\{onReact \? "Hold to choose/, "the gesture is announced");

  const tray = read("components/feed/FeedReactionTray.tsx");
  assert.match(tray, /accessibilityRole="radio"/, "options are a radio group");
  assert.match(tray, /accessibilityState=\{\{ checked: selected \}\}/, "with a checked state");
  assert.match(tray, /pickerOrder\(current\)/, "ordered by the shared rule");
  assert.ok(!/<Modal/.test(tray), "an overlay row, not a sheet that hides the whisper");

  const hook = read("lib/useFeedEngagement.ts");
  assert.match(hook, /const react = useCallback/, "the hook owns the write");
  assert.match(hook, /seedReactionTallies/, "and seeds the tally per page");
  assert.match(hook, /You're offline — reactions need a connection/, "offline says so instead of queueing a social signal");

  const screen = read("screens/feed/PublicFeedScreen.tsx");
  assert.match(screen, /react: \(post, next\) =>/, "rows dispatch through the stable action object");
  assert.match(screen, /reaction=\{props\.reaction\}/, "the card receives the reader's kind");
  assert.match(screen, /reaction=\{reaction\[item\.id\] \?\? null\}/, "and the timeline passes it in");
});
