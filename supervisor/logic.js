'use strict';
/**
 * Server-control logic (start / stop of backend node processes). No I/O of its own: everything that touches the
 * machine (spawning, killing, probing, pid files) is injected, so the rules can be unit-tested.
 *
 * Safety rules:
 *  - only nodes discovered from config/node*.env can be controlled (no arbitrary commands, ever)
 *  - a node is only killed if its /health answers with the SAME node id AND a live pid file exists (no stale-pid kills)
 *  - start is idempotent: two clicks never spawn two processes
 */
class SupervisorError extends Error {
  constructor(status, code, message) { super(message); this.name = 'SupervisorError'; this.status = status; this.code = code; }
}

function parseEnv(text) {
  const out = {};
  for (const line of String(text).split(/\r?\n/)) {
    if (/^\s*#/.test(line)) continue;
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (!m) continue;
    let v = m[2];
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    out[m[1]] = v;
  }
  return out;
}

/** Finds controllable nodes from config/nodeX.env files: [{ id, port }] */
function discoverNodes({ files, readFile, only = [] }) {
  const nodes = [];
  for (const f of files.filter((x) => /^node[A-Z]\.env$/.test(x))) {
    const env = parseEnv(readFile(f));
    const id = env.NODE_ID || f.replace('.env', '');
    const port = Number(env.PORT);
    if (!Number.isInteger(port) || port <= 0) continue;
    if (only.length && !only.includes(id)) continue;
    nodes.push({ id, port });
  }
  return nodes.sort((a, b) => a.id.localeCompare(b.id));
}

function createSupervisor({ nodes, deps, startGraceMs = 25000, stopWaitMs = 6000, pollMs = 250 }) {
  const { spawnNode, probe, readPid, isAlive, kill, sleep, now } = deps;
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const startingUntil = new Map();
  const busy = new Set(); // per-node lock: one start/stop at a time

  const getNode = (id) => { const n = byId.get(id); if (!n) throw new SupervisorError(404, 'UNKNOWN_SERVER', 'This server is not managed by the control service'); return n; };

  async function inspect(node) {
    const h = await probe(node);
    const running = Boolean(h && h.up && h.nodeId === node.id);
    const pid = readPid(node);
    const pidAlive = pid ? isAlive(pid) : false;
    if (running) startingUntil.delete(node.id);
    return { nodeId: node.id, port: node.port, running, role: running ? h.role || null : null, pid: pidAlive ? pid : null, starting: !running && (startingUntil.get(node.id) || 0) > now() };
  }

  const list = () => Promise.all(nodes.map(inspect));

  async function withLock(id, fn) {
    if (busy.has(id)) throw new SupervisorError(409, 'BUSY', 'Another start/stop for this server is already in progress');
    busy.add(id);
    try { return await fn(); } finally { busy.delete(id); }
  }

  const start = (id) => withLock(id, async () => {
    const node = getNode(id);
    const st = await inspect(node);
    if (st.running) throw new SupervisorError(409, 'ALREADY_RUNNING', 'This server is already running');
    if (st.starting) throw new SupervisorError(409, 'ALREADY_STARTING', 'This server is already starting');
    if (st.pid) throw new SupervisorError(409, 'PROCESS_EXISTS', 'A process for this server exists but is not answering yet. Wait a moment or check its log.');
    const pid = await spawnNode(node);
    startingUntil.set(id, now() + startGraceMs);
    return { nodeId: id, status: 'starting', pid };
  });

  const stop = (id) => withLock(id, async () => {
    const node = getNode(id);
    const st = await inspect(node);
    if (!st.running) throw new SupervisorError(409, 'NOT_RUNNING', 'This server is not running');
    const pid = readPid(node);
    if (!pid || !isAlive(pid)) throw new SupervisorError(409, 'PID_UNKNOWN', 'This server is running but was not started in a way the control service can stop. Stop its window or process manually.');
    kill(pid, 'SIGTERM'); // graceful where supported (Linux/macOS); on Windows this ends the process, which Raft treats as a crash
    for (let waited = 0; waited < stopWaitMs; waited += pollMs) { await sleep(pollMs); if (!(await inspect(node)).running) return { nodeId: id, status: 'stopped' }; }
    kill(pid, 'SIGKILL');
    for (let waited = 0; waited < 3000; waited += pollMs) { await sleep(pollMs); if (!(await inspect(node)).running) return { nodeId: id, status: 'stopped', forced: true }; }
    throw new SupervisorError(500, 'STILL_RUNNING', 'The server did not stop. Close its process manually.');
  });

  return { list, start, stop, inspect };
}

module.exports = { createSupervisor, discoverNodes, parseEnv, SupervisorError };
