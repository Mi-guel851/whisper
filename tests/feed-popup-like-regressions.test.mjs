import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { fillMissingLikeState as webFill } from '../lib/feedLikeCore.ts';
import { fillMissingLikeState as nativeFill } from '../whisper-native/lib/feedLikeCore.ts';
import { pendingFeedLikes } from '../whisper-native/lib/feedPendingCore.ts';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = (rel) => readFileSync(path.join(root, rel), 'utf8');
const rows = [
  { id: 'direct', body: 'reply' },
  { id: 'rpc', body: 'root', like_count: 8, viewer_liked: false },
  { id: 'partial', like_count: 6 },
];
const likes = [
  { post_id: 'direct', user_id: 'viewer' },
  { post_id: 'direct', user_id: 'someone-else' },
  { post_id: 'rpc', user_id: 'viewer' },
  { post_id: 'partial', user_id: 'viewer' },
];
for (const fill of [webFill, nativeFill]) {
  const result = fill(rows, likes, 'viewer');
  assert.deepEqual([result[0].like_count, result[0].viewer_liked], [2, true], 'direct reply is actually liked');
  assert.strictEqual(result[1], rows[1], 'the RPC result is not replaced by a side query');
  assert.deepEqual([result[2].like_count, result[2].viewer_liked], [6, true], 'fill only the missing field');
  assert.deepEqual([rows[0].like_count, rows[0].viewer_liked], [undefined, undefined], 'do not mutate the post');
  assert.deepEqual([fill([{ id: 'new' }], [], null)[0].like_count, fill([{ id: 'new' }], [], null)[0].viewer_liked], [0, false]);
}

// Exercise the real web/native Supabase wrappers against the same small fake
// PostgREST client: an ignored conflict returns no rows, so a naive optimistic
// +1 stays wrong despite the unique error going away.
const require = createRequire(import.meta.url);
const Module = require('node:module');
const originalResolve = Module._resolveFilename;
const originalLoad = Module._load;
for (const ext of ['.ts', '.tsx']) {
  Module._extensions[ext] = (module, filename) => {
    const { outputText } = ts.transpileModule(readFileSync(filename, 'utf8'), {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
    });
    module._compile(outputText, filename);
  };
}
function fakeDb() {
  const byPost = new Map();
  const calls = [];
  let readError = false;
  let writeError = null;
  const postLikes = (id) => byPost.get(id) ?? new Set();
  const rowsFor = (ids) => ids.flatMap((id) => [...postLikes(id)].map((user_id) => ({ post_id: id, user_id })));
  const failRead = () => readError ? { data: null, error: { message: 'offline' } } : null;
  const client = {
    from(table) {
      assert.equal(table, 'public_feed_likes');
      return {
        upsert(row, options) {
          assert.deepEqual(options, { onConflict: 'post_id,user_id', ignoreDuplicates: true });
          calls.push('upsert');
          return { async select(columns) {
            assert.equal(columns, 'post_id');
            if (writeError) return { data: null, error: writeError };
            const users = postLikes(row.post_id);
            if (users.has(row.user_id)) return { data: [], error: null };
            users.add(row.user_id);
            byPost.set(row.post_id, users);
            return { data: [{ post_id: row.post_id }], error: null };
          } };
        },
        delete() {
          calls.push('delete');
          const eqs = {};
          const chain = {
            eq(key, value) { eqs[key] = value; return chain; },
            async select(columns) {
              assert.equal(columns, 'post_id');
              const users = postLikes(eqs.post_id);
              const changed = users.delete(eqs.user_id);
              return { data: changed ? [{ post_id: eqs.post_id }] : [], error: null };
            },
          };
          return chain;
        },
        select(columns) {
          assert.equal(columns, 'post_id,user_id', 'like reads never request a media path');
          return {
            async eq(key, value) {
              assert.equal(key, 'post_id');
              return failRead() ?? { data: rowsFor([value]), error: null };
            },
            async in(key, values) {
              assert.equal(key, 'post_id');
              return failRead() ?? { data: rowsFor(values), error: null };
            },
          };
        },
      };
    },
  };
  return { client, calls, byPost, setReadError: (value) => { readError = value; }, setWriteError: (value) => { writeError = value; } };
}

function loadOps(rel, db, base) {
  Module._resolveFilename = function (id, ...args) {
    return originalResolve.call(this, id.startsWith('@/') ? path.join(base, id.slice(2)) : id, ...args);
  };
  Module._load = function (id, parent, ...args) {
    if (id === '@/lib/supabase/client' || (id === './supabase' && parent?.filename.endsWith('/whisper-native/lib/feedLikes.ts'))) {
      return { supabase: db.client };
    }
    return originalLoad.call(this, id, parent, ...args);
  };
  return require(path.join(root, rel));
}
try {
  for (const [rel, base] of [
    ['lib/feedLikes.ts', root],
    ['whisper-native/lib/feedLikes.ts', path.join(root, 'whisper-native')],
  ]) {
    const db = fakeDb();
    const ops = loadOps(rel, db, base);
    let result = await ops.writeFeedLike('thread-reply', 'viewer', true);
    assert.deepEqual(result, { changed: true }, `${rel}: first insert changes a row`);
    result = await ops.writeFeedLike('thread-reply', 'viewer', true);
    assert.deepEqual(result, { changed: false }, `${rel}: duplicate insert is idempotent`);
    assert.deepEqual(await ops.readPostLikeSnapshot('thread-reply', 'viewer'), { count: 1, liked: true });
    assert.deepEqual((await ops.hydrateMissingFeedLikes([{ id: 'thread-reply' }], 'viewer'))[0],
      { id: 'thread-reply', like_count: 1, viewer_liked: true });
    assert.equal((await ops.writeFeedLike('thread-reply', 'viewer', false)).changed, true);
    assert.equal((await ops.writeFeedLike('thread-reply', 'viewer', false)).changed, false);
    assert.deepEqual(await ops.readPostLikeSnapshot('thread-reply', 'viewer'), { count: 0, liked: false });

    db.setReadError(true);
    const unknown = [{ id: 'thread-reply' }];
    assert.strictEqual(await ops.hydrateMissingFeedLikes(unknown, 'viewer'), unknown, 'a failed hydration does not fabricate unlike/zero');
    assert.equal(await ops.readPostLikeSnapshot('thread-reply', 'viewer'), null);
    db.setReadError(false);
    db.setWriteError({ code: '23505', message: 'other unique constraint' });
    await assert.rejects(ops.writeFeedLike('thread-reply', 'viewer', true), { code: '23505' }, 'do not suppress unrelated constraint errors');
    assert(db.calls.includes('upsert') && db.calls.includes('delete'));
  }
} finally {
  Module._resolveFilename = originalResolve;
  Module._load = originalLoad;
}

