'use strict';
const config = require('../config');
const db = require('../db');
const consensus = require('../consensus');
const { RaftLog } = require('../models');
const monitor = require('./peerMonitor');
const { signedRequest } = require('./peerClient');

const startedAt = Date.now();

/** Local node status (also served to peers via /internal/sync/status). */
async function localStatus() {
  const raft = consensus.status();
  return {
    nodeId: config.nodeId, time: new Date().toISOString(), startedAt: new Date(startedAt).toISOString(), uptimeSec: Math.round((Date.now() - startedAt) / 1000),
    database: db.isConnected() ? 'connected' : 'disconnected', topology: db.state.topology,
    role: raft.role, term: raft.term, leaderId: raft.leaderId, ready: raft.ready, acceptingBallots: raft.role === 'leader' && raft.ready,
    singleNodeMode: Boolean(raft.degraded), applyError: raft.applyError || null,
    commitIndex: raft.commitIndex, lastApplied: raft.lastApplied, lastIndex: raft.lastIndex, preferredLeader: config.preferredLeader,
    logEntries: db.isConnected() ? await RaftLog.estimatedDocumentCount() : null,
  };
}

/** Cluster overview from this node's point of view. Peer data is real: fetched live over signed requests. */
async function clusterOverview() {
  const self = await localStatus();
  const snap = monitor.snapshot();
  const peers = await Promise.all(config.peers.map(async (p) => {
    const mon = snap.peers.find((x) => x.nodeId === p.nodeId) || {};
    let details = null;
    try { const r = await signedRequest(p, 'GET', '/internal/sync/status', null, 2000); if (r.ok) details = r.json.data; } catch { /* peer down */ }
    const stale = !mon.lastCheckedAt || Date.now() - Date.parse(mon.lastCheckedAt) > config.health.staleAfterMs;
    return { nodeId: p.nodeId, address: p.url, role: details ? details.role : 'unknown', status: details ? 'up' : (mon.status === 'up' ? 'unknown' : mon.status || 'unknown'),
      lastCheckedAt: mon.lastCheckedAt || null, lastSuccessAt: mon.lastSuccessAt || null, consecutiveFailures: mon.consecutiveFailures || 0, stale, details };
  }));
  const nodes = [{ nodeId: self.nodeId, address: `http://localhost:${config.port}`, role: self.role, status: 'up', lastCheckedAt: self.time, lastSuccessAt: self.time, consecutiveFailures: 0, stale: false, details: self }, ...peers];
  const leaders = nodes.filter((n) => n.details && n.details.role === 'leader');
  return { generatedAt: new Date().toISOString(), reportedBy: config.nodeId, leaderId: leaders.length === 1 ? leaders[0].nodeId : null, term: Math.max(...nodes.map((n) => n.details?.term || 0)), nodes, events: snap.events };
}

/** Replication view. Only the leader knows per-follower progress. */
async function syncOverview() {
  const self = await localStatus();
  const raft = consensus.status();
  return {
    generatedAt: new Date().toISOString(), reportedBy: config.nodeId, role: self.role, term: self.term, leaderId: self.leaderId,
    singleNodeMode: self.singleNodeMode, commitIndex: self.commitIndex, lastApplied: self.lastApplied, lastIndex: self.lastIndex, majority: raft.majority || Math.floor((config.peers.length + 1) / 2) + 1,
    replication: raft.replication || null, preferredLeader: config.preferredLeader,
    note: raft.role === 'leader' ? null : 'Per-follower replication progress is tracked by the leader.',
  };
}

module.exports = { localStatus, clusterOverview, syncOverview };
