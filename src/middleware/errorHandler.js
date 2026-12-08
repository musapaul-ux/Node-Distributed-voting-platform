'use strict';
const { ZodError } = require('zod');
const mongoose = require('mongoose');
const logger = require('../utils/logger');
const { AppError } = require('../utils/errors');

const notFound = (req, _res, next) => next(new AppError(404, 'NOT_FOUND', `Route ${req.method} ${req.path} not found`));

// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, _next) {
  let status = 500, code = 'INTERNAL_ERROR', message = 'An unexpected error occurred', details;

  if (err instanceof AppError) { status = err.status; code = err.code; message = err.message; details = err.details; }
  else if (err instanceof ZodError) {
    status = 422; code = 'VALIDATION_FAILED'; message = 'Request validation failed';
    details = err.issues.map((i) => ({ field: i.path.join('.'), message: i.message }));
  } else if (err instanceof mongoose.Error.ValidationError) {
    status = 422; code = 'VALIDATION_FAILED'; message = 'Request validation failed';
    details = Object.values(err.errors).map((e) => ({ field: e.path, message: e.message }));
  } else if (err instanceof mongoose.Error.CastError) { status = 400; code = 'BAD_ID'; message = 'Invalid identifier'; }
  else if (err.type === 'entity.parse.failed') { status = 400; code = 'BAD_JSON'; message = 'Malformed JSON body'; }
  else if (err.type === 'entity.too.large') { status = 413; code = 'PAYLOAD_TOO_LARGE'; message = 'Request body too large'; }
  else if (err.code === 11000) { status = 409; code = 'DUPLICATE'; message = 'A record with the same unique value already exists'; }
  else if (['MongoNetworkError', 'MongoServerSelectionError', 'MongoNetworkTimeoutError'].includes(err.name)) {
    status = 503; code = 'DATABASE_UNAVAILABLE'; message = 'The service is temporarily unavailable. Please try again.';
  }

  if (status >= 500) logger.error({ err, correlationId: req.correlationId, path: req.path }, 'request failed');
  res.status(status).json({ success: false, error: { code, message, details, correlationId: req.correlationId } });
}

module.exports = { notFound, errorHandler };
