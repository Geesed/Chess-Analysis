// Everything the app loads must be on the service worker's list, or it breaks without internet.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';

const root = new URL('../public/', import.meta.url);
const sw = readFileSync(new URL('sw.js', root), 'utf8');
const listed = new Function(`${sw.slice(sw.indexOf('const PIECE_SETS'), sw.indexOf('self.addEventListener'))}; return APP_FILES;`)();

test('every app file is saved for offline use', () => {
  const files = readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && !e.name.startsWith('.'))
    .map((e) => `${e.parentPath}/${e.name}`.replaceAll('//', '/').split('/public/')[1])
    .filter((f) => f !== 'sw.js');
  assert.deepEqual(files.filter((f) => !listed.includes(f)), []);
});

test('every file on the list exists', () => {
  const made = ['./', 'vendor/chess.js']; // the page itself, and one added by the server and the build
  assert.deepEqual(listed.filter((f) => !made.includes(f) && !existsSync(new URL(f, root))), []);
});
