'use strict';
// Loads config/<node>.env for single-node utility scripts. Usage: node scripts/x.js [nodeA]
const path = require('path');
const fs = require('fs');
const node = process.argv[2] && /^node[A-Z]$/.test(process.argv[2]) ? process.argv[2] : 'nodeA';
const file = path.join(__dirname, '..', 'config', `${node}.env`);
if (!fs.existsSync(file)) { console.error(`Missing ${file}. Copy ${node}.env.example first.`); process.exit(1); }
require('dotenv').config({ path: file });
module.exports = { node };
