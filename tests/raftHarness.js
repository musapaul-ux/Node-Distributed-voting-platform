'use strict';
// Deterministic simulated cluster for testing the Raft core: fake clock, crashes, partitions, restarts.
const { RaftNode } = require('../src/consensus/raft');

function mulberry32(a) { return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const clone = (x) => JSON.parse(JSON.stringify(x));
const flush = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r)); };

function memStorage() {
  // Survives "crashes": the same object is handed to the restarted node.
  const s = { term: 0, votedFor: null, lastApplied: 0, log: [], sm: {} };
  return Object.assign(s, {
    async load() { return { term: s.term, votedFor: s.votedFor, lastApplied: s.lastApplied, log: clone(s.log) }; },
    async saveHardState({ term, votedFor }) { s.term = term; s.votedFor = votedFor; },
    async saveLastApplied(i) { s.lastApplied = i; },
    async appendEntries(es) { s.log.push(...clone(es)); },
    async truncateFrom(i) { s.log.length = i - 1; },
  });
}

class Cluster {
  constructor({ ids = ['nodeA', 'nodeB', 'nodeC'], preferred = 'nodeA', seed = 1, config = {} } = {}) {
    this.ids = ids; this.clock = { t: 1000 }; this.down = new Set(); this.blocked = new Set();
    this.storage = {}; this.nodes = {}; this.rand = mulberry32(seed); this.leaderByTerm = new Map(); this.violations = [];
    this.config = { electionMin: 1500, electionMax: 3000, heartbeat: 300, proposeTimeout: 60000, transferStableMs: 2000, preferredLeader: preferred, ...config };
    ids.forEach((id) => { this.storage[id] = memStorage(); });
  }
  async boot(id) {
    const st = this.storage[id];
    const node = new RaftNode({
      id, peers: this.ids.filter((x) => x !== id), storage: st, now: () => this.clock.t, rand: this.rand, config: this.config,
      transport: this.transportFor(id),
      apply: async (e) => { if (e.command.type !== 'noop') st.sm[e.index] = e.command.v; return { index: e.index }; },
    });
    this.nodes[id] = node; await node.start({ autoTick: false }); return node;
  }
  async bootAll() { for (const id of this.ids) await this.boot(id); }
  transportFor(from) {
    const call = (to, method) => async (req) => {
      if (this.down.has(from) || this.down.has(to) || this.blocked.has(`${from}>${to}`) || this.blocked.has(`${to}>${from}`)) throw new Error('unreachable');
      const node = this.nodes[to]; if (!node || node.stopped) throw new Error('unreachable');
      return clone(await node[method](clone(req)));
    };
    return {
      requestVote: (to, r) => call(to, 'handleRequestVote')(r), preVote: (to, r) => call(to, 'handlePreVote')(r),
      appendEntries: (to, r) => call(to, 'handleAppendEntries')(r), timeoutNow: (to, r) => call(to, 'handleTimeoutNow')(r),
    };
  }
  live() { return this.ids.filter((id) => !this.down.has(id)); }
  leaders() { return this.live().filter((id) => this.nodes[id].isLeader()); }
  leader() { const l = this.leaders(); return l.length === 1 ? this.nodes[l[0]] : null; }
  async run(ms, step = 50) {
    for (let t = 0; t < ms; t += step) {
      this.clock.t += step;
      for (const id of this.live()) await this.nodes[id].tick();
      await flush();
      for (const id of this.live()) { const n = this.nodes[id]; if (n.isLeader()) { const s = this.leaderByTerm.get(n.term) || new Set(); s.add(id); this.leaderByTerm.set(n.term, s); if (s.size > 1) this.violations.push(`two leaders in term ${n.term}: ${[...s]}`); } }
    }
  }
  async kill(id) { this.down.add(id); await this.nodes[id].stop(); }
  async restart(id) { this.down.delete(id); await this.boot(id); }
  isolate(id) { for (const o of this.ids) if (o !== id) this.blocked.add(`${id}>${o}`); }
  heal() { this.blocked.clear(); }
  async propose(node, v, runMs = 600) {
    const p = node.propose({ type: 'cmd', v }).then((r) => ({ ok: true, r }), (e) => ({ ok: false, e }));
    await this.run(runMs); return p;
  }
  smOf(id) { return this.storage[id].sm; }
  values(id) { return Object.values(this.smOf(id)); }
}

module.exports = { Cluster, flush };
