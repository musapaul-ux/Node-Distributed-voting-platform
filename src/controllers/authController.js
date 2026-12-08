'use strict';
const { asyncHandler } = require('../utils/errors');
const authService = require('../services/authService');
const { User } = require('../models');

exports.login = asyncHandler(async (req, res) => {
  const data = await authService.login(req.valid, req.correlationId);
  res.json({ success: true, data });
});
exports.logout = asyncHandler(async (req, res) => {
  await authService.logout(req.tokenClaims, { id: req.user.id, role: req.user.role }, req.correlationId);
  res.json({ success: true, data: { loggedOut: true } });
});
exports.me = asyncHandler(async (req, res) => res.json({ success: true, data: req.user }));

exports.listUsers = asyncHandler(async (req, res) => {
  const { page, limit, q } = req.valid;
  const filter = q ? { $or: [{ institutionalId: new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') }, { name: new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') }] } : {};
  const [items, total] = await Promise.all([User.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(), User.countDocuments(filter)]);
  res.json({ success: true, data: items.map(authService.publicUser), meta: { page, limit, total } });
});
exports.setActive = asyncHandler(async (req, res) => {
  const user = await authService.setUserActive(req.params.id, req.valid.active, { id: req.user.id, role: req.user.role }, req.correlationId);
  res.json({ success: true, data: authService.publicUser(user) });
});
