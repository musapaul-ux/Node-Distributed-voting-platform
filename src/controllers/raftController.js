'use strict';
const { z } = require('zod');
const { asyncHandler, AppError } = require('../utils/errors');
const consensus = require('../consensus');
const status = require('../distributed/status');
const reconcile = require('../distributed/reconcile');

const int = z.number().int().min(0);
const schemas = {
  vote: z.object({ term: int, candidateId: z.string().max(40), lastLogIndex: int, lastLogTerm: int, transfer: z.boolean().optional() }),
  append: z.object({
    term: int, leaderId: z.string().max(40), prevLogIndex: int, prevLogTerm: int, leaderCommit: int,
    entries: z.array(z.object({ term: int, command: z.record(z.any()) })).max(200),
  }),
  timeout: z.object({ term: int, leaderId: z.string().max(40) }),
};

// The Raft node id in the body must equal the authenticated peer: a trusted node cannot impersonate another.
function rpc(schema, idField, method) {
  return asyncHandler(async (req, res) => {
    const body = schema.parse(req.body);
    if (body[idField] !== req.peerNodeId) throw new AppError(403, 'PEER_MISMATCH', 'Node identity does not match the signed request');
    const raft = consensus.node();
    if (!raft) throw new AppError(503, 'STARTING', 'Node is starting');
    res.json({ success: true, data: await raft[method](body) });
  });
}

exports.requestVote = rpc(schemas.vote, 'candidateId', 'handleRequestVote');
exports.preVote = rpc(schemas.vote, 'candidateId', 'handlePreVote');
exports.appendEntries = rpc(schemas.append, 'leaderId', 'handleAppendEntries');
exports.timeoutNow = rpc(schemas.timeout, 'leaderId', 'handleTimeoutNow');
exports.status = asyncHandler(async (_req, res) => res.json({ success: true, data: await status.localStatus() }));
exports.digest = asyncHandler(async (req, res) => {
  const id = String(req.query.electionId || '');
  if (!/^[a-f\d]{24}$/i.test(id)) throw new AppError(400, 'BAD_ID', 'electionId required');
  res.json({ success: true, data: await reconcile.digest(id) });
});
