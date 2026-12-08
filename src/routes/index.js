'use strict';
const express = require('express');
const { authenticate, authorize, requireLeader } = require('../middleware/auth');
const { loginLimiter, ballotLimiter, apiLimiter } = require('../middleware/rateLimit');
const { schemas, validate, idParam } = require('../validators');
const auth = require('../controllers/authController');
const el = require('../controllers/electionController');
const ballots = require('../controllers/ballotController');
const results = require('../controllers/resultController');
const admin = require('../controllers/adminController');

const r = express.Router();
r.param('id', idParam);
r.use(apiLimiter);

const ADMIN = authorize('admin');
const STAFF = authorize('admin', 'auditor');
const OPS = authorize('admin', 'auditor', 'operator');
const ANY_ELECTION_VIEWER = authorize('student', 'admin', 'auditor');

// --- auth ---
r.post('/auth/login', loginLimiter, validate(schemas.login), auth.login);
r.post('/auth/logout', authenticate, requireLeader, auth.logout);
r.get('/auth/me', authenticate, auth.me);

// --- elections (reads served by any node; writes leader-only) ---
r.get('/elections', authenticate, ANY_ELECTION_VIEWER, validate(schemas.page, 'query'), el.list);
r.post('/elections', authenticate, ADMIN, requireLeader, validate(schemas.electionCreate), el.create);
r.get('/elections/:id', authenticate, ANY_ELECTION_VIEWER, el.get);
r.patch('/elections/:id', authenticate, ADMIN, requireLeader, validate(schemas.electionUpdate), el.update);
r.post('/elections/:id/schedule', authenticate, ADMIN, requireLeader, el.schedule);
r.post('/elections/:id/open', authenticate, ADMIN, requireLeader, el.open);
r.post('/elections/:id/close', authenticate, ADMIN, requireLeader, el.close);

r.get('/elections/:id/positions', authenticate, ANY_ELECTION_VIEWER, el.listPositions);
r.post('/elections/:id/positions', authenticate, ADMIN, requireLeader, validate(schemas.position), el.addPosition);
r.get('/elections/:id/candidates', authenticate, ANY_ELECTION_VIEWER, el.listCandidates);
r.post('/elections/:id/candidates', authenticate, ADMIN, requireLeader, validate(schemas.candidate), el.addCandidate);
r.patch('/candidates/:id', authenticate, ADMIN, requireLeader, validate(schemas.candidatePatch), el.updateCandidate);

r.get('/elections/:id/eligibility', authenticate, STAFF, validate(schemas.page, 'query'), el.listEligibility);
r.post('/elections/:id/eligibility', authenticate, ADMIN, requireLeader, validate(schemas.eligibilityAdd), el.addEligibility);
r.post('/elections/:id/eligibility/import', authenticate, ADMIN, requireLeader, validate(schemas.eligibilityImport), el.importEligibility);

// --- voting ---
r.post('/elections/:id/ballots', authenticate, authorize('student'), requireLeader, ballotLimiter, validate(schemas.ballot), ballots.submit);
r.get('/elections/:id/participation', authenticate, ANY_ELECTION_VIEWER, el.participation);

// --- results ---
r.get('/elections/:id/results', authenticate, ANY_ELECTION_VIEWER, results.get);
r.post('/elections/:id/results/publish', authenticate, ADMIN, requireLeader, results.publish);

// --- administration / monitoring ---
r.get('/admin/audit-events', authenticate, STAFF, validate(schemas.page, 'query'), admin.auditEvents);
r.get('/admin/summary', authenticate, STAFF, admin.summary);
r.get('/admin/users', authenticate, ADMIN, validate(schemas.page, 'query'), auth.listUsers);
r.patch('/admin/users/:id/active', authenticate, ADMIN, requireLeader, validate(schemas.userActive), auth.setActive);
r.get('/admin/nodes', authenticate, OPS, admin.nodes);
r.get('/admin/synchronization', authenticate, OPS, admin.synchronization);
r.get('/admin/reconcile/:id', authenticate, OPS, requireLeader, admin.reconcileReport);

module.exports = r;
