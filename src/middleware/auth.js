'use strict';
const jwt = require('jsonwebtoken');
const config = require('../config');
const { AppError, asyncHandler } = require('../utils/errors');
const { User, RevokedToken } = require('../models');
const consensus = require('../consensus');

const authenticate = asyncHandler(async (req, _res, next) => {
  const [scheme, token] = (req.headers.authorization || '').split(' ');
  if (scheme !== 'Bearer' || !token) throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required');
  let claims;
  try { claims = jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'] }); }
  catch { throw new AppError(401, 'TOKEN_INVALID', 'Your session has expired. Please sign in again.'); }
  if (await RevokedToken.exists({ jti: claims.jti })) throw new AppError(401, 'TOKEN_REVOKED', 'Your session has ended. Please sign in again.');
  // Accounts are replicated to every node, so any node can check that the account is still active.
  const user = await User.findById(claims.sub);
  if (!user || !user.active) throw new AppError(401, 'ACCOUNT_DISABLED', 'This account is not active');
  req.user = { id: String(user._id), role: user.role, name: user.name, institutionalId: user.institutionalId };
  req.tokenClaims = claims;
  next();
});

const authorize = (...roles) => (req, _res, next) =>
  roles.includes(req.user && req.user.role) ? next() : next(new AppError(403, 'FORBIDDEN', 'You do not have permission to perform this action'));

/** State-changing requests are only handled by the elected, caught-up leader. Followers answer 503 + leader hint. */
const requireLeader = (_req, _res, next) => (consensus.isLeaderReady() ? next() : next(consensus.notLeaderError()));

module.exports = { authenticate, authorize, requireLeader };
