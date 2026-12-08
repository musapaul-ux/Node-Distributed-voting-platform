'use strict';
const mongoose = require('mongoose');
const config = require('./config');
const logger = require('./utils/logger');
const models = require('./models');

const state = { topology: 'unknown' };

async function connect() {
  await mongoose.connect(config.mongoUri, { serverSelectionTimeoutMS: 8000, maxPoolSize: 20 });
  const hello = await mongoose.connection.db.admin().command({ hello: 1 });
  // Consensus replaces database transactions: a standalone mongod per node is fine.
  state.topology = hello.setName ? `replicaSet:${hello.setName}` : hello.msg === 'isdbgrid' ? 'sharded' : 'standalone';
  for (const m of Object.values(models)) {
    try { await m.createCollection(); } catch (e) { if (e.codeName !== 'NamespaceExists') throw e; }
    await m.init();
  }
  logger.info({ topology: state.topology }, 'database ready');
}

const disconnect = () => mongoose.disconnect();
const isConnected = () => mongoose.connection.readyState === 1;

module.exports = { connect, disconnect, isConnected, state };
