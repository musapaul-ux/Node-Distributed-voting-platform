'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createSupervisor, discoverNodes, parseEnv, SupervisorError } = require('../supervisor/logic');
const { verifyHs256, signHs256 } = require('../supervisor/jwt');

// ---- fake machine -------------------------------------------------------
function machine(nodes = [{ id: 'nodeA', port: 3101 }, { id: 'nodeB', port: 3102 }, { id: 'nodeC', port: 3103 }]) {
  const m = { foreign: new Set(), clock: 0, procs: new Map(), pidFiles: new Map(), spawned: [], killed: [], nextPid: 1000, stubborn: new Set(), startsIn: 0 };
  const byPort = new Map(nodes.map((n) => [n.port, n.id]));
  m.deps = {
    spawnNode: async (n) => { const pid = m.nextPid++; m.spawned.push(n.id); m.procs.set(pid, { id: n.id, bornAt: m.clock }); m.pidFiles.set(n.id, pid); return pid; },
    probe: async (n) => { if (m.foreign.has(n.port)) return { up: true, nodeId: 'someOtherService' }; for (const [pid, p] of m.procs) if (p.id === n.id && m.clock - p.bornAt >= m.startsIn) return { up: true, nodeId: byPort.get(n.port), role: 'follower' }; return { up: false }; },
    readPid: (n) => m.pidFiles.get(n.id) || null,
    isAlive: (pid) => m.procs.has(pid),
    kill: (pid, sig) => { m.killed.push([pid, sig]); if (sig === 'SIGKILL' || !m.stubborn.has(pid)) m.procs.delete(pid); },
    sleep: async (ms) => { m.clock += ms; },
    now: () => m.clock,
  };
  return m;
}
const make = (m, nodes = [{ id: 'nodeA', port: 3101 }, { id: 'nodeB', port: 3102 }, { id: 'nodeC', port: 3103 }]) => createSupervisor({ nodes, deps: m.deps });
const rejectsWith = async (p, code) => assert.rejects(p, (e) => e instanceof SupervisorError && e.code === code, `expected ${code}`);

test('start spawns the node once and reports it as starting', async () => {
  const m = machine(); m.startsIn = 5000; const s = make(m);
  const r = await s.start('nodeB');
  assert.equal(r.status, 'starting'); assert.deepEqual(m.spawned, ['nodeB']);
  const st = (await s.list()).find((x) => x.nodeId === 'nodeB');
  assert.equal(st.running, false); assert.equal(st.starting, true);
});

test('a second start click does not spawn a second process', async () => {
  const m = machine(); m.startsIn = 5000; const s = make(m);
  await s.start('nodeB');
  await rejectsWith(s.start('nodeB'), 'ALREADY_STARTING');
  assert.equal(m.spawned.length, 1);
});

