'use strict';
const config = require('../config');
const { sign } = require('../utils/signature');

/** Signed request to a peer node. Throws on network failure / timeout (err.name === 'AbortError'). */
async function signedRequest(peer, method, path, bodyObj, timeoutMs = config.raft.rpcTimeoutMs) {
  const body = bodyObj ? JSON.stringify(bodyObj) : '';
  const timestamp = String(Date.now());
  const signature = sign(config.sharedSecret, { nodeId: config.nodeId, timestamp, method, path, body });
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(peer.url + path, {
      method,
      headers: { 'content-type': 'application/json', 'x-node-id': config.nodeId, 'x-timestamp': timestamp, 'x-signature': signature },
      body: body || undefined,
      signal: ctrl.signal,
    });
    let json = null;
    try { json = await res.json(); } catch { /* non-JSON body */ }
    return { status: res.status, ok: res.ok, json };
  } finally {
    clearTimeout(timer);
  }
}

/** Unauthenticated liveness probe (the /health payload is non-sensitive). */
async function probeHealth(peer, timeoutMs = config.health.timeoutMs) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`${peer.url}/health`, { signal: ctrl.signal });
    return { ok: res.ok, status: res.status, json: await res.json().catch(() => null) };
  } finally { clearTimeout(timer); }
}

module.exports = { signedRequest, probeHealth };
