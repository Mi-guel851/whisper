/**
 * REACTIONS ON PUBLIC WHISPERS — the vocabulary, the write path, and the
 * markup a reader actually gets.
 *
 * Why this file renders components instead of grepping them: the feature's whole
 * risk is a row that shows a reaction the database does not have, so the tests
 * exercise the real component tree and the real client module against a scripted
 * gateway — the graceful-degradation paths included, because those are the ones
 * that would otherwise ship untested.
 *
 * Run: node tests/feed-reactions.test.mjs
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

const require = createRequire(import.meta.url);
const Module = require("node:module");
const root = fileURLToPath(new URL("../", import.meta.url));
const resolve = Module._resolveFilename;

/* ------------------------------------------------------------------ *
 * A scripted Supabase client
 *
 * Real modules, fake network. Every request is recorded so a test can assert
 * WHICH write happened (with or without the reaction column), not just that
 * something happened.
 * ------------------------------------------------------------------ */
const calls = [];
let respond = () => ({ data: null, error: null });
let rpcRespond = () => ({ data: null, error: null });

function builder(table) {
  const call = { table, op: "select", payload: null, filters: [], columns: null };
  calls.push(call);
  const chain = {
    select(columns) { call.columns = columns; return chain; },
    in(column, values) { call.filters.push(["in", column, values]); return chain; },
    eq(column, value) { call.filters.push(["eq", column, value]); return chain; },
    upsert(payload, options) { call.op = "upsert"; call.payload = payload; call.options = options; return chain; },
    delete() { call.op = "delete"; return chain; },
    then(done, fail) { return Promise.resolve(respond(call)).then(done, fail); },
    catch(fail) { return Promise.resolve(respond(call)).catch(fail); },
    finally(fn) { return Promise.resolve(respond(call)).finally(fn); },
  };
  return chain;
}

const supabaseStub = {
  from: (table) => builder(table),
  rpc: (name, args) => {
    calls.push({ op: "rpc", name, args });
    return Promise.resolve(rpcRespond(name, args));
  },
};

const STUB = path.join(root, "tests", "feed-reactions", "supabase-client.cjs");
Module._resolveFilename = function (id, ...args) {
  if (id === "@/lib/supabase/client") return STUB;
  if (id === "next/link") return path.join(root, "tests", "feed-reactions", "next-link.cjs");
  return resolve.call(this, id.startsWith("@/") ? path.join(root, id.slice(2)) : id, ...args);
};
Module._extensions[".cjs"] = Module._extensions[".js"];
for (const ext of [".ts", ".tsx"]) {
  Module._extensions[ext] = (module, filename) => {
    const { outputText } = ts.transpileModule(fs.readFileSync(filename, "utf8"), {
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.CommonJS,
        jsx: ts.JsxEmit.ReactJSX,
        esModuleInterop: true,
      },
    });
    module._compile(outputText, filename);
  };
}

/* The stub module reads from this global so the harness owns the script. */
globalThis.__feedReactionSupabase = supabaseStub;

const core = require("../shared/feedReactions.ts");
const api = require("../lib/feedReactions.ts");
const { FeedReactionSummary } = require("../components/feed/FeedReactionSummary.tsx");
const { FeedActionBar } = require("../components/feed/FeedActionBar.tsx");

function reset() {
  calls.length = 0;
  respond = () => ({ data: null, error: null });
  rpcRespond = () => ({ data: null, error: null });
  api.__setReactionsAvailable(null);
}

/* ------------------------------------------------------------------ *
 * 1. The vocabulary
 * ------------------------------------------------------------------ */

console.log("1. five kinds, one of which is the old like");
{
  assert.equal(core.FEED_REACTIONS.length, 5, "five reactions");
  assert.deepEqual(
    core.FEED_REACTIONS.map((reaction) => reaction.kind),
    ["like", "funny", "wow", "sad", "fire"],
    "the vocabulary is the one the migration's check constraint allows"
  );
  assert.equal(core.DEFAULT_REACTION, "like", "the column default is a plain like");
  assert.ok(core.FEED_REACTIONS.every((reaction) => reaction.emoji && reaction.label), "every kind is drawable and nameable");
  assert.ok(!core.FEED_REACTIONS.some((reaction) => /angry|dislike/i.test(reaction.kind)),
    "a one-tap way to hurt a stranger is deliberately absent");
  assert.ok(core.isFeedReaction("fire") && !core.isFeedReaction("angry") && !core.isFeedReaction(null));
  assert.equal(core.reactionEmoji("sad"), "😢");
  assert.equal(core.reactionEmoji("nonsense"), "❤️", "an unknown kind never renders as a blank glyph");
  console.log("  ok   five kinds, default like, unknown values never drawn");
}

/* ------------------------------------------------------------------ *
 * 2. The tally maths
 * ------------------------------------------------------------------ */

