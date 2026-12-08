'use strict';
const config = require('../config');
const logger = require('../utils/logger');
const { AppError } = require('../utils/errors');
const { RaftNode, NotLeaderError, CommitUncertainError } = require('./raft');
const storage = require('./mongoStorage');
const transport = require('./transport');
const { apply } = require('./stateMachine');
const { op, auditOp } = require('./commands');

let raft = null;

function create() {
  raft = new RaftNode({
    id: config.nodeId, peers: config.peers.map((p) => p.nodeId), storage, transport, apply, logger,
    config: { electionMin: config.raft.electionMin, electionMax: config.raft.electionMax, heartbeat: config.raft.heartbeat, proposeTimeout: config.raft.proposeTimeout, preferredLeader: config.preferredLeader, degradedAfterMs: config.raft.degradedAfterMs },
  });
  return raft;
}
const node = () => raft;
const status = () => (raft ? raft.status() : { nodeId: config.nodeId, role: 'follower', term: 0, leaderId: null, ready: false, commitIndex: 0, lastApplied: 0, lastIndex: 0 });
const isLeaderReady = () => Boolean(raft && raft.isLeader() && raft.isReady());

function notLeaderError() {
  const s = status();
  if (raft && raft.isLeader()) return new AppError(503, 'LEADER_NOT_READY', 'The leader is still starting up. Please retry in a moment.', { leaderId: config.nodeId });
  if (s.leaderId) return new AppError(503, 'NOT_LEADER', `This node (${config.nodeId}) is not the leader. Send write requests to ${s.leaderId}.`, { leaderId: s.leaderId });
  return new AppError(503, 'NOT_LEADER', 'No leader is elected right now. Writes are paused until a majority of nodes agree on a leader. Nothing was recorded.', { leaderId: null });
}
const assertWritable = () => { if (!isLeaderReady()) throw notLeaderError(); };

function translate(e) {
  if (e instanceof NotLeaderError) return new AppError(503, 'NOT_LEADER', 'Leadership changed before the request was recorded. Nothing was recorded; please retry.', { leaderId: e.leaderId });
  if (e instanceof CommitUncertainError) return new AppError(503, 'COMMIT_UNCERTAIN', 'The cluster could not confirm whether this change was recorded. Check the current state before trying again.');
  return e;
}

/**
 * All state-changing business logic runs through write(): one at a time on the leader, so
 * "read current state -> validate -> propose -> wait for commit" is atomic with respect to other writers.
 * (Single-writer by design: simple and correct at campus scale.)
 */
let chain = Promise.resolve();
function write(fn) {
  const run = chain.then(async () => { assertWritable(); try { return await fn(); } catch (e) { throw translate(e); } });
  chain = run.catch(() => {});
  return run;
}

/** Propose idempotent upsert operations. Resolves with the state machine result only after quorum commit + local apply. */
async function commit(ops, { correlationId } = {}) {
  const result = await raft.propose({ type: 'ops', correlationId, ops });
  // The entry is committed cluster-wide, but if it could not be applied (data error) nothing changed anywhere: tell the caller.
  if (result && Array.isArray(result.errors) && result.errors.length) {
    throw new AppError(500, 'APPLY_FAILED', 'The change was confirmed by the cluster but could not be stored. Nothing was changed. Please contact an administrator.');
  }
  return result;
}

module.exports = { create, node, status, isLeaderReady, assertWritable, notLeaderError, write, commit, op, auditOp };
