'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Cluster } = require('./raftHarness');

const sameState = (c) => { const [a, ...rest] = c.ids.map((id) => JSON.stringify(c.smOf(id))); return rest.every((x) => x === a); };

test('a single leader is elected and commands replicate to every node', async () => {
  const c = new Cluster(); await c.bootAll(); await c.run(6000);
  assert.equal(c.leaders().length, 1);
  const L = c.leader();
  for (const v of [1, 2, 3]) assert.equal((await c.propose(L, v)).ok, true);
  await c.run(500);
  assert.ok(sameState(c)); assert.deepEqual(c.values('nodeB'), [1, 2, 3]);
  assert.deepEqual(c.violations, []);
});

test('preferred node wins a cold start', async () => {
  const c = new Cluster(); await c.bootAll(); await c.run(8000);
  assert.equal(c.leader().id, 'nodeA');
});

test('leader dies: another node takes over, nothing committed is lost, old leader catches up and takes leadership back', async () => {
  const c = new Cluster(); await c.bootAll(); await c.run(8000);
  assert.equal(c.leader().id, 'nodeA');
  for (const v of [1, 2, 3, 4, 5]) assert.equal((await c.propose(c.leader(), v)).ok, true);

  await c.kill('nodeA');                                // --- Node A goes down
  await c.run(8000);
  const L2 = c.leader();
  assert.ok(L2 && L2.id !== 'nodeA', 'a surviving node became leader');
  assert.ok(L2.isReady());
  assert.equal((await c.propose(L2, 6)).ok, true);      // 2 of 3 nodes can still commit
  assert.equal((await c.propose(L2, 7)).ok, true);
  const termWhileAdown = L2.term;

  await c.restart('nodeA');                             // --- Node A returns
  await c.run(15000);
  assert.equal(c.leader().id, 'nodeA', 'A took its role back');
  assert.ok(c.leader().term > termWhileAdown);
  assert.ok(sameState(c), 'A synced everything it missed');
  assert.deepEqual(c.values('nodeA'), [1, 2, 3, 4, 5, 6, 7]);
  assert.equal((await c.propose(c.leader(), 8)).ok, true);
  await c.run(500);
  assert.deepEqual(c.values('nodeC'), [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.deepEqual(c.violations, []);
});

test('an isolated old leader can never commit, and its uncommitted entry is discarded', async () => {
  const c = new Cluster(); await c.bootAll(); await c.run(8000);
  const old = c.leader(); assert.equal((await c.propose(old, 1)).ok, true);
  c.isolate(old.id);
  const stale = old.propose({ type: 'cmd', v: 99 }).then((r) => ({ ok: true, r }), (e) => ({ ok: false, e }));
  await c.run(9000);
  const res = await stale;
  assert.equal(res.ok, false, 'the isolated leader could not commit');
  assert.equal(res.e.code, 'COMMIT_UNCERTAIN');
  const newLeader = c.leaders().map((id) => c.nodes[id]).find((n) => n.id !== old.id);
  assert.ok(newLeader, 'majority side elected a new leader');
  assert.equal((await c.propose(newLeader, 2)).ok, true);
  c.heal(); await c.run(10000);
  assert.ok(sameState(c));
  for (const id of c.ids) assert.ok(!c.values(id).includes(99), `${id} must not contain the discarded entry`);
  assert.deepEqual(c.values('nodeB'), [1, 2]);
  assert.deepEqual(c.violations, []);
});

test('pre-vote: an isolated follower does not inflate terms or disrupt the healthy leader', async () => {
  const c = new Cluster(); await c.bootAll(); await c.run(8000);
  const term = c.leader().term, leaderId = c.leader().id;
  const victim = c.ids.find((x) => x !== leaderId);
  c.isolate(victim); await c.run(30000);
  assert.equal(c.nodes[victim].term, term, 'isolated node did not bump its term');
  c.heal(); await c.run(6000);
  assert.equal(c.leader().id, leaderId); assert.equal(c.leader().term, term);
});

test('with 2 of 3 nodes down there is no leader and nothing commits; recovery restores service', async () => {
  const c = new Cluster(); await c.bootAll(); await c.run(8000);
  assert.equal((await c.propose(c.leader(), 1)).ok, true);
  await c.kill('nodeB'); await c.kill('nodeC');
  await c.run(8000);
  assert.equal(c.leaders().length, 0, 'lone node steps down (check-quorum)');
  await c.restart('nodeB'); await c.run(10000);
  assert.equal(c.leaders().length, 1);
  assert.equal((await c.propose(c.leader(), 2)).ok, true);
  await c.run(500);
  assert.deepEqual(c.values('nodeB'), [1, 2]);
});

test('a follower that was down for a long time is brought up to date from the log', async () => {
  const c = new Cluster(); await c.bootAll(); await c.run(8000);
  await c.kill('nodeC');
  for (let v = 1; v <= 60; v++) assert.equal((await c.propose(c.leader(), v, 150)).ok, true);
  await c.restart('nodeC'); await c.run(6000);
  assert.ok(sameState(c)); assert.equal(c.values('nodeC').length, 60);
});

test('chaos: random crashes, partitions and proposals never break safety', async () => {
  for (const seed of [1, 2, 3, 4, 5, 6]) {
    const c = new Cluster({ seed }); await c.bootAll(); const r = c.rand;
    const acked = new Set(); let next = 1;
    for (let step = 0; step < 220; step++) {
      const roll = r();
      if (roll < 0.04) { const id = c.ids[Math.floor(r() * 3)]; if (!c.down.has(id) && c.live().length > 1) await c.kill(id); }
      else if (roll < 0.09) { const d = c.ids.filter((x) => c.down.has(x)); if (d.length) await c.restart(d[Math.floor(r() * d.length)]); }
      else if (roll < 0.13) c.isolate(c.ids[Math.floor(r() * 3)]);
      else if (roll < 0.19) c.heal();
      if (r() < 0.5) {
        const lead = c.leaders().map((id) => c.nodes[id]).find((n) => n.isReady());
        if (lead) { const v = next++; lead.propose({ type: 'cmd', v }).then(() => acked.add(v), () => {}); }
      }
      await c.run(200);
    }
    c.heal(); for (const id of c.ids) if (c.down.has(id)) await c.restart(id);
    await c.run(25000);
    assert.deepEqual(c.violations, [], `seed ${seed}: at most one leader per term`);
    assert.ok(sameState(c), `seed ${seed}: all nodes converge to identical state`);
    const final = new Set(c.values('nodeA'));
    for (const v of acked) assert.ok(final.has(v), `seed ${seed}: acknowledged value ${v} survived`);
    assert.equal(new Set(c.values('nodeA')).size, c.values('nodeA').length, `seed ${seed}: no value applied twice`);
  }
});

// ---------- targeted tests for subtle safety rules ----------
const { RaftNode } = require('../src/consensus/raft');
const memStore = () => { const s = { term: 0, votedFor: null, lastApplied: 0, log: [] };
  return Object.assign(s, { async load() { return JSON.parse(JSON.stringify(s)); }, async saveHardState(h) { s.term = h.term; s.votedFor = h.votedFor; }, async saveLastApplied(i) { s.lastApplied = i; }, async appendEntries(e) { s.log.push(...e); }, async truncateFrom(i) { s.log.length = i - 1; } }); };
const bare = (id, peers, storage) => new RaftNode({ id, peers, storage, transport: {}, apply: async () => ({}), config: { electionMin: 10, electionMax: 20 } });

test('a node with an out-of-date log can never win an election (committed entries cannot be lost)', async () => {
  const c = new Cluster(); await c.bootAll(); await c.run(8000);
  assert.equal(c.leader().id, 'nodeA');
  c.isolate('nodeC');                                           // C misses the next commits
  for (const v of [1, 2, 3]) assert.equal((await c.propose(c.leader(), v)).ok, true);
  await c.kill('nodeA'); c.heal();
  await c.nodes.nodeC.startElection({ transfer: true });         // C forces an election with a stale log
  assert.equal(c.nodes.nodeC.isLeader(), false, 'B must refuse to vote for a candidate whose log is behind');
  await c.run(15000);
  assert.ok([...c.leaderByTerm.values()].every((s) => !s.has('nodeC')), 'stale-log node was never leader');
  assert.ok(c.leader(), 'a leader exists');
  assert.notEqual(c.leader().id, 'nodeC', 'stale-log node must not lead');
  assert.deepEqual(c.values('nodeB'), [1, 2, 3], 'committed entries survived');
  assert.deepEqual(c.values('nodeC'), [1, 2, 3]);
});

test('entries from earlier terms are never committed just by counting replicas (Raft figure 8)', async () => {
  const n = bare('nodeA', ['nodeB', 'nodeC'], memStore());
  n.term = 3; n.role = 'leader'; n.stopped = false;
  n.log = [{ index: 1, term: 1, command: {} }, { index: 2, term: 2, command: {} }];
  n.matchIndex.set('nodeB', 2); n.matchIndex.set('nodeC', 2);   // a majority stores index 2, but it is from term 2
  n._advanceCommit();
  assert.equal(n.commitIndex, 0);
  n.log.push({ index: 3, term: 3, command: {} }); n.matchIndex.set('nodeB', 3);   // a current-term entry reaches a majority
  n._advanceCommit();
  assert.equal(n.commitIndex, 3);
});

test('a vote is durable: a node that restarts cannot vote twice in the same term', async () => {
  const st = memStore();
  const a = bare('nodeB', ['nodeA', 'nodeC'], st); await a.start({ autoTick: false });
  const first = await a.handleRequestVote({ term: 5, candidateId: 'nodeA', lastLogIndex: 0, lastLogTerm: 0, transfer: true });
  assert.equal(first.voteGranted, true);
  const b = bare('nodeB', ['nodeA', 'nodeC'], st); await b.start({ autoTick: false });   // crash + restart, same disk
  const second = await b.handleRequestVote({ term: 5, candidateId: 'nodeC', lastLogIndex: 0, lastLogTerm: 0, transfer: true });
  assert.equal(second.voteGranted, false);
  assert.equal(st.votedFor, 'nodeA');
});

test('append-entries refuses to overwrite committed entries', async () => {
  const n = bare('nodeB', ['nodeA', 'nodeC'], memStore()); await n.start({ autoTick: false });
  await n.handleAppendEntries({ term: 1, leaderId: 'nodeA', prevLogIndex: 0, prevLogTerm: 0, entries: [{ term: 1, command: { v: 1 } }], leaderCommit: 1 });
  assert.equal(n.commitIndex, 1);
  await assert.rejects(n.handleAppendEntries({ term: 2, leaderId: 'nodeC', prevLogIndex: 0, prevLogTerm: 0, entries: [{ term: 2, command: { v: 9 } }], leaderCommit: 1 }), /committed/);
});

test('a failing state machine is reported in status (applyError) and recovers when the fault clears', async () => {
  const st = memStore(); let broken = true;
  const n = new RaftNode({ id: 'solo', peers: [], storage: st, transport: {}, config: { electionMin: 10, electionMax: 20 },
    apply: async (e) => { if (e.command.v === 'bad' && broken) throw new Error('simulated database fault'); return { ok: true }; } });
  await n.start({ autoTick: false });
  await n.startElection();                       // single node: becomes leader immediately
  await new Promise((r) => setImmediate(r)); await new Promise((r) => setImmediate(r));
  assert.ok(n.isReady());
  const p = n.propose({ type: 'cmd', v: 'bad' }).catch((e) => e);
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(n.status().applyError.message, 'simulated database fault');
  assert.ok(n.commitIndex > n.lastApplied, 'committed but stuck applying');
  broken = false; await n.tick();                // fault cleared: apply is retried on the next tick
  assert.equal((await p).ok, true);
  assert.equal(n.status().applyError, null);
  await n.stop();
});

// ---------- opt-in single-node mode ----------
test('single-node mode: a lone node accepts changes; the others sync when they return and nothing is lost', async () => {
  const c = new Cluster({ config: { degradedAfterMs: 6000 } }); await c.bootAll();
  await c.kill('nodeB'); await c.kill('nodeC');                       // only Node A is running
  await c.run(5000);
  assert.equal(c.leaders().length, 0, 'not yet: it waits to be sure nobody else is reachable');
  await c.run(8000);
  const A = c.leader();
  assert.equal(A.id, 'nodeA'); assert.equal(A.status().degraded, true); assert.ok(A.isReady());
  assert.equal((await c.propose(A, 1)).ok, true);                     // accepted with ONE node
  assert.equal((await c.propose(A, 2)).ok, true);

  await c.restart('nodeB'); await c.run(6000);                        // B returns and catches up
  assert.equal(c.nodes.nodeA.status().degraded, false, 'back to normal majority rules once a peer is reachable');
  assert.deepEqual(c.values('nodeB'), [1, 2]);
  assert.equal((await c.propose(c.leader(), 3)).ok, true);
  await c.restart('nodeC'); await c.run(6000);
  assert.ok(sameState(c)); assert.deepEqual(c.values('nodeC'), [1, 2, 3]);
  assert.equal(c.leader().id, 'nodeA'); assert.deepEqual(c.violations, []);
});

test('single-node mode never switches on in a healthy cluster, even over a long time', async () => {
  const c = new Cluster({ config: { degradedAfterMs: 6000 } }); await c.bootAll(); await c.run(40000);
  assert.equal(c.leaders().length, 1);
  for (const id of c.ids) assert.equal(c.nodes[id].status().degraded, false);
  assert.equal((await c.propose(c.leader(), 1)).ok, true);
});

test('with 2 of 3 nodes up, the normal majority rule applies (not single-node mode)', async () => {
  const c = new Cluster({ config: { degradedAfterMs: 6000 } }); await c.bootAll(); await c.run(8000);
  await c.kill('nodeA'); await c.run(15000);
  const L = c.leader(); assert.ok(L && L.id !== 'nodeA');
  assert.equal(L.status().degraded, false);
  assert.equal((await c.propose(L, 1)).ok, true);
});

test('single-node mode is OFF by default: a lone node never accepts changes', async () => {
  const c = new Cluster(); await c.bootAll(); await c.kill('nodeB'); await c.kill('nodeC'); await c.run(30000);
  assert.equal(c.leaders().length, 0);
});

test('a hung state machine is reported as a timeout instead of freezing silently', async () => {
  const st = memStore();
  const n = new RaftNode({ id: 'solo', peers: [], storage: st, transport: {}, config: { electionMin: 10, electionMax: 20, applyTimeoutMs: 40 },
    apply: async (e) => (e.command.v === 'hang' ? new Promise(() => {}) : { ok: true }) });
  await n.start({ autoTick: false }); await n.startElection();
  await new Promise((r) => setImmediate(r)); await new Promise((r) => setImmediate(r));
  n.propose({ type: 'cmd', v: 'hang' }).catch(() => {});
  await new Promise((r) => setTimeout(r, 120));
  assert.match(n.status().applyError.message, /apply timed out/);
  await n.stop();
});
