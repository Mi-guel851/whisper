/** Regression coverage for resolving approved badge colours on native. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

function load(relative, imports = {}) {
  const filename = path.join(__dirname, '..', relative);
  const source = fs.readFileSync(filename, 'utf8');
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
  const module = { exports: {} };
  vm.runInNewContext(code, { module, exports: module.exports, require: id => {
    if (!(id in imports)) throw new Error(`Unexpected import ${id}`);
    return imports[id];
  }, Date, setTimeout, clearTimeout, setInterval, clearInterval, console }, { filename });
  return module.exports;
}

test('a boolean-only verified cache still resolves an approved white badge and notifies subscribers', async () => {
  const core = load('lib/verifiedCore.ts');
  let calls = 0;
  const verification = { fetchVerifiedAuthorBadgeRecords: async ids => {
    calls++;
    return new Map(ids.map(id => [id, { type: 'white', expiresAt: '2999-01-01T00:00:00Z' }]));
  } };
  const verified = load('lib/verified.ts', {
    './localFirst/account': { localAccount: () => null }, './net': { isOnline: () => true }, './verifiedSnapshot': { loadVerifiedSnapshot: async () => new Map(), saveVerifiedSnapshot: async () => {} },
    './stableCollections':load('lib/stableCollections.ts'), react: {}, './supabase': { supabase: {} }, './foregroundInterval': { armForegroundInterval: () => () => {} }, './verification': verification, './verifiedCore': core,
  });
  let notifications = 0;
  const unsubscribe = verified.subscribeVerified(() => notifications++);
  verified.rememberVerified('member', true);
  const before = notifications;
  await verified.ensureVerified(['member']);
  assert.equal(calls, 1);
  assert.equal(verified.verifiedBadgeType('member'), 'white');
  assert.ok(notifications > before, 'badge type change must notify even if verification remains true');
  verified.rememberVerified('member', false);
  assert.equal(verified.verifiedBadgeType('member'), null);
  verified.forgetVerified();
  unsubscribe();
});