console.log("2. the tally is aggregate, ordered and stable");
{
  const tallies = core.summariseReactions([
    { reaction: "funny" }, { reaction: "funny" }, { reaction: "sad" }, { reaction: "wow" },
  ]);
  assert.deepEqual(tallies, [
    { kind: "funny", count: 2 },
    { kind: "wow", count: 1 },
    { kind: "sad", count: 1 },
  ], "biggest first, ties in vocabulary order");

  assert.deepEqual(core.summariseReactions([{ kind: "fire", count: 3 }, { kind: "like", count: 3 }]), [
    { kind: "like", count: 3 },
    { kind: "fire", count: 3 },
  ], "a tie does not reshuffle: vocabulary order decides");

  assert.deepEqual(core.summariseReactions([{ reaction: "angry" }, { reaction: null }]), [],
    "values this build does not know are dropped, not guessed");

  assert.equal(core.reactionTotal(tallies), 4);
  assert.equal(core.reactionVariety(tallies), 3);

  assert.equal(core.shouldShowReactionSummary([{ kind: "like", count: 12 }]), false,
    "twelve hearts and nothing else would just repeat the heart counter");
  assert.equal(core.shouldShowReactionSummary([{ kind: "sad", count: 2 }]), true,
    "two sad faces say something the heart count cannot");
  assert.equal(core.shouldShowReactionSummary(tallies), true, "a mix earns the strip");
  assert.equal(core.shouldShowReactionSummary([]), false, "no reactions, no strip");

  assert.equal(core.nextReaction(null, "fire"), "fire", "pressing a new reaction adds it");
  assert.equal(core.nextReaction("fire", "fire"), null, "pressing your own reaction takes it back");
  assert.equal(core.nextReaction("fire", "like"), "like", "pressing a different one replaces it");

  assert.deepEqual(core.pickerOrder("sad").slice(0, 2), ["sad", "like"],
    "the tray keeps the reader's current kind under their thumb");
  assert.deepEqual(core.pickerOrder(null), core.FEED_REACTION_KINDS, "no choice yet: vocabulary order");
  console.log("  ok   ordered, deduplicated, stable, and honest about the strip");
}

/* ------------------------------------------------------------------ *
 * 3. The migration does the same thing on the server
 * ------------------------------------------------------------------ */

console.log("3. the migration keeps the vocabulary and the anonymity contract");
{
  const sql = fs.readFileSync(path.join(root, "supabase/migrations/202612290001_feed_reactions.sql"), "utf8");
  assert.match(sql, /add column if not exists reaction text not null default 'like'/,
    "the column defaults to a like, so an old client keeps writing valid rows");
  assert.match(sql, /check \(reaction in \('like', 'funny', 'wow', 'sad', 'fire'\)\)/,
    "the constraint is the authority on the vocabulary");
  assert.match(sql, /public_feed_reaction_summary/);
  const fn = sql.slice(sql.indexOf("create or replace function public.public_feed_reaction_summary"));
  const body = fn.slice(0, fn.indexOf("$$;", fn.indexOf("as $$")));
  assert.ok(!/user_id/.test(body), "the tally function never returns a reacting user id");
  assert.ok(!/insert|update|delete/i.test(body), "it is a read: a count cannot mint a reaction");
  assert.match(sql, /grant execute on function public.public_feed_reaction_summary\(uuid\[\]\) to anon, authenticated/,
    "anonymous readers can see the same social proof the page shows them");
  assert.ok(!/insert\s+into\s+public\.feed_interaction_events/i.test(sql),
    "a reaction is not affinity, so anonymous posts cannot be correlated through it");
  console.log("  ok   same five kinds, aggregate-only read, no identity surface");
}

/* ------------------------------------------------------------------ *
 * 4. The write path
 * ------------------------------------------------------------------ */

