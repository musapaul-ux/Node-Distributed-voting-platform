'use strict';
// Entry point for nodeA. Loads config/nodeA.env then starts the shared server.
const path = require('path');
const fs = require('fs');
const envFile = path.join(__dirname, '..', 'config', 'nodeA.env');
if (!fs.existsSync(envFile)) {
  console.error('Missing ' + envFile + '. Copy config/nodeA.env.example to config/nodeA.env and edit it.');
  process.exit(1);
}
require('dotenv').config({ path: envFile });
require('../src/server').start().catch((err) => { console.error('nodeA failed to start:', err.message); process.exit(1); });
