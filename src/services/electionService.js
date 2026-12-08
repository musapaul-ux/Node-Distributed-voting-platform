'use strict';
const crypto = require('crypto');
const { Election, Position, Candidate, Eligibility, Participation, User } = require('../models');
const consensus = require('../consensus');
const { write, commit, op, auditOp } = consensus;
const { AppError } = require('../utils/errors');
const authService = require('./authService');

const EDITABLE = ['draft', 'scheduled'];
const SYSTEM = { id: null, role: 'system' };

async function loadElection(id) {
  const el = await Election.findById(id);
  if (!el) throw new AppError(404, 'ELECTION_NOT_FOUND', 'Election not found');
  return el;
}
function assertEditable(el) {
  if (!EDITABLE.includes(el.status)) throw new AppError(409, 'ELECTION_LOCKED', 'Election configuration cannot be changed once voting has begun');
}
/** Unique-key conflicts are skipped silently by the state machine, so they MUST be rejected here first. */
async function ensureUnique(Model, filter, message) {
  if (await Model.exists(filter)) throw new AppError(409, 'DUPLICATE', message);
}

const createElection = (data, actor, cid) => write(async () => {
  const el = new Election({ ...data, status: 'draft', version: 1, createdBy: actor.id });
  await el.validate();
  await commit([op('election', el), auditOp({ actor, action: 'election.create', entityType: 'Election', entityId: el._id, correlationId: cid, metadata: { title: el.title } })], { correlationId: cid });
  return el;
});

const updateElection = (id, patch, actor, cid) => write(async () => {
  const el = await loadElection(id);
  assertEditable(el);
  Object.assign(el, patch);
  if (el.closesAt <= el.opensAt) throw new AppError(422, 'VALIDATION_FAILED', 'Closing time must be after opening time');
  el.version += 1;
  await el.validate();
  await commit([op('election', el), auditOp({ actor, action: 'election.update', entityType: 'Election', entityId: el._id, correlationId: cid, metadata: { fields: Object.keys(patch) } })], { correlationId: cid });
  return el;
});

const addPosition = (electionId, data, actor, cid) => write(async () => {
  assertEditable(await loadElection(electionId));
  const pos = new Position({ ...data, election: electionId });
  await pos.validate();
  await ensureUnique(Position, { election: electionId, title: pos.title }, 'A position with this title already exists in the election');
  await commit([op('position', pos), auditOp({ actor, action: 'position.create', entityType: 'Position', entityId: pos._id, correlationId: cid, metadata: { electionId } })], { correlationId: cid });
  return pos;
});

const addCandidate = (electionId, data, actor, cid) => write(async () => {
  assertEditable(await loadElection(electionId));
  const pos = await Position.findOne({ _id: data.positionId, election: electionId, status: 'active' });
  if (!pos) throw new AppError(422, 'VALIDATION_FAILED', 'Position does not belong to this election');
  const cand = new Candidate({ election: electionId, position: pos._id, name: data.name, manifesto: data.manifesto, photoUrl: data.photoUrl });
  await cand.validate();
  await ensureUnique(Candidate, { position: pos._id, name: cand.name }, 'This candidate is already registered for the position');
  await commit([op('candidate', cand), auditOp({ actor, action: 'candidate.create', entityType: 'Candidate', entityId: cand._id, correlationId: cid, metadata: { electionId } })], { correlationId: cid });
  return cand;
});

const updateCandidate = (candidateId, patch, actor, cid) => write(async () => {
  const cand = await Candidate.findById(candidateId);
  if (!cand) throw new AppError(404, 'CANDIDATE_NOT_FOUND', 'Candidate not found');
  assertEditable(await loadElection(cand.election));
  Object.assign(cand, patch);
  if (patch.photoUrl === null) cand.photoUrl = undefined;
  if (patch.name) await ensureUniqueExcept(cand);
  cand.version += 1;
  await cand.validate();
  await commit([op('candidate', cand), auditOp({ actor, action: 'candidate.update', entityType: 'Candidate', entityId: cand._id, correlationId: cid, metadata: { fields: Object.keys(patch) } })], { correlationId: cid });
  return cand;
});
async function ensureUniqueExcept(cand) {
  if (await Candidate.exists({ position: cand.position, name: cand.name, _id: { $ne: cand._id } })) throw new AppError(409, 'DUPLICATE', 'Another candidate with this name exists for the position');
}

