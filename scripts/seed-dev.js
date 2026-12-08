'use strict';
// DEVELOPMENT ONLY. Creates demo accounts with a publicly documented password in EVERY node's database.
// Refuses to run when NODE_ENV=production. Change/delete these accounts for any real use.
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const { User } = require('../src/models');
const { userIdFor } = require('../src/utils/ids');
const { nodeConfigs } = require('./_nodes');

const DEV_PASSWORD = 'ChangeMe!Dev2026';
const accounts = [
  ['ADMIN001', 'Dev Admin', 'admin@campus.local', 'admin'], ['AUDIT001', 'Dev Auditor', 'auditor@campus.local', 'auditor'],
  ['OPS001', 'Dev Operator', 'operator@campus.local', 'operator'], ['STU001', 'Student One', 'stu001@campus.local', 'student'],
  ['STU002', 'Student Two', 'stu002@campus.local', 'student'], ['STU003', 'Student Three', 'stu003@campus.local', 'student'],
];
(async () => {
  if (process.env.NODE_ENV === 'production') throw new Error('seed:dev refuses to run in production');
  const hash = await bcrypt.hash(DEV_PASSWORD, 10);
  for (const n of nodeConfigs()) {
    const conn = await mongoose.createConnection(n.uri).asPromise();
    const U = conn.model('User', User.schema);
    for (const [institutionalId, name, email, role] of accounts) {
      const r = await U.updateOne({ institutionalId }, { $setOnInsert: { _id: userIdFor(institutionalId), institutionalId, name, email, role, passwordHash: hash, active: true, version: 1 } }, { upsert: true });
      console.log(`${n.nodeId}: ${r.upsertedCount ? 'created' : 'exists '} ${institutionalId} (${role})`);
    }
    await conn.close();
  }
  console.log(`\nDEV password for all demo accounts: ${DEV_PASSWORD}  (development only - never reuse)`);
})().catch((e) => { console.error(e.message); process.exit(1); });
