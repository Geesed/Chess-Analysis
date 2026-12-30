// Offline support: registers the service worker, saves the engine, and brings in new versions.

const ENGINE_CACHE = 'engine-v1'; // same name as in sw.js
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Start using the version that is waiting, and reload into it. */
function switchTo(worker) {
  navigator.serviceWorker.addEventListener('controllerchange', () => location.reload(), { once: true });
  worker.postMessage('use');
}

/**
 * Call before starting the engine.
 * idle() => nothing is open that a reload would lose. offer(restart) => a new version is ready.
 */
export async function setupOffline({ idle, offer }) {
  if (!('serviceWorker' in navigator)) return;
  try {
    const reg = await navigator.serviceWorker.register('sw.js');
    if (reg.waiting && reg.active && idle()) {
      switchTo(reg.waiting);
      await sleep(4000); // normally the page is gone long before this
    }
    const found = (worker) =>
      worker?.addEventListener('statechange', () => worker.state === 'installed' && reg.active && offer(() => switchTo(worker)));
    if (reg.waiting && reg.active) offer(() => switchTo(reg.waiting));
    if (reg.active) found(reg.installing);
    reg.addEventListener('updatefound', () => found(reg.installing));
    // an installed app can stay open for days: look again when it comes back to the front
    let looked = Date.now();
    document.addEventListener('visibilitychange', () => {
      if (document.hidden || Date.now() - looked < 36e5) return;
      looked = Date.now();
      reg.update().catch(() => {}); // offline
    });
    // On hosts that can't send isolation headers, the service worker adds them,
    // but only once it controls the page: reload once. On a slow connection, start
    // with the smaller engine instead, and get the headers on the next visit.
    if (!self.crossOriginIsolated && !sessionStorage.getItem('isolationReload')) {
      const ready = await Promise.race([navigator.serviceWorker.ready, sleep(10000)]);
      if (!ready || !idle()) return;
      sessionStorage.setItem('isolationReload', '1');
      location.reload();
      await new Promise(() => {}); // the page is going away
    }
  } catch (e) {
    console.warn('Offline support unavailable', e);
  }
}

/**
 * Look for a new version now, and fetch it if there is one.
 * Returns a function that restarts into the new version, or 'latest', 'local' (served from a folder on this computer, so
 * reloading is all it takes), 'offline' or 'failed'.
 */
export async function checkForUpdate() {
  try {
    if (/BUILD = 'dev'/.test(await (await fetch('sw.js', { cache: 'no-store' })).text())) return 'local';
    const reg = await navigator.serviceWorker.getRegistration();
    if (!reg) return 'failed';
    if (!reg.waiting && !reg.installing) await reg.update();
    const worker = reg.installing;
    if (worker)
      await new Promise((done) => {
        const look = () => ['installing', 'parsed'].includes(worker.state) || done();
        worker.addEventListener('statechange', look);
        look();
      });
    if (worker?.state === 'redundant') return 'failed'; // the download broke off
    const { waiting } = reg;
    return waiting ? () => switchTo(waiting) : 'latest';
  } catch {
    return 'offline';
  }
}

/** Save the engine files in use, reporting progress through `status(text)`. */
export async function saveForOffline(files, status) {
  if (!('serviceWorker' in navigator) || !('caches' in self)) return;
  try {
    navigator.storage?.persist?.().catch(() => {}); // ask the browser not to evict it
    await navigator.serviceWorker.ready; // app files are saved by now
    const cache = await caches.open(ENGINE_CACHE);
    const wanted = files.map((f) => new URL(f, location.href).href);
    let done = 0;
    for (const url of wanted) {
      if (!(await cache.match(url))) {
        status(`saving for offline ${done}/${wanted.length}…`);
        await cache.add(url);
      }
      done++;
    }
    // drop files from an older engine version
    for (const req of await cache.keys()) if (!wanted.includes(req.url)) await cache.delete(req);
    status('ready offline ✓');
  } catch (e) {
    console.warn('Could not save the engine for offline use', e);
    status('not saved for offline use');
    window.addEventListener('online', () => saveForOffline(files, status), { once: true });
  }
}