/** Builds eligibility ops for the given users (skipping those already registered). Must run inside write(). */
async function eligibilityOps(electionId, users, actor, source) {
  const ops = []; let existing = 0;
  for (const u of users) {
    if (await Eligibility.exists({ election: electionId, voter: u._id })) { existing++; continue; }
    const row = new Eligibility({ election: electionId, voter: u._id, source, validation: { validatedBy: actor.id, validatedAt: new Date(), note: 'Validated on registration' } });
    ops.push(op('eligibility', row));
  }
  return { ops, existing };
}

const addEligibility = (electionId, institutionalIds, actor, cid) => write(async () => {
  assertEditable(await loadElection(electionId));
  const users = await User.find({ institutionalId: { $in: institutionalIds }, role: 'student', active: true });
  const found = new Set(users.map((u) => u.institutionalId));
  const unknown = institutionalIds.filter((i) => !found.has(i));
  const { ops, existing } = await eligibilityOps(electionId, users, actor, 'manual');
  await commit([...ops, auditOp({ actor, action: 'eligibility.add', entityType: 'Election', entityId: electionId, correlationId: cid, metadata: { added: ops.length, existing, unknown: unknown.length } })], { correlationId: cid });
  return { added: ops.length, existing, unknown };
});

/** Import students: creates missing accounts (generated one-time passwords returned once) and registers eligibility in ONE command. */
async function importEligibility(electionId, students, actor, cid) {
  // Hash outside the write queue: bcrypt is CPU heavy and must not block other writers.
  const prepared = [];
  for (const s of students) {
    const pw = s.password || crypto.randomBytes(10).toString('base64url');
    prepared.push({ ...s, generated: !s.password, pw, passwordHash: await authService.hashPassword(pw) });
  }
  return write(async () => {
    assertEditable(await loadElection(electionId));
    const ids = students.map((s) => s.institutionalId);
    const existingUsers = await User.find({ $or: [{ institutionalId: { $in: ids } }, { email: { $in: students.map((s) => s.email) } }] });
    const byInst = new Map(existingUsers.map((u) => [u.institutionalId, u]));
    const emails = new Set(existingUsers.map((u) => u.email));
    const userOps = [], credentials = [], skipped = [], voters = [];
    for (const s of prepared) {
      const known = byInst.get(s.institutionalId);
      if (known) { if (known.role === 'student' && known.active) voters.push(known); continue; }
      if (emails.has(s.email)) { skipped.push(s.institutionalId); continue; }
      const u = new User({ institutionalId: s.institutionalId, name: s.name, email: s.email, role: 'student', passwordHash: s.passwordHash });
      await u.validate();
      emails.add(s.email);
      userOps.push(op('user', u)); voters.push(u);
      if (s.generated) credentials.push({ institutionalId: s.institutionalId, temporaryPassword: s.pw });
    }
    const { ops, existing } = await eligibilityOps(electionId, voters, actor, 'import');
    await commit([...userOps, ...ops, auditOp({ actor, action: 'eligibility.import', entityType: 'Election', entityId: electionId, correlationId: cid, metadata: { createdAccounts: userOps.length, added: ops.length, existing } })], { correlationId: cid });
    return { createdAccounts: userOps.length, added: ops.length, existing, unknown: skipped, credentials };
  });
}

async function assertReady(el) {
  const problems = [];
  if (!(el.opensAt < el.closesAt)) problems.push('Opening time must be before closing time');
  if (!(el.closesAt > new Date())) problems.push('Closing time must be in the future');
  const positions = await Position.find({ election: el._id, status: 'active' }).lean();
  if (!positions.length) problems.push('At least one position is required');
  for (const p of positions) {
    if ((await Candidate.countDocuments({ position: p._id, status: 'active' })) < 1) problems.push(`Position "${p.title}" has no active candidates`);
  }
  if ((await Eligibility.countDocuments({ election: el._id, status: 'eligible' })) < 1) problems.push('At least one eligible voter is required');
  if (problems.length) throw new AppError(422, 'ELECTION_NOT_READY', 'Election is not ready', problems.map((m) => ({ message: m })));
}

const transition = (id, { from, to, action, actor, correlationId, mutate, checkReady }) => write(async () => {
  const el = await loadElection(id);
  if (!from.includes(el.status)) throw new AppError(409, 'INVALID_STATE', `Election is ${el.status}; expected ${from.join(' or ')}`);
  if (checkReady) await assertReady(el);
  if (mutate) mutate(el);
  el.status = to; el.version += 1;
  await commit([op('election', el), auditOp({ actor, action, entityType: 'Election', entityId: el._id, correlationId, metadata: { from: from.join('|'), to } })], { correlationId });
  return el;
});

