import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url);
const load = require('../whisper-native/tests/helpers/load-tsx.cjs');
const feed = load(fileURLToPath(new URL('../lib/feed.ts', import.meta.url)), {});
const author = '11111111-1111-4111-8111-111111111111';
test('feed profiles use app identity IDs and message links carry only the DM intent', () => {
  for (const link of ['/u/fonzie', '/u/fonzie/', '/u/fonzie?ref=feed']) {
    assert.equal(feed.authorProfileHref(link, author), `/people/${author}`);
    assert.equal(feed.whisperSendHref(link, author), `/people/${author}?chat=1`);
  }
  for (const link of [null, '', 'https://example.com/u/fonzie', '//example.com/u/fonzie']) assert.equal(feed.authorProfileHref(link, author), null);
  assert.equal(feed.authorProfileHref('/u/fonzie'), null, 'a public username alone must not become a profile URL');
  assert.equal(feed.authorProfileHref('/u/fonzie', 'not-an-id'), null);
});
