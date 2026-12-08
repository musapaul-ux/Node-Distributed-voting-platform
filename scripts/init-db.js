'use strict';
// Creates collections and synchronises indexes for one node's logical database.
// Usage: npm run init:db -- nodeA
require('./_env');
const mongoose = require('mongoose');
const models = require('../src/models');
(async () => {
  await mongoose.connect(process.env.MONGODB_URI);
  for (const [name, m] of Object.entries(models)) {
    try { await m.createCollection(); } catch (e) { if (e.codeName !== 'NamespaceExists') throw e; }
    await m.syncIndexes();
    console.log('indexes ready:', name);
  }
  await mongoose.disconnect();
})().catch((e) => { console.error(e.message); process.exit(1); });
