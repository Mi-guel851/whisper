import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isDefinitiveAuthFailure } from '../lib/authFailureCore.ts';

test('network, timeout and temporary service failures cannot erase a saved session', () => {
  for (const error of [new TypeError('Network request failed'), { name: 'AuthRetryableFetchError', status: 0 }, { status: 408 }, { status: 429 }, { status: 503 }, { status: 400, code: 'unexpected_failure' }, { status: 401, code: 'bad_jwt' }, null]) {
    assert.equal(isDefinitiveAuthFailure(error), false);
  }
});
test('explicit server revocation of the refresh token remains authoritative', () => {
  assert.equal(isDefinitiveAuthFailure({ status: 400, code: 'refresh_token_not_found' }), true);
  assert.equal(isDefinitiveAuthFailure({ status: 400, code: 'refresh_token_already_used' }), true);
  assert.equal(isDefinitiveAuthFailure({ status: 403, code: 'user_banned' }), true);
  assert.equal(isDefinitiveAuthFailure({ status: 400, message: 'Invalid Refresh Token: Refresh Token Not Found' }), true);
});
test('an error message or code without a server rejection status is inconclusive', () => {
  assert.equal(isDefinitiveAuthFailure({ message: 'Invalid Refresh Token: Refresh Token Not Found' }), false);
  assert.equal(isDefinitiveAuthFailure({ status: 503, code: 'refresh_token_not_found' }), false);
});
