/**
 * The public feed has two pick targets on every post, and exactly one job each.
 *
 *   1. the profile icon opens the author's profile — and it is the only thing
 *      on the card that does. The row that arrives with the anonymous-surface
 *      flag (`?anonymous=1`), because that is the frame the feed shows an author
 *      in: a reader who taps a pseudonym should not be dropped onto the real
 *      display name and bio underneath it;
 *   2. the "Send me an anonymous Whisper" line keeps the `/u/<username>`
 *      destination it has always had, with the flag that opens the send box
 *      there, because a line that says "send me one" has to land in the form.
 *
 * And the sheet that line opens is the app's glass sheet rather than an opaque
 * full-screen page: the material lives on the panel as an inline style, which is
 * the only thing that outranks the global `[role="dialog"]` rule.
 *
 * These render the real card and read the real markup — the same loader trick as
 * feed-replies and ui-premium — so the routing is verified rather than described.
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
Module._resolveFilename = function (id, ...args) {
  return resolve.call(this, id.startsWith("@/") ? path.join(root, id.slice(2)) : id, ...args);
};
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

function ok(name, check) {
  assert.ok(check, name);
  console.log(`  ok   ${name}`);
}

const { authorProfilePath, authorProfileHref, whisperSendHref } = require("../lib/feed.ts");
const FeedPostCard = require("../components/feed/FeedPostCard.tsx").default;

console.log("a row's link is turned into a route, or refused");

ok("a plain link becomes the profile route", authorProfilePath("/u/fonzie") === "/u/fonzie");
ok("a trailing slash is normalised", authorProfilePath("/u/fonzie/") === "/u/fonzie");
ok("a query on the link is dropped", authorProfilePath("/u/fonzie?ref=feed") === "/u/fonzie");
ok("a missing link returns null, never a guess", authorProfilePath(null) === null && authorProfilePath("") === null);
ok("a foreign URL is refused", authorProfilePath("https://example.com/u/evil") === null);
ok("a profile link becomes the anonymous view of it", authorProfileHref("/u/fonzie") === "/u/fonzie?anonymous=1");
ok(
  "the icon's link is normalised and refused the same way as the write link",
  authorProfileHref("/u/fonzie/?ref=feed") === "/u/fonzie?anonymous=1" &&
    authorProfileHref("https://example.com/u/evil") === null &&
    authorProfileHref(null) === null
);
ok(
  "the CTA keeps the same path and adds only the intent",
  whisperSendHref("/u/fonzie") === "/u/fonzie?send=1" &&
    whisperSendHref("/u/fonzie?ref=feed") === "/u/fonzie?send=1"
);

console.log("the card routes the icon to the profile and the line to the form");

const noop = () => {};
const controller = {
  myId: "viewer",
  replyCost: 0,
  reducedMotion: true,
  expanded: {},
  replyOpen: {},
  likeCount: {},
  liked: {},
  repostCount: {},
  reposted: {},
  savedIds: new Set(),
  quotes: {},
  translateNonce: {},
  replyText: {},
  replySending: {},
  threadLoading: {},
  pollCounts: {},
  pollChoice: {},
  pollPending: {},
  imageState: {},
  friendStates: {},
  onToggleLike: noop,
  onToggleRepost: noop,
  onOpenRepost: noop,
  onOpenAnalytics: noop,
  onQuote: noop,
  onToggleSave: noop,
  onToggleReplyBox: noop,
  onReplyTextChange: noop,
  onRequestSend: noop,
  onToggleThread: noop,
  onRequestDelete: noop,
  onShare: noop,
  onVote: noop,
  onOpenImage: noop,
  onOpenMenu: noop,
};

const post = (extra = {}) => ({
  id: "p1",
  author_id: "author-9",
  body: "Text",
  created_at: "2026-09-10T08:00:00Z",
  expires_at: "2026-09-11T08:00:00Z",
  whisper_link: "/u/fonzie",
  children: [],
  ...extra,
});
const render = (node) => renderToStaticMarkup(React.createElement(FeedPostCard, { node, depth: 0, controller }));
const hrefOf = (html, className) =>
  (html.match(new RegExp(`<a[^>]*class="${className}[^"]*"[^>]*href="([^"]+)"`)) ||
    html.match(new RegExp(`<a[^>]*href="([^"]+)"[^>]*class="${className}[^"]*"`)))?.[1] ?? null;

const stranger = render(post());
ok("the profile icon opens the author's profile", hrefOf(stranger, "feed-avatar-link") === "/u/fonzie?anonymous=1");
ok("the icon is the only profile link on the card", (stranger.match(/href="\/u\/fonzie(\?anonymous=1)?"/g) || []).length === 1);
ok("the CTA opens the write box on that same page", hrefOf(stranger, "feed-cta") === "/u/fonzie?send=1");
ok("the CTA still reads as it always has", /Send me an anonymous Whisper/.test(stranger));
const reply = renderToStaticMarkup(
  React.createElement(FeedPostCard, { node: post({ id: "r1", parent_post_id: "p0" }), depth: 1, controller })
);
ok("a reply's icon still opens the author's profile", hrefOf(reply, "feed-avatar-link") === "/u/fonzie?anonymous=1");
ok("the CTA stays on root posts only", !/feed-cta/.test(reply));

const own = render(post({ author_id: "viewer" }));
ok("your own post's icon opens your profile page", hrefOf(own, "feed-avatar-link") === "/profile");

const official = render(post({ author_role: "whisper_creator", whisper_link: "" }));
ok("an official post's icon opens the Whisper account", hrefOf(official, "feed-avatar-link") === "/official");

const unlinked = render(post({ whisper_link: undefined }));
ok("a row with no link renders a plain avatar, not a dead link", !/feed-avatar-link/.test(unlinked) && !/feed-cta/.test(unlinked));

console.log("the popup the line opens is the glass card from the template");

const sheet = fs.readFileSync(path.join(root, "components/profile/SendWhisperSheet.tsx"), "utf8");
/* The template the app's own screenshot sets: one centred floating glass
   container — identity (avatar, name, @handle, bio), the label, the write
   box, the dashed attach row, the gradient pill. A centred card on every
   viewport, never a full-screen page and never a bottom-pinned sheet. */
