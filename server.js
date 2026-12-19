const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';
const ROOT_DIR = __dirname;
const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(ROOT_DIR, 'data');
const DB_FILE = path.join(DATA_DIR, 'leaderboard.json');

const UPSTASH_URL = (process.env.UPSTASH_REDIS_REST_URL || '').trim().replace(/\/+$/, '');
const UPSTASH_TOKEN = (process.env.UPSTASH_REDIS_REST_TOKEN || '').trim();
const UPSTASH_KEY = (process.env.LEADERBOARD_KEY || 'malphite:leaderboard').trim();
const UPSTASH_ENABLED = Boolean(UPSTASH_URL && UPSTASH_TOKEN);

const VALID_DIFFICULTIES = new Set(['normal', 'ranked', 'challenger']);
const MAX_ENTRIES = 200;
const MAX_ACTIVE_RUNS = 5000;
const RUN_TTL_MS = 30 * 60 * 1000; // 30 minutes
const MIN_ROUND_INTERVAL_MS = 750; // 900ms min ult delay minus network jitter tolerance

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

// In-memory run sessions & rate-limit buckets
const activeRuns = new Map();
const rateBuckets = new Map();

function ensureStorage() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(DB_FILE)) {
    fs.writeFileSync(DB_FILE, '[]', 'utf8');
  }
}

async function upstashCommand(commandArray) {
  const res = await fetch(UPSTASH_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${UPSTASH_TOKEN}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(commandArray),
  });
  if (!res.ok) {
    throw new Error(`Upstash REST error: ${res.status}`);
  }
  return res.json();
}

