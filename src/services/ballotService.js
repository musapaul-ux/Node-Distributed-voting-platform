'use strict';
const crypto = require('crypto');
const { Election, Position, Candidate, Eligibility, Participation, Ballot } = require('../models');
const { write, commit, op, auditOp, status: clusterStatus } = require('../consensus');
const { validateSelections } = require('../utils/ballotValidation');
const { AppError } = require('../utils/errors');
const audit = require('./auditService');

/**
 * Accept a ballot. It runs on the LEADER, one request at a time:
 *   open? -> eligible? -> not yet voted? -> valid selections? -> propose {participation, ballot, audit}
 * The leader waits until a MAJORITY of nodes has durably stored the entry and it is applied locally.
 * Only then is success returned. If leadership is lost mid-way the caller gets COMMIT_UNCERTAIN and
 * must check participation status rather than resubmitting blindly.
 * Because the same unique (election, voter) rule is re-checked by the state machine on every node,
 * a second ballot cannot be applied anywhere even in a pathological leader overlap.
 */
async function submitBallot({ electionId, voter, selections, correlationId }) {
  try {
    return await write(async () => {
      const now = new Date();
      const election = await Election.findById(electionId);
      if (!election) throw new AppError(404, 'ELECTION_NOT_FOUND', 'Election not found');
      if (election.status !== 'open' || now < election.opensAt || now >= election.closesAt) throw new AppError(409, 'ELECTION_NOT_OPEN', 'This election is not open for voting');
      if (!(await Eligibility.exists({ election: electionId, voter: voter.id, status: 'eligible' }))) throw new AppError(403, 'NOT_ELIGIBLE', 'You are not eligible to vote in this election');
      if (await Participation.exists({ election: electionId, voter: voter.id })) throw new AppError(409, 'ALREADY_VOTED', 'Your ballot for this election has already been recorded');

      const [positions, candidates] = await Promise.all([Position.find({ election: electionId }).lean(), Candidate.find({ election: electionId }).lean()]);
      const check = validateSelections(positions, candidates, selections);
      if (!check.valid) throw new AppError(422, 'INVALID_BALLOT', 'Ballot is not valid', check.errors.map((m) => ({ message: m })));

      const participation = new Participation({ election: electionId, voter: voter.id, acceptedAt: now, correlationId });
      const submittedAt = new Date(Math.floor(now.getTime() / 60000) * 60000); // coarsened for privacy
      const ballot = new Ballot({ ballotId: crypto.randomUUID(), election: electionId, selections: check.selections, submittedAt });
      await participation.validate(); await ballot.validate();

      const result = await commit([
        op('participation', participation), op('ballot', ballot),
        auditOp({ actor: voter, action: 'ballot.accepted', entityType: 'Election', entityId: electionId, correlationId }),
      ], { correlationId });
      if (result.outcome === 'duplicate') throw new AppError(409, 'ALREADY_VOTED', 'Your ballot for this election has already been recorded');

      return { status: 'committed', electionId: String(electionId), acceptedAt: participation.acceptedAt, correlationId, replicated: !clusterStatus().degraded };
    });
  } catch (err) {
    if (err instanceof AppError && ['ALREADY_VOTED', 'NOT_ELIGIBLE', 'ELECTION_NOT_OPEN', 'INVALID_BALLOT'].includes(err.code)) {
      await audit.recordLocal({ actor: voter, action: 'ballot.rejected', entityType: 'Election', entityId: electionId, outcome: 'failure', correlationId, metadata: { reason: err.code } }).catch(() => {});
    }
    throw err;
  }
}

module.exports = { submitBallot };
