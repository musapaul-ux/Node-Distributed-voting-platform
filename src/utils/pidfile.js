'use strict';
const fs = require('fs');
const path = require('path');

/** Each node records its process id in .pids/<nodeId>.pid so the control service can stop it later. */
const dir = path.join(__dirname, '..', '..', '.pids');
const file = (nodeId) => path.join(dir, `${nodeId}.pid`);

function write(nodeId) {
  try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(file(nodeId), String(process.pid)); } catch { /* not fatal */ }
}
function remove(nodeId) {
  try { if (fs.readFileSync(file(nodeId), 'utf8').trim() === String(process.pid)) fs.unlinkSync(file(nodeId)); } catch { /* already gone */ }
}
module.exports = { write, remove };
