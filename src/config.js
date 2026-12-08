'use strict';

function required(name) {
  const v = process.env[name];
  if (!v || !v.trim()) throw new Error(`Missing required environment variable ${name}. Did you create config/<node>.env from the example?`);
  return v.trim();
}
const num = (name, dflt) => { const v = Number(process.env[name] ?? dflt); if (!Number.isFinite(v) || v <= 0) throw new Error(`${name} must be a positive number`); return v; };

function parsePeers(raw) {
  if (!raw) return [];
  return raw.split(',').map((s) => s.trim()).filter(Boolean).map((pair) => {
    const idx = pair.indexOf('=');
    if (idx < 1) throw new Error(`PEERS entry "${pair}" must look like nodeB=http://host:port`);
    return { nodeId: pair.slice(0, idx).trim(), url: pair.slice(idx + 1).trim().replace(/\/+$/, '') };
  });
}

function load() {
  const nodeId = required('NODE_ID');
  const jwtSecret = required('JWT_SECRET');
  const sharedSecret = required('NODE_SHARED_SECRET');
  const isProd = process.env.NODE_ENV === 'production';
  for (const [name, val] of [['JWT_SECRET', jwtSecret], ['NODE_SHARED_SECRET', sharedSecret]]) {
    if (val.length < 32) throw new Error(`${name} must be at least 32 characters`);
    if (isProd && /replace-with/i.test(val)) throw new Error(`${name} still has the example value`);
  }
  if (jwtSecret === sharedSecret) throw new Error('JWT_SECRET and NODE_SHARED_SECRET must differ');

  const peers = parsePeers(process.env.PEERS);
  if (peers.some((p) => p.nodeId === nodeId)) throw new Error('PEERS must not contain this node');
  if ((peers.length + 1) % 2 === 0) throw new Error('Use an odd number of nodes in total (3 recommended) so a majority is well defined');

  const electionMin = num('RAFT_ELECTION_MIN_MS', 1500);
  const electionMax = num('RAFT_ELECTION_MAX_MS', 3000);
  const heartbeat = num('RAFT_HEARTBEAT_MS', 300);
  const singleNodeAfter = num('SINGLE_NODE_AFTER_MS', Math.max(6000, electionMax * 2));
  if (process.env.ALLOW_SINGLE_NODE_MODE === 'true' && singleNodeAfter < electionMax * 2) throw new Error('SINGLE_NODE_AFTER_MS must be at least twice RAFT_ELECTION_MAX_MS');
  if (electionMax <= electionMin || electionMin < heartbeat * 3) throw new Error('Raft timing: election timeout must be > 3x heartbeat and max > min');

  return Object.freeze({
    nodeId,
    port: num('PORT'),
    mongoUri: required('MONGODB_URI'),
    frontendOrigins: required('FRONTEND_ORIGIN').split(',').map((s) => s.trim()),
    peers,
    knownNodeIds: [nodeId, ...peers.map((p) => p.nodeId)],
    // Node that should lead whenever it is healthy and caught up (fail-back target).
    preferredLeader: process.env.PREFERRED_LEADER || 'nodeA',
    jwtSecret,
    jwtExpiresIn: process.env.JWT_EXPIRES_IN || '2h',
    sharedSecret,
    bcryptCost: isProd ? 12 : 10,
    logLevel: process.env.LOG_LEVEL || 'info',
    raft: {
      electionMin, electionMax, heartbeat, proposeTimeout: num('RAFT_PROPOSE_TIMEOUT_MS', 6000), rpcTimeoutMs: num('RAFT_RPC_TIMEOUT_MS', 1000), tickMs: 50,
      // OPT-IN: when no other node has been reachable for this long, this node leads alone (see docs for the risk).
      degradedAfterMs: process.env.ALLOW_SINGLE_NODE_MODE === 'true' ? singleNodeAfter : 0,
    },
    health: { intervalMs: num('HEALTH_INTERVAL_MS', 5000), timeoutMs: 2000, staleAfterMs: 20000 },
    scheduler: { intervalMs: num('SCHEDULER_INTERVAL_MS', 5000) },
  });
}

let cached;
const ensure = () => { if (!cached) cached = load(); return cached; };
module.exports = new Proxy({}, {
  get(_t, prop) { return ensure()[prop]; },
  has(_t, prop) { return prop in ensure(); },
  ownKeys() { return Reflect.ownKeys(ensure()); },
  getOwnPropertyDescriptor(_t, prop) { return Object.getOwnPropertyDescriptor(ensure(), prop); },
});
