/**
 * THE REPLY CARD (2026-12-29) — Facebook's comment sheet on Whisper's feed.
 *
 * What is being protected here, in order of how it would break silently:
 *
 *   1. The reply icon must open the CARD, not navigate away. On the timeline the
 *      old behaviour routed to /post/<id>, which costs the reader their place in
 *      the feed to answer one whisper.
 *   2. The card must keep the identity toggle. A reply written here is the same
 *      act as a reply written inline, and an anonymous feed cannot ship a
 *      compose surface that forgets to ask.
 *   3. A permalink must NOT open the card: the conversation is already on the
 *      page, so a dialog would be a second copy of it.
 *
 * The house `Modal` is stubbed (it portals, and portals are not server-renderable
 * — its own tests cover the chrome). Everything else is the real component.
 *
 * Run: node tests/feed-reply-sheet.test.mjs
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

const STUBS = {
  "@/components/Modal": path.join(root, "tests", "feed-reply-sheet", "modal.cjs"),
  "@/lib/anonNames": path.join(root, "tests", "feed-reply-sheet", "anon-names.cjs"),
  "@/lib/supabase/client": path.join(root, "tests", "feed-reply-sheet", "supabase-client.cjs"),
  "next/link": path.join(root, "tests", "feed-reply-sheet", "next-link.cjs"),
};

Module._resolveFilename = function (id, ...args) {
  if (STUBS[id]) return STUBS[id];
  return resolve.call(this, id.startsWith("@/") ? path.join(root, id.slice(2)) : id, ...args);
};
Module._extensions[".cjs"] = Module._extensions[".js"];
for (const ext of [".ts", ".tsx"]) {
  Module._extensions[ext] = (module, filename) => {
    const { outputText } = ts.transpileModule(fs.readFileSync(filename, "utf8"), {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
    });
    module._compile(outputText, filename);
  };
}

const { FeedReplySheet } = require("../components/feed/FeedReplySheet.tsx");

const post = {
  id: "p1",
  author_id: "u1",
  body: "I have never told anyone this, but I am terrified of being ordinary.",
  created_at: new Date(Date.now() - 90 * 60 * 1000).toISOString(),
  reply_count: 2,
  is_anonymous: true,
  children: [
    {
      id: "r1", author_id: "u2", parent_post_id: "p1", body: "That is the most human thing I have read today.",
      created_at: new Date(Date.now() - 30 * 60 * 1000).toISOString(), is_anonymous: true,
    },
    {
      id: "r2", author_id: "u3", parent_post_id: "p1", body: "You are not alone in that.",
      created_at: new Date(Date.now() - 10 * 60 * 1000).toISOString(), is_anonymous: false,
      author_username: "quietfox", author_display_name: "Quiet Fox",
    },
  ],
};

const composer = {
  value: "",
  sending: false,
  isAnonymous: true,
  cost: 0,
  onChange: () => {},
  onToggleIdentity: () => {},
  onSend: () => {},
};

console.log("1. the card quotes the whisper, lists replies, and carries the composer");
{
  const html = renderToStaticMarkup(React.createElement(FeedReplySheet, {
    post, loading: false, hasMore: false, onLoadMore: () => {}, composer,
    reducedMotion: true, onClose: () => {}, onOpenPost: () => {},
  }));

  assert.ok(html.includes("I have never told anyone this"), "the whisper being answered is on the card");
  assert.ok(html.includes("That is the most human thing"), "its replies are on the card");
  assert.ok(html.includes("You are not alone in that"), "every reply, not just the first");

  /* The anonymity rule: an anonymous author is named by the anon handle, an
     attributed one by the username they published — never the other way. */
  assert.ok(/anon-u2|Anonymous/.test(html), "an anonymous replier is named by the anonymous handle");
  assert.ok(html.includes("Quiet Fox"), "an attributed replier is named by their published display name");
  assert.ok(!/"u2"|>u2</.test(html), "no raw author id is ever printed");

  assert.ok(/Anonymous/.test(html), "the composer shows the identity toggle");
  assert.ok(/aria-label="Write a reply"|Write a reply|Reply/.test(html), "and a field to type in");
  console.log("  ok   quoted post, replies, names by the right rule, composer with the toggle");
}

