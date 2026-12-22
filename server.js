// Tiny zero-dependency local server for the chess analyser.
// - Serves ./public
// - Serves the Stockfish WASM engine straight from node_modules (/engine/*)
// - Sends cross-origin-isolation headers so the multi-threaded engine can run
// - Proxies the free public chess.com / lichess game APIs (avoids CORS issues)

const http = require('http');
const fs = require('fs');
const path = require('path');
const { exec } = require('child_process');

const PORT = Number(process.env.PORT) || 8080;
const ROOT = __dirname;
const PUBLIC = path.join(ROOT, 'public');
const ENGINE_DIR = path.join(ROOT, 'node_modules', 'stockfish', 'src');
const CHESSJS = path.join(ROOT, 'node_modules', 'chess.js', 'dist', 'esm', 'chess.js');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.map': 'application/json',
};

const ISOLATION_HEADERS = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
  'Cross-Origin-Resource-Policy': 'same-origin',
};

function send(res, status, body, type = 'text/plain; charset=utf-8', extra = {}) {
  res.writeHead(status, { 'Content-Type': type, ...ISOLATION_HEADERS, ...extra });
  res.end(body);
}

function serveFile(res, file, cache = false) {
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) return send(res, 404, 'Not found');
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'Content-Length': st.size,
      'Cache-Control': cache ? 'public, max-age=604800, immutable' : 'no-cache',
      ...ISOLATION_HEADERS,
    });
    fs.createReadStream(file).pipe(res);
  });
}

// Resolve a URL path inside a base dir, refusing anything that escapes it.
function safeJoin(base, urlPath) {
  const p = path.normalize(path.join(base, decodeURIComponent(urlPath)));
  return p.startsWith(base) ? p : null;
}

async function proxyJson(res, url, accept = 'application/json') {
  try {
    const r = await fetch(url, { headers: { 'User-Agent': 'local-chess-analyser', Accept: accept } });
    const text = await r.text();
    send(res, r.status, text, r.headers.get('content-type') || 'application/json');
  } catch (e) {
    send(res, 502, JSON.stringify({ error: String(e.message || e) }), 'application/json');
  }
}

const USER_RE = /^[A-Za-z0-9_-]{2,40}$/;

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const p = url.pathname;

  // --- API proxies -------------------------------------------------------
  // chess.com: list of monthly archives, or one archive
  let m;
  if ((m = p.match(/^\/api\/chesscom\/([^/]+)\/archives$/))) {
    if (!USER_RE.test(m[1])) return send(res, 400, 'Bad username');
    return proxyJson(res, `https://api.chess.com/pub/player/${m[1].toLowerCase()}/games/archives`);
  }
  if ((m = p.match(/^\/api\/chesscom\/([^/]+)\/(\d{4})\/(\d{2})$/))) {
    if (!USER_RE.test(m[1])) return send(res, 400, 'Bad username');
    return proxyJson(res, `https://api.chess.com/pub/player/${m[1].toLowerCase()}/games/${m[2]}/${m[3]}`);
  }
  // lichess: last N games as NDJSON
  if ((m = p.match(/^\/api\/lichess\/([^/]+)$/))) {
    if (!USER_RE.test(m[1])) return send(res, 400, 'Bad username');
    const max = Math.min(Number(url.searchParams.get('max')) || 30, 100);
    return proxyJson(
      res,
      `https://lichess.org/api/games/user/${m[1]}?max=${max}&pgnInJson=true&clocks=true&evals=false&opening=true`,
      'application/x-ndjson'
    );
  }

  // --- static -------------------------------------------------------------
  if (p === '/vendor/chess.js') return serveFile(res, CHESSJS, true);
  if (p.startsWith('/engine/')) {
    const f = safeJoin(ENGINE_DIR, p.slice('/engine/'.length));
    return f ? serveFile(res, f, true) : send(res, 403, 'Forbidden');
  }
  const f = safeJoin(PUBLIC, p === '/' ? 'index.html' : p.slice(1));
  return f ? serveFile(res, f) : send(res, 403, 'Forbidden');
});

server.listen(PORT, '127.0.0.1', () => {
  const addr = `http://localhost:${PORT}`;
  console.log(`\n  Chess analyser running at ${addr}\n  (Ctrl+C to stop)\n`);
  if (process.argv.includes('--open')) {
    const cmd = process.platform === 'win32' ? `start "" ${addr}` : process.platform === 'darwin' ? `open ${addr}` : `xdg-open ${addr}`;
    exec(cmd);
  }
});
