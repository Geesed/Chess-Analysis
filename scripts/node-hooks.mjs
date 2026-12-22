// Lets Node scripts and tests import the browser modules in public/js:
// they are ES modules, and the app's /vendor/chess.js is the chess.js package.
import { registerHooks } from 'node:module';
registerHooks({
  resolve(spec, ctx, next) {
    if (spec.endsWith('/vendor/chess.js')) return next('chess.js', { ...ctx, parentURL: import.meta.url });
    const r = next(spec, ctx);
    return r.url.includes('/public/js/') ? { ...r, format: 'module' } : r;
  },
});
