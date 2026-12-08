'use strict';
const mongoose = require('mongoose');

/** The replicated log. Each entry is a deterministic command applied identically on every node. */
const schema = new mongoose.Schema({
  index: { type: Number, required: true, unique: true },
  term: { type: Number, required: true },
  command: { type: mongoose.Schema.Types.Mixed, required: true },
}, { versionKey: false, minimize: false, writeConcern: { w: 1, j: true } });

module.exports = mongoose.model('RaftLog', schema);
