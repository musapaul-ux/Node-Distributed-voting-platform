'use strict';
const { Election, Position, Candidate, Eligibility, Participation, Ballot } = require('../models');
const { write, commit, op, auditOp } = require('../consensus');
const { AppError } = require('../utils/errors');

const COUNTING_RULE =
  'Each committed ballot adds one vote to every candidate selected on it. Abstentions add nothing. ' +
  'Totals are computed from committed Ballot records on the coordinator, never from replica counters. ' +
  'Results report vote totals per candidate; no winner is declared automatically.';

/** Tally from committed Ballot records in this node's replicated state (call on the ready leader for authoritative totals). */
async function computeTally(electionId) {
  const sess = (q) => q;
  const election = await sess(Election.findById(electionId));
  if (!election) throw new AppError(404, 'ELECTION_NOT_FOUND', 'Election not found');
  const [positions, candidates, rows, ballots, participations, eligible] = await Promise.all([
    sess(Position.find({ election: electionId }).lean()),
    sess(Candidate.find({ election: electionId }).lean()),
    sess(Ballot.aggregate([
      { $match: { election: election._id, state: 'committed' } }, { $unwind: '$selections' },
      { $group: { _id: { p: '$selections.position', c: '$selections.candidate' }, votes: { $sum: 1 } } },
    ])),
    sess(Ballot.countDocuments({ election: electionId, state: 'committed' })),
    sess(Participation.countDocuments({ election: electionId })),
    sess(Eligibility.countDocuments({ election: electionId, status: 'eligible' })),
  ]);
  const votes = new Map(rows.map((r) => [`${r._id.p}:${r._id.c}`, r.votes]));
  const result = positions.map((p) => {
    const cands = candidates.filter((c) => String(c.position) === String(p._id))
      .map((c) => ({ candidateId: String(c._id), name: c.name, status: c.status, votes: votes.get(`${p._id}:${c._id}`) || 0 }))
      .sort((a, b) => b.votes - a.votes || a.name.localeCompare(b.name));
    return { positionId: String(p._id), title: p.title, maxSelections: p.maxSelections, totalVotes: cands.reduce((s, c) => s + c.votes, 0), candidates: cands };
  });
  return {
    electionId: String(electionId), title: election.title, computedAt: new Date().toISOString(), countingRule: COUNTING_RULE,
    ballotsCounted: ballots, participationRecords: participations, eligibleVoters: eligible,
    turnoutPercent: eligible ? Math.round((participations / eligible) * 10000) / 100 : 0,
    // If these differ, a ballot or participation record is missing: flag for audit.
    integrityOk: ballots === participations,
    positions: result,
  };
}

async function getResults(user, electionId, { isLeaderReady }) {
  const el = await Election.findById(electionId).lean();
  if (!el) throw new AppError(404, 'ELECTION_NOT_FOUND', 'Election not found');
  const published = el.status === 'results_published' && el.publishedResults;

  if (user.role === 'student') {
    if (!published) throw new AppError(403, 'RESULTS_NOT_PUBLISHED', 'Results have not been published yet');
    return { ...el.publishedResults, published: true, publishedAt: el.resultsPublishedAt };
  }
  if (!['admin', 'auditor'].includes(user.role)) throw new AppError(403, 'FORBIDDEN', 'You do not have permission to view results');
  if (published) return { ...el.publishedResults, published: true, publishedAt: el.resultsPublishedAt };
  if (el.status !== 'closed') throw new AppError(403, 'RESULTS_NOT_AVAILABLE', 'Results are not available while voting is open or before it starts');
  if (!isLeaderReady) throw new AppError(503, 'NOT_LEADER', 'Provisional totals are computed only on the current leader');
  return { ...(await computeTally(electionId)), published: false };
}

const publishResults = (electionId, actor, correlationId) => write(async () => {
  const el = await Election.findById(electionId);
  if (!el) throw new AppError(404, 'ELECTION_NOT_FOUND', 'Election not found');
  if (el.status !== 'closed') throw new AppError(409, 'INVALID_STATE', 'Results can only be published for a closed election');
  const tally = await computeTally(electionId);
  if (!tally.integrityOk) throw new AppError(409, 'INTEGRITY_CHECK_FAILED', 'Ballot and participation counts disagree; publication blocked pending audit');
  el.status = 'results_published'; el.publishedResults = tally; el.resultsPublishedAt = new Date(); el.resultsPublishedBy = actor.id; el.version += 1;
  await commit([op('election', el), auditOp({ actor, action: 'results.publish', entityType: 'Election', entityId: el._id, correlationId, metadata: { ballotsCounted: tally.ballotsCounted } })], { correlationId });
  return tally;
});

function toCsv(tally) {
  const esc = (v) => { let t = String(v); if (/^[=+\-@\t\r]/.test(t)) t = `'${t}`; return `"${t.replace(/"/g, '""')}"`; }; // neutralise spreadsheet formula injection
  const lines = [['Position', 'Candidate', 'Votes'].map(esc).join(',')];
  for (const p of tally.positions) for (const c of p.candidates) lines.push([p.title, c.name, c.votes].map(esc).join(','));
  lines.push('', ['Ballots counted', tally.ballotsCounted].map(esc).join(','), ['Eligible voters', tally.eligibleVoters].map(esc).join(','), ['Turnout %', tally.turnoutPercent].map(esc).join(','));
  return lines.join('\n');
}

module.exports = { computeTally, getResults, publishResults, toCsv, COUNTING_RULE };
