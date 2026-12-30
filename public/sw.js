// Service worker: makes the app work with no internet.
// - App files, published site: always the saved copy, so it starts at once on any connection.
//   Each build has its own number (scripts/build-site.mjs), and a new one is fetched whole
//   in the background and used from the next start, so versions never mix
// - App files, local server: network first, so edits show up; saved copy when it isn't running
// - Engine files: saved copy first (large, and their names change with each version)
// - Adds the cross-origin-isolation headers, so the multi-threaded engine also
//   works on static hosts that can't send them (e.g. GitHub Pages)

const BUILD = 'dev'; // filled in by scripts/build-site.mjs
const SHELL = `shell-${BUILD}`;
const ENGINE = 'engine-v1'; // also used by js/pwa.js

const PIECE_SETS = ['cburnett', 'merida', 'chessnut', 'mpchess', 'fantasy', 'celtic', 'spatial', 'rhosgfx', 'shapes'];
const PIECES = ['wK', 'wQ', 'wR', 'wB', 'wN', 'wP', 'bK', 'bQ', 'bR', 'bB', 'bN', 'bP'];

const APP_FILES = [
  './',
  'index.html',
  'manifest.webmanifest',
  'css/style.css',
  'js/app.js',
  'js/analyzer.js',
  'js/board.js',
  'js/bot.js',
  'js/bundles.js',
  'js/chessutil.js',
  'js/clocks.js',
  'js/engine.js',
  'js/explain.js',
  'js/explorer.js',
  'js/movetree.js',
  'js/notebook.js',
  'js/notes.js',
  'js/opening.js',
  'js/families.js',
  'js/midgame.js',
  'js/mobile.js',
  'js/openingguide.js',
  'js/openinginfo.js',
  'js/openings.js',
  'js/play.js',
  'js/position.js',
  'js/startpos.js',
  'js/puzzles.js',
  'js/pwa.js',
  'js/rating.js',
  'js/report.js',
  'js/reportui.js',
  'js/reportworker.js',
  'js/repertoire.js',
  'js/voice.js',
  'vendor/chess.js',
  'data/lines.json',
  'data/openings.json',
  'data/opening-tree.json',
  'data/puzzles.json',
  'data/rating-model.json',
  'icons/icon.svg',
  'icons/icon-180.png',
  'icons/icon-192.png',
  'icons/icon-512.png',
  ...PIECE_SETS.flatMap((set) => PIECES.map((p) => `pieces/${set}/${p}.svg`)),
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches
      .open(SHELL)
      .then((c) => c.addAll(APP_FILES.map((f) => new Request(f, { cache: 'no-cache' }))))
      .then(() => BUILD === 'dev' && self.skipWaiting())
  );
});

// the page asks for this when nothing would be lost by reloading
self.addEventListener('message', (e) => e.data === 'use' && self.skipWaiting());

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== SHELL && k !== ENGINE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  // chess.com / lichess requests go straight to the network
  if (e.request.method !== 'GET' || url.origin !== self.location.origin) return;
  const isEngine = url.pathname.includes('/engine/');
  const answer = isEngine ? cacheFirst(e.request, ENGINE) : BUILD === 'dev' ? networkFirst(e.request) : cacheFirst(e.request, SHELL);
  e.respondWith(answer.then(isolate));
});

async function cacheFirst(request, name) {
  const cache = await caches.open(name);
  return (await cache.match(request, { ignoreSearch: true })) || fetch(request);
}

async function networkFirst(request) {
  const cache = await caches.open(SHELL);
  const saved = await cache.match(request, { ignoreSearch: true });
  try {
    // don't hang on a bad connection when there's a saved copy
    const res = await fetch(request, saved ? { signal: AbortSignal.timeout(3000) } : undefined);
    if (res.ok) {
      cache.put(request, res.clone());
      return res;
    }
    return saved || res;
  } catch (err) {
    if (saved) return saved;
    throw err;
  }
}

function isolate(res) {
  if (!res.status) return res;
  const headers = new Headers(res.headers);
  headers.set('Cross-Origin-Opener-Policy', 'same-origin');
  headers.set('Cross-Origin-Embedder-Policy', 'require-corp');
  headers.set('Cross-Origin-Resource-Policy', 'same-origin');
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}
