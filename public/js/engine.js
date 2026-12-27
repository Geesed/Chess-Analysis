// Thin promise-based wrapper around the Stockfish WASM web worker (UCI protocol).

// Paths are relative so the app also works from a sub-folder (e.g. GitHub Pages).
const FULL_ENGINE = {
  // strong, multi-threaded (needs cross-origin isolation); used on computers
  js: 'engine/stockfish-17.1-8e4d048.js',
  wasm: [0, 1, 2, 3, 4, 5].map((i) => `engine/stockfish-17.1-8e4d048-part-${i}.wasm`),
};
const PHONE_ENGINE = {
  // small multi-threaded build: the full one is ~80 MB, too heavy for phones
  js: 'engine/stockfish-17.1-lite-51f59da.js',
  wasm: ['engine/stockfish-17.1-lite-51f59da.wasm'],
};
export const FALLBACK_ENGINE = {
  // small single-threaded build for browsers without cross-origin isolation
  js: 'engine/stockfish-17.1-lite-single-03e3232.js',
  wasm: ['engine/stockfish-17.1-lite-single-03e3232.wasm'],
};

// iPads report themselves as Macs, hence the touch check
export const isPhone = () => /Android|iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);

export class Engine {
  /** lite: the small single-threaded build, for running several at once */
  constructor({ lite = false } = {}) {
    this.lite = lite;
    this.worker = null;
    this.listeners = new Set();
    // jobs asked for while the engine is still loading wait for it
    this.queue = new Promise((resolve) => (this._start = resolve));
    this.current = null;
    this.name = '';
  }

  async init() {
    const phone = isPhone();
    const canThread = !this.lite && typeof SharedArrayBuffer !== 'undefined' && self.crossOriginIsolated && !(phone && localStorage.getItem('engine:single'));
    if (!canThread) return this._boot(FALLBACK_ENGINE, false, phone);
    try {
      return await this._boot(phone ? PHONE_ENGINE : FULL_ENGINE, true, phone);
    } catch (e) {
      // Some phones refuse the shared memory that threads need: use the small engine, now and next time.
      console.info('Threads are not available, using the single-threaded engine', e);
      this.quit();
      this.listeners.clear();
      await this._boot(FALLBACK_ENGINE, false, phone);
      if (phone && e.crashed) localStorage.setItem('engine:single', '1');
      return this;
    }
  }

  async _boot(build, canThread, phone) {
    this.files = [build.js, ...build.wasm];
    this.worker = new Worker(new URL(`../${build.js}`, import.meta.url)); // also right when this runs inside a worker
    const failed = new Promise((_, reject) => {
      this.worker.onerror = (e) => {
        console.warn('Engine worker error', e.message);
        reject(Object.assign(new Error('The engine could not be loaded.'), { crashed: true }));
      };
      // an engine that can't get its memory may also just stay silent
      if (canThread && phone) setTimeout(() => reject(new Error('The engine did not answer.')), 40000);
    });
    failed.catch(() => {});
    this.worker.onmessage = (e) => {
      const line = typeof e.data === 'string' ? e.data : String(e.data);
      for (const fn of this.listeners) fn(line);
    };

    const hello = this._waitFor('uci', (l) => l === 'uciok', (l) => {
      if (l.startsWith('id name')) this.name = l.slice(8);
    });
    await Promise.race([hello, failed]);
    if (canThread) {
      const threads = Math.max(1, Math.min((navigator.hardwareConcurrency || 2) - 1, phone ? 4 : 8));
      this.send(`setoption name Threads value ${threads}`);
      this.send(`setoption name Hash value ${phone ? 32 : 128}`);
      this.threads = threads;
    } else {
      this.send(`setoption name Hash value ${this.lite ? 16 : 32}`);
      this.threads = 1;
    }
    await Promise.race([this.ready(), failed]);
    this._start();
    return this;
  }

  /** Shut the engine down for good. */
  quit() {
    this.worker?.terminate();
    this.worker = null;
  }

  send(cmd) {
    this.worker.postMessage(cmd);
  }

  ready() {
    return this._waitFor('isready', (l) => l === 'readyok');
  }

  _waitFor(cmd, done, onLine) {
    return new Promise((resolve) => {
      const fn = (l) => {
        onLine && onLine(l);
        if (done(l)) {
          this.listeners.delete(fn);
          resolve(l);
        }
      };
      this.listeners.add(fn);
      if (cmd) this.send(cmd);
    });
  }

  /**
   * Analyse a position. Jobs are serialised; each returns
   * { lines: [{ multipv, depth, cp, mate, pv: [uci...] }], bestmove }
   * Scores are from the point of view of the side to move.
   * opts: { depth, movetime, multipv, onInfo(lines), options }
   * options: UCI options for this search only (the strength limiter); reset by the next search.
   */
  analyse(fen, opts = {}) {
    const job = this.queue.then(() => this._run(fen, opts));
    this.queue = job.catch(() => {});
    return job;
  }

  newGame() {
    this.queue = this.queue.then(() => this.send('ucinewgame'));
  }

  /** Stop the current search if it carries `tag` (its promise still resolves with what it found). */
  stop(tag) {
    if (this.current && (tag === undefined || this.currentTag === tag)) this.send('stop');
  }

  _run(fen, { depth = 16, movetime, multipv = 1, onInfo, cancelled, tag, options } = {}) {
    if (cancelled && cancelled()) return Promise.resolve({ lines: [], bestmove: null, cancelled: true });
    return new Promise((resolve) => {
      const lines = [];
      const fn = (l) => {
        if (l.startsWith('info') && l.includes(' pv ')) {
          if (/ (lower|upper)bound/.test(l)) return;
          const info = parseInfo(l);
          if (!info) return;
          lines[info.multipv - 1] = info;
          onInfo && onInfo(lines.filter(Boolean));
        } else if (l.startsWith('bestmove')) {
          this.listeners.delete(fn);
          this.current = null;
          const bm = l.split(/\s+/)[1];
          resolve({ lines: lines.filter(Boolean), bestmove: bm && bm !== '(none)' ? bm : null });
        }
      };
      this.listeners.add(fn);
      this.current = fn;
      this.currentTag = tag;
      const limited = !!options?.UCI_LimitStrength;
      if (limited || this.limited) {
        this.send(`setoption name UCI_LimitStrength value ${limited}`);
        if (limited) this.send(`setoption name UCI_Elo value ${options.UCI_Elo}`);
        this.limited = limited;
      }
      this.send(`setoption name MultiPV value ${multipv}`);
      this.send(`position fen ${fen}`);
      this.send(movetime ? `go movetime ${movetime}` : `go depth ${depth}`);
    });
  }
}

function parseInfo(l) {
  const t = l.split(/\s+/);
  const out = { multipv: 1, depth: 0, cp: null, mate: null, pv: [] };
  for (let i = 0; i < t.length; i++) {
    switch (t[i]) {
      case 'depth': out.depth = +t[++i]; break;
      case 'multipv': out.multipv = +t[++i]; break;
      case 'score':
        if (t[i + 1] === 'cp') out.cp = +t[i + 2];
        else if (t[i + 1] === 'mate') out.mate = +t[i + 2];
        i += 2;
        break;
      case 'pv': out.pv = t.slice(i + 1); i = t.length; break;
    }
  }
  return out.pv.length ? out : null;
}
