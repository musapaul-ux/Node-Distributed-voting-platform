'use strict';
const mongoose = require('mongoose');

/**
 * WHO voted (not WHAT they chose). Kept apart from Ballot for privacy.
 * The unique (election, voter) index is the database-level one-vote-per-election rule.
 */
const participationSchema = new mongoose.Schema({
  election: { type: mongoose.Schema.Types.ObjectId, ref: 'Election', required: true },
  voter: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  status: { type: String, enum: ['committed'], default: 'committed' },
  acceptedAt: { type: Date, required: true },
  correlationId: { type: String, maxlength: 64 },
}, { timestamps: true, versionKey: false });

participationSchema.index({ election: 1, voter: 1 }, { unique: true });
module.exports = mongoose.model('Participation', participationSchema);
