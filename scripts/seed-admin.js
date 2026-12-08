'use strict';
// Controlled creation of a privileged account (admin/auditor/operator) in EVERY node's database
// (accounts are cluster data; the id is derived from the institutional ID so all nodes agree).
// PowerShell:
//   $env:SEED_ID="ADMIN001"; $env:SEED_EMAIL="admin@uni.ac.ug"; $env:SEED_NAME="Election Admin"; $env:SEED_PASSWORD="<12+ chars>"; $env:SEED_ROLE="admin"; npm run seed:admin
// Separate computers: run it on each computer with SEED_NODES=<that node id> and the SAME values.
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const { User } = require('../src/models');
const { userIdFor } = require('../src/utils/ids');
const { nodeConfigs } = require('./_nodes');

(async () => {
  const { SEED_ID, SEED_EMAIL, SEED_NAME, SEED_PASSWORD, SEED_ROLE = 'admin' } = process.env;
  if (!SEED_ID || !SEED_EMAIL || !SEED_NAME || !SEED_PASSWORD) throw new Error('Set SEED_ID, SEED_EMAIL, SEED_NAME, SEED_PASSWORD (and optionally SEED_ROLE)');
  if (!['admin', 'auditor', 'operator'].includes(SEED_ROLE)) throw new Error('SEED_ROLE must be admin, auditor or operator');
  if (SEED_PASSWORD.length < 12) throw new Error('Password must be at least 12 characters');
  const passwordHash = await bcrypt.hash(SEED_PASSWORD, 12);
  for (const n of nodeConfigs()) {
    const conn = await mongoose.createConnection(n.uri).asPromise();
    const U = conn.model('User', User.schema);
    if (await U.exists({ $or: [{ institutionalId: SEED_ID.toUpperCase() }, { email: SEED_EMAIL.toLowerCase() }] })) { console.log(`${n.nodeId}: already exists, skipped`); }
    else { await U.create({ _id: userIdFor(SEED_ID), institutionalId: SEED_ID, name: SEED_NAME, email: SEED_EMAIL, role: SEED_ROLE, passwordHash }); console.log(`${n.nodeId}: created ${SEED_ROLE} ${SEED_ID.toUpperCase()}`); }
    await conn.close();
  }
})().catch((e) => { console.error(e.message); process.exit(1); });
