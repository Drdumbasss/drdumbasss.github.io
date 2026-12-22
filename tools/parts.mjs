// Pieces of the build that the app (build.mjs) and the website (build-site.mjs) share.
import * as esbuild from 'esbuild';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const at = rel => fileURLToPath(new URL('../' + rel, import.meta.url));

// The computer opponent runs in a worker made from a string, so that the app stays one file:
// src/lib/engine-worker.js, bundled, is what `import src from 'virtual:engine-worker-src'` gives.
export async function engineWorker({ minify = true } = {}) {
  const r = await esbuild.build({
    entryPoints: [at('src/lib/engine-worker.js')], bundle: true, write: false, format: 'iife', minify,
    target: 'es2020', platform: 'browser', logLevel: 'warning', legalComments: 'inline',
  });
  const code = r.outputFiles[0].text;
  return {
    code,
    plugin: {
      name: 'virtual-worker',
      setup(b) {
        b.onResolve({ filter: /^virtual:engine-worker-src$/ }, () => ({ path: 'engine-worker-src', namespace: 'virtual' }));
        b.onLoad({ filter: /^engine-worker-src$/, namespace: 'virtual' }, () => ({ contents: 'export default ' + JSON.stringify(code) + ';', loader: 'js' }));
      },
    },
  };
}

// Font sizes are written in px and built in rem, so that text follows the size set in the browser (16 px is the
// usual one). A size written in PX stays: the coordinates on a board belong to the board, which does not grow.
export const textInRem = css => css.replace(/([{;\s]font(?:-size)?:)([^;}]+)/g,
  (m, name, value) => name + value.replace(/(\d*\.?\d+)px/g, (x, n) => `${+(n / 16).toFixed(4)}rem`));

// The chess pieces as SVG symbols (#pc-wK … #pc-bP), drawn with <use>. codes: only these pieces.
export const PIECES = ['wK', 'wQ', 'wR', 'wB', 'wN', 'wP', 'bK', 'bQ', 'bR', 'bB', 'bN', 'bP'];
export function pieceArt(code) {
  const svg = fs.readFileSync(at(`assets/pieces/${code}.svg`), 'utf8');
  return {
    viewBox: (svg.match(/viewBox="([^"]+)"/) || [])[1] || '0 0 800 800',
    inner: svg.replace(/^[\s\S]*?<svg[^>]*>/, '').replace(/<\/svg>\s*$/, ''),
  };
}
export function sprite(codes = PIECES) {
  const symbols = PIECES.filter(p => codes.includes(p)).map(p => {
    const { viewBox, inner } = pieceArt(p);
    return `<symbol id="pc-${p}" viewBox="${viewBox}">${inner}</symbol>`;
  }).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="0" height="0" style="position:absolute;width:0;height:0;overflow:hidden" aria-hidden="true" focusable="false"><defs>${symbols}</defs></svg>`;
}
