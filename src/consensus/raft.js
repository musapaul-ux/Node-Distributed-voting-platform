'use strict';
/**
 * Raft consensus core (leader election, log replication, commit, leadership transfer).
 * Pure logic: storage, transport and the state machine are injected, so it can be tested
 * with a simulated cluster. Safety properties relied upon by the voting system:
 *   - at most one leader per term (majority votes, persisted votedFor)
 *   - a new leader's log contains every committed entry (log up-to-date voting rule)
 *   - an entry is committed only when stored by a majority AND is from the leader's own term
 *   - a deposed leader cannot commit (term fencing)
 * Liveness extras: pre-vote (no term inflation by isolated nodes), leader stickiness,
 * check-quorum (a leader that loses its majority steps down), leadership transfer (fail-back).
 */
const EventEmitter = require('events');

class NotLeaderError extends Error {
  constructor(leaderId) { super('This node is not the leader'); this.name = 'NotLeaderError'; this.code = 'NOT_LEADER'; this.leaderId = leaderId || null; }
}
class CommitUncertainError extends Error {
  constructor() { super('Commit outcome unknown'); this.name = 'CommitUncertainError'; this.code = 'COMMIT_UNCERTAIN'; }
}

class RaftNode extends EventEmitter {
  constructor({ id, peers, storage, transport, apply, now = Date.now, rand = Math.random, config = {}, logger }) {
    super();
    this.id = id; this.peers = peers; this.storage = storage; this.transport = transport; this.applyFn = apply;
    this.now = now; this.rand = rand;
    this.cfg = { electionMin: 1500, electionMax: 3000, heartbeat: 300, proposeTimeout: 6000, maxBatch: 50, maxBatchBytes: 1000000, preferredLeader: null, transferStableMs: 5000, degradedAfterMs: 0, applyTimeoutMs: 15000, ...config };
    this.logger = logger || { info() {}, warn() {}, error() {} };
    this.log = []; this.term = 0; this.votedFor = null; this.commitIndex = 0; this.lastApplied = 0;
    this.role = 'follower'; this.leaderId = null; this.lastLeaderContact = -Infinity;
    this.nextIndex = new Map(); this.matchIndex = new Map(); this.lastContact = new Map(); this.inflight = new Set();
    this.waiters = new Map(); this.readyIndex = 0; this.leaderSince = 0;
    this.applying = false; this.stopped = true; this.electionDeadline = 0; this.lastHeartbeatAt = 0;
    this.transferUntil = 0; this.transferTarget = null; this.lastTransferCheck = 0;
    this.degraded = false; this.lastPeerContact = 0; this.applyError = null;
    this._mu = Promise.resolve(); this._timer = null;
  }

  // ---------- helpers ----------
  get normalMajority() { return Math.floor((this.peers.length + 1) / 2) + 1; }
  /** In single-node mode (opt-in) this node alone counts as the quorum. */
  get majority() { return this.degraded ? 1 : this.normalMajority; }
  _touchPeer() { this.lastPeerContact = this.now(); }
  lastIndex() { return this.log.length; }
  termAt(i) { return i <= 0 ? 0 : (this.log[i - 1] ? this.log[i - 1].term : 0); }
  isLeader() { return this.role === 'leader' && !this.stopped; }
  isReady() { return this.isLeader() && this.readyIndex > 0 && this.lastApplied >= this.readyIndex; }
  _locked(fn) { const run = this._mu.then(() => fn()); this._mu = run.catch(() => {}); return run; }
  _resetElectionTimer() {
    const { electionMin: lo, electionMax: hi } = this.cfg;
    let span = lo + this.rand() * (hi - lo);
    if (this.cfg.preferredLeader === this.id) span *= 0.6; // the preferred node usually wins a cold start
    this.electionDeadline = this.now() + span;
  }
  _logUpToDate(lastLogTerm, lastLogIndex) {
    const myTerm = this.termAt(this.lastIndex());
    return lastLogTerm > myTerm || (lastLogTerm === myTerm && lastLogIndex >= this.lastIndex());
  }
  _heardFromLeaderRecently() { return this.now() - this.lastLeaderContact < this.cfg.electionMin; }