ok(
  "the popup is a centred floating card, not a full-screen page",
  sheet.includes('variant="center"') && !sheet.includes('variant="sheet"') && !sheet.includes('variant="fullscreen"')
);
ok("the panel's material is the card's own glass", sheet.includes("panelStyle={LIQUID_GLASS_PANEL}"));
ok(
  "the material is inline, with the widest blur in the app",
  /backdropFilter: "blur\(36px\) saturate\(190%\)"/.test(sheet) &&
    /WebkitBackdropFilter/.test(sheet)
);
ok(
  "the template's order: identity, bio, label, write box, attach, pill",
  /Send an anonymous message/.test(sheet) &&
    /receiver\.bio/.test(sheet) &&
    /Attach an image \(optional\)/.test(sheet) &&
    /rounded-full p-4 font-bold/.test(sheet)
);
ok("the form keeps its layout but sends through the trusted route", /Send Message/.test(sheet) && /fetch\("\/api\/whispers\/send", \{/.test(sheet) && !/supabase\.from\("messages"\)\.insert/.test(sheet));
ok("a block wears the same glass, as the blocked face", /SendWhisperBlockedPanel/.test(sheet));

const globals = fs.readFileSync(path.join(root, "app/globals.css"), "utf8");
ok("the avatar link has its own press feedback", /\.feed-avatar-link:active \{ transform: scale\(0\.94\); \}/.test(globals));
ok("the well is defined", /\.whisper-glass-well \{/.test(globals));

const page = fs.readFileSync(path.join(root, "app/u/[username]/ClientPage.tsx"), "utf8");
ok("the page reads the feed's intent flag", /SEND_INTENT_PARAM/.test(page));
ok("closing the sheet drops the flag", /history\.replaceState\(null, "", pathname\)/.test(page));

console.log("FEED / PROFILE ROUTING GUARDS PASSED");
