#!/usr/bin/env bash
# Stops all three nodes and the control service.
cd "$(dirname "$0")/.."
for name in nodeA nodeB nodeC supervisor; do [ -f .pids/$name.pid ] && kill "$(cat .pids/$name.pid)" 2>/dev/null && echo "$name stopped"; rm -f .pids/$name.pid; done
