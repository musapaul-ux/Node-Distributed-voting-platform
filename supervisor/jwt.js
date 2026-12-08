'use strict';
const crypto = require('crypto');

/**
 * Dependency-free HS256 JWT verification (same tokens the backend issues with jsonwebtoken).
 * Checks: 3 parts, alg HS256, signature (constant time), exp / nbf. Returns the claims or throws Error(reason).
 */
const b64url = (buf) => Buffer.from(buf).toString('base64url');

function verifyHs256(token, secret, nowSec = Math.floor(Date.now() / 1000)) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) throw new Error('malformed');
  const [h, p, s] = parts;
  let header, claims;
  try { header = JSON.parse(Buffer.from(h, 'base64url').toString('utf8')); claims = JSON.parse(Buffer.from(p, 'base64url').toString('utf8')); }
  catch { throw new Error('malformed'); }
  if (header.alg !== 'HS256') throw new Error('bad_alg'); // never trust "none" or other algorithms
  const expected = crypto.createHmac('sha256', secret).update(`${h}.${p}`).digest();
  const given = Buffer.from(s, 'base64url');
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) throw new Error('bad_signature');
  if (typeof claims.exp === 'number' && nowSec >= claims.exp) throw new Error('expired');
  if (typeof claims.nbf === 'number' && nowSec < claims.nbf) throw new Error('not_yet_valid');
  return claims;
}

/** Helper (also used by tests): sign a token the same way (HS256). */
function signHs256(claims, secret) {
  const h = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const p = b64url(JSON.stringify(claims));
  return `${h}.${p}.${b64url(crypto.createHmac('sha256', secret).update(`${h}.${p}`).digest())}`;
}

module.exports = { verifyHs256, signHs256 };