const scheduleElection = (id, actor, cid) => transition(id, { from: ['draft'], to: 'scheduled', action: 'election.schedule', actor, correlationId: cid, checkReady: true });
const openElection = (id, actor = SYSTEM, cid) => transition(id, { from: ['draft', 'scheduled'], to: 'open', action: 'election.open', actor, correlationId: cid, checkReady: true, mutate: (el) => { if (el.opensAt > new Date()) el.opensAt = new Date(); } });
const closeElection = (id, actor = SYSTEM, cid) => transition(id, { from: ['open'], to: 'closed', action: 'election.close', actor, correlationId: cid, mutate: (el) => { if (el.closesAt > new Date()) el.closesAt = new Date(); } });

/** Leader-only scheduler: opens/closes elections at their configured times. */
async function runScheduler(log) {
  if (!consensus.isLeaderReady()) return;
  const now = new Date();
  const toOpen = await Election.find({ status: 'scheduled', opensAt: { $lte: now }, closesAt: { $gt: now } }).select('_id').lean();
  for (const e of toOpen) await openElection(e._id, SYSTEM).catch((err) => log.warn({ err: err.message, id: String(e._id) }, 'auto-open failed'));
  const toClose = await Election.find({ status: 'open', closesAt: { $lte: now } }).select('_id').lean();
  for (const e of toClose) await closeElection(e._id, SYSTEM).catch((err) => log.warn({ err: err.message, id: String(e._id) }, 'auto-close failed'));
}

// ---------- reads (served by any node from its replicated copy) ----------
async function listElections(user, { page, limit, q, status }) {
  const filter = {};
  if (status) filter.status = status;
  if (q) filter.title = { $regex: q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' };
  if (user.role === 'student') {
    const rows = await Eligibility.find({ voter: user.id, status: 'eligible' }).select('election').lean();
    filter._id = { $in: rows.map((r) => r.election) };
    filter.status = status ? (status === 'draft' ? '__none__' : status) : { $ne: 'draft' };
  }
  const [items, total] = await Promise.all([
    Election.find(filter).select('-publishedResults').sort({ opensAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
    Election.countDocuments(filter),
  ]);
  return { items, total };
}

async function getElectionFor(user, id) {
  const el = await Election.findById(id).select('-publishedResults').lean();
  if (!el) throw new AppError(404, 'ELECTION_NOT_FOUND', 'Election not found');
  if (user.role === 'student') {
    const ok = el.status !== 'draft' && await Eligibility.exists({ election: id, voter: user.id, status: 'eligible' });
    if (!ok) throw new AppError(404, 'ELECTION_NOT_FOUND', 'Election not found');
  }
  return el;
}
const listPositions = async (user, id) => { await getElectionFor(user, id); return Position.find({ election: id }).sort({ title: 1 }).lean(); };
const listCandidates = async (user, id) => { await getElectionFor(user, id); return Candidate.find({ election: id }).sort({ position: 1, name: 1 }).lean(); };

async function listEligibility(id, { page, limit, q }) {
  const rows = await Eligibility.find({ election: id }).sort({ createdAt: 1 }).skip((page - 1) * limit).limit(limit).lean();
  const users = await User.find({ _id: { $in: rows.map((r) => r.voter) } }).select('institutionalId name').lean();
  const byId = new Map(users.map((u) => [String(u._id), u]));
  let items = rows.map((r) => ({ id: r._id, status: r.status, source: r.source, institutionalId: byId.get(String(r.voter))?.institutionalId, name: byId.get(String(r.voter))?.name }));
  if (q) items = items.filter((i) => `${i.institutionalId} ${i.name}`.toLowerCase().includes(q.toLowerCase()));
  return { items, total: await Eligibility.countDocuments({ election: id }) };
}

async function participationFor(user, id) {
  const el = await getElectionFor(user, id);
  if (user.role === 'student') {
    const p = await Participation.findOne({ election: id, voter: user.id }).select('acceptedAt').lean();
    return { electionId: id, voted: Boolean(p), acceptedAt: p ? p.acceptedAt : null }; // never returns the selection
  }
  const [eligible, voted] = await Promise.all([Eligibility.countDocuments({ election: id, status: 'eligible' }), Participation.countDocuments({ election: id })]);
  return { electionId: id, status: el.status, eligible, voted, turnoutPercent: eligible ? Math.round((voted / eligible) * 10000) / 100 : 0 };
}

module.exports = {
  createElection, updateElection, addPosition, addCandidate, updateCandidate, addEligibility, importEligibility,
  scheduleElection, openElection, closeElection, runScheduler,
  listElections, getElectionFor, listPositions, listCandidates, listEligibility, participationFor, loadElection,
};
