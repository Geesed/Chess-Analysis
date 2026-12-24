// Analyses games for the report away from the page, so it stays responsive. Each of these runs its own small engine.
// In: { book, depth } once, then { meta } per game. Out: { summary } or { error } per game, or { fatal }.
import { Engine } from './engine.js';
import { summarise } from './report.js';

let ready, engine, book, depth;

self.onmessage = async ({ data }) => {
  if (data.book) {
    ({ book, depth } = data);
    engine = new Engine({ lite: true });
    ready = engine.init();
    ready.catch((e) => self.postMessage({ fatal: e.message }));
    return;
  }
  await ready;
  try {
    engine.newGame();
    self.postMessage({ summary: await summarise(data.meta, (fen) => engine.analyse(fen, { depth, multipv: 1 }), book) });
  } catch (e) {
    self.postMessage({ error: String(e?.message || e) });
  }
};