  status() {
    const out = { nodeId: this.id, role: this.role, term: this.term, leaderId: this.isLeader() ? this.id : this.leaderId, ready: this.isReady(),
      votedFor: this.votedFor, commitIndex: this.commitIndex, lastApplied: this.lastApplied, lastIndex: this.lastIndex(), majority: this.normalMajority, degraded: this.degraded, applyError: this.applyError || null };
    if (this.role === 'leader') {
      out.replication = this.peers.map((p) => ({ nodeId: p, matchIndex: this.matchIndex.get(p) || 0, nextIndex: this.nextIndex.get(p) || 0,
        lag: this.lastIndex() - (this.matchIndex.get(p) || 0), lastContactMs: Math.max(0, this.now() - (this.lastContact.get(p) || 0)) }));
    }
    return out;
  }

  // ---------- lifecycle ----------
  async start({ autoTick = true, tickMs = 50 } = {}) {
    const s = await this.storage.load();
    this.term = s.term; this.votedFor = s.votedFor; this.log = s.log; this.lastApplied = s.lastApplied; this.commitIndex = s.lastApplied;
    this.stopped = false; this.role = 'follower'; this.degraded = false; this._touchPeer(); this._resetElectionTimer();
    if (autoTick) { this._timer = setInterval(() => this.tick().catch((e) => this.logger.error({ err: e.message }, 'raft tick failed')), tickMs); this._timer.unref?.(); }
    this._applyCommitted();
  }
  async stop() {
    this.stopped = true; if (this._timer) clearInterval(this._timer);
    for (const w of this.waiters.values()) w.reject(new CommitUncertainError());
    this.waiters.clear();
    await this._mu.catch(() => {});
  }

  async tick() {
    if (this.stopped) return;
    const t = this.now();
    if (this.role === 'leader') {
      const quorum = this._hasQuorumContact(t);
      if (this.degraded) {
        if (quorum) { this.degraded = false; this.logger.info({}, 'other nodes are back: leaving single-node mode'); }
      } else if (!quorum) {
        await this._locked(() => this._stepDownTo(this.term)); this.logger.warn({}, 'leader lost quorum, stepping down'); return;
      }
      if (t - this.lastHeartbeatAt >= this.cfg.heartbeat) { this.lastHeartbeatAt = t; this._broadcast(); }
      this._maybeTransfer(t);
    } else if (t >= this.electionDeadline) {
      const isolated = this.cfg.degradedAfterMs && this.peers.length && t - this.lastPeerContact >= this.cfg.degradedAfterMs;
      if (isolated) await this._locked(() => this._becomeDegradedLeader());
      else await this.startElection();
    }
    this._applyCommitted();
  }

  _hasQuorumContact(t) {
    let n = 1;
    for (const p of this.peers) if (t - (this.lastContact.get(p) || 0) <= this.cfg.electionMax) n++;
    return n >= this.normalMajority;
  }

  // ---------- elections ----------
  async startElection({ transfer = false } = {}) {
    if (this.stopped || this.role === 'leader') return;
    let preTerm, lastIdx, lastTerm;
    await this._locked(async () => { preTerm = this.term + 1; lastIdx = this.lastIndex(); lastTerm = this.termAt(lastIdx); this._resetElectionTimer(); });
    const need = this.normalMajority;

    if (!transfer && this.peers.length) {
      // Pre-vote: ask without changing any state, so an isolated node cannot inflate terms and disrupt a healthy leader.
      let granted = 1;
      await Promise.all(this.peers.map(async (p) => {
        let r; try { r = await this.transport.preVote(p, { term: preTerm, candidateId: this.id, lastLogIndex: lastIdx, lastLogTerm: lastTerm }); } catch { return; }
        this._touchPeer();
        if (r.term > this.term) { await this._locked(() => this._stepDownTo(r.term)); return; }
        if (r.voteGranted) granted++;
      }));
      if (granted < need) return;
    }

    let term;
    const proceed = await this._locked(async () => {
      if (this.stopped || this.role === 'leader' || this.term + 1 < preTerm) return false;
      this.term += 1; this.votedFor = this.id; this.role = 'candidate'; this.leaderId = null;
      await this.storage.saveHardState({ term: this.term, votedFor: this.id });
      this._resetElectionTimer(); term = this.term; lastIdx = this.lastIndex(); lastTerm = this.termAt(lastIdx);
      return true;
    });
    if (!proceed) return;

    let votes = 1;
    if (votes >= need) { await this._locked(() => this._becomeLeader(term)); return; }
    await Promise.all(this.peers.map(async (p) => {
      let r; try { r = await this.transport.requestVote(p, { term, candidateId: this.id, lastLogIndex: lastIdx, lastLogTerm: lastTerm, transfer }); } catch { return; }
      this._touchPeer();
      await this._locked(async () => {
        if (r.term > this.term) { await this._stepDownTo(r.term); return; }
        if (this.role !== 'candidate' || this.term !== term || !r.voteGranted) return;
        votes++; if (votes >= need) await this._becomeLeader(term);
      });
    }));
  }

