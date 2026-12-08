'use strict';
const crypto = require('crypto');
const { Types } = require('mongoose');

/** Deterministic ObjectId so seed scripts create the SAME user id in every node's database. */
const userIdFor = (institutionalId) =>
  new Types.ObjectId(crypto.createHash('sha256').update(`dcevs:user:${String(institutionalId).toUpperCase()}`).digest().subarray(0, 12));

module.exports = { userIdFor };
