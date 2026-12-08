'use strict';
const { asyncHandler } = require('../utils/errors');
const { Election, Eligibility, Participation, AuditEvent } = require('../models');
const status = require('../distributed/status');
const reconcile = require('../distributed/reconcile');

const rx = (s) => new RegExp(s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');

exports.auditEvents = asyncHandler(async (req, res) => {
  const { page, limit, q, action } = req.valid;
  const filter = {};
  if (action) filter.action = action;
  if (q) filter.$or = [{ action: rx(q) }, { entityType: rx(q) }, { entityId: rx(q) }];
  const [items, total] = await Promise.all([
    AuditEvent.find(filter).sort({ at: -1 }).skip((page - 1) * limit).limit(limit).lean(), AuditEvent.countDocuments(filter),
  ]);
  res.json({ success: true, data: items, meta: { page, limit, total } });
});

exports.summary = asyncHandler(async (_req, res) => {
  const byStatus = await Election.aggregate([{ $group: { _id: '$status', n: { $sum: 1 } } }]);
  const counts = Object.fromEntries(byStatus.map((r) => [r._id, r.n]));
  const [eligible, voted, recent] = await Promise.all([
    Eligibility.countDocuments({ status: 'eligible' }), Participation.countDocuments(),
    AuditEvent.find({ actorRole: { $in: ['admin', 'system'] } }).sort({ at: -1 }).limit(8).select('action entityType entityId at outcome actorRole').lean(),
  ]);
  res.json({ success: true, data: { totalElections: Object.values(counts).reduce((a, b) => a + b, 0), byStatus: counts, eligibleRegistrations: eligible, participationRecords: voted, recentActions: recent } });
});

exports.nodes = asyncHandler(async (_req, res) => res.json({ success: true, data: await status.clusterOverview() }));
exports.synchronization = asyncHandler(async (_req, res) => res.json({ success: true, data: await status.syncOverview() }));
exports.reconcileReport = asyncHandler(async (req, res) => res.json({ success: true, data: await reconcile.report(req.params.id) }));