  /**
   * OPT-IN availability mode: no other node has been reachable for degradedAfterMs, so this node leads ALONE
   * (quorum of 1). Everything it accepts is stored on this node only until the others return and catch up.
   * Unsafe if other nodes are alive but merely cut off from this one (see docs): they could do the same.
   */
  async _becomeDegradedLeader() { // lock held
    if (this.stopped || this.role === 'leader') return;
    this.term += 1; this.votedFor = this.id; this.role = 'candidate'; this.leaderId = null; this.degraded = true;
    await this.storage.saveHardState({ term: this.term, votedFor: this.id });
    this.logger.warn({ term: this.term }, 'no other node reachable: SINGLE-NODE MODE (changes are stored here only until the others return)');
    await this._becomeLeader(this.term);
  }

  async _becomeLeader(term) { // lock held
    if (this.term !== term || this.role !== 'candidate') return;
    const t = this.now();
    this.role = 'leader'; this.leaderId = this.id; this.leaderSince = t; this.lastHeartbeatAt = 0; this.transferUntil = 0; this.transferTarget = null;
    for (const p of this.peers) { this.nextIndex.set(p, this.lastIndex() + 1); this.matchIndex.set(p, 0); this.lastContact.set(p, this.degraded ? 0 : t); }
    // A no-op in the new term: once it commits and applies, every earlier committed entry is applied here too.
    this.readyIndex = await this._appendLocal({ type: 'noop' });
    this.logger.info({ term }, 'became leader');
    this.emit('leader', term);
    if (this.majority === 1) this._advanceCommit(); // single node / single-node mode: this node alone is the quorum
    if (this.peers.length) this._broadcast();
  }

  async _stepDownTo(term) { // lock held
    const was = this.role;
    if (term > this.term) { this.term = term; this.votedFor = null; await this.storage.saveHardState({ term, votedFor: null }); }
    this.role = 'follower'; this.degraded = false; this._resetElectionTimer();
    if (was === 'leader') {
      this.emit('stepdown', this.term);
      for (const w of this.waiters.values()) w.reject(new CommitUncertainError()); // may still commit under the next leader
      this.waiters.clear();
    }
  }

  async _appendLocal(command) { // lock held
    const entry = { index: this.lastIndex() + 1, term: this.term, command };
    await this.storage.appendEntries([entry]);
    this.log.push(entry);
    return entry.index;
  }

  // ---------- replication ----------
  _broadcast() { for (const p of this.peers) this._replicateTo(p).catch((e) => this.logger.warn({ err: e.message }, 'replicate failed')); }

  async _replicateTo(p) {
    if (this.role !== 'leader' || this.inflight.has(p)) return;
    this.inflight.add(p);
    try {
      for (let rounds = 0; rounds < 20 && this.role === 'leader'; rounds++) {
        const term = this.term, next = this.nextIndex.get(p), prev = next - 1;
        const entries = []; let bytes = 0;
        for (let i = next; i <= this.lastIndex() && entries.length < this.cfg.maxBatch; i++) {
          const e = this.log[i - 1]; bytes += JSON.stringify(e.command).length;
          if (entries.length && bytes > this.cfg.maxBatchBytes) break;
          entries.push(e);
        }
        let r;
        try { r = await this.transport.appendEntries(p, { term, leaderId: this.id, prevLogIndex: prev, prevLogTerm: this.termAt(prev), entries, leaderCommit: this.commitIndex }); }
        catch { return; }
        this._touchPeer();
        let more = false;
        await this._locked(async () => {
          if (r.term > this.term) { await this._stepDownTo(r.term); return; }
          if (this.role !== 'leader' || this.term !== term) return;
          this.lastContact.set(p, this.now());
          if (r.success) {
            const m = prev + entries.length;
            if (m > (this.matchIndex.get(p) || 0)) this.matchIndex.set(p, m);
            this.nextIndex.set(p, Math.max(this.nextIndex.get(p), m + 1));
            this._advanceCommit();
            more = this.nextIndex.get(p) <= this.lastIndex();
          } else {
            this.nextIndex.set(p, Math.max(1, Math.min(r.conflictIndex || prev, prev)));
            more = true;
          }
        });
        if (!more) return;
      }
    } finally { this.inflight.delete(p); }
  }

