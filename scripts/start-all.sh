#!/usr/bin/env bash
# Linux/macOS: start nodes A, B, C and the server-control service as separate processes.
cd "$(dirname "$0")/.." && mkdir -p .pids
for n in A B C; do node nodes/node$n.js > .pids/node$n.log 2>&1 & echo $! > .pids/node$n.pid; echo "node$n started (PID $(cat .pids/node$n.pid))"; done
node supervisor/index.js > .pids/supervisor.log 2>&1 & echo $! > .pids/supervisor.pid; echo "control service started (PID $(cat .pids/supervisor.pid)) on http://127.0.0.1:3100"
