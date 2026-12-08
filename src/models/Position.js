'use strict';
const mongoose = require('mongoose');

const positionSchema = new mongoose.Schema({
  election: { type: mongoose.Schema.Types.ObjectId, ref: 'Election', required: true, index: true },
  title: { type: String, required: true, trim: true, minlength: 2, maxlength: 120 },
  description: { type: String, default: '', maxlength: 1000 },
  maxSelections: { type: Number, default: 1, min: 1, max: 10 },
  status: { type: String, enum: ['active', 'withdrawn'], default: 'active' },
  version: { type: Number, default: 1 },
}, { timestamps: true, versionKey: false });

positionSchema.index({ election: 1, title: 1 }, { unique: true });
module.exports = mongoose.model('Position', positionSchema);
