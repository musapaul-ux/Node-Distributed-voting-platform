'use strict';
// Utility-script helper: finds every config/node*.env and returns { nodeId, uri }.
// Users are replicated cluster data, so seed scripts must write the SAME user (same _id) to EVERY node's database.
const path = require('path');
const fs = require('fs');
const dotenv = require('dotenv');

function nodeConfigs() {
  const dir = path.join(__dirname, '..', 'config');
  const only = (process.env.SEED_NODES || '').split(',').map((s) => s.trim()).filter(Boolean);
  const found = fs.readdirSync(dir).filter((f) => /^node[A-Z]\.env$/.test(f)).map((f) => {
    const env = dotenv.parse(fs.readFileSync(path.join(dir, f)));
    return { nodeId: env.NODE_ID || f.replace('.env', ''), uri: env.MONGODB_URI };
  }).filter((n) => n.uri && (!only.length || only.includes(n.nodeId)));
  if (!found.length) { console.error('No config/node*.env files found. Copy the .env.example files first.'); process.exit(1); }
  return found;
}
module.exports = { nodeConfigs };
