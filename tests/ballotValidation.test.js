'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { validateSelections } = require('../src/utils/ballotValidation');

const positions = [{ _id: 'p1', title: 'President', maxSelections: 1, status: 'active' }, { _id: 'p2', title: 'Senators', maxSelections: 2, status: 'active' }, { _id: 'p3', title: 'Old', maxSelections: 1, status: 'withdrawn' }];
const candidates = [
  { _id: 'c1', position: 'p1', status: 'active' }, { _id: 'c2', position: 'p1', status: 'active' },
  { _id: 'c3', position: 'p2', status: 'active' }, { _id: 'c4', position: 'p2', status: 'active' }, { _id: 'c5', position: 'p2', status: 'active' },
  { _id: 'c6', position: 'p1', status: 'withdrawn' },
];

test('valid ballot is flattened to position/candidate pairs', () => {
  const r = validateSelections(positions, candidates, [{ positionId: 'p1', candidateIds: ['c1'] }, { positionId: 'p2', candidateIds: ['c3', 'c4'] }]);
  assert.equal(r.valid, true);
  assert.equal(r.selections.length, 3);
});
test('abstaining on a position is allowed', () => {
  const r = validateSelections(positions, candidates, [{ positionId: 'p1', candidateIds: ['c1'] }, { positionId: 'p2', candidateIds: [] }]);
  assert.equal(r.valid, true);
});
test('empty ballot is rejected', () => {
  assert.equal(validateSelections(positions, candidates, [{ positionId: 'p1', candidateIds: [] }]).valid, false);
});
test('too many selections for a position is rejected', () => {
  assert.equal(validateSelections(positions, candidates, [{ positionId: 'p1', candidateIds: ['c1', 'c2'] }]).valid, false);
});
test('candidate from another position is rejected', () => {
  assert.equal(validateSelections(positions, candidates, [{ positionId: 'p1', candidateIds: ['c3'] }]).valid, false);
});
test('withdrawn candidate / withdrawn position / unknown position are rejected', () => {
  assert.equal(validateSelections(positions, candidates, [{ positionId: 'p1', candidateIds: ['c6'] }]).valid, false);
  assert.equal(validateSelections(positions, candidates, [{ positionId: 'p3', candidateIds: [] }]).valid, false);
  assert.equal(validateSelections(positions, candidates, [{ positionId: 'zz', candidateIds: ['c1'] }]).valid, false);
});
test('duplicate position entries and duplicate candidates are rejected', () => {
  assert.equal(validateSelections(positions, candidates, [{ positionId: 'p1', candidateIds: ['c1'] }, { positionId: 'p1', candidateIds: ['c2'] }]).valid, false);
  assert.equal(validateSelections(positions, candidates, [{ positionId: 'p2', candidateIds: ['c3', 'c3'] }]).valid, false);
});
test('error messages never contain candidate ids', () => {
  const r = validateSelections(positions, candidates, [{ positionId: 'p1', candidateIds: ['c3'] }]);
  assert.ok(!r.errors.join(' ').includes('c3'));
});
