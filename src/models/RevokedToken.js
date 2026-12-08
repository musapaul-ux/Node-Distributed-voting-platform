'use strict';
const mongoose = require('mongoose');

const revokedSchema = new mongoose.Schema({
  jti: { type: String, required: true, unique: true },
  expiresAt: { type: Date, required: true, index: { expireAfterSeconds: 0 } }, // TTL cleanup
}, { versionKey: false });

module.exports = mongoose.model('RevokedToken', revokedSchema);