console.log("4. the client writes a reaction, and degrades to a heart");
{
  reset();
  rpcRespond = () => ({ data: [{ post_id: "p1", reaction: "funny", count: 3 }, { post_id: "p1", reaction: "like", count: 9 }], error: null });
  const summaries = await api.fetchReactionSummaries(["p1", "p1", "pending-1"]);
  assert.deepEqual(summaries.p1, [{ kind: "like", count: 9 }, { kind: "funny", count: 3 }], "one bucket per kind, biggest first");
  const rpcCall = calls.find((call) => call.op === "rpc");
  assert.deepEqual(rpcCall.args.p_post_ids, ["p1"], "pending rows are never sent to the server");
  assert.equal(api.areReactionsAvailable(), true);

  reset();
  respond = () => ({ data: [{ post_id: "p1", reaction: "fire" }], error: null });
  const write = await api.writeFeedReaction("p1", "u1", "fire");
  const upsert = calls.find((call) => call.op === "upsert");
  assert.equal(upsert.payload.reaction, "fire", "the kind is written on the same row as the like");
  assert.deepEqual(upsert.options.onConflict, "post_id,user_id", "one reaction per person per post");
  assert.equal(write.changed, true);

  reset();
  respond = () => ({ data: [{ post_id: "p1" }], error: null });
  await api.writeFeedReaction("p1", "u1", null);
  assert.equal(calls.find((call) => call.op === "delete").op, "delete", "the second press removes the row");

  /* The migration is missing: the press must still count as a like. */
  reset();
  rpcRespond = () => ({ data: null, error: { code: "42883", message: "function does not exist" } });
  assert.deepEqual(await api.fetchReactionSummaries(["p1"]), {}, "no RPC, no tallies");
  assert.equal(api.areReactionsAvailable(), false, "a schema error switches the feature off");
  respond = () => ({ data: [{ post_id: "p1" }], error: null });
  const downgraded = await api.writeFeedReaction("p1", "u1", "funny");
  const fallback = calls.filter((call) => call.op === "upsert").pop();
  assert.equal(fallback.payload.reaction, undefined, "without the column the write is a plain like");
  assert.equal(downgraded.downgraded, true, "the caller is told so the row can show a heart");

  /* A transient failure is not proof of a missing migration. */
  reset();
  rpcRespond = () => ({ data: null, error: { code: "57014", message: "canceling statement due to statement timeout" } });
  await api.fetchReactionSummaries(["p1"]);
  assert.equal(api.areReactionsAvailable(), null, "a timeout leaves availability unknown, not off");

  /* Mine: one narrow read, and the column absence is handled the same way. */
  reset();
  respond = () => ({ data: [{ post_id: "p1", reaction: "wow" }], error: null });
  assert.deepEqual(await api.fetchMyReactions(["p1", "p2"], "u1"), { p1: "wow" });
  assert.deepEqual(await api.fetchMyReactions(["p1"], null), {}, "signed out means no personal read at all");
  console.log("  ok   writes the kind, removes on second press, degrades to a heart when the migration is missing");
}

/* ------------------------------------------------------------------ *
 * 5. What the reader sees
 * ------------------------------------------------------------------ */

console.log("5. the strip and the row");
{
  const html = renderToStaticMarkup(React.createElement(FeedReactionSummary, {
    tallies: [{ kind: "like", count: 12 }, { kind: "funny", count: 4 }],
    mine: "funny",
  }));
  assert.ok(html.includes("❤️") && html.includes("😂"), "both kinds are drawn");
  assert.ok(html.includes(">12<") && html.includes(">4<"), "with their counts");
  assert.ok(/is-mine/.test(html), "the reader can find their own reaction in the crowd");
  assert.ok(!/user|avatar|name=/i.test(html.replace(/class="[^"]*"/g, "")), "the strip names nobody");

  assert.equal(
    renderToStaticMarkup(React.createElement(FeedReactionSummary, { tallies: [{ kind: "like", count: 12 }] })),
    "",
    "a lone heart tally draws nothing extra"
  );

  const reacting = renderToStaticMarkup(React.createElement(FeedActionBar, {
    replyCount: 0, repostCount: 0, likeCount: 3, viewCount: 10,
    liked: true, reposted: false, saved: false, reducedMotion: true,
    onReply: () => {}, onRepost: () => {}, onLike: () => {},
    onViews: () => {}, onBookmark: () => {}, onShare: () => {},
    reaction: "sad", reactionCounts: [{ kind: "sad", count: 3 }], onReact: () => {},
  }));
  assert.ok(reacting.includes("😢"), "the row wears the reader's own reaction, not a heart");
  assert.ok(/aria-haspopup="menu"/.test(reacting), "the hold is announced to assistive tech");
  assert.ok(/Sad — hold for more reactions/.test(reacting), "and to the accessible name");

  const plain = renderToStaticMarkup(React.createElement(FeedActionBar, {
    replyCount: 0, repostCount: 0, likeCount: 0, viewCount: 0,
    liked: false, reposted: false, saved: null, reducedMotion: true,
    onReply: () => {}, onRepost: () => {}, onLike: () => {},
    onViews: () => {}, onBookmark: () => {}, onShare: () => {},
  }));
  assert.ok(!/aria-haspopup/.test(plain), "a database without reactions draws no dead control");
  assert.ok(/aria-label="Like"/.test(plain), "and keeps the plain like it always had");
  console.log("  ok   aggregate strip, own-kind glyph, and a plain heart when the feature is absent");
}

/* ------------------------------------------------------------------ *
 * 6. Both clients share one vocabulary
 * ------------------------------------------------------------------ */

console.log("6. web and native cannot drift");
{
  const native = fs.readFileSync(path.join(root, "whisper-native/lib/feedReactions.ts"), "utf8");
  assert.match(native, /from "\.\.\/\.\.\/shared\/feedReactions"/, "native imports the shared vocabulary");
  const nativeCore = fs.readFileSync(path.join(root, "whisper-native/components/feed/FeedCard.tsx"), "utf8");
  assert.match(nativeCore, /shouldShowReactionSummary/, "and the same strip rule");
  assert.match(nativeCore, /onLongPress/, "the hold gesture is the native one");
  assert.match(nativeCore, /delayLongPress=\{380\}/, "with the same 380 ms as web");
  console.log("  ok   one vocabulary, one rule, two platforms");
}

console.log("\nFEED REACTIONS PASSED");
