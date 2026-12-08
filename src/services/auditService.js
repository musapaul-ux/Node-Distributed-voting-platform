'use strict';
const crypto = require('crypto');
const { AuditEvent } = require('../models');
const { sanitizeMetadata } = require('../utils/sanitize');

/**
 * NODE-LOCAL audit record for events that do not change replicated state (logins, rejected ballots).
 * State-changing events use consensus/commands.auditOp so they replicate with the change itself.
 */
async function recordLocal({ actor, action, entityType, entityId, outcome = 'success', correlationId, metadata = {} }) {
  await AuditEvent.create({
    eventId: crypto.randomUUID(), actor: actor && actor.id ? actor.id : undefined, actorRole: actor && actor.role ? actor.role : 'system',
    action, entityType, entityId: entityId ? String(entityId) : undefined, outcome, correlationId, metadata: sanitizeMetadata(metadata),
  });
}

module.exports = { recordLocal };
