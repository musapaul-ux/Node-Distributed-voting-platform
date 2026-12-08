'use strict';
const mongoose = require('mongoose');

const auditSchema = new mongoose.Schema({
  eventId: { type: String, required: true, unique: true },
  actor: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  actorRole: { type: String, default: 'system' },
  action: { type: String, required: true, index: true },
  entityType: { type: String, required: true },
  entityId: { type: String },
  outcome: { type: String, enum: ['success', 'failure'], default: 'success' },
  correlationId: { type: String, maxlength: 64 },
  metadata: { type: mongoose.Schema.Types.Mixed, default: {} }, // sanitized before save
  at: { type: Date, default: Date.now, index: true },
}, { versionKey: false });

module.exports = mongoose.model('AuditEvent', auditSchema);
