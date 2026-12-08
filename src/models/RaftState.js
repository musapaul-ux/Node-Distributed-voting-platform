'use strict';
const mongoose = require('mongoose');

/** Single document (_id "state"): persistent Raft hard state + how far the state machine has applied. */
const schema = new mongoose.Schema({
  _id: { type: String },
  term: { type: Number, default: 0 },
  votedFor: { type: String, default: null },
  lastApplied: { type: Number, default: 0 },
}, { versionKey: false, writeConcern: { w: 1, j: true } }); // journaled: a vote must survive a crash

module.exports = mongoose.model('RaftState', schema);
