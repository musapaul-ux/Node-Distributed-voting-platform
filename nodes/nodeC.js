'use strict';
// Entry point for nodeC. Loads config/nodeC.env then starts the shared server.
const path = require('path');
const fs = require('fs');
const envFile = path.join(__dirname, '..', 'config', 'nodeC.env');
if (!fs.existsSync(envFile)) {
  console.error('Missing ' + envFile + '. Copy config/nodeC.env.example to config/nodeC.env and edit it.');
  process.exit(1);
}
require('dotenv').config({ path: envFile });
require('../src/server').start().catch((err) => { console.error('nodeC failed to start:', err.message); process.exit(1); });
