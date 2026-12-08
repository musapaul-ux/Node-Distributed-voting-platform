'use strict';
const { asyncHandler } = require('../utils/errors');
const svc = require('../services/electionService');

const ok = (res, data, status = 200, meta) => res.status(status).json({ success: true, data, ...(meta ? { meta } : {}) });
const actor = (req) => ({ id: req.user.id, role: req.user.role });

exports.list = asyncHandler(async (req, res) => {
  const { items, total } = await svc.listElections(req.user, req.valid);
  ok(res, items, 200, { page: req.valid.page, limit: req.valid.limit, total });
});
exports.get = asyncHandler(async (req, res) => ok(res, await svc.getElectionFor(req.user, req.params.id)));
exports.create = asyncHandler(async (req, res) => ok(res, await svc.createElection(req.valid, actor(req), req.correlationId), 201));
exports.update = asyncHandler(async (req, res) => ok(res, await svc.updateElection(req.params.id, req.valid, actor(req), req.correlationId)));
exports.schedule = asyncHandler(async (req, res) => ok(res, await svc.scheduleElection(req.params.id, actor(req), req.correlationId)));
exports.open = asyncHandler(async (req, res) => ok(res, await svc.openElection(req.params.id, actor(req), req.correlationId)));
exports.close = asyncHandler(async (req, res) => ok(res, await svc.closeElection(req.params.id, actor(req), req.correlationId)));

exports.listPositions = asyncHandler(async (req, res) => ok(res, await svc.listPositions(req.user, req.params.id)));
exports.addPosition = asyncHandler(async (req, res) => ok(res, await svc.addPosition(req.params.id, req.valid, actor(req), req.correlationId), 201));
exports.listCandidates = asyncHandler(async (req, res) => ok(res, await svc.listCandidates(req.user, req.params.id)));
exports.addCandidate = asyncHandler(async (req, res) => ok(res, await svc.addCandidate(req.params.id, req.valid, actor(req), req.correlationId), 201));
exports.updateCandidate = asyncHandler(async (req, res) => ok(res, await svc.updateCandidate(req.params.id, req.valid, actor(req), req.correlationId)));

exports.listEligibility = asyncHandler(async (req, res) => {
  const { items, total } = await svc.listEligibility(req.params.id, req.valid);
  ok(res, items, 200, { page: req.valid.page, limit: req.valid.limit, total });
});
exports.addEligibility = asyncHandler(async (req, res) => ok(res, await svc.addEligibility(req.params.id, req.valid.institutionalIds, actor(req), req.correlationId), 201));
exports.importEligibility = asyncHandler(async (req, res) => ok(res, await svc.importEligibility(req.params.id, req.valid.students, actor(req), req.correlationId), 201));
exports.participation = asyncHandler(async (req, res) => ok(res, await svc.participationFor(req.user, req.params.id)));