  _advanceCommit() { // lock held
    for (let n = this.lastIndex(); n > this.commitIndex; n--) {
      if (this.termAt(n) !== this.term) break; // only entries of the current term are committed by counting
      let c = 1; for (const p of this.peers) if ((this.matchIndex.get(p) || 0) >= n) c++;
      if (c >= this.majority) { this.commitIndex = n; break; }
    }
    this._applyCommitted();
  }

  _applyCommitted() {
    if (this.applying || this.stopped) return;
    this.applying = true;
    (async () => {
      try {
        while (this.lastApplied < this.commitIndex && !this.stopped) {
          const e = this.log[this.lastApplied]; let result;
          try { result = await this._withTimeout(this.applyFn(e), this.cfg.applyTimeoutMs, 'apply'); }
          catch (err) {
            const t = this.now();
            this.applyError = { index: e.index, message: String(err.message).slice(0, 300), at: new Date().toISOString() };
            if (!this._lastApplyLog || this._lastApplyLog.index !== e.index || t - this._lastApplyLog.t > 5000) {
              this._lastApplyLog = { index: e.index, t };
              this.logger.error({ err: err.message, stack: err.stack, index: e.index }, 'state machine apply FAILED (retrying); the cluster is stuck on this entry until it succeeds');
            }
            break;
          }
          await this.storage.saveLastApplied(e.index);
          this.lastApplied = e.index; this.applyError = null;
          const w = this.waiters.get(e.index);
          if (w) { this.waiters.delete(e.index); if (w.term === e.term) w.resolve(result); else w.reject(new CommitUncertainError()); }
          if (e.index === this.readyIndex && this.role === 'leader') this.emit('ready');
        }
      } finally { this.applying = false; }
    })();
  }

