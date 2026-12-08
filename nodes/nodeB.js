'use strict';
// Entry point for nodeB. Loads config/nodeB.env then starts the shared server.
const path = require('path');
const fs = require('fs');
const envFile = path.join(__dirname, '..', 'config', 'nodeB.env');
if (!fs.existsSync(envFile)) {
  console.error('Missing ' + envFile + '. Copy config/nodeB.env.example to config/nodeB.env and edit it.');
  process.exit(1);
}
require('dotenv').config({ path: envFile });
require('../src/server').start().catch((err) => { console.error('nodeB failed to start:', err.message); process.exit(1); });
