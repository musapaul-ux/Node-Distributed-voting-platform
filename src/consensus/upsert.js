'use strict';
/**
 * Applies ONE replicated upsert. No mongoose import here (the model is passed in) so it is unit-testable.
 *
 * Design:
 *  - The typed value comes from `new Model(raw)` (the same casting the leader used when it built the document),
 *    and is written with the NATIVE driver, so no update-casting/defaulting layer can interfere.
 *  - Guarded by `version`: only matches when the stored copy is older (or absent) -> replays never move state backwards.
 *  - Outcomes: 'applied' | 'stale' (same/newer copy already there) | 'conflict' (other unique key) | 'error' (deterministic data error).
 *  - Infrastructure errors (network, timeouts, primary changes) are RETHROWN so Raft retries the entry later.
 *    Deterministic errors are recorded and skipped, identically on every node, so one bad entry can never freeze the cluster.
 */
const INFRA = /Network|Timeout|ServerSelection|NotConnected|PoolClear|TopologyClosed|buffering timed out|ECONNRESET|ECONNREFUSED|socket|not primary|NotWritablePrimary|interrupted/i;
const META = new Set(['_id', 'createdAt', 'updatedAt', '__v']);

const isInfrastructureError = (err) => INFRA.test(`${err && err.name} ${err && err.message}`);
const isIdKey = (err) => err.keyPattern && Object.keys(err.keyPattern).length === 1 && err.keyPattern._id === 1;

async function upsertDoc(Model, raw, now = new Date()) {
  let plain;
  try {
    plain = new Model(raw).toObject({ minimize: false, virtuals: false, versionKey: false, depopulate: true });
  } catch (e) {
    return { outcome: 'error', error: `cannot build document: ${e.message}` };
  }
  const set = {};
  for (const k of Object.keys(raw)) if (!META.has(k) && plain[k] !== undefined) set[k] = plain[k];
  const incoming = Number.isFinite(raw.version) ? raw.version : 0;
  const update = { $set: set };
  if (Model.schema.options.timestamps) { set.updatedAt = now; update.$setOnInsert = { createdAt: now }; }
  try {
    await Model.collection.updateOne({ _id: plain._id, version: { $lt: incoming } }, update, { upsert: true });
    return { outcome: 'applied' };
  } catch (err) {
    if (err && err.code === 11000) return { outcome: isIdKey(err) ? 'stale' : 'conflict' };
    if (isInfrastructureError(err)) throw err;
    return { outcome: 'error', error: String(err && err.message).slice(0, 300) };
  }
}

module.exports = { upsertDoc, isInfrastructureError };
