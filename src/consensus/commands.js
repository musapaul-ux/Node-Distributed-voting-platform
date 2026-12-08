'use strict';
const crypto = require('crypto');
const { Types } = require('mongoose');
const { AuditEvent } = require('../models');
const { sanitizeMetadata } = require('../utils/sanitize');

const STRIP = ['createdAt', 'updatedAt', '__v'];

/** Plain JSON copy of a mongoose document, ready to travel inside a log entry. */
function serialize(doc) {
  const o = JSON.parse(JSON.stringify(typeof doc.toObject === 'function' ? doc.toObject() : doc));
  STRIP.forEach((k) => delete o[k]);
  return o;
}

/** One idempotent "upsert this entity" operation. */
const op = (entity, doc) => ({ entity, doc: serialize(doc) });

/** Audit events that describe state changes travel in the same command, so every node holds the same audit trail. */
function auditOp({ actor, action, entityType, entityId, outcome = 'success', correlationId, metadata = {} }) {
  return op('audit', new AuditEvent({
    _id: new Types.ObjectId(), eventId: crypto.randomUUID(),
    actor: actor && actor.id ? actor.id : undefined, actorRole: actor && actor.role ? actor.role : 'system',
    action, entityType, entityId: entityId ? String(entityId) : undefined, outcome, correlationId,
    metadata: sanitizeMetadata(metadata), at: new Date(),
  }));
}

module.exports = { serialize, op, auditOp };
