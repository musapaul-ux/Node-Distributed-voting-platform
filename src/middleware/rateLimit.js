'use strict';
const rateLimit = require('express-rate-limit');
const { AppError } = require('../utils/errors');

const handler = (_req, _res, next) => next(new AppError(429, 'RATE_LIMITED', 'Too many requests. Please wait and try again.'));
const base = { standardHeaders: true, legacyHeaders: false, handler };

const loginLimiter = rateLimit({ ...base, windowMs: 15 * 60 * 1000, limit: 20 });
const ballotLimiter = rateLimit({ ...base, windowMs: 60 * 1000, limit: 20, keyGenerator: (req) => (req.user && req.user.id) || 'anon' });
const apiLimiter = rateLimit({ ...base, windowMs: 60 * 1000, limit: 600 });

module.exports = { loginLimiter, ballotLimiter, apiLimiter };
