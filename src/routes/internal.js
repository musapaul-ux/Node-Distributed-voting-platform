'use strict';
const express = require('express');
const { verifyPeer } = require('../middleware/peerAuth');
const raft = require('../controllers/raftController');

const r = express.Router();
r.use(verifyPeer); // every internal route requires a valid HMAC from a known node
r.post('/raft/request-vote', raft.requestVote);
r.post('/raft/pre-vote', raft.preVote);
r.post('/raft/append-entries', raft.appendEntries); // replaces the old one-shot /sync/events: replication is now the consensus log
r.post('/raft/timeout-now', raft.timeoutNow);
r.get('/sync/status', raft.status);
r.get('/sync/digest', raft.digest);
module.exports = r;
