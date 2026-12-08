'use strict';

// Keys that must never reach audit metadata or logs.
const FORBIDDEN_KEY = /pass(word)?|token|secret|selection|candidate|authorization|bearer|hash|signature/i;

function sanitizeMetadata(value, depth = 0) {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.slice(0, 50).map((v) => sanitizeMetadata(v, depth + 1));
  const out = {};
  for (const [k, v] of Object.entries(value)) {
    if (FORBIDDEN_KEY.test(k)) continue;
    out[k] = depth >= 3 && typeof v === 'object' && v !== null ? '[truncated]' : sanitizeMetadata(v, depth + 1);
  }
  return out;
}

module.exports = { sanitizeMetadata, FORBIDDEN_KEY };