console.log("2. the states a reader actually hits");
{
  const empty = renderToStaticMarkup(React.createElement(FeedReplySheet, {
    post: { ...post, children: [] }, loading: false, hasMore: false, onLoadMore: () => {}, composer,
    reducedMotion: true, onClose: () => {}, onOpenPost: () => {},
  }));
  assert.ok(/No replies yet/.test(empty), "an empty conversation says so, and says what it costs");
  assert.ok(/nothing about you travels with it/.test(empty), "the anonymity promise is stated where it matters");

  const loading = renderToStaticMarkup(React.createElement(FeedReplySheet, {
    post: { ...post, children: [] }, loading: true, hasMore: false, onLoadMore: () => {}, composer,
    reducedMotion: true, onClose: () => {}, onOpenPost: () => {},
  }));
  assert.ok(/aria-busy="true"/.test(loading), "loading is announced, not silent");
  assert.ok(!/No replies yet/.test(loading), "and does not claim the conversation is empty while it loads");

  const more = renderToStaticMarkup(React.createElement(FeedReplySheet, {
    post, loading: false, hasMore: true, onLoadMore: () => {}, composer,
    reducedMotion: true, onClose: () => {}, onOpenPost: () => {},
  }));
  assert.ok(/Show more replies/.test(more), "a longer conversation offers the next page");

  const closed = renderToStaticMarkup(React.createElement(FeedReplySheet, {
    post: null, loading: false, hasMore: false, onLoadMore: () => {}, composer,
    reducedMotion: true, onClose: () => {}, onOpenPost: () => {},
  }));
  assert.equal(closed.trim(), "", "no post, no card");
  console.log("  ok   empty, loading, paged and closed states");
}

console.log("3. web wiring: the icon opens the card, the permalink does not");
{
  const card = fs.readFileSync(path.join(root, "components/feed/FeedPostCard.tsx"), "utf8");
  const reply = card.slice(card.indexOf("const openConversation = () => {"), card.indexOf("return (", card.indexOf("const openConversation = () => {")));
  assert.match(reply, /if \(controller\.onOpenReplies\) \{\s*controller\.onOpenReplies\(node\.id\);\s*return;/,
    "the reply icon opens the card first");
  assert.ok(
    reply.indexOf("controller.onOpenReplies") < reply.indexOf("controller.onOpenPost"),
    "and only falls back to the permalink when the surface has no card",
  );
  assert.match(reply, /conversationMode/, "the permalink branch is still the inline one");

  const client = fs.readFileSync(path.join(root, "app/public-feed/FeedClient.tsx"), "utf8");
  assert.match(client, /const \[replySheetId, setReplySheetId\]/, "the feed owns which conversation is open");
  assert.match(client, /onOpenReplies: openReplies/, "and hands the action to the cards");
  assert.match(client, /<FeedReplySheet/, "rendering it at the page root, outside the virtualised list");
  assert.match(client, /post=\{replySheetPost\}/, "with the post the reader tapped");
  assert.match(client, /onChange: setReplyText/, "and the SAME composer state as the inline box");
  assert.match(client, /onSend: \(postId\) => requestSend\(postId\)/, "sending goes through the one path that checks the account");

  const types = fs.readFileSync(path.join(root, "components/feed/types.ts"), "utf8");
  assert.match(types, /onOpenReplies\?: \(postId: string\) => void;/, "optional, so the profile timeline keeps compiling");
  console.log("  ok   card-first, permalink-second, one composer, one send path");
}

console.log("4. native wiring: the same gesture, the same state");
{
  const card = fs.readFileSync(path.join(root, "whisper-native/components/feed/FeedCard.tsx"), "utf8");
  assert.match(card, /onPress=\{onOpenReplies \?\? onOpenThread\}/, "the bubble prefers the card");
  assert.match(card, /accessibilityLabel=\{onOpenReplies \? "Open replies to this whisper"/, "and says so");

  const screen = fs.readFileSync(path.join(root, "whisper-native/screens/feed/PublicFeedScreen.tsx"), "utf8");
  assert.match(screen, /const \[replySheetPost, setReplySheetPost\]/, "the screen owns which conversation is open");
  assert.match(screen, /const loadReplies = useCallback/, "one loader for the sheet and the inline thread");
  assert.match(screen, /<FeedReplySheet/, "rendered at the screen root, outside the list");
  assert.match(screen, /draft=\{replyDraft\}/, "sharing the inline composer's draft");
  assert.match(screen, /onSend=\{\(\) => \{ if \(replySheetPost\) sendReply\(replySheetPost\); \}\}/, "and its send path");
  assert.match(screen, /isAnonymous=\{replyIsAnonymous\}/, "and its identity choice");

  const sheet = fs.readFileSync(path.join(root, "whisper-native/components/feed/FeedReplySheet.tsx"), "utf8");
  assert.match(sheet, /accessibilityRole="switch"/, "the identity toggle is a switch");
  assert.match(sheet, /variant="sheet"/, "built on the app's own sheet");
  assert.ok(!/<Modal/.test(sheet), "built on the app's Sheet, not a bare RN Modal");
  assert.match(sheet, /useStyles\(makeStyles\)/, "and repaints with the palette");
  console.log("  ok   card-first, one loader, one draft, one send path");
}

console.log("\nREPLY CARD PASSED");
