'use strict';
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { Types } = require('mongoose');
const config = require('../config');
const { User, RevokedToken } = require('../models');
const { AppError } = require('../utils/errors');
const { write, commit, op, auditOp } = require('../consensus');
const audit = require('./auditService');

// Compared against when the user is unknown, so timing does not reveal valid accounts.
const DUMMY_HASH = bcrypt.hashSync('dummy-password-for-timing', 10);
const hashPassword = (pw) => bcrypt.hash(pw, config.bcryptCost);
const publicUser = (u) => ({ id: String(u._id), institutionalId: u.institutionalId, name: u.name, email: u.email, role: u.role, active: u.active });

/** Login only reads replicated accounts, so ANY node can serve it (also during an election). */
async function login({ identifier, password }, correlationId) {
  const id = identifier.trim();
  const user = await User.findOne({ $or: [{ institutionalId: id.toUpperCase() }, { email: id.toLowerCase() }] }).select('+passwordHash');
  const ok = await bcrypt.compare(password, user ? user.passwordHash : DUMMY_HASH);
  if (!user || !ok || !user.active) {
    await audit.recordLocal({ actor: user ? { id: user._id, role: user.role } : null, action: 'auth.login', entityType: 'User', entityId: user && user._id, outcome: 'failure', correlationId, metadata: { reason: !user || !ok ? 'bad_credentials' : 'inactive' } }).catch(() => {});
    throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid credentials');
  }
  const token = jwt.sign({ role: user.role, name: user.name, iid: user.institutionalId }, config.jwtSecret, {
    algorithm: 'HS256', subject: String(user._id), expiresIn: config.jwtExpiresIn, jwtid: crypto.randomUUID(),
  });
  await audit.recordLocal({ actor: { id: user._id, role: user.role }, action: 'auth.login', entityType: 'User', entityId: user._id, correlationId }).catch(() => {});
  return { token, user: publicUser(user) };
}

/** Revocation is replicated, so a logged-out token stays dead after a failover. */
function logout(claims, actor, correlationId) {
  return write(async () => {
    const rev = new RevokedToken({ jti: claims.jti, expiresAt: new Date(claims.exp * 1000) });
    await commit([op('revoked', rev), auditOp({ actor, action: 'auth.logout', entityType: 'User', entityId: actor.id, correlationId })], { correlationId });
  });
}

function setUserActive(userId, active, actor, correlationId) {
  return write(async () => {
    const user = await User.findById(userId);
    if (!user) throw new AppError(404, 'USER_NOT_FOUND', 'User not found');
    if (String(user._id) === String(actor.id) && !active) throw new AppError(409, 'SELF_DEACTIVATION', 'You cannot deactivate your own account');
    user.active = active; user.version += 1;
    await commit([op('user', user), auditOp({ actor, action: active ? 'user.activate' : 'user.deactivate', entityType: 'User', entityId: user._id, correlationId })], { correlationId });
    return user;
  });
}

module.exports = { login, logout, setUserActive, hashPassword, publicUser, newId: () => new Types.ObjectId() };
