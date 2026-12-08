'use strict';
const config = require('../config');
const logger = require('../utils/logger');
const { probeHealth } = require('./peerClient');

const peers = new Map(); // nodeId -> snapshot
const events = [];       // recent recoveries / failures (in-memory, per process)
let timer = null;

const note = (e) => { events.unshift({ at: new Date().toISOString(), ...e }); events.length = Math.min(events.length, 50); };

async function check(peer) {
  const prev = peers.get(peer.nodeId) || { status: 'unknown', consecutiveFailures: 0, lastSuccessAt: null };
  const now = new Date().toISOString();
  try {
    const r = await probeHealth(peer);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    if (prev.status === 'down') { note({ type: 'recovered', node: peer.nodeId }); logger.info({ peer: peer.nodeId }, 'peer recovered'); }
    peers.set(peer.nodeId, { nodeId: peer.nodeId, address: peer.url, status: 'up', lastCheckedAt: now, lastSuccessAt: now, consecutiveFailures: 0, lastError: null, remote: r.json });
  } catch (err) {
    if (prev.status !== 'down') { note({ type: 'unreachable', node: peer.nodeId, error: err.name === 'AbortError' ? 'timeout' : err.message }); logger.warn({ peer: peer.nodeId }, 'peer unreachable'); }
    peers.set(peer.nodeId, { nodeId: peer.nodeId, address: peer.url, status: 'down', lastCheckedAt: now, lastSuccessAt: prev.lastSuccessAt, consecutiveFailures: prev.consecutiveFailures + 1, lastError: err.name === 'AbortError' ? 'timeout' : 'unreachable', remote: null });
  }
}

const sweep = () => Promise.allSettled(config.peers.map(check));
function start() { sweep(); timer = setInterval(sweep, config.health.intervalMs); }
function stop() { if (timer) clearInterval(timer); }
const snapshot = () => ({ peers: config.peers.map((p) => peers.get(p.nodeId) || { nodeId: p.nodeId, address: p.url, status: 'unknown' }), events: [...events] });

module.exports = { start, stop, snapshot, sweep };