async function readLeaderboard() {
  if (UPSTASH_ENABLED) {
    const data = await upstashCommand(['GET', UPSTASH_KEY]);
    if (!data || data.result === null || data.result === undefined) return [];
    const parsed = JSON.parse(data.result);
    if (!Array.isArray(parsed)) {
      throw new Error('Invalid leaderboard data format in Upstash');
    }
    return parsed;
  }

  ensureStorage();
  try {
    const raw = fs.readFileSync(DB_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function writeLeaderboard(entries) {
  if (UPSTASH_ENABLED) {
    await upstashCommand(['SET', UPSTASH_KEY, JSON.stringify(entries)]);
    return;
  }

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

function getClientIp(req) {
  const xff = req.headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff.trim()) {
    return xff.split(',')[0].trim();
  }
  return req.socket?.remoteAddress || 'unknown';
}

function checkRateLimit(key, maxRequests, windowMs) {
  const now = Date.now();
  const bucket = rateBuckets.get(key);
  if (!bucket || now - bucket.windowStart > windowMs) {
    rateBuckets.set(key, { windowStart: now, count: 1 });
    return true;
  }
  if (bucket.count >= maxRequests) {
    return false;
  }
  bucket.count += 1;
  return true;
}

function cleanupExpiredRuns() {
  const now = Date.now();
  for (const [id, run] of activeRuns.entries()) {
    if (now - run.lastEventAt > RUN_TTL_MS || (run.finished && now - run.lastEventAt > 60_000)) {
      activeRuns.delete(id);
    }
  }
  if (activeRuns.size > MAX_ACTIVE_RUNS) {
    const overflow = activeRuns.size - MAX_ACTIVE_RUNS;
    let deleted = 0;
    for (const id of activeRuns.keys()) {
      activeRuns.delete(id);
      deleted += 1;
      if (deleted >= overflow) break;
    }
  }
}

function hmacSha256Hex(key, message) {
  return crypto.createHmac('sha256', key).update(message).digest('hex');
}

function safeHexEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  if (a.length !== b.length || a.length === 0) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
  } catch {
    return false;
  }
}

function sanitizeName(raw) {
  if (typeof raw !== 'string') return '';
  return raw.replace(/[\x00-\x1F\x7F]/g, '').trim().slice(0, 20);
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

  const clientIp = getClientIp(req);

  if (urlObj.pathname === '/api/health' && req.method === 'GET') {
    sendJson(res, 200, {
      ok: true,
      storage: UPSTASH_ENABLED ? 'upstash-redis' : 'local-file',
      timestamp: new Date().toISOString(),
    });
    return;
  }

  if (urlObj.pathname === '/api/leaderboard' && req.method === 'GET') {
    const diff = urlObj.searchParams.get('difficulty');
    const limitParam = Number(urlObj.searchParams.get('limit')) || 20;
    const limit = Math.max(1, Math.min(100, limitParam));

    let entries;
    try {
      entries = await readLeaderboard();
    } catch (err) {
      console.error('Leaderboard read failed:', err.message);
      sendJson(res, 503, { error: 'ランキングデータの取得に失敗しました。' });
      return;
    }

    if (diff && diff !== 'all' && VALID_DIFFICULTIES.has(diff)) {
      entries = entries.filter((e) => e.difficulty === diff);
    }

    const sorted = sortEntries(entries).slice(0, limit);
    sendJson(res, 200, { entries: sorted });
    return;
  }

  // Start a server-verified run session
  if (urlObj.pathname === '/api/run/start' && req.method === 'POST') {
    if (!checkRateLimit(`start:${clientIp}`, 30, 60_000)) {
      sendJson(res, 429, { error: 'リクエストが多すぎます。少し待ってから再試行してください。' });
      return;
    }

    let payload;
    try {
      payload = await parseJsonBody(req);
    } catch (err) {
      sendJson(res, 400, { error: err.message });
      return;
    }

    const difficulty = VALID_DIFFICULTIES.has(payload.difficulty) ? payload.difficulty : 'ranked';
    cleanupExpiredRuns();

    const runId = crypto.randomUUID();
    const sessionKey = crypto.randomBytes(32).toString('hex');
    const now = Date.now();

    activeRuns.set(runId, {
      runId,
      sessionKey,
      difficulty,
      startedAt: now,
      lastEventAt: now,
      verifiedStreak: 0,
      verifiedBestMs: null,
      seq: 0,
      submittedSeq: 0,
      finished: false,
    });

    sendJson(res, 200, { runId, sessionKey, difficulty });
    return;
  }

  // Verify and record a single cleared round within a run
  if (urlObj.pathname === '/api/run/clear' && req.method === 'POST') {
    if (!checkRateLimit(`clear:${clientIp}`, 45, 60_000)) {
      sendJson(res, 429, { error: 'リクエストが多すぎます。' });
      return;
    }

    let payload;
    try {
      payload = await parseJsonBody(req);
    } catch (err) {
      sendJson(res, 400, { error: err.message });
      return;
    }

    const runId = typeof payload.runId === 'string' ? payload.runId : '';
    const seq = Number(payload.seq);
    const reactionMs = Number(payload.reactionMs);
    const sig = typeof payload.sig === 'string' ? payload.sig : '';

    const run = activeRuns.get(runId);
    if (!run || run.finished) {
      sendJson(res, 403, { error: '無効または終了済みのランセッションです。' });
      return;
    }

    if (!Number.isInteger(seq) || seq !== run.seq + 1) {
      sendJson(res, 400, { error: '不正なラウンドシーケンスです。' });
      return;
    }

    if (!Number.isInteger(reactionMs) || reactionMs < 40 || reactionMs > 2500) {
      sendJson(res, 400, { error: '反応時間が許容範囲外です。' });
      return;
    }

    const expectedSig = hmacSha256Hex(run.sessionKey, `${runId}:clear:${seq}:${reactionMs}`);
    if (!safeHexEqual(sig, expectedSig)) {
      sendJson(res, 403, { error: '署名検証に失敗しました（改ざん検知）。' });
      return;
    }

    const now = Date.now();
    if (now - run.lastEventAt < MIN_ROUND_INTERVAL_MS) {
      sendJson(res, 400, { error: 'クリア間隔が短すぎます。' });
      return;
    }

    run.seq = seq;
    run.verifiedStreak += 1;
    run.lastEventAt = now;
    if (run.verifiedBestMs === null || reactionMs < run.verifiedBestMs) {
      run.verifiedBestMs = reactionMs;
    }

    sendJson(res, 200, {
      ok: true,
      verifiedStreak: run.verifiedStreak,
      verifiedBestMs: run.verifiedBestMs,
    });
    return;
  }

  // Submit verified run to leaderboard (client-supplied streak is ignored)
  if (urlObj.pathname === '/api/leaderboard' && req.method === 'POST') {
    if (!checkRateLimit(`submit:${clientIp}`, 12, 60_000)) {
      sendJson(res, 429, { error: '登録リクエストが多すぎます。少し待ってから再試行してください。' });
      return;
    }

    let payload;
    try {
      payload = await parseJsonBody(req);
    } catch (err) {
      sendJson(res, 400, { error: err.message });
      return;
    }

    const runId = typeof payload.runId === 'string' ? payload.runId : '';
    const name = sanitizeName(payload.name);
    const sig = typeof payload.sig === 'string' ? payload.sig : '';

    if (!name) {
      sendJson(res, 400, { error: 'サモナー名を入力してください。' });
      return;
    }

    const run = activeRuns.get(runId);
    if (!run) {
      sendJson(res, 403, { error: '正規のゲームセッションが確認できませんでした。' });
      return;
    }
    if (run.finished || run.seq <= run.submittedSeq) {
      sendJson(res, 403, { error: 'この記録はすでに登録済みです（リプレイ防止）。' });
      return;
    }
    if (run.verifiedStreak < 1) {
      sendJson(res, 400, { error: '検証済みの連続クリア数が1未満のため登録できません。' });
      return;
    }

    const expectedSig = hmacSha256Hex(run.sessionKey, `${runId}:submit:${name}`);
    if (!safeHexEqual(sig, expectedSig)) {
      sendJson(res, 403, { error: '署名検証に失敗しました（パケット改ざん検知）。' });
      return;
    }

    // Record submitted seq to prevent duplicate replay of the same streak while allowing continued play
    run.submittedSeq = run.seq;

    const streak = run.verifiedStreak;
    const bestReactionMs = run.verifiedBestMs;
    const difficulty = run.difficulty;

    let entries;
    try {
      entries = await readLeaderboard();
    } catch (err) {
      console.error('Leaderboard read failed before submit:', err.message);
      sendJson(res, 503, { error: 'ランキングDBへの接続に失敗しました。時間をおいて再試行してください。' });
      return;
    }
    const nowIso = new Date().toISOString();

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
          updatedAt: nowIso,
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
        updatedAt: nowIso,
      };
      entries.push(savedEntry);
    }

    const trimmed = sortEntries(entries).slice(0, MAX_ENTRIES);
    try {
      await writeLeaderboard(trimmed);
    } catch (err) {
      console.error('Leaderboard write failed:', err.message);
      sendJson(res, 503, { error: 'ランキングの保存に失敗しました。' });
      return;
    }

    const diffEntries = trimmed.filter((e) => e.difficulty === difficulty);
    const rank =
      diffEntries.findIndex(
        (e) => e.name.toLowerCase() === savedEntry.name.toLowerCase()
      ) + 1;

    sendJson(res, 200, {
      entry: savedEntry,
      rank: rank > 0 ? rank : null,
      totalInDifficulty: diffEntries.length,
      isNewRecord,
      entries: diffEntries.slice(0, 20),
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

    // Resolve OGP image URL dynamically to absolute URL for social crawlers (X, Discord, LINE)
    if (reqPath === '/index.html' && req.headers.host) {
      const protoHeader = req.headers['x-forwarded-proto'];
      const proto = typeof protoHeader === 'string' ? protoHeader.split(',')[0].trim() : 'http';
      const absoluteOgpUrl = `${proto}://${req.headers.host}/ogp.jpg`;
      const html = data.toString('utf8').replaceAll('content="/ogp.jpg"', `content="${absoluteOgpUrl}"`);
      res.end(html);
      return;
    }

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

if (!UPSTASH_ENABLED) {
  ensureStorage();
}
server.listen(PORT, HOST, () => {
  const storageMode = UPSTASH_ENABLED ? 'upstash-redis' : 'local-file';
  console.log(`Malphite R Challenge server listening on http://${HOST}:${PORT} (storage: ${storageMode})`);
  if (!UPSTASH_ENABLED && (process.env.RENDER || process.env.NODE_ENV === 'production')) {
    console.warn(
      '[WARN] UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN are not set. ' +
        'Leaderboard is using ephemeral local-file storage and will reset on redeploy.'
    );
  }
});
