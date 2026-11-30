import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { loadStripped } from "../whisper-native/tests/helpers/load-stripped.mjs";

const rootDir = fileURLToPath(new URL("../", import.meta.url));
const read = (relPath) => fs.readFileSync(path.join(rootDir, relPath), "utf8");

const require = createRequire(import.meta.url);
const Module = require("node:module");
const origResolve = Module._resolveFilename;
Module._resolveFilename = function (id, ...args) {
  return origResolve.call(this, id.startsWith("@/") ? path.join(rootDir, id.slice(2)) : id, ...args);
};
for (const ext of [".ts", ".tsx"]) {
  Module._extensions[ext] = (mod, filename) => {
    const { outputText } = ts.transpileModule(fs.readFileSync(filename, "utf8"), {
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.CommonJS,
        jsx: ts.JsxEmit.ReactJSX,
        esModuleInterop: true,
      },
    });
    mod._compile(outputText, filename);
  };
}

test("session-persisted feed refresh deals fresh unseen posts on every reload and reopen", () => {
  const storage = new Map();
  const mockSessionStorage = {
    getItem: (k) => (storage.has(k) ? storage.get(k) : null),
    setItem: (k, v) => storage.set(k, String(v)),
    removeItem: (k) => storage.delete(k),
  };
  const refreshMod = loadStripped(
    new URL("../shared/feedRefresh.ts", import.meta.url),
    {},
    ["refreshedFeedRows", "readFeedVisitMemory", "rememberFeedVisit", "resetFeedVisitMemoryForTests"],
    { sessionStorage: mockSessionStorage, Date, Math }
  );

  refreshMod.resetFeedVisitMemoryForTests();
  const pool = Array.from({ length: 30 }, (_, i) => ({
    id: `post-${i + 1}`,
    created_at: new Date(Date.UTC(2026, 10, 4, 8, i, 0)).toISOString(),
  }));

  // Visit 1 records initial top posts into sessionStorage
  refreshMod.rememberFeedVisit(pool.slice(0, 20));
  const mem1 = refreshMod.readFeedVisitMemory();
  assert.equal(mem1.visitCount, 1);
  assert.equal(mem1.lastTopIds.length, 8);
  assert.equal(mem1.lastTopIds[0], "post-1");

  // Reopen / Pull-to-refresh #1 deals unseen posts (post-21..post-30) ahead of visit 1's top posts
  const deal1 = refreshMod.refreshedFeedRows(pool, mem1.lastTopIds, [], { persistSession: true, seed: 101 });
  assert.ok(!mem1.lastTopIds.includes(deal1[0].id), "reopen must not repeat previous top posts when unseen exist");
  assert.ok(
    deal1.slice(0, 8).every((row) => !mem1.lastTopIds.includes(row.id)),
    "first 8 posts on reopen should all be fresh"
  );

  // Pull-to-refresh #2 deals another fresh top lead and promotes brand-new arrivals to index 0
  const mem2 = refreshMod.readFeedVisitMemory();
  const deal2 = refreshMod.refreshedFeedRows(
    pool,
    mem2.lastTopIds,
    [{ id: "brand-new-arrival", created_at: "2026-11-04T10:00:00.000Z" }],
    { persistSession: true, seed: 202 }
  );
  assert.equal(deal2[0].id, "brand-new-arrival");
  assert.notEqual(deal2[1].id, deal1[0].id);

  // Even on a tiny 3-post feed with zero unseen posts, consecutive reloads never keep the same lead post
  refreshMod.resetFeedVisitMemoryForTests();
  const tiny = [{ id: "only-a" }, { id: "only-b" }, { id: "only-c" }];
  refreshMod.rememberFeedVisit(tiny);
  const tinyReload = refreshMod.refreshedFeedRows(tiny, ["only-a", "only-b", "only-c"], [], {
    persistSession: true,
    seed: 1,
  });
  assert.notEqual(tinyReload[0].id, "only-a");
});