test('two simultaneous start requests spawn exactly one process', async () => {
  const m = machine(); const s = make(m);
  const results = await Promise.allSettled([s.start('nodeC'), s.start('nodeC')]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal(m.spawned.length, 1);
});

test('start on a running node is refused', async () => {
  const m = machine(); const s = make(m); await s.start('nodeA'); m.clock += 1;
  await rejectsWith(s.start('nodeA'), 'ALREADY_RUNNING');
});

test('stop terminates the process recorded in the pid file and waits until the node is down', async () => {
  const m = machine(); const s = make(m); await s.start('nodeB');
  const r = await s.stop('nodeB');
  assert.equal(r.status, 'stopped'); assert.deepEqual(m.killed, [[1000, 'SIGTERM']]);
  assert.equal((await s.list()).find((x) => x.nodeId === 'nodeB').running, false);
});

test('a node that ignores SIGTERM is force-killed', async () => {
  const m = machine(); const s = make(m); await s.start('nodeA'); m.stubborn.add(1000);
  const r = await s.stop('nodeA');
  assert.equal(r.forced, true); assert.deepEqual(m.killed.map((k) => k[1]), ['SIGTERM', 'SIGKILL']);
});

test('stop on a node that is not running is refused and kills nothing', async () => {
  const m = machine(); const s = make(m);
  await rejectsWith(s.stop('nodeC'), 'NOT_RUNNING'); assert.equal(m.killed.length, 0);
});

test('SAFETY: a stale pid file never causes a kill (pid reused by another program)', async () => {
  const m = machine(); const s = make(m);
  m.pidFiles.set('nodeB', 4242); m.procs.set(4242, { id: 'someOtherProgram', bornAt: 0 }); // pid alive but NOT our node
  await rejectsWith(s.stop('nodeB'), 'NOT_RUNNING'); assert.equal(m.killed.length, 0);
});

test('a running node whose pid is unknown cannot be stopped (told to stop it manually)', async () => {
  const m = machine(); const s = make(m);
  m.procs.set(77, { id: 'nodeA', bornAt: 0 });          // answering /health, but no pid file
  await rejectsWith(s.stop('nodeA'), 'PID_UNKNOWN'); assert.equal(m.killed.length, 0);
});

test('only nodes found in config can be controlled', async () => {
  const m = machine(); const s = make(m);
  await rejectsWith(s.start('nodeZ'), 'UNKNOWN_SERVER'); await rejectsWith(s.stop('../../etc/passwd'), 'UNKNOWN_SERVER');
  assert.equal(m.spawned.length, 0);
});

test('node discovery reads config/nodeX.env files (ignores others, comments and bad ports)', () => {
  const files = { 'nodeA.env': 'NODE_ID=nodeA\nPORT=3101\n# PORT=1\n', 'nodeB.env': 'NODE_ID=nodeB\nPORT="3102"\n', 'nodeC.env': 'NODE_ID=nodeC\nPORT=abc\n', 'supervisor.env': 'PORT=3100', 'nodeA.env.example': 'PORT=9' };
  const nodes = discoverNodes({ files: Object.keys(files), readFile: (f) => files[f] });
  assert.deepEqual(nodes, [{ id: 'nodeA', port: 3101 }, { id: 'nodeB', port: 3102 }]);
  assert.deepEqual(discoverNodes({ files: Object.keys(files), readFile: (f) => files[f], only: ['nodeB'] }), [{ id: 'nodeB', port: 3102 }]);
  assert.deepEqual(parseEnv('A=1\n  B = "two" \n#C=3\nbad line'), { A: '1', B: 'two' });
});

// ---- JWT ------------------------------------------------------------------
const SECRET = 's'.repeat(40);
const NOW = 1_800_000_000;
test('JWT: a valid admin token verifies and exposes its claims', () => {
  const t = signHs256({ sub: 'u1', role: 'admin', exp: NOW + 60 }, SECRET);
  assert.equal(verifyHs256(t, SECRET, NOW).role, 'admin');
});
test('JWT: wrong secret, tampered payload, expiry, "none" algorithm and garbage are all rejected', () => {
  const t = signHs256({ sub: 'u1', role: 'student', exp: NOW + 60 }, SECRET);
  assert.throws(() => verifyHs256(t, 'x'.repeat(40), NOW), /bad_signature/);
  const [h, , s] = t.split('.'); const forged = `${h}.${Buffer.from(JSON.stringify({ sub: 'u1', role: 'admin', exp: NOW + 60 })).toString('base64url')}.${s}`;
  assert.throws(() => verifyHs256(forged, SECRET, NOW), /bad_signature/);
  assert.throws(() => verifyHs256(signHs256({ role: 'admin', exp: NOW - 1 }, SECRET), SECRET, NOW), /expired/);
  const none = `${Buffer.from('{"alg":"none"}').toString('base64url')}.${Buffer.from('{"role":"admin"}').toString('base64url')}.`;
  assert.throws(() => verifyHs256(none, SECRET, NOW), /bad_alg/);
  for (const junk of ['', 'a.b', 'a.b.c', null, undefined]) assert.throws(() => verifyHs256(junk, SECRET, NOW));
});

test('SAFETY: another program answering on a server\'s port is not mistaken for that server and is never killed', async () => {
  const m = machine(); const s = make(m);
  m.foreign.add(3101); m.pidFiles.set('nodeA', 555); m.procs.set(555, { id: 'someOtherService', bornAt: 0 });
  assert.equal((await s.list()).find((x) => x.nodeId === 'nodeA').running, false);
  await rejectsWith(s.stop('nodeA'), 'NOT_RUNNING'); assert.equal(m.killed.length, 0);
});
