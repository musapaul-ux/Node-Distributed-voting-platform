'use strict';
const { Election, Position, Candidate, Eligibility, Participation, Ballot, User, AuditEvent, RevokedToken } = require('../models');
const logger = require('../utils/logger');
const { upsertDoc } = require('./upsert');

const MODELS = { election: Election, position: Position, candidate: Candidate, eligibility: Eligibility, participation: Participation, ballot: Ballot, user: User, audit: AuditEvent, revoked: RevokedToken };

/**
 * The replicated state machine. Runs on EVERY node for every committed entry, in log order.
 * Business-level problems are recorded as outcomes (never thrown), so they cannot stall the node;
 * only infrastructure faults throw, and Raft retries those.
 */
async function apply(entry) {
  const cmd = entry.command;
  if (!cmd || cmd.type === 'noop') return { outcome: 'noop' };
  if (cmd.type !== 'ops') { logger.error({ index: entry.index }, 'unknown command type skipped'); return { outcome: 'unknown' }; }

  // Database-level one-vote guard, evaluated identically on every node:
  // if this election/voter pair already has a DIFFERENT participation record, the whole command is rejected.
  for (const o of cmd.ops) {
    if (o.entity !== 'participation') continue;
    const existing = await Participation.findOne({ election: o.doc.election, voter: o.doc.voter }).select('_id').lean();
    if (existing && String(existing._id) !== String(o.doc._id)) return { outcome: 'duplicate' };
  }

  const outcomes = [], errors = [];
  for (const o of cmd.ops) {
    const Model = MODELS[o.entity];
    if (!Model) { outcomes.push('unknown_entity'); continue; }
    const r = await upsertDoc(Model, o.doc);
    outcomes.push(r.outcome);
    if (r.error) errors.push(`${o.entity}: ${r.error}`);
  }
  if (errors.length) logger.error({ index: entry.index, errors }, 'log entry could not be applied (data error); skipped identically on every node');
  else if (outcomes.includes('conflict')) logger.warn({ index: entry.index, outcomes }, 'log entry had a unique-key conflict (skipped deterministically)');
  return { outcome: 'applied', outcomes, errors };
}

module.exports = { apply };
