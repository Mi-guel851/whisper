/**
 * Render guards for the premium UI pass:
 *
 *   1. the verified mark is a flat blue social-platform seal with a cutout
 *      check, not a gradient or a tick in a plain circle;
 *   2. a post the viewer reposted carries X's "You reposted" context line
 *      above the card that keeps the original author, and only then;
 *   3. a quoted post keeps its original author's identity, seal included;
 *   4. the repost sheet's rows lead with plated icons, and the repost row
 *      flips to a lit "Undo repost" once reposted;
 *   5. the reposted state in the action bar wears blue, and the seal's CSS
 *      owns the silhouette (no disc, no border-radius).
 *
 * These render the real components and read the real markup — the same
 * loader trick as feed-replies — so the swaps are verified, not described.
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
Module._extensions[".css"] = module => { module.exports = new Proxy({}, { get: (_, key) => String(key) }); };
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

/* Modal renders through a portal and bails when `document` is undefined —
   both are client-only, and neither matters to a static render of the sheet's
   markup: a stub document passes the guard, and the portal becomes the
   identity so the panel renders inline. Effects (focus, scroll lock) never
   run under renderToStaticMarkup, so the stub is never touched. */
if (typeof globalThis.document === "undefined") {
  globalThis.document = {
    addEventListener: () => {},
    removeEventListener: () => {},
    documentElement: { style: {} },
    body: { style: {} },
  };
}
require("react-dom").createPortal = (node) => node;

const verificationStore = require("../lib/useVerifiedUsers.ts");
verificationStore.useVerifiedBadgeType = id => id === "q1" ? "blue" : null;
const VerifiedBadge = require("../components/verification/VerifiedBadge.tsx").default;
const FeedPostCard = require("../components/feed/FeedPostCard.tsx").default;
const FeedQuoteCard = require("../components/feed/FeedQuoteCard.tsx").default;
const FeedRepostSheet = require("../components/feed/FeedRepostSheet.tsx").default;
const globals = fs.readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");

function ok(name, check) {
  assert.ok(check, name);
  console.log(`  ok   ${name}`);
}

console.log("the verified mark is a scalloped seal, not a tick in a circle");

const badge = renderToStaticMarkup(React.createElement(VerifiedBadge, { size: "compact", type: "blue" }));
ok("the flat social seal is the silhouette", /M22\.25 12c0-1\.43/.test(badge));
ok("the blue is a single unembellished colour", /fill="#1d9bf0"/.test(badge) && !/linearGradient|filter=|stroke=/.test(badge));
ok("the check is cut out of the seal", /fill-rule="evenodd"/.test(badge) && /M10\.54 16\.2/.test(badge));
ok(
  "the seal's CSS owns the silhouette — no disc, no border-radius, no shadow or glow",
  /\.verified-seal \{/.test(globals) &&
    !/\.verified-seal \{[^}]*drop-shadow/.test(globals) &&
    !/\.verified-seal \{[^}]*box-shadow/.test(globals) &&
    !/\.verified-seal \{[^}]*border-radius/.test(globals)
);

console.log("a reposted post carries its context line");

const make = (id, extra = {}) => ({
  id,
  author_id: id,
  body: `Text ${id}`,
  created_at: "2026-09-10T08:00:00Z",
  expires_at: null,
  children: [],
  ...extra,
});
const noop = () => {};
const controller = (reposted) => ({
  myId: "viewer",
  replyCost: 0,
  reducedMotion: true,
  expanded: {},
  replyOpen: {},
  likeCount: {},
  liked: {},
  repostCount: {},
  reposted,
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
});

const repostedCard = renderToStaticMarkup(
  React.createElement(FeedPostCard, { node: make("p1"), depth: 0, controller: controller({ p1: true }) })
);
ok(
  "the card says You reposted above the original author",
  /feed-repost-context/.test(repostedCard) && /You reposted/.test(repostedCard)
);
const plainCard = renderToStaticMarkup(
  React.createElement(FeedPostCard, { node: make("p1"), depth: 0, controller: controller({}) })
);
ok("an un-reposted post carries no context line", !/feed-repost-context/.test(plainCard));
ok(
  "the reposted state wears blue in the action bar",
  /\.feed-action-repost\.is-active \{ color: var\(--theme-info\); \}/.test(globals)
);

console.log("the quote keeps the original author's identity");

const quote = renderToStaticMarkup(
  React.createElement(FeedQuoteCard, { quoted: make("q1", { author_verified: true }), onOpen: noop })
);
ok("a verified quoted author keeps the seal", /verified-badge/.test(quote));
const quotePlain = renderToStaticMarkup(
  React.createElement(FeedQuoteCard, { quoted: make("q2"), onOpen: noop })
);
ok("an unverified quoted author gets none", !/verified-badge/.test(quotePlain));

console.log("the repost sheet is plated, legible and stateful");

const sheetOn = renderToStaticMarkup(
  React.createElement(FeedRepostSheet, {
    post: make("s1"),
    reposted: true,
    onClose: noop,
    onToggleRepost: noop,
    onQuote: noop,
    onDismiss: noop,
  })
);
ok("reposted state flips the row to a lit Undo repost", /is-primary is-on/.test(sheetOn) && /Undo repost/.test(sheetOn));
ok("every row leads with a plated icon", (sheetOn.match(/feed-sheet-ico/g) || []).length === 3);
ok(
  "the primary row's label sits on a saturated plate in both themes",
  /\.feed-sheet-item\.is-primary \{[^}]*color: var\(--on-brand\);/.test(globals)
);

console.log("pages are vertically scrollable and horizontally static");

ok(
  "the document root is locked sideways — a thumb can never pan the page",
  /html, body \{[^}]*overflow-x: clip;/.test(globals) &&
    /@supports not \(overflow: clip\)/.test(globals)
);
const friendsHeader = fs.readFileSync(
  new URL("../components/FriendsHeader.tsx", import.meta.url),
  "utf8"
);
ok(
  "the inbox friends card aligns with search and conversation surfaces",
  /className="inbox-friends-strip sticky top-0 z-20"/.test(friendsHeader) &&
    !/-mx-4 sm:-mx-6/.test(friendsHeader) &&
    /\.inbox-friends-strip \{[^}]*border-radius: 1\.55rem;/.test(globals)
);

console.log("UI PREMIUM GUARDS PASSED");
