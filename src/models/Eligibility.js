'use strict';
const mongoose = require('mongoose');

const eligibilitySchema = new mongoose.Schema({
  election: { type: mongoose.Schema.Types.ObjectId, ref: 'Election', required: true },
  voter: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  status: { type: String, enum: ['eligible', 'revoked'], default: 'eligible' },
  source: { type: String, enum: ['manual', 'import'], default: 'manual' },
  importVersion: { type: Number, default: 1 },
  validation: {
    validatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    validatedAt: Date,
    note: { type: String, maxlength: 200 },
  },
  version: { type: Number, default: 1 },
}, { timestamps: true, versionKey: false });

eligibilitySchema.index({ election: 1, voter: 1 }, { unique: true });
eligibilitySchema.index({ voter: 1, status: 1 });
module.exports = mongoose.model('Eligibility', eligibilitySchema);
