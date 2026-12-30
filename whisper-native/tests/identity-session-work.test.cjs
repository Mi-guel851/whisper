const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { stripTypeScriptTypes } = require('node:module');
const { runInNewContext } = require('node:vm');
function harness(query) {
  const source = readFileSync(new URL('../lib/identity.ts', 'file://' + __filename), 'utf8');
  const code = stripTypeScriptTypes(source.replace(/^import .*;\n/gm, '').replace(/\bexport /g, ''));
  return runInNewContext(code + '\n({ensureAnonNames, anonNameFor, generatedAvatarUrl, sizes:()=>[avatarCache.size,storedNames.size,resolvedEmpty.size]})', {
    supabase: { from: () => ({ select: () => ({ in: (_column, ids) => query(ids) }) }) },
    localAccount: () => null, isOnline: () => true,
    withReadDeadline: load => load(),
    generatedAvatarPixelSize: require('../lib/avatarSizeCore.ts').generatedAvatarPixelSize,
    useEffect() {}, useState() {},
  });
}
test('simultaneously mounted cards share bounded name batches', async () => {
  const calls = [];
  const h = harness(async ids => { calls.push([...ids]); return { data: ids.map(id => ({ id, anon_name: 'name:' + id })), error: null }; });
  await Promise.all(Array.from({ length: 200 }, (_, id) => h.ensureAnonNames(['u' + id])));
  assert.equal(calls.length, 3);
  assert.ok(calls.every(ids => ids.length <= 80));
  assert.equal(h.anonNameFor('u199'), 'name:u199');
});
test('an author already being fetched does not start duplicate queries', async () => {
  let release, calls = 0;
  const h = harness(ids => { calls++; return new Promise(resolve => { release = () => resolve({ data: ids.map(id => ({ id, anon_name: 'stored' })), error: null }); }); });
  const first = h.ensureAnonNames(['author']);
  await Promise.resolve();
  const second = h.ensureAnonNames(['author']);
  release(); await Promise.all([first, second]);
  assert.equal(calls, 1);
});
test('thousands of authors cannot grow identity caches without limit', async () => {
  const h = harness(async ids => ({ data: ids.map(id => ({ id, anon_name: 'stored' })), error: null }));
  for (let i = 0; i < 10000; i++) h.generatedAvatarUrl('author-' + i);
  await h.ensureAnonNames(Array.from({ length: 5000 }, (_, i) => 'author-' + i));
  const [avatars, names] = h.sizes();
  assert.equal(avatars, 1024); assert.equal(names, 4096);
  assert.equal(h.anonNameFor('author-4999'), 'stored');
});
test('failed name reads remain retryable', async () => {
  let calls = 0;
  const h = harness(async ids => ++calls === 1 ? { data: null, error: Error('network') } : { data: [{ id: ids[0], anon_name: 'recovered' }], error: null });
  await h.ensureAnonNames(['author']);
  await h.ensureAnonNames(['author']);
  assert.equal(h.anonNameFor('author'), 'recovered');
});
