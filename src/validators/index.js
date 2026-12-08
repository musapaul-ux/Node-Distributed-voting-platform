'use strict';
const { z } = require('zod');
const { AppError } = require('../utils/errors');

const objectId = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid identifier');
const instId = z.string().trim().toUpperCase().regex(/^[A-Z0-9][A-Z0-9\-/]{3,29}$/, 'Institutional ID must be 4-30 letters, digits, - or /');
const email = z.string().trim().toLowerCase().email().max(160);
const TYPES = ['student_council', 'faculty', 'hall', 'referendum', 'other'];

const electionBase = z.object({
  title: z.string().trim().min(3).max(150),
  description: z.string().trim().max(2000).default(''),
  electionType: z.enum(TYPES).default('student_council'),
  opensAt: z.coerce.date(),
  closesAt: z.coerce.date(),
});

const schemas = {
  login: z.object({ identifier: z.string().trim().min(1).max(160), password: z.string().min(1).max(200) }),
  electionCreate: electionBase.refine((v) => v.closesAt > v.opensAt, { path: ['closesAt'], message: 'Closing time must be after opening time' })
    .refine((v) => v.closesAt > new Date(), { path: ['closesAt'], message: 'Closing time must be in the future' }),
  electionUpdate: electionBase.partial().refine((v) => Object.keys(v).length > 0, { message: 'No fields to update' }),
  position: z.object({ title: z.string().trim().min(2).max(120), description: z.string().trim().max(1000).default(''), maxSelections: z.number().int().min(1).max(10).default(1) }),
  candidate: z.object({
    positionId: objectId, name: z.string().trim().min(2).max(120), manifesto: z.string().trim().max(3000).default(''),
    photoUrl: z.string().trim().url().max(500).regex(/^https?:\/\//, 'Photo URL must be http(s)').optional(),
  }),
  candidatePatch: z.object({
    name: z.string().trim().min(2).max(120), manifesto: z.string().trim().max(3000),
    photoUrl: z.string().trim().url().max(500).regex(/^https?:\/\//).nullable(), status: z.enum(['active', 'withdrawn']),
  }).partial().refine((v) => Object.keys(v).length > 0, { message: 'No fields to update' }),
  eligibilityAdd: z.object({ institutionalIds: z.array(instId).min(1).max(500) }),
  eligibilityImport: z.object({
    students: z.array(z.object({ institutionalId: instId, name: z.string().trim().min(2).max(120), email, password: z.string().min(12).max(100).optional() })).min(1).max(300),
  }),
  ballot: z.object({
    selections: z.array(z.object({ positionId: objectId, candidateIds: z.array(objectId).max(10) })).min(1).max(50),
  }),
  userActive: z.object({ active: z.boolean() }),
  page: z.object({ page: z.coerce.number().int().min(1).default(1), limit: z.coerce.number().int().min(1).max(100).default(20), q: z.string().trim().max(100).optional(), status: z.string().trim().max(30).optional(), action: z.string().trim().max(60).optional() }),
};

/** validate(schema, 'body'|'query') -> req.valid = parsed value */
const validate = (schema, source = 'body') => (req, _res, next) => {
  const r = schema.safeParse(req[source]);
  if (!r.success) return next(r.error);
  req.valid = r.data;
  next();
};

const idParam = (req, _res, next, val) => (/^[a-f\d]{24}$/i.test(val) ? next() : next(new AppError(400, 'BAD_ID', 'Invalid identifier')));

module.exports = { schemas, validate, idParam, objectId };
