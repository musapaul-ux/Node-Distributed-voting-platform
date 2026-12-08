'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { upsertDoc, isInfrastructureError } = require('../src/consensus/upsert');

// Minimal stand-in for a mongoose model: casts nothing, records what would be written.
function fakeModel({ timestamps = true, failWith = null } = {}) {
  const calls = [];
  class M {
    constructor(raw) { this.raw = raw; }
    toObject() { return { ...this.raw, _id: `ID:${this.raw._id}` }; }
  }
  M.schema = { options: { timestamps } };
  M.collection = { updateOne: async (filter, update, opts) => { calls.push({ filter, update, opts }); if (failWith) throw failWith; return {}; } };
  M.calls = calls; return M;
}
const NOW = new Date('2026-01-01T00:00:00Z');

test('writes the typed value with a version guard, upsert, and manual timestamps', async () => {
  const M = fakeModel();
  const r = await upsertDoc(M, { _id: 'a1', title: 'T', version: 3, createdAt: 'x', updatedAt: 'y' }, NOW);
  assert.equal(r.outcome, 'applied');
  const c = M.calls[0];
  assert.deepEqual(c.filter, { _id: 'ID:a1', version: { $lt: 3 } });
  assert.equal(c.opts.upsert, true);
  assert.deepEqual(Object.keys(c.update.$set).sort(), ['title', 'updatedAt', 'version']);   // _id/createdAt not in $set
  assert.deepEqual(c.update.$setOnInsert, { createdAt: NOW });
});

test('models without timestamps get none; unversioned entities use version 0 (never overwrite)', async () => {
  const M = fakeModel({ timestamps: false });
  await upsertDoc(M, { _id: 'b1', action: 'x' }, NOW);
  assert.deepEqual(M.calls[0].filter.version, { $lt: 0 });
  assert.equal(M.calls[0].update.$setOnInsert, undefined);
  assert.equal(M.calls[0].update.$set.updatedAt, undefined);
});

test('duplicate _id means "already applied" (stale); another unique key is a conflict', async () => {
  const dupId = Object.assign(new Error('E11000'), { code: 11000, keyPattern: { _id: 1 } });
  const dupOther = Object.assign(new Error('E11000'), { code: 11000, keyPattern: { election: 1, voter: 1 } });
  assert.equal((await upsertDoc(fakeModel({ failWith: dupId }), { _id: 'c1' })).outcome, 'stale');
  assert.equal((await upsertDoc(fakeModel({ failWith: dupOther }), { _id: 'c1' })).outcome, 'conflict');
});

test('a deterministic data error is recorded and SKIPPED (cannot freeze the cluster)', async () => {
  const r = await upsertDoc(fakeModel({ failWith: Object.assign(new Error('bad value for field'), { name: 'MongoServerError', code: 2 }) }), { _id: 'd1' });
  assert.equal(r.outcome, 'error'); assert.match(r.error, /bad value/);
});

test('infrastructure errors are RETHROWN so the entry is retried later', async () => {
  for (const [name, msg] of [['MongoNetworkError', 'connection reset'], ['MongoServerSelectionError', 'x'], ['Error', 'Operation buffering timed out after 10000ms'], ['MongoServerError', 'not primary']]) {
    await assert.rejects(upsertDoc(fakeModel({ failWith: Object.assign(new Error(msg), { name }) }), { _id: 'e1' }));
  }
  assert.equal(isInfrastructureError(Object.assign(new Error('validation failed'), { name: 'ValidationError' })), false);
});

test('a document that cannot even be built is a deterministic error, not a crash', async () => {
  const M = fakeModel(); M.prototype.toObject = () => { throw new Error('cast failed'); };
  assert.equal((await upsertDoc(M, { _id: 'f1' })).outcome, 'error');
});
