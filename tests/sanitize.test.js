'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { sanitizeMetadata } = require('../src/utils/sanitize');

test('credentials, tokens and ballot selections are stripped from audit metadata', () => {
  const out = sanitizeMetadata({ reason: 'x', password: 'p', token: 't', authorization: 'a', bearerValue: 'b', selections: [1], candidateId: 'c', nested: { secret: 's', ok: 1 } });
  assert.deepEqual(out, { reason: 'x', nested: { ok: 1 } });
});
test('arrays and primitives pass through', () => {
  assert.deepEqual(sanitizeMetadata({ n: 3, list: [{ passwordHash: 'h', a: 1 }] }), { n: 3, list: [{ a: 1 }] });
});
