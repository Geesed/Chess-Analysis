// Phones and tablets: the menu, where things go on a small screen, installing, and keeping the screen on.

const $ = (s) => document.querySelector(s);
/** Same limits as in style.css: a phone held upright, or on its side. */
const PHONE = '(max-width: 600px), (max-height: 500px) and (orientation: landscape)';
const TOUCH = '(any-pointer: coarse)';

export const isPhoneLayout = () => matchMedia(PHONE).matches;
export const isTouch = () => matchMedia(TOUCH).matches;

/** Scroll a list so that `el` shows, without moving the page (scrollIntoView moves both). */
export function showInList(list, el) {
  if (!el) return;
  const a = list.getBoundingClientRect();
  const b = el.getBoundingClientRect();
  if (b.top < a.top) list.scrollTop -= a.top - b.top;
  else if (b.bottom > a.bottom) list.scrollTop += b.bottom - a.bottom;
}

/** Give text to the phone's share sheet, where a file can be saved or sent. False: not possible here. */
export async function shareFile(name, text, type) {
  if (!isTouch() || !navigator.canShare) return false;
  const files = [new File([text], name, { type })];
  if (!navigator.canShare({ files })) return false;
  try {
    await navigator.share({ files });
  } catch (e) {
    return e.name === 'AbortError'; // closing the sheet is an answer too
  }
  return true;
}

function setupMenu() {
  const button = $('#menu-btn');
  const menu = $('#menu');
  const set = (open) => {
    menu.classList.toggle('open', open);
    button.setAttribute('aria-expanded', open);
  };
  button.addEventListener('click', () => set(!menu.classList.contains('open')));
  menu.addEventListener('click', (e) => e.target.closest('button') && set(false));
  document.addEventListener('pointerdown', (e) => e.target.closest('.topbar') || set(false));
  document.addEventListener('keydown', (e) => e.key === 'Escape' && set(false));
}

/** On a phone the graph goes below the explanation, and the wide buttons next to the game's title. */
function setupLayout() {
  const home = $('.controls');
  const move = () => {
    const small = isPhoneLayout();
    if (small) $('.meta-row').append($('#play-here'), $('#explore'));
    else home.append($('#play-here'), $('#explore'));
    const graph = [$('#graph'), $('#graph-bar'), $('#progress-text')];
    if (small) $('#moves-card').after(...graph);
    else home.after(...graph);
  };
  move();
  matchMedia(PHONE).addEventListener('change', move);
}

/** Pressing a line in the text moves the board: bring it into view if it isn't. */
function setupFollow(fen) {
  let before;
  const side = $('.side-col');
  side.addEventListener('click', () => (before = fen()), true);
  side.addEventListener('click', () =>
    setTimeout(() => {
      if (fen() === before) return;
      const wrap = $('.board-wrap');
      const r = wrap.getBoundingClientRect();
      if (r.top < -r.height / 4) wrap.scrollIntoView({ behavior: 'smooth', block: 'start' });
    })
  );
}

/** busy() => the screen should stay on now: a phone that locks itself pauses the engine. */
function setupWakeLock(busy) {
  if (!navigator.wakeLock) return;
  let lock = null;
  let asking = false;
  setInterval(async () => {
    const want = !document.hidden && busy();
    if (!want && lock) {
      lock.release().catch(() => {});
      lock = null;
    } else if (want && !lock && !asking) {
      asking = true;
      try {
        lock = await navigator.wakeLock.request('screen');
        lock.addEventListener('release', () => (lock = null)); // also happens when switching apps
      } catch {
        // battery saver, say: the screen just goes off as usual
      }
      asking = false;
    }
  }, 3000);
}

/** The welcome screen says how to get the app on this phone. */
function setupInstall() {
  const box = $('#install');
  const installed = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  if (installed || !isTouch() || !('serviceWorker' in navigator)) return;
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || /Macintosh/.test(navigator.userAgent);
  const how = ios
    ? 'Tap Share, then <b>Add to Home Screen</b>. Open it from there once while online, and wait for “ready offline”. Do this first: the app on your home screen keeps its own games, apart from the browser’s.'
    : 'Open the browser’s menu, then <b>Install app</b> or <b>Add to Home screen</b>.';
  box.hidden = false;
  box.querySelector('p').innerHTML = how;
  const button = box.querySelector('button');
  let offer = null;
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    offer = e;
    button.hidden = false;
    box.querySelector('p').textContent = 'It opens like any other app, and works with no internet.';
  });
  button.addEventListener('click', () => {
    offer?.prompt();
    offer = null;
    button.hidden = true;
  });
  window.addEventListener('appinstalled', () => (box.hidden = true));
}

/** app: { fen(), busy() } */
export function setupMobile({ fen, busy }) {
  setupMenu();
  setupLayout();
  setupFollow(fen);
  setupWakeLock(busy);
  setupInstall();
}
