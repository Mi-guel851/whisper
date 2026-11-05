import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

// Load the real TSX component graph without adding a browser-only test dependency.
const require = createRequire(import.meta.url);
const Module = require('node:module');
const root = fileURLToPath(new URL('../', import.meta.url));
const resolve = Module._resolveFilename;
Module._resolveFilename = function (id, ...args) {
  return resolve.call(this, id.startsWith('@/') ? path.join(root, id.slice(2)) : id, ...args);
};
for (const ext of ['.ts', '.tsx']) {
  Module._extensions[ext] = (module, filename) => {
    const { outputText } = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
    });
    module._compile(outputText, filename);
  };
}
const FeedPostCard = require('../components/feed/FeedPostCard.tsx').default;
const make = (id, children = []) => ({ id, author_id: id, body: `Text ${id}`, created_at: '2026-09-10T08:00:00Z', expires_at: '2026-09-11T08:00:00Z', children });
const tree = make('root', [make('reply-a', [make('grandchild', [make('great-grandchild')])]), make('reply-b', [make('sibling-child')])]);
const noop = () => {};
function render(expanded, replyOpen = {}) {
  return renderToStaticMarkup(React.createElement(FeedPostCard, {
    node: tree, depth: 0,
    /* Mirrors `FeedController` in components/feed/types.ts. A key that the card
       reads and the stub omits is a crash inside the render, so the two lists
       move together — that is what `replyAnonymous` (the reply identity toggle)
       and `onOpenOrdinaryPhoto` (the ordinary-photo open path) taught this file
       when they arrived. */
    controller: {
      myId: 'viewer', replyCost: 0, reducedMotion: true, expanded, replyOpen,
      likeCount: {}, liked: {}, repostCount: {}, reposted: {}, savedIds: new Set(), quotes: {}, translateNonce: {},
      replyText: {}, replySending: {}, replyAnonymous: {}, threadLoading: {}, pollCounts: {}, pollChoice: {}, pollPending: {}, imageState: {},
      onToggleLike: noop, onToggleRepost: noop, onOpenRepost: noop, onOpenAnalytics: noop, onQuote: noop, onToggleSave: noop,
      onToggleReplyBox: noop, onReplyTextChange: noop, onToggleReplyIdentity: noop, onRequestSend: noop, onToggleThread: noop, onRequestDelete: noop, onShare: noop, onVote: noop, onOpenImage: noop, onOpenOrdinaryPhoto: noop, onOpenMenu: noop,
    },
  }));
}
function ids(html) { return [...html.matchAll(/data-post-id="([^"]+)"/g)].map((match) => match[1]); }
assert.deepEqual(ids(render({})), ['root']);
assert.deepEqual(ids(render({ root: true })), ['root', 'reply-a', 'reply-b']);
assert.deepEqual(ids(render({ root: true, 'reply-a': true })), ['root', 'reply-a', 'grandchild', 'reply-b']);
assert.deepEqual(ids(render({ root: true, 'reply-a': true, grandchild: true })), ['root', 'reply-a', 'grandchild', 'great-grandchild', 'reply-b']);
assert.deepEqual(ids(render({ root: false, 'reply-a': true })), ['root']);
assert.deepEqual(ids(render({}, { root: true })), ['root']);
assert.match(render({ root: true }), /Replies and reply box — 1 reply/);
console.log('PASS actual feed rendering: collapsed root, immediate replies only, independent nested branches, sibling isolation, counts, parent collapse and composer isolation');

/* ---------------------------------------------------------------------------
 * The friend affordance, rendered.
 *
 * The request was for "a small person's head with a plus at its side" while
 * two people are not friends, and — once they are — for the word "friends"
 * under the name instead of a tick. A tick in that slot meant three different
 * things (sent, seen, verified) and none of them was "we are friends".
 *
 * These assertions run the real component and read the real markup, so the
 * swap is verified rather than described.
 * ------------------------------------------------------------------------- */
function renderFriend(state) {
  return renderToStaticMarkup(React.createElement(FeedPostCard, {
    node: make('author-1'), depth: 0,
    controller: {
      myId: 'viewer', replyCost: 0, reducedMotion: true,
      expanded: {}, replyOpen: {}, likeCount: {}, liked: {}, repostCount: {}, reposted: {}, savedIds: new Set(), quotes: {}, translateNonce: {},
      replyText: {}, replySending: {}, replyAnonymous: {},
      threadLoading: {}, pollCounts: {}, pollChoice: {}, pollPending: {}, imageState: {},
      friendStates: state ? { 'author-1': state } : {},
      onFriendAction: noop,
      onToggleLike: noop, onToggleRepost: noop, onOpenRepost: noop, onOpenAnalytics: noop, onQuote: noop, onToggleSave: noop,
      onToggleReplyBox: noop, onReplyTextChange: noop, onToggleReplyIdentity: noop, onRequestSend: noop,
      onToggleThread: noop, onRequestDelete: noop, onShare: noop, onVote: noop,
      onOpenImage: noop, onOpenOrdinaryPhoto: noop, onOpenMenu: noop,
    },
  }));
}

const friendHtml = renderFriend('none');
assert.match(friendHtml, /aria-label="Add friend"/, 'a stranger gets an add control');
assert.match(friendHtml, /<svg[^>]*viewBox="0 0 24 24"[^>]*>.*?<circle cx="9" cy="7\.4"/, 'drawn as a head…');
assert.match(friendHtml, /M17\.6 13\.9v6\.4M14\.4 17\.1h6\.4/, '…with a plus at its side');
assert.match(friendHtml, /class="feed-friend-btn/, 'on the pink plate');
assert.doesNotMatch(friendHtml, /friends<\/p>/, 'and not yet labelled');

const outgoingHtml = renderFriend('outgoing');
assert.match(outgoingHtml, /aria-label="Friend request pending"/);
assert.match(outgoingHtml, /is-pending/, 'pending keeps its own colour');

const friendsHtml = renderFriend('friends');
assert.match(friendsHtml, /class="feed-head-trailing">[\s\S]*?class="feed-friends-badge"[^>]*>friends<\/span>[\s\S]*?aria-label="More options"/, 'the curved friends badge sits in the top-right header slot');
assert.doesNotMatch(friendsHtml, /feed-friends-note/, 'friend status no longer adds a second line below the name');
assert.doesNotMatch(friendsHtml, /feed-friend-btn/, 'friends carries no add/request control');
assert.match(friendsHtml, /aria-label="You are friends"/, 'the relationship badge is accessible');

const css = fs.readFileSync(path.join(root, 'app/globals.css'), 'utf8');
assert.match(css, /\.feed-friend-btn \{[^}]*--theme-accent-pink/, 'the plate is pink');
assert.match(css, /\.feed-friends-badge \{[^}]*border-radius: var\(--radius-full\)/, 'the relationship label is a rounded pill');
assert.match(css, /\.feed-head-trailing \{[^}]*margin-left: auto/, 'the badge and menu occupy the far-right header slot');

console.log('PASS friend affordance: add control for non-friends, rounded top-right badge for friends');
