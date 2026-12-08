'use strict';
const crypto = require('crypto');
const config = require('../config');
const { Election, Position, Candidate, Eligibility, Participation, Ballot } = require('../models');
const { signedRequest } = require('./peerClient');

const ENTITIES = [['positions', Position], ['candidates', Candidate], ['eligibility', Eligibility], ['participation', Participation], ['ballots', Ballot]];
const hash = (ids) => crypto.createHash('sha256').update(ids.join('|')).digest('hex');

/** Digest of one election on THIS node: counts + hash of (id[:version]) per entity. */
async function digest(electionId) {
  const el = await Election.findById(electionId).select('version status').lean();
  const out = { electionId, election: el ? { version: el.version, status: el.status } : null, entities: {} };
  for (const [key, Model] of ENTITIES) {
    const rows = await Model.find({ election: electionId }).select('_id version').sort({ _id: 1 }).lean();
    out.entities[key] = { count: rows.length, hash: hash(rows.map((r) => `${r._id}:${r.version ?? 0}`)) };
  }
  return out;
}

/** Compare this node's digest with every peer. Followers may lag briefly behind the leader; re-run if the cluster is busy. */
async function report(electionId) {
  const local = await digest(electionId);
  const results = [];
  for (const peer of config.peers) {
    try {
      const r = await signedRequest(peer, 'GET', `/internal/sync/digest?electionId=${electionId}`, null, 5000);
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const remote = r.json.data;
      const diffs = [];
      if (JSON.stringify(local.election) !== JSON.stringify(remote.election)) diffs.push({ entity: 'election', local: local.election, replica: remote.election });
      for (const key of Object.keys(local.entities)) {
        const l = local.entities[key], p = remote.entities[key];
        if (l.count !== p.count || l.hash !== p.hash) diffs.push({ entity: key, localCount: l.count, replicaCount: p.count, kind: p.count < l.count ? 'missing_on_replica' : p.count > l.count ? 'extra_on_replica' : 'content_mismatch' });
      }
      results.push({ node: peer.nodeId, reachable: true, consistent: diffs.length === 0, differences: diffs });
    } catch (err) {
      results.push({ node: peer.nodeId, reachable: false, consistent: null, error: err.name === 'AbortError' ? 'timeout' : 'unreachable' });
    }
  }
  return { electionId, checkedAt: new Date().toISOString(), comparedFrom: config.nodeId, results };
}

module.exports = { digest, report };