  _withTimeout(promise, ms, what) {
    let timer;
    const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`${what} timed out after ${ms} ms`)), ms); timer.unref?.(); });
    return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
  }

  /** Append a command and resolve with the state machine's result once it is committed AND applied here. */
  propose(command) {
    if (!this.isLeader()) return Promise.reject(new NotLeaderError(this.leaderId));
    if (this.now() < this.transferUntil) return Promise.reject(new NotLeaderError(this.transferTarget));
    return new Promise((resolve, reject) => {
      this._locked(async () => {
        if (this.role !== 'leader') throw new NotLeaderError(this.leaderId);
        const term = this.term, idx = await this._appendLocal(command);
        const timer = setTimeout(() => {
          this.waiters.delete(idx);
          const stalled = this.commitIndex < idx ? 'NOT COMMITTED: a majority of nodes did not confirm it (check follower nodes, secrets, network)' : 'COMMITTED but not APPLIED here (see the state machine apply error)';
          this.logger.error({ index: idx, commitIndex: this.commitIndex, lastApplied: this.lastApplied, lastIndex: this.lastIndex(), role: this.role, term: this.term,
            replication: this.peers.map((p) => ({ node: p, matchIndex: this.matchIndex.get(p) || 0 })), applyError: this.applyError || null }, `proposal timed out: ${stalled}`);
          reject(new CommitUncertainError());
        }, this.cfg.proposeTimeout);
        timer.unref?.();
        this.waiters.set(idx, { term, resolve: (v) => { clearTimeout(timer); resolve(v); }, reject: (e) => { clearTimeout(timer); reject(e); } });
        if (this.majority === 1) this._advanceCommit();
        if (this.peers.length) this._broadcast();
      }).catch(reject);
    });
  }

  // ---------- RPC handlers (called by the transport layer) ----------
  handlePreVote(req) {
    return this._locked(async () => {
      this._touchPeer();
      const grant = req.term > this.term && !this._heardFromLeaderRecently() && this.role !== 'leader' && this._logUpToDate(req.lastLogTerm, req.lastLogIndex);
      return { term: this.term, voteGranted: Boolean(grant) };
    });
  }

  handleRequestVote(req) {
    return this._locked(async () => {
      this._touchPeer();
      if (!req.transfer && (this.role === 'leader' || (this.leaderId && this.leaderId !== req.candidateId && this._heardFromLeaderRecently()))) {
        return { term: this.term, voteGranted: false }; // leader stickiness
      }
      if (req.term < this.term) return { term: this.term, voteGranted: false };
      if (req.term > this.term) await this._stepDownTo(req.term);
      if ((this.votedFor === null || this.votedFor === req.candidateId) && this._logUpToDate(req.lastLogTerm, req.lastLogIndex)) {
        this.votedFor = req.candidateId;
        await this.storage.saveHardState({ term: this.term, votedFor: this.votedFor }); // durable BEFORE replying
        this._resetElectionTimer();
        return { term: this.term, voteGranted: true };
      }
      return { term: this.term, voteGranted: false };
    });
  }

  handleAppendEntries(req) {
    return this._locked(async () => {
      this._touchPeer();
      if (req.term < this.term) return { term: this.term, success: false };
      if (req.term > this.term || this.role !== 'follower') await this._stepDownTo(req.term);
      this.leaderId = req.leaderId; this.lastLeaderContact = this.now(); this._resetElectionTimer();
      if (req.prevLogIndex > this.lastIndex()) return { term: this.term, success: false, conflictIndex: this.lastIndex() + 1 };
      if (req.prevLogIndex > 0 && this.termAt(req.prevLogIndex) !== req.prevLogTerm) {
        const ct = this.termAt(req.prevLogIndex); let ci = req.prevLogIndex;
        while (ci > 1 && this.termAt(ci - 1) === ct) ci--;
        return { term: this.term, success: false, conflictIndex: ci };
      }
      let idx = req.prevLogIndex; const toAppend = [];
      for (const e of req.entries) {
        idx++;
        if (idx <= this.lastIndex()) {
          if (this.termAt(idx) === e.term) continue;
          if (idx <= this.commitIndex) throw new Error('refusing to overwrite a committed entry');
          await this.storage.truncateFrom(idx); this.log.length = idx - 1;
        }
        toAppend.push({ index: idx, term: e.term, command: e.command });
      }
      if (toAppend.length) { await this.storage.appendEntries(toAppend); this.log.push(...toAppend); }
      if (req.leaderCommit > this.commitIndex) {
        this.commitIndex = Math.min(req.leaderCommit, req.prevLogIndex + req.entries.length);
        this._applyCommitted();
      }
      return { term: this.term, success: true };
    });
  }

  handleTimeoutNow(req) {
    return this._locked(async () => {
      this._touchPeer();
      if (req.term < this.term) return { ok: false };
      Promise.resolve().then(() => this.startElection({ transfer: true })).catch(() => {});
      return { ok: true };
    });
  }

  // ---------- fail-back: leadership transfer ----------
  async transferTo(target) {
    if (this.role !== 'leader' || !this.peers.includes(target)) return false;
    if ((this.matchIndex.get(target) || 0) < this.lastIndex()) { this._replicateTo(target).catch(() => {}); return false; } // not caught up yet
    this.transferTarget = target; this.transferUntil = this.now() + this.cfg.electionMax; // stop accepting proposals meanwhile
    try { const r = await this.transport.timeoutNow(target, { term: this.term, leaderId: this.id }); if (!r.ok) throw new Error('refused'); return true; }
    catch { this.transferUntil = 0; this.transferTarget = null; return false; }
  }

  _maybeTransfer(t) {
    const pref = this.cfg.preferredLeader;
    if (!pref || pref === this.id || !this.peers.includes(pref)) return;
    if (t - this.lastTransferCheck < 1000 || t < this.transferUntil) return;
    this.lastTransferCheck = t;
    if (!this.isReady() || t - this.leaderSince < this.cfg.transferStableMs) return;
    if (t - (this.lastContact.get(pref) || 0) > this.cfg.heartbeat * 4) return; // preferred node must be alive
    this.transferTo(pref).then((ok) => ok && this.logger.info({ to: pref }, 'leadership transferred to preferred node')).catch(() => {});
  }
}

module.exports = { RaftNode, NotLeaderError, CommitUncertainError };
