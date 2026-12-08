'use strict';
/**
 * Control service: lets an ADMIN start/stop backend servers from the web interface.
 *   npm run supervisor      (started automatically by scripts/start-all.*)
 * Why separate: a stopped server cannot start itself, and this service stays up while any/all nodes are down.
 * Security: admin JWT required (same JWT_SECRET as the nodes), CORS limited to FRONTEND_ORIGIN, binds to 127.0.0.1 by default,
 * can only act on nodes found in config/node*.env, never runs arbitrary commands.
 */
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const { createSupervisor, discoverNodes, parseEnv, SupervisorError } = require('./logic');
const { verifyHs256 } = require('./jwt');

const ROOT = path.join(__dirname, '..');
const CONFIG = path.join(ROOT, 'config');
const PIDS = path.join(ROOT, '.pids');

const files = fs.existsSync(CONFIG) ? fs.readdirSync(CONFIG) : [];
const nodeEnvFiles = files.filter((f) => /^node[A-Z]\.env$/.test(f)).sort();
if (!nodeEnvFiles.length) { console.error('No config/node*.env files found. Create them first (see README).'); process.exit(1); }
const read = (f) => fs.readFileSync(path.join(CONFIG, f), 'utf8');
const own = fs.existsSync(path.join(CONFIG, 'supervisor.env')) ? parseEnv(read('supervisor.env')) : {};
const firstNode = parseEnv(read(nodeEnvFiles[0]));
const setting = (k, d) => own[k] || process.env[k] || firstNode[k] || d; // falls back to the node settings: no extra setup needed

const PORT = Number(setting('SUPERVISOR_PORT', 3100));
const HOST = setting('SUPERVISOR_HOST', '127.0.0.1');
const SECRET = setting('JWT_SECRET');
const ORIGINS = String(setting('FRONTEND_ORIGIN', 'http://localhost:5173')).split(',').map((s) => s.trim());
const ONLY = String(setting('MANAGED_NODES', '')).split(',').map((s) => s.trim()).filter(Boolean);
if (!SECRET || SECRET.length < 32) { console.error('JWT_SECRET missing or too short in config/node*.env'); process.exit(1); }

const nodes = discoverNodes({ files, readFile: read, only: ONLY });
const pidFile = (n) => path.join(PIDS, `${n.id}.pid`);

const sup = createSupervisor({
  nodes,
  deps: {
    spawnNode: (n) => {
      fs.mkdirSync(PIDS, { recursive: true });
      const out = fs.openSync(path.join(PIDS, `${n.id}.log`), 'a');
      const child = spawn(process.execPath, [path.join(ROOT, 'nodes', `${n.id}.js`)], { cwd: ROOT, detached: true, stdio: ['ignore', out, out], windowsHide: true });
      child.unref();
      return child.pid;
    },
    probe: async (n) => {
      try { const r = await fetch(`http://127.0.0.1:${n.port}/health`, { signal: AbortSignal.timeout(1000) }); const j = await r.json(); return { up: true, nodeId: j.nodeId, role: j.role }; }
      catch { return { up: false }; }
    },
    readPid: (n) => {
      try {
        const buf = fs.readFileSync(pidFile(n));
        const text = buf[0] === 0xff && buf[1] === 0xfe ? buf.toString('utf16le') : buf.toString('utf8'); // Windows PowerShell Out-File writes UTF-16
        const m = text.match(/\d+/); const v = m ? Number(m[0]) : NaN;
        return Number.isInteger(v) && v > 0 ? v : null;
      } catch { return null; }
    },
    isAlive: (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } },
    kill: (pid, sig) => { try { process.kill(pid, sig); } catch { /* already gone */ } },
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    now: () => Date.now(),
  },
});

const log = (o) => console.log(JSON.stringify({ t: new Date().toISOString(), ...o }));
const app = express();
app.disable('x-powered-by');
app.use(helmet());
app.use(cors({ origin: (o, cb) => (!o || ORIGINS.includes(o) ? cb(null, true) : cb(new Error('origin not allowed'))) }));
app.use(rateLimit({ windowMs: 60000, limit: 120, standardHeaders: true, legacyHeaders: false }));
app.use(express.json({ limit: '10kb' }));

function admin(req, res, next) {
  try {
    const [scheme, token] = String(req.headers.authorization || '').split(' ');
    if (scheme !== 'Bearer' || !token) return res.status(401).json({ success: false, error: { code: 'UNAUTHENTICATED', message: 'Sign in as an administrator' } });
    const claims = verifyHs256(token, SECRET);
    if (claims.role !== 'admin') return res.status(403).json({ success: false, error: { code: 'FORBIDDEN', message: 'Only administrators can start or stop servers' } });
    req.actor = claims.sub; next();
  } catch { res.status(401).json({ success: false, error: { code: 'TOKEN_INVALID', message: 'Your session has expired. Please sign in again.' } }); }
}
const wrap = (fn) => async (req, res) => {
  try { res.json({ success: true, data: await fn(req) }); }
  catch (e) {
    const known = e instanceof SupervisorError;
    if (!known) console.error(e);
    res.status(known ? e.status : 500).json({ success: false, error: { code: known ? e.code : 'INTERNAL_ERROR', message: known ? e.message : 'Unexpected error' } });
  }
};

app.get('/health', (_req, res) => res.json({ status: 'ok', managed: nodes.map((n) => n.id) }));
app.get('/servers', admin, wrap(() => sup.list()));
app.post('/servers/:nodeId/start', admin, wrap(async (req) => { const r = await sup.start(req.params.nodeId); log({ actor: req.actor, action: 'start', nodeId: req.params.nodeId }); return r; }));
app.post('/servers/:nodeId/stop', admin, wrap(async (req) => { const r = await sup.stop(req.params.nodeId); log({ actor: req.actor, action: 'stop', nodeId: req.params.nodeId, forced: Boolean(r.forced) }); return r; }));

fs.mkdirSync(PIDS, { recursive: true });
fs.writeFileSync(path.join(PIDS, 'supervisor.pid'), String(process.pid));
const server = app.listen(PORT, HOST, () => log({ msg: 'control service listening', host: HOST, port: PORT, managed: nodes.map((n) => n.id) }));
const quit = () => server.close(() => process.exit(0));
process.on('SIGINT', quit); process.on('SIGTERM', quit);
