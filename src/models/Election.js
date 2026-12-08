'use strict';
const mongoose = require('mongoose');

const STATUSES = ['draft', 'scheduled', 'open', 'closed', 'results_published'];
const TYPES = ['student_council', 'faculty', 'hall', 'referendum', 'other'];

const electionSchema = new mongoose.Schema({
  title: { type: String, required: true, trim: true, minlength: 3, maxlength: 150 },
  description: { type: String, default: '', maxlength: 2000 },
  electionType: { type: String, enum: TYPES, default: 'student_council' },
  opensAt: { type: Date, required: true },   // UTC
  closesAt: { type: Date, required: true },  // UTC
  status: { type: String, enum: STATUSES, default: 'draft', index: true },
  // Monotonic revision; replicas only apply events with a higher version (ordering safety).
  version: { type: Number, default: 1 },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  resultsPublishedAt: Date,
  resultsPublishedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  // Frozen tally captured at publication time (used for verification).
  publishedResults: { type: mongoose.Schema.Types.Mixed },
}, { timestamps: true, versionKey: false });

electionSchema.statics.STATUSES = STATUSES;
electionSchema.statics.TYPES = TYPES;
module.exports = mongoose.model('Election', electionSchema);
