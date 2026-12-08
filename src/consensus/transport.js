'use strict';
const config = require('../config');
const { signedRequest } = require('../distributed/peerClient');

/** HMAC-signed Raft RPCs to peer nodes. Any failure/timeout throws; Raft treats that as "peer unreachable". */
const call = (path) => async (peerId, body) => {
  const peer = config.peers.find((p) => p.nodeId === peerId);
  if (!peer) throw new Error('unknown peer');
  const r = await signedRequest(peer, 'POST', path, body, config.raft.rpcTimeoutMs);
  if (!r.ok || !r.json || !r.json.data) throw new Error(`rpc failed (${r.status})`);
  return r.json.data;
};

module.exports = {
  requestVote: call('/internal/raft/request-vote'),
  preVote: call('/internal/raft/pre-vote'),
  appendEntries: call('/internal/raft/append-entries'),
  timeoutNow: call('/internal/raft/timeout-now'),
};
