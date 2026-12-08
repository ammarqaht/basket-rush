'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const PORT = Number(process.env.PORT) || 3000;
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const FILE = path.join(DATA_DIR, 'scores.json');
const MAX_PLAYERS = 5000;
const MAX_SCORE = 1_000_000;
const MAX_BODY = 1024;
const RATE = { windowMs: 60_000, max: 30 };
const PAGE = fs.readFileSync(path.join(__dirname, 'public', 'index.html'));

const HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Strict-Transport-Security': 'max-age=31536000',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
};

// A missing file is a first run; an unreadable or corrupt one must stop the
// process rather than be silently overwritten with an empty board.
function load() {
  try {
    return new Map(Object.entries(JSON.parse(fs.readFileSync(FILE, 'utf8'))));
  } catch (e) {
    if (e.code === 'ENOENT') return new Map();
    throw e;
  }
}
fs.mkdirSync(DATA_DIR, { recursive: true });
fs.accessSync(DATA_DIR, fs.constants.W_OK);
const players = load();

function persist() {
  const tmp = FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(Object.fromEntries(players)));
  fs.renameSync(tmp, FILE);
}

const playerId = key => crypto.createHash('sha256').update(key).digest('hex').slice(0, 16);
const ranked = () => [...players].sort(([, a], [, b]) => b.best - a.best || a.at - b.at);
const top = () => ranked().slice(0, 20).map(([id, p]) => ({ id, name: p.name, best: p.best }));

function cleanName(v) {
  const s = String(v).replace(/[\p{Cc}\p{Cf}]/gu, '').trim();
  return Array.from(s).slice(0, 16).join('') || 'Firefighter';
}

function record(id, name, score) {
  const prev = players.get(id);
  const best = Math.max(score, prev ? prev.best : 0);
  if (prev && prev.best === best && prev.name === name) return;
  players.set(id, { name, best, at: prev && prev.best === best ? prev.at : Date.now() });
  if (players.size > MAX_PLAYERS) players.delete(ranked().at(-1)[0]);
  persist();
}

const hits = new Map();
setInterval(() => hits.clear(), RATE.windowMs).unref();
function limited(req) {
  // the last X-Forwarded-For entry is the one added by the hosting proxy
  const ip = String(req.headers['x-forwarded-for'] || '').split(',').pop().trim() || req.socket.remoteAddress;
  const n = (hits.get(ip) || 0) + 1;
  hits.set(ip, n);
  return n > RATE.max;
}

function send(res, status, body, type = 'application/json; charset=utf-8', cache = 'no-store') {
  res.writeHead(status, { ...HEADERS, 'Content-Type': type, 'Cache-Control': cache });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', c => {
      size += c.length;
      if (size <= MAX_BODY) chunks.push(c);
    });
    req.on('end', () => {
      if (size > MAX_BODY) return reject(Object.assign(new Error('too large'), { status: 413 }));
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
      catch { reject(Object.assign(new Error('bad json'), { status: 400 })); }
    });
    req.on('error', reject);
  });
}

const validKey = k => typeof k === 'string' && /^[0-9a-f]{32}$/.test(k);

async function handle(req, res) {
  const url = req.url.split('?')[0];
  const get = req.method === 'GET' || req.method === 'HEAD';
  if (get && (url === '/' || url === '/index.html')) return send(res, 200, PAGE, 'text/html; charset=utf-8', 'no-cache');
  if (get && url === '/health') return send(res, 200, { ok: true });
  if (get && url === '/api/scores') return send(res, 200, { scores: top() });
  if (req.method === 'POST' && (url === '/api/scores' || url === '/api/me')) {
    // requiring JSON blocks cross-site form posts
    if (!String(req.headers['content-type'] || '').startsWith('application/json')) return send(res, 415, { error: 'json only' });
    if (url === '/api/scores' && limited(req)) return send(res, 429, { error: 'too many requests' });
    const body = await readJson(req);
    if (!body || !validKey(body.key)) return send(res, 400, { error: 'invalid key' });
    const id = playerId(body.key);
    if (url === '/api/me') return send(res, 200, { id });
    const { score, name } = body;
    if (!Number.isInteger(score) || score < 0 || score > MAX_SCORE || typeof name !== 'string') {
      return send(res, 400, { error: 'invalid score' });
    }
    record(id, cleanName(name), score);
    return send(res, 200, { id, scores: top() });
  }
  return send(res, 404, { error: 'not found' });
}

const server = http.createServer((req, res) => {
  handle(req, res).catch(e => {
    if (!e.status) console.error(e);
    if (!res.headersSent) send(res, e.status || 500, { error: e.status ? e.message : 'server error' });
  });
});
server.listen(PORT, () => console.log(`listening on ${PORT}, data in ${DATA_DIR}`));
process.on('SIGTERM', () => server.close(() => process.exit(0)));
