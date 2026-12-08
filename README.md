# DCEVS Backend: master-slave servers with automatic takeover, and start/stop control

Three identical Node.js/Express nodes, each with its **own logical MongoDB database**, form a Raft-style consensus cluster.
One node is the leader and accepts ballots; the others follow. If the leader dies, another is elected automatically
and voting continues; when Node A returns it catches up and takes leadership back. Details: `docs/DISTRIBUTED_ARCHITECTURE.md`.

| Node | Port | Database |
|---|---|---|
| nodeA (preferred leader) | 3101 | Evoting_A |
| nodeB | 3102 | Evoting_B |
| nodeC | 3103 | Evoting_C |

> Three nodes + three logical databases on ONE `mongod` is a development setup (separate processes and databases, not independent database servers).
> For real independence run one `mongod` per computer and point each node at its own server.
> **How many nodes must run?**
> * **All 3 or 2 of 3:** normal, safe mode. One node is the leader; if it stops, another is elected within a few seconds.
> * **Only 1 running:** depends on `ALLOW_SINGLE_NODE_MODE` in the env files.
>   `true` (the example default): after ~6 s alone, that node accepts elections and ballots by itself; the others copy everything when they return.
>   `false`: strict mode, voting pauses until at least 2 nodes are up.
> Single-node mode trades safety for availability, see "Single-node mode" in `docs/DISTRIBUTED_ARCHITECTURE.md` before using it for anything real.

**Master-slave terminology.** One server is the **master**: it accepts all ballots and changes. The others are **slaves**: they keep an up-to-date copy and refuse writes.
If the master goes down, any available slave takes over as master automatically (elected by the surviving servers); when the old master returns it catches up as a slave
and, if it is Node A (the preferred master), takes the role back. (In the code and API these are called leader and follower; the web interface says master and slave.)

## 1. Requirements
Node.js 18.18+ (22 LTS recommended) and MongoDB 6+. **A standalone `mongod` is enough** (no replica set needed any more).

## 2. Install and configure
```powershell
Expand-Archive dcevs-backend.zip -DestinationPath dcevs-backend; cd dcevs-backend
npm install
foreach ($n in 'A','B','C') { Copy-Item config\node$n.env.example config\node$n.env }
```
Linux: `for n in A B C; do cp config/node$n.env.example config/node$n.env; done`

Edit the three `config/node*.env` files. `JWT_SECRET` and `NODE_SHARED_SECRET` must be **identical on all nodes**, different from each other, 32+ chars:
`node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`.
Separate computers: set `PEERS` to LAN addresses (e.g. `nodeB=http://192.168.1.12:3102`) and open the ports.

## 3. Initialise and seed
```powershell
npm run init:db -- nodeA ; npm run init:db -- nodeB ; npm run init:db -- nodeC
npm run seed:dev     # development accounts, written to ALL node databases. Password for all: ChangeMe!Dev2026
```
Demo accounts: `ADMIN001` (admin), `AUDIT001` (auditor), `OPS001` (operator), `STU001`-`STU003` (students). **Public credentials: never use in a real election.**
Real admin (no public registration): set `SEED_ID`, `SEED_EMAIL`, `SEED_NAME`, `SEED_PASSWORD` (12+ chars), `SEED_ROLE`, then `npm run seed:admin`.
On separate computers run the seed on each computer with `SEED_NODES=<that node id>` and identical values.

## 4. Run
```powershell
.\scripts\start-all.ps1        # A, B, C as three independent processes + the server-control service (port 3100)
.\scripts\stop-node.ps1 A      # simulate Node A failing (or use the Stop button on the Servers page)
.\scripts\stop-all.ps1         # stop everything
.\scripts\start-node.ps1 A     # bring it back
```
Or one terminal each: `npm run start:a|b|c` and `npm run supervisor`. Linux: `scripts/start-all.sh` / `scripts/stop-all.sh`.
Health (any node): `curl http://127.0.0.1:3101/health` shows `role`, `term`, `leaderId`, `acceptingBallots`.

## 5. Try the failover yourself (PowerShell, after seeding)
1. `.\scripts\start-all.ps1`, wait ~5 s. `curl http://127.0.0.1:3101/health`: Node A should report `"role":"leader"` (= master).
2. Sign in to the frontend as `ADMIN001`, create an election with a position, candidates, and register `STU001`-`STU003`; open it.
3. As `STU001`, vote. The confirmation appears only after a majority stored the ballot.
4. `.\scripts\stop-node.ps1 A`. Within ~3-5 s `curl http://127.0.0.1:3102/health` and `3103` show one of them as `leader`. In the frontend, sign in as `STU002` and vote: it works (the app follows the new leader). Try `STU001` again: "already recorded".
5. `.\scripts\start-node.ps1 A`. After it catches up (the Synchronization page shows 0 entries behind) and the leader has been stable ~5 s, Node A becomes leader again (`/health` on 3101).
6. Stop **two** nodes. With `ALLOW_SINGLE_NODE_MODE=true` the remaining node becomes leader alone after ~6 s and keeps accepting ballots (the Servers page shows "Running alone"). With `false`, voting pauses with a clear message. Start the others: they catch up automatically.
Dashboards: **Servers** (online/offline, master/slave, started, running for, data up to date, and **Start / Stop buttons for administrators**; technical terms are explained on the page) and **Data copying** (is each server keeping up, consistency check).

