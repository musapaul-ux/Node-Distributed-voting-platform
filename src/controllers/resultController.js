'use strict';
const { asyncHandler } = require('../utils/errors');
const consensus = require('../consensus');
const results = require('../services/resultService');

exports.get = asyncHandler(async (req, res) => {
  const tally = await results.getResults(req.user, req.params.id, { isLeaderReady: consensus.isLeaderReady() });
  if (req.query.format === 'csv' && ['admin', 'auditor'].includes(req.user.role)) {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="results-${req.params.id}.csv"`);
    return res.send(results.toCsv(tally));
  }
  res.json({ success: true, data: tally });
});
exports.publish = asyncHandler(async (req, res) => {
  const tally = await results.publishResults(req.params.id, { id: req.user.id, role: req.user.role }, req.correlationId);
  res.json({ success: true, data: tally });
});
