'use strict';
const config = require('./config');
const logger = require('./utils/logger');
const db = require('./db');
const consensus = require('./consensus');
const { createApp } = require('./app');
const monitor = require('./distributed/peerMonitor');
const electionService = require('./services/electionService');
const pidfile = require('./utils/pidfile');

async function start() {
  await db.connect();
  const raft = consensus.create();
  raft.on('leader', (term) => logger.info({ term }, 'this node is now the LEADER'));
  raft.on('stepdown', (term) => logger.warn({ term }, 'this node is no longer the leader'));
  await raft.start({ tickMs: config.raft.tickMs });

  const app = createApp();
  const server = await new Promise((resolve) => { const s = app.listen(config.port, () => resolve(s)); });
  logger.info({ nodeId: config.nodeId, port: config.port, peers: config.peers.map((p) => p.nodeId), preferredLeader: config.preferredLeader }, 'node listening');

  pidfile.write(config.nodeId);
  monitor.start();
  // Only the ready leader opens/closes elections; the scheduler is a no-op on followers.
  const schedulerTimer = setInterval(() => electionService.runScheduler(logger).catch((e) => logger.error({ err: e.message }, 'scheduler failed')), config.scheduler.intervalMs);

  let closing = false;
  async function shutdown(signal) {
    if (closing) return; closing = true;
    logger.info({ signal }, 'shutting down');
    clearInterval(schedulerTimer);
    monitor.stop();
    await raft.stop();
    await new Promise((r) => server.close(r));
    await db.disconnect();
    pidfile.remove(config.nodeId);
    process.exit(0);
  }
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  return { server, shutdown };
}

module.exports = { start };
