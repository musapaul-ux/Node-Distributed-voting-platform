'use strict';
const crypto = require('crypto');

/**
 * HMAC-SHA256 request signing between trusted nodes.
 * Signed string binds: node id, timestamp, method, full path+query, raw body.
 */
function sign(secret, { nodeId, timestamp, method, path, body }) {
  return crypto
    .createHmac('sha256', secret)
    .update(`${nodeId}.${timestamp}.${String(method).toUpperCase()}.${path}.${body || ''}`)
    .digest('hex');
}

function verify(secret, { nodeId, timestamp, method, path, body, signature }, now = Date.now(), maxSkewMs = 5 * 60 * 1000) {
  if (!nodeId || !timestamp || !signature) return { ok: false, reason: 'missing_headers' };
  const t = Number(timestamp);
  if (!Number.isFinite(t) || Math.abs(now - t) > maxSkewMs) return { ok: false, reason: 'stale_timestamp' };
  const expected = Buffer.from(sign(secret, { nodeId, timestamp, method, path, body }), 'hex');
  const given = Buffer.from(String(signature), 'hex');
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) {
    return { ok: false, reason: 'bad_signature' };
  }
  return { ok: true };
}

module.exports = { sign, verify };
