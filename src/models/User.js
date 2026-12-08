'use strict';
const mongoose = require('mongoose');

const ROLES = ['student', 'admin', 'auditor', 'operator'];

const userSchema = new mongoose.Schema({
  institutionalId: { type: String, required: true, unique: true, uppercase: true, trim: true, match: /^[A-Z0-9][A-Z0-9\-/]{3,29}$/ },
  name: { type: String, required: true, trim: true, minlength: 2, maxlength: 120 },
  email: { type: String, required: true, unique: true, lowercase: true, trim: true, match: /^[^\s@]+@[^\s@]+\.[^\s@]+$/ },
  passwordHash: { type: String, required: true, select: false },
  role: { type: String, enum: ROLES, required: true, default: 'student', index: true },
  active: { type: Boolean, default: true },
  version: { type: Number, default: 1 },
}, { timestamps: true, versionKey: false });

userSchema.statics.ROLES = ROLES;
module.exports = mongoose.model('User', userSchema);
