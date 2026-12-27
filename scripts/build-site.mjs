// Builds dist/: a static copy of the app (engine included) that any HTTPS host can serve.
import { cpSync, rmSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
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

// Number the build by its contents: installed copies fetch the new version when this changes
const hash = createHash('sha256');
for (const e of readdirSync(from('dist'), { recursive: true, withFileTypes: true }).sort((a, b) => (path.join(a.parentPath, a.name) < path.join(b.parentPath, b.name) ? -1 : 1))) {
  const file = path.join(e.parentPath, e.name);
  if (e.isFile() && !file.includes(`${path.sep}engine${path.sep}`)) hash.update(path.relative(from('dist'), file)).update(readFileSync(file));
}
const build = hash.digest('hex').slice(0, 12);
const sw = readFileSync(from('dist/sw.js'), 'utf8');
const numbered = sw.replace("const BUILD = 'dev';", `const BUILD = '${build}';`);
if (numbered === sw) throw new Error('sw.js has no BUILD line to fill in');
writeFileSync(from('dist/sw.js'), numbered);
console.log(`Built dist/ (${build})`);
