// Builds dist/: a static copy of the app (engine included) that any HTTPS host can serve.
import { cpSync, rmSync, mkdirSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const from = (...p) => path.join(root, ...p);

rmSync(from('dist'), { recursive: true, force: true });
cpSync(from('public'), from('dist'), { recursive: true });
mkdirSync(from('dist', 'vendor'));
mkdirSync(from('dist', 'engine'));
cpSync(from('node_modules/chess.js/dist/esm/chess.js'), from('dist/vendor/chess.js'));

// only the builds js/engine.js uses
const used = /^stockfish-17\.1-(8e4d048|lite-51f59da|lite-single-03e3232)(-part-\d)?\.(js|wasm)$/;
for (const f of readdirSync(from('node_modules/stockfish/src'))) {
  if (used.test(f)) cpSync(from('node_modules/stockfish/src', f), from('dist/engine', f));
}
console.log('Built dist/');
