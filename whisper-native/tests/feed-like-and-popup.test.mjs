import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import ts from 'typescript';
import { fillMissingLikeState } from '../lib/feedLikeCore.ts';

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');

test('native direct reply hydrates the signed-in viewer without replacing RPC metrics', () => {
  const rows = [{ id: 'reply' }, { id: 'rpc', like_count: 7, viewer_liked: false }];
  const result = fillMissingLikeState(rows, [{ post_id: 'reply', user_id: 'me' }, { post_id: 'rpc', user_id: 'me' }], 'me');
  assert.deepEqual(result[0], { id: 'reply', like_count: 1, viewer_liked: true });
  assert.strictEqual(result[1], rows[1]);
});

test('native offline like executor reconciles no-op counts and only accepts a proven duplicate', async () => {
  const require = createRequire(import.meta.url);
  const Module = require('node:module');
  const originalLoad = Module._load;
  const originalTs = Module._extensions['.ts'];
  let executor;
  let changed = false;
  let snapshot = { count: 4, liked: true };
  let writeError = null;
  Module._extensions['.ts'] = (module, filename) => {
    const { outputText } = ts.transpileModule(readFileSync(filename, 'utf8'), {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
    });
    module._compile(outputText, filename);
  };
  Module._load = function (id, parent, ...args) {
    if (parent?.filename.endsWith('/lib/feedIntents.ts')) {
      if (id === './feed') return { toggleLike: async () => { if (writeError) throw writeError; return { changed }; } };
      if (id === './feedLikes') return { readPostLikeSnapshot: async () => snapshot };
      if (id === './intentQueue') return { registerIntentKind: (kind, fn) => { assert.equal(kind, 'feed.like'); executor = fn; } };
    }
    return originalLoad.call(this, id, parent, ...args);
  };
  try {
    const { onFeedLikeReconciled } = require('../lib/feedIntents.ts');
    const events = [];
    const off = onFeedLikeReconciled((result) => events.push(result));
    await executor('reply', true, 'me');
    assert.deepEqual(events, [{ postId: 'reply', desired: true, ownerId: 'me', count: 4, liked: true }]);
    changed = true;
    await executor('reply', false, 'me');
    assert.equal(events.length, 1, 'a changed row does not need a count read');
    writeError = { code: '23505', message: 'duplicate' };
    snapshot = { count: 4, liked: true };
    await executor('reply', true, 'me');
    assert.equal(events.length, 2, 'a proven existing like is accepted');
    snapshot = { count: 3, liked: false };
    await assert.rejects(executor('reply', true, 'me'), { code: '23505' }, 'a different constraint is not swallowed');
    off();
  } finally {
    Module._load = originalLoad;
    if (originalTs) Module._extensions['.ts'] = originalTs;
    else delete Module._extensions['.ts'];
  }
});

test('native share and guest gate have contained action groups on every feed entry point', () => {
  const popup = read('components/AnnouncementPrompt.tsx');
  assert.match(popup, /<LoadingImage uri=\{shown\.image_url\}[^>]*contentFit="contain"/);
  assert.match(popup, /selectedMark/);
  assert.match(popup, /Your vote/);
  const share = read('components/feed/FeedShareSheet.tsx');
  for (const label of ['Share via…', 'Copy link', 'Copy post text', 'Quote this whisper', 'Send to']) assert(share.includes(label));
  assert.match(share, /maxHeightRatio=\{0\.88\}/);
  for (const screen of ['screens/feed/PublicFeedScreen.tsx', 'app/whisper-detail.tsx', 'app/saved.tsx']) {
    assert.match(read(screen), /<FeedShareSheet/);
  }
  const gate = read('components/SignInPrompt.tsx');
  assert.match(gate, /Create a free account/);
  assert.match(gate, /Continue with Google/);
  assert.match(read('screens/feed/PublicFeedScreen.tsx'), /gate\("To like this whisper"/);
  assert.match(read('app/whisper-detail.tsx'), /gate\("To like this whisper"/);
});