test("web and native feeds preserve populated timelines during refresh and quietly reconcile on return", () => {
  const webFeed = read("app/public-feed/FeedClient.tsx");
  assert.match(webFeed, /\(loading \|\| refreshing\) && roots.length === 0 \? \(\s*<FeedSkeleton \/>/, "web skeleton is reserved for an empty timeline");
  assert.match(webFeed, /feed-pull-indicator/, "web keeps top drag-and-drop pull indicator");
  assert.match(webFeed, /Release to refresh/, "web keeps release threshold cue");
  assert.match(webFeed, /pageshow/, "web reloads when restored from bfcache");
  assert.match(webFeed, /memory\.visitCount > 0/, "web deals fresh posts when returning to /public-feed");

  const nativeFeed = read("whisper-native/screens/feed/PublicFeedScreen.tsx");
  assert.match(nativeFeed, /if \(reset && \(postsRef.current.length === 0 \|\| postsQueryRef.current !== feedCacheKey\)\) \{\s*setSkeletonScreen\(true\);\s*\}/, "native refresh retains a populated matching timeline");
  assert.match(nativeFeed, /if \(isOnline\(\)\) setSkeletonScreen\(true\);/, "native openReload shows skeleton while online");
  assert.match(nativeFeed, /AppState\.addEventListener\("change"/, "native watches foreground transitions");
  assert.match(nativeFeed, /else if \(isOnline\(\)\) quietSyncRef.current\(\)/, "returning to a populated feed uses quiet reconciliation");
});

test("native thread tree builds full-width X rails and ancestor chains for arbitrarily deep replies", () => {
  const { flattenThread, buildFocalConversation } = loadStripped(
    new URL("../whisper-native/lib/threadTree.ts", import.meta.url),
    {},
    ["flattenThread", "buildFocalConversation"]
  );

  const root = { id: "root", author_id: "u-root", parent_post_id: null, created_at: "2026-11-04T08:00:00Z" };
  const rows = [
    { id: "r1", author_id: "u-1", parent_post_id: "root", created_at: "2026-11-04T08:01:00Z" },
    { id: "r2", author_id: "u-2", parent_post_id: "r1", created_at: "2026-11-04T08:02:00Z" },
    { id: "r3", author_id: "u-3", parent_post_id: "r2", created_at: "2026-11-04T08:03:00Z" },
    { id: "r4", author_id: "u-4", parent_post_id: "r3", created_at: "2026-11-04T08:04:00Z" },
    { id: "r1-sib", author_id: "u-5", parent_post_id: "r1", created_at: "2026-11-04T08:05:00Z" },
    { id: "top-2", author_id: "u-6", parent_post_id: "root", created_at: "2026-11-04T08:06:00Z" },
  ];

  const flat = JSON.parse(JSON.stringify(flattenThread("root", rows, root)));
  assert.deepEqual(
    flat.map((e) => [e.post.id, e.depth, e.railTop, e.railBottom, e.parentPost?.id, e.rootPost?.id]),
    [
      ["r1", 1, false, true, "root", "root"],
      ["r2", 2, true, true, "r1", "root"],
      ["r3", 3, true, true, "r2", "root"],
      ["r4", 4, true, false, "r3", "root"],
      ["r1-sib", 2, false, false, "r1", "root"],
      ["top-2", 1, false, false, "root", "root"],
    ]
  );

  // Opening a deep reply `r3` preserves the full ancestor chain root -> r1 -> r2 -> [focal r3] -> r4
  const focused = JSON.parse(JSON.stringify(buildFocalConversation("r3", root, rows)));
  assert.deepEqual(focused.ancestors.map((p) => p.id), ["root", "r1", "r2"]);
  assert.equal(focused.focal?.id, "r3");
  assert.deepEqual(focused.replies.map((e) => e.post.id), ["r4"]);
});

test("web FeedPostCard renders X-style 'Replying to @Parent and @Origin' across deep nesting with zero cumulative indentation", () => {
  const FeedPostCard = require("../components/feed/FeedPostCard.tsx").default;
  const noop = () => {};
  const node = (id, username, children = []) => ({
    id,
    author_id: `author-${id}`,
    author_username: username,
    is_anonymous: false,
    body: `Body of ${id}`,
    created_at: "2026-11-04T08:00:00Z",
    expires_at: "2026-11-11T08:00:00Z",
    children,
  });

  const deepTree = node("root", "origin_alice", [
    node("d1", "bob", [
      node("d2", "charlie", [
        node("d3", "diana", [node("d4", "evan")]),
      ]),
    ]),
  ]);

  const html = renderToStaticMarkup(
    React.createElement(FeedPostCard, {
      node: deepTree,
      depth: 0,
      controller: {
        myId: "viewer",
        replyCost: 0,
        reducedMotion: true,
        expanded: { root: true, d1: true, d2: true, d3: true },
        replyOpen: { d3: true },
        likeCount: {},
        liked: {},
        repostCount: {},
        reposted: {},
        savedIds: new Set(),
        quotes: {},
        translateNonce: {},
        replyText: {},
        replySending: {},
        replyAnonymous: {},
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
        onToggleReplyIdentity: noop,
        onRequestSend: noop,
        onToggleThread: noop,
        onRequestDelete: noop,
        onShare: noop,
        onVote: noop,
        onOpenImage: noop,
        onOpenOrdinaryPhoto: noop,
        onOpenMenu: noop,
      },
    })
  );

  // Depth 1 replies to @origin_alice; depth 4 (`evan`) replies to @diana AND @origin_alice!
  assert.match(html, /Replying to[\s\S]*?@origin_alice/);
  assert.match(html, /@diana<\/a> and <a[^>]*>@origin_alice<\/a>/);

  // CSS eliminates cumulative staircase indentation on .feed-thread-branch
  const css = read("app/globals.css");
  assert.match(css, /\.feed-thread-branch\s*\{\s*border-left:\s*0;\s*padding-left:\s*0;\s*\}/);
});

test("native whisper-detail and PublicFeedScreen eliminate Screenshot 2 reply card clipping and staircase margins", () => {
  const detail = read("whisper-native/app/whisper-detail.tsx");
  assert.match(detail, /list:\s*\{\s*paddingHorizontal:\s*0/);
  assert.doesNotMatch(detail, /Math\.min\(branch\.depth,\s*3\)\s*\*\s*10/);
  assert.match(detail, /Replying to <Text style=\{styles\.composerTargetHandle\}>\{replyTargetHandle\}<\/Text>/);

  const publicFeed = read("whisper-native/screens/feed/PublicFeedScreen.tsx");
  assert.doesNotMatch(publicFeed, /Math\.min\(entry\.depth \?\? 1,\s*3\)\s*\*\s*10/);
  assert.match(publicFeed, /threadReply:\s*\{\s*width:\s*"100%"\s*\}/);

  const migration = read("supabase/migrations/202611040001_feed_gallery_moderation_ten_photos.sql");
  assert.match(migration, /cardinality\(p_image_paths\)\s*>\s*10/);
});