### Start / Stop buttons (administrators)
The **Servers** page shows a **Stop server** or **Start server** button on each server card (administrators only). A stopped server cannot start itself, so the buttons talk to a small
**control service** (`supervisor/`, port **3100**, started by `start-all`) that launches or ends the node processes on that computer.
* Stopping the master from the page triggers the automatic takeover; starting a server makes it catch up and join as a slave (Node A then becomes master again).
* Stopping asks politely (SIGTERM, graceful on Linux/macOS); on Windows this ends the process immediately, which the cluster treats exactly like a crash. A server that ignores it is force-killed after 6 s.
* Servers started by the page write their output to `.pids/<node>.log`.
* **Security:** every request needs an administrator's login token (same `JWT_SECRET` as the servers); the service listens on `127.0.0.1` only (`SUPERVISOR_HOST` to change), allows only the browser origin in `FRONTEND_ORIGIN`, can act only on nodes found in `config/node*.env`, never runs arbitrary commands, and refuses to kill a process whose `/health` does not answer with the right node id (no stale-PID kills). Anyone who can sign in as an administrator can switch servers off: treat admin accounts accordingly.
* **Several computers:** run `npm run supervisor` on each computer (with `MANAGED_NODES=nodeB` for example in `config/supervisor.env`) and set `VITE_SUPERVISOR_URLS=nodeA=http://pc1:3100,...` in the frontend `.env`.
* Optional `config/supervisor.env`: `SUPERVISOR_PORT`, `SUPERVISOR_HOST`, `MANAGED_NODES`. Without it the service reads `JWT_SECRET` and `FRONTEND_ORIGIN` from `config/nodeA.env`.
* Limitation: actions are logged by the control service (console) but are not part of the replicated audit log. If every server is down you can still start them from the page as long as your login token (2 h) is valid; otherwise use `start-all`.

## 6. Tests
```powershell
npm test
```
Runs without a database: 18 Raft consensus tests (simulated cluster incl. failover/fail-back, single-node mode and a randomised chaos test),
14 control-service tests (start/stop rules, JWT checks), 6 state-machine write tests, 6 HMAC tests, 8 ballot-validation tests, audit-redaction tests.

## 7. API notes
Same REST API as before, plus: writes on a follower return `503 NOT_LEADER` with `details.leaderId`; reads and login work on any node.
Removed (no outbox any more): `POST /api/admin/synchronization/retry-failed`, `POST /api/admin/reconcile/:id/resync`.
Internal: `/internal/raft/{request-vote,pre-vote,append-entries,timeout-now}`, `/internal/sync/{status,digest}`.

## 8. Troubleshooting
* **"The leader is still starting up" never goes away / the Servers page shows "cannot save a change":** a node is stuck applying a log entry. The page shows the error text; the node window logs `state machine apply FAILED`. Send me that text. (Fixed in this version for the problem seen so far: data errors are now skipped instead of freezing the cluster, and the write path no longer uses Mongoose update casting.)
* **Updating an existing install:** add `ALLOW_SINGLE_NODE_MODE=true` to each `config\node*.env` (the example files have it). Without it the strict 2-of-3 rule applies.
* **Start completely fresh** (deletes all elections/users): `mongosh --eval "['Evoting_A','Evoting_B','Evoting_C'].forEach(d => db.getSiblingDB(d).dropDatabase())"`, then `npm run init:db` for each node and `npm run seed:dev`.

## 9. Verification of this build (honest report)
| Check | Result |
|---|---|
| `node --check` syntax of every source file | passed |
| 136 relative `require()` paths resolve; 29 route handlers exist | passed |
| `npm test`: 55 tests | **54 passed, 1 skipped** (the skipped test needs `mongoose`, i.e. `npm install`) |
| Raft safety rules: 8 deliberately injected bugs; control-service safety rules: 5 | all detected by the tests |
| Control service over real HTTP, real process start/stop (Windows or Linux), `npm install`, real MongoDB storage, state machine against MongoDB, real HTTP between nodes, end-to-end failover | **NOT RUN** (the build sandbox had no network and no MongoDB) |
The consensus algorithm is verified in simulation only. Expect to fix integration issues on first run and send me the log output.
