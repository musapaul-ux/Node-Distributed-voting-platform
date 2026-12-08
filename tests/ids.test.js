'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
let userIdFor = null;
try { ({ userIdFor } = require('../src/utils/ids')); } catch (e) { if (e.code !== 'MODULE_NOT_FOUND') throw e; }

// Needs `mongoose` (run `npm install` first); reported as SKIPPED, never as a false pass, when it is missing.
test('seed ids are deterministic and case-insensitive (same user id on every node)', { skip: userIdFor ? false : 'mongoose not installed' }, () => {
  assert.equal(String(userIdFor('stu001')), String(userIdFor('STU001')));
  assert.notEqual(String(userIdFor('STU001')), String(userIdFor('STU002')));
});
