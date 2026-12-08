'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { sign, verify } = require('../src/utils/signature');

const S = 'x'.repeat(40);
const base = { nodeId: 'nodeA', timestamp: String(Date.now()), method: 'POST', path: '/internal/sync/events', body: '{"a":1}' };

test('valid signature verifies', () => {
  assert.equal(verify(S, { ...base, signature: sign(S, base) }).ok, true);
});
test('wrong secret is rejected (unauthenticated peer)', () => {
  assert.equal(verify('y'.repeat(40), { ...base, signature: sign(S, base) }).reason, 'bad_signature');
});
test('tampered body is rejected', () => {
  assert.equal(verify(S, { ...base, body: '{"a":2}', signature: sign(S, base) }).ok, false);
});
test('tampered path / method / node id are rejected', () => {
  const sig = sign(S, base);
  assert.equal(verify(S, { ...base, path: '/other', signature: sig }).ok, false);
  assert.equal(verify(S, { ...base, method: 'GET', signature: sig }).ok, false);
  assert.equal(verify(S, { ...base, nodeId: 'nodeB', signature: sig }).ok, false);
});
test('missing headers and stale timestamps are rejected', () => {
  assert.equal(verify(S, { ...base, signature: undefined }).reason, 'missing_headers');
  const old = { ...base, timestamp: String(Date.now() - 10 * 60 * 1000) };
  assert.equal(verify(S, { ...old, signature: sign(S, old) }).reason, 'stale_timestamp');
});
test('garbage signature does not throw', () => {
  assert.equal(verify(S, { ...base, signature: 'zz' }).ok, false);
});
