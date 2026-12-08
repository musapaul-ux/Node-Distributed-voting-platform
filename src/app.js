'use strict';
const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const config = require('./config');
const db = require('./db');
const consensus = require('./consensus');
const { requestContext } = require('./middleware/requestContext');
const { notFound, errorHandler } = require('./middleware/errorHandler');
const { AppError } = require('./utils/errors');

function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use(helmet());
  app.use(cors({
    origin: (origin, cb) => (!origin || config.frontendOrigins.includes(origin) ? cb(null, true) : cb(new AppError(403, 'CORS_DENIED', 'Origin not allowed'))),
    exposedHeaders: ['X-Correlation-Id'],
  }));
  // rawBody is retained so peer HMAC signatures can be verified byte-for-byte. Log batches may be larger than API bodies.
  const keepRaw = (req, _res, buf) => { req.rawBody = buf.toString('utf8'); };
  app.use('/internal', express.json({ limit: '8mb', verify: keepRaw }));
  app.use('/api', express.json({ limit: '1mb', verify: keepRaw }));
  app.use(requestContext);

  app.get('/health', (_req, res) => {
    const connected = db.isConnected();
    const r = consensus.status();
    const accepting = r.role === 'leader' && r.ready;
    res.status(connected ? 200 : 503).json({
      status: !connected ? 'down' : r.leaderId ? 'ok' : 'degraded', // degraded = no leader known (election or no quorum)
      nodeId: config.nodeId, role: r.role, term: r.term, leaderId: r.leaderId, acceptingBallots: accepting, singleNodeMode: Boolean(r.degraded),
      commitIndex: r.commitIndex, lastApplied: r.lastApplied, lastIndex: r.lastIndex, applyError: r.applyError || null,
      replication: r.replication || undefined, database: connected ? 'connected' : 'disconnected', time: new Date().toISOString(),
    });
  });

  app.use('/internal', require('./routes/internal'));
  app.use('/api', require('./routes'));
  app.use(notFound);
  app.use(errorHandler);
  return app;
}

module.exports = { createApp };
