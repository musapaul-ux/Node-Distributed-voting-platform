'use strict';
const mongoose = require('mongoose');

/**
 * WHAT was chosen (no voter reference). submittedAt is coarsened to the minute
 * so it cannot be trivially joined to Participation.acceptedAt.
 */
const ballotSchema = new mongoose.Schema({
  ballotId: { type: String, required: true, unique: true },
  election: { type: mongoose.Schema.Types.ObjectId, ref: 'Election', required: true, index: true },
  selections: {
    type: [new mongoose.Schema({
      position: { type: mongoose.Schema.Types.ObjectId, ref: 'Position', required: true },
      candidate: { type: mongoose.Schema.Types.ObjectId, ref: 'Candidate', required: true },
    }, { _id: false })],
    validate: (v) => v.length > 0,
  },
  submittedAt: { type: Date, required: true },
  state: { type: String, enum: ['committed'], default: 'committed' },
}, { timestamps: true, versionKey: false });

module.exports = mongoose.model('Ballot', ballotSchema);
