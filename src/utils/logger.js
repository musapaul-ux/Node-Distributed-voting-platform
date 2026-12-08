'use strict';
const pino = require('pino');

// Sensitive fields are redacted wherever they appear in structured log objects.
const logger = pino({
  level: process.env.LOG_LEVEL || 'info',
  base: { node: process.env.NODE_ID || 'unknown' },
  redact: {
    paths: [
      'password', '*.password', 'token', '*.token', 'selections', '*.selections',
      'req.headers.authorization', 'headers.authorization', 'secret', '*.secret',
      'signature', '*.signature', 'passwordHash', '*.passwordHash',
    ],
    censor: '[REDACTED]',
  },
});

module.exports = logger;
