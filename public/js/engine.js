// Thin promise-based wrapper around the Stockfish WASM web worker (UCI protocol).

const FULL_ENGINE = '/engine/stockfish-17.1-8e4d048.js';          // strong, multi-threaded (needs cross-origin isolation)
const LITE_ENGINE = '/engine/stockfish-17.1-lite-single-03e3232.js'; // small fallback, single-threaded

export class Engine {
  constructor() {
    this.worker = null;
    this.listeners = new Set();
    this.queue = Promise.resolve();
    this.current = null;
    this.name = '';
  }

  async init() {
    const canThread = typeof SharedArrayBuffer !== 'undefined' && self.crossOriginIsolated;
    const path = canThread ? FULL_ENGINE : LITE_ENGINE;
    this.worker = new Worker(path);
    this.worker.onmessage = (e) => {
      const line = typeof e.data === 'string' ? e.data : String(e.data);
      for (const fn of this.listeners) fn(line);
    };
    this.worker.onerror = (e) => console.error('Engine worker error', e);

    await this._waitFor('uci', (l) => l === 'uciok', (l) => {
      if (l.startsWith('id name')) this.name = l.slice(8);
    });
    if (canThread) {
      const threads = Math.max(1, Math.min((navigator.hardwareConcurrency || 2) - 1, 8));
      this.send(`setoption name Threads value ${threads}`);
      this.send('setoption name Hash value 128');
      this.threads = threads;
    } else {
      this.send('setoption name Hash value 32');
      this.threads = 1;
    }
    await this.ready();
    return this;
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
   * opts: { depth, movetime, multipv, onInfo(lines) }
   */
  analyse(fen, opts = {}) {
    const job = this.queue.then(() => this._run(fen, opts));
    this.queue = job.catch(() => {});
    return job;
  }

  /** Stop the current search if it carries `tag` (its promise still resolves with what it found). */
  stop(tag) {
    if (this.current && (tag === undefined || this.currentTag === tag)) this.send('stop');
  }

  _run(fen, { depth = 16, movetime, multipv = 1, onInfo, cancelled, tag } = {}) {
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