// Keep the action paths wired in both clients. The mock above proves idempotent
// writes; these guards make sure the screenshot paths use them and don't let a
// stale hydration or double tap race their counts.
const web = read('app/public-feed/FeedClient.tsx');
const detail = read('whisper-native/app/whisper-detail.tsx');
const engagement = read('whisper-native/lib/useFeedEngagement.ts');
const nativeIntents = read('whisper-native/lib/feedIntents.ts');
assert.match(web, /hydrateMissingFeedLikes\(visible, myIdRef\.current/);
assert.match(web, /likesInFlight\.current\.has\(postId\)/);
assert.match(web, /likeCountRef\.current = \{ \.\.\.likeCountRef\.current, \[postId\]: optimisticCount \}/);
assert.match(web, /const \{ changed \} = await writeFeedLike\(postId, myId, desired\)/);
assert.match(web, /if \(!changed\) \{[\s\S]*?readPostLikeSnapshot\(postId, myId\)/);
assert.match(detail, /hydrateMissingFeedLikes\(\[post, \.\.\.replies\], userId\)/);
assert.match(detail, /likesInFlight\.current\.has\(post\.id\)/);
assert.match(detail, /const wasLiked = likedRef\.current\[post\.id\]/);
assert.match(detail, /likeCountsRef\.current = \{ \.\.\.likeCountsRef\.current, \[post\.id\]: optimistic\.count \}/);
assert.match(engagement, /onFeedLikeReconciled/);
assert.match(engagement, /pendingFeedLikes\(\[\.\.\.likeSeedRows\.current\.values\(\)\], getIntents\(\), viewerId\)/);
// The batched restoration path must still preserve pending likes and isolate owners.
const pendingRow = { id: 'queued', like_count: 2, viewer_liked: false };
const pendingIntent = { kind: 'feed.like', targetId: 'queued', ownerId: 'viewer', desired: true };
assert.deepEqual(pendingFeedLikes([pendingRow], [pendingIntent], 'viewer'), [
  { postId: 'queued', liked: true, count: 3, baseline: { liked: false, count: 2 } },
]);
assert.deepEqual(pendingFeedLikes([pendingRow], [pendingIntent], 'other-account'), []);
assert.match(nativeIntents, /if \(changed\) return;[\s\S]*?readPostLikeSnapshot/);

const announcement = read('components/AnnouncementPrompt.tsx');
const nativeAnnouncement = read('whisper-native/components/AnnouncementPrompt.tsx');
assert.match(announcement, /object-contain/);
assert.doesNotMatch(announcement, /object-cover/);
assert.match(nativeAnnouncement, /contentFit="contain"/);
assert.doesNotMatch(nativeAnnouncement, /contentFit="cover"/);
for (const popup of [announcement, nativeAnnouncement]) {
  assert.match(popup, /Your vote/);
  assert.match(popup, /GRADIENT_COLORS|linear-gradient\(135deg,#22d3ee,#3b82f6,#a855f7\)/);
  assert.match(popup, /disabled=\{(?:voting \|\| voted|voted \|\| voting)\}/);
}
const css = read('app/globals.css');
const share = read('components/feed/FeedShareSheet.tsx');
const nativeShare = read('whisper-native/components/feed/FeedShareSheet.tsx');
assert.match(share, /feed-share-sheet/);
assert.match(css, /\.feed-share-sheet \.feed-sheet-body\s*\{[^}]*padding:/);
assert.match(nativeShare, /maxHeightRatio=\{0\.88\}/);
assert.match(nativeShare, /minWidth: 0/);
for (const file of ['whisper-native/screens/feed/PublicFeedScreen.tsx', 'whisper-native/app/whisper-detail.tsx', 'whisper-native/app/saved.tsx']) {
  assert.match(read(file), /<FeedShareSheet/);
}
const gate = read('components/feed/SignUpGate.tsx');
const nativeGate = read('whisper-native/components/SignInPrompt.tsx');
assert.match(gate, /signup-gate-modal/);
assert.match(css, /\.signup-gate \.auth-submit\.signup-gate-primary\s*\{[^}]*background: var\(--brand-gradient\)/);
assert.match(nativeGate, /Create a free account/);
assert.match(nativeGate, /GoogleMark/);
console.log('web/native announcement, guest and share layout guards; direct post hydration, idempotent like writes and no-op reconciliation: ok');
