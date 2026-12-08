'use strict';
const mongoose = require('mongoose');

const candidateSchema = new mongoose.Schema({
  election: { type: mongoose.Schema.Types.ObjectId, ref: 'Election', required: true, index: true },
  position: { type: mongoose.Schema.Types.ObjectId, ref: 'Position', required: true, index: true },
  name: { type: String, required: true, trim: true, minlength: 2, maxlength: 120 },
  manifesto: { type: String, default: '', maxlength: 3000 },
  photoUrl: { type: String, trim: true, maxlength: 500 },
  status: { type: String, enum: ['active', 'withdrawn'], default: 'active' },
  version: { type: Number, default: 1 },
}, { timestamps: true, versionKey: false });

candidateSchema.index({ position: 1, name: 1 }, { unique: true });
module.exports = mongoose.model('Candidate', candidateSchema);
