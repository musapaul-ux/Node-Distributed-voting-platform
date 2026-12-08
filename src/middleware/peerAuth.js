'use strict';
const config = require('../config');
const logger = require('../utils/logger');
const { AppError } = require('../utils/errors');
const { verify } = require('../utils/signature');

/** Authenticates node-to-node requests via HMAC (shared secret never travels on the wire). */
function verifyPeer(req, _res, next) {
  const nodeId = req.headers['x-node-id'];
  const r = verify(config.sharedSecret, {
    nodeId,
    timestamp: req.headers['x-timestamp'],
    method: req.method,
    path: req.originalUrl,
    body: req.rawBody || '',
    signature: req.headers['x-signature'],
  });
  if (!r.ok) {
    logger.warn({ reason: r.reason, ip: req.ip, path: req.path }, 'peer authentication failed');
    return next(new AppError(401, 'PEER_AUTH_FAILED', 'Peer authentication failed'));
  }
  if (!config.knownNodeIds.includes(nodeId) || nodeId === config.nodeId) {
    logger.warn({ nodeId }, 'unknown peer node id');
    return next(new AppError(403, 'PEER_UNKNOWN', 'Unknown peer'));
  }
  req.peerNodeId = nodeId;
  next();
}

module.exports = { verifyPeer };
