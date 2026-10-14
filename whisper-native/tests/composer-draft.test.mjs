/*
 * Composer drafts: validation of stored values, the server's limits, and the
 * wiring that clears a draft only after a successful post.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  DRAFT_MAX_CHARS,
  DRAFT_TOPIC_KEYS,
  draftKey,
  isDraftWorthSaving,
  parseComposerDraft,
} from "../lib/composerDraftCore.ts";

const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");

test("a valid draft round-trips its body and topic", () => {
  assert.deepEqual(parseComposerDraft({ body: "hello", topic: "funny" }), { body: "hello", topic: "funny" });
  assert.deepEqual(parseComposerDraft({ body: "hello", topic: null }), { body: "hello", topic: null });
});

test("blank, non-string and oversize bodies are never restored", () => {
  assert.equal(parseComposerDraft({ body: "   ", topic: null }), null);
  assert.equal(parseComposerDraft({ body: 42, topic: null }), null);
  assert.equal(parseComposerDraft({ body: "x".repeat(DRAFT_MAX_CHARS + 1), topic: null }), null);
  assert.equal(parseComposerDraft({ body: "x".repeat(DRAFT_MAX_CHARS), topic: null }).body.length, DRAFT_MAX_CHARS);
});

test("an unknown topic is dropped, the text is kept", () => {
  assert.deepEqual(parseComposerDraft({ body: "hi", topic: "not-a-topic" }), { body: "hi", topic: null });
});

test("corrupt containers yield no draft", () => {
  assert.equal(parseComposerDraft(null), null);
  assert.equal(parseComposerDraft("text"), null);
  assert.equal(parseComposerDraft(["hi"]), null);
});

test("only visible text is worth saving", () => {
  assert.equal(isDraftWorthSaving("  \n "), false);
  assert.equal(isDraftWorthSaving(" a "), true);
});

test("drafts are keyed per account", () => {
  assert.notEqual(draftKey("user-a"), draftKey("user-b"));
});

test("the topic keys match FEED_TOPICS in lib/feed.ts exactly", () => {
  const feed = read("../lib/feed.ts");
  const block = feed.slice(feed.indexOf("export const FEED_TOPICS"), feed.indexOf("] as const;", feed.indexOf("export const FEED_TOPICS")));
  const keys = [...block.matchAll(/key: "([a-z]+)"/g)].map((match) => match[1]);
  assert.deepEqual([...DRAFT_TOPIC_KEYS], keys);
});

test("the composer clears the draft only after the server accepts the post, and confirms before discarding", () => {
  const composer = read("../app/create-whisper.tsx");
  const success = composer.indexOf("if (draftEligible && userId) void clearComposerDraft(userId);");
  const clearPostRetry = composer.indexOf("if (tempId) clearPostRetry(tempId);");
  assert.ok(success > 0 && success < clearPostRetry, "cleared on the success path");
  const failureBlock = composer.slice(composer.indexOf('if ("error" in result)'), success);
  assert.doesNotMatch(failureBlock, /clearComposerDraft/, "a refused post keeps the draft");
  assert.match(composer, /Alert\.alert\(\s*"Keep this draft\?"/);
  assert.match(composer, /onPress=\{requestClose\}/);
});
