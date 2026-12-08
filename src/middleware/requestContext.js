'use strict';
const crypto = require('crypto');
const logger = require('../utils/logger');

function requestContext(req, res, next) {
  const incoming = req.headers['x-correlation-id'];
  req.correlationId = typeof incoming === 'string' && /^[\w-]{8,64}$/.test(incoming) ? incoming : crypto.randomUUID();
  res.setHeader('X-Correlation-Id', req.correlationId);
  const start = Date.now();
  res.on('finish', () => {
    logger.info({ method: req.method, path: req.path, status: res.statusCode, ms: Date.now() - start, correlationId: req.correlationId }, 'request');
  });
  next();
}

module.exports = { requestContext };
