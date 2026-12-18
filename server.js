const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';
const ROOT_DIR = __dirname;
const DATA_DIR = path.join(ROOT_DIR, 'data');
const DB_FILE = path.join(DATA_DIR, 'leaderboard.json');

const VALID_DIFFICULTIES = new Set(['normal', 'ranked', 'challenger']);
const MAX_ENTRIES = 200;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

function ensureStorage() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(DB_FILE)) {
    fs.writeFileSync(DB_FILE, '[]', 'utf8');
  }
}

function readLeaderboard() {
  ensureStorage();
  try {
    const raw = fs.readFileSync(DB_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeLeaderboard(entries) {
  ensureStorage();
  const tmpFile = `${DB_FILE}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(entries, null, 2), 'utf8');
  fs.renameSync(tmpFile, DB_FILE);
}

function setCorsHeaders(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
}

function sendJson(res, statusCode, payload) {
  setCorsHeaders(res);
  res.writeHead(statusCode, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(payload));
}

function parseJsonBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > 16 * 1024) {
        reject(new Error('Payload too large'));
        req.destroy();
      }
    });
    req.on('end', () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch {
        reject(new Error('Invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

function sortEntries(entries) {
  return [...entries].sort((a, b) => {
    if (b.streak !== a.streak) return b.streak - a.streak;
    const aMs = typeof a.bestReactionMs === 'number' ? a.bestReactionMs : Number.MAX_SAFE_INTEGER;
    const bMs = typeof b.bestReactionMs === 'number' ? b.bestReactionMs : Number.MAX_SAFE_INTEGER;
    if (aMs !== bMs) return aMs - bMs;
    return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
  });
}

async function handleApi(req, res, urlObj) {
  if (req.method === 'OPTIONS') {
    setCorsHeaders(res);
    res.writeHead(204);
    res.end();
    return;
  }

  if (urlObj.pathname === '/api/health' && req.method === 'GET') {
    sendJson(res, 200, { ok: true, timestamp: new Date().toISOString() });
    return;
  }

  if (urlObj.pathname === '/api/leaderboard' && req.method === 'GET') {
    const diff = urlObj.searchParams.get('difficulty');
    const limitParam = Number(urlObj.searchParams.get('limit')) || 20;
    const limit = Math.max(1, Math.min(100, limitParam));

    let entries = readLeaderboard();
    if (diff && diff !== 'all' && VALID_DIFFICULTIES.has(diff)) {
      entries = entries.filter((e) => e.difficulty === diff);
    }

    const sorted = sortEntries(entries).slice(0, limit);
    sendJson(res, 200, { entries: sorted });
    return;
  }

  if (urlObj.pathname === '/api/leaderboard' && req.method === 'POST') {
    let payload;
    try {
      payload = await parseJsonBody(req);
    } catch (err) {
      sendJson(res, 400, { error: err.message });
      return;
    }

    const rawName = typeof payload.name === 'string' ? payload.name.trim() : '';
    const name = rawName.slice(0, 20);
    const streak = Number(payload.streak);
    const difficulty = VALID_DIFFICULTIES.has(payload.difficulty) ? payload.difficulty : 'ranked';
    const bestReactionMs =
      typeof payload.bestReactionMs === 'number' &&
      Number.isFinite(payload.bestReactionMs) &&
      payload.bestReactionMs > 0 &&
      payload.bestReactionMs < 10000
        ? Math.round(payload.bestReactionMs)
        : null;

    if (!name) {
      sendJson(res, 400, { error: 'サモナー名を入力してください。' });
      return;
    }
    if (!Number.isInteger(streak) || streak < 1 || streak > 9999) {
      sendJson(res, 400, { error: '連続クリア数は1以上の整数である必要があります。' });
      return;
    }

    const entries = readLeaderboard();
    const now = new Date().toISOString();

    // Update existing record for same summoner name & difficulty if new streak is better (or equal with faster reaction)
    const existingIdx = entries.findIndex(
      (e) => e.name.toLowerCase() === name.toLowerCase() && e.difficulty === difficulty
    );

    let savedEntry;
    let isNewRecord = true;

    if (existingIdx !== -1) {
      const prev = entries[existingIdx];
      const prevMs = typeof prev.bestReactionMs === 'number' ? prev.bestReactionMs : Number.MAX_SAFE_INTEGER;
      const newMs = bestReactionMs !== null ? bestReactionMs : Number.MAX_SAFE_INTEGER;

      if (streak > prev.streak || (streak === prev.streak && newMs < prevMs)) {
        savedEntry = {
          name,
          streak,
          bestReactionMs: bestReactionMs ?? prev.bestReactionMs,
          difficulty,
          updatedAt: now,
        };
        entries[existingIdx] = savedEntry;
      } else {
        isNewRecord = false;
        savedEntry = prev;
      }
    } else {
      savedEntry = {
        name,
        streak,
        bestReactionMs,
        difficulty,
        updatedAt: now,
      };
      entries.push(savedEntry);
    }

    const trimmed = sortEntries(entries).slice(0, MAX_ENTRIES);
    writeLeaderboard(trimmed);

    const rank =
      trimmed.findIndex(
        (e) => e.name.toLowerCase() === savedEntry.name.toLowerCase() && e.difficulty === difficulty
      ) + 1;

    sendJson(res, 200, {
      entry: savedEntry,
      rank: rank > 0 ? rank : null,
      isNewRecord,
      entries: trimmed.slice(0, 20),
    });
    return;
  }

  sendJson(res, 404, { error: 'Not Found' });
}

function serveStatic(req, res, urlObj) {
  let reqPath = urlObj.pathname === '/' ? '/index.html' : urlObj.pathname;
  const safePath = path.normalize(reqPath).replace(/^(\.\.[/\\])+/, '');
  const filePath = path.join(ROOT_DIR, safePath);

  if (!filePath.startsWith(ROOT_DIR) || filePath.startsWith(DATA_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
    res.end(data);
  });
}

const server = http.createServer((req, res) => {
  const urlObj = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  if (urlObj.pathname.startsWith('/api/')) {
    handleApi(req, res, urlObj);
  } else {
    serveStatic(req, res, urlObj);
  }
});

ensureStorage();
server.listen(PORT, HOST, () => {
  console.log(`Malphite R Challenge server listening on http://${HOST}:${PORT}`);
});
