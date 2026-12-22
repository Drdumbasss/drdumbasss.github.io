// Builds the app, one page with everything in it: node build.mjs [--out <dir>] [--dev]   (--dev: skip
// minification). The website, a page per screen, is built by build-site.mjs.
// - bundles src/lib/engine-worker.js to a string (exposed as `virtual:engine-worker-src`)
// - bundles src/main.js to <out>/app.js
// - assembles <out>/index.html from src/index.html:
//     /*@css*/                       -> src/css/base.css followed by every other src/css/*.css (alphabetical)
//     <!-- @sprite -->               -> hidden SVG sprite with the 12 piece symbols (#pc-wK ... #pc-bP)
//     <!-- @include content/x.html -->  -> contents of src/content/x.html (empty comment if missing)
// - always also writes <out>/standalone.html (app.js inlined) for offline use.
import * as esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { engineWorker, sprite, textInRem } from './tools/parts.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const outArg = args.indexOf('--out');
const OUT = path.resolve(outArg >= 0 ? args[outArg + 1] : path.join(ROOT, 'dist'));
const MINIFY = !args.includes('--dev');   // licence comments (@license, /*!) are kept either way
fs.mkdirSync(OUT, { recursive: true });

const src = (...p) => path.join(ROOT, 'src', ...p);

// 1. Worker bundle -> string
const { code: workerCode, plugin: virtualWorker } = await engineWorker({ minify: MINIFY });

// 2. App bundle
const app = await esbuild.build({
  entryPoints: [src('main.js')], bundle: true, write: false, format: 'iife', minify: MINIFY,
  target: 'es2020', platform: 'browser', logLevel: 'warning', legalComments: 'inline',
  plugins: [virtualWorker], loader: { '.json': 'json' },
});
const appCode = app.outputFiles[0].text;
fs.writeFileSync(path.join(OUT, 'app.js'), appCode);

// 3. HTML assembly
let html = fs.readFileSync(src('index.html'), 'utf8');

const cssDir = src('css');
const cssFiles = fs.existsSync(cssDir) ? fs.readdirSync(cssDir).filter(f => f.endsWith('.css')).sort() : [];
cssFiles.sort((a, b) => (a === 'base.css' ? -1 : b === 'base.css' ? 1 : a.localeCompare(b)));
const css = textInRem(cssFiles.map(f => `/* ${f} */\n` + fs.readFileSync(path.join(cssDir, f), 'utf8')).join('\n'));
html = html.replace('/*@css*/', () => css);

html = html.replace('<!-- @sprite -->', () => sprite());

html = html.replace(/<!-- @include ([\w./-]+) -->/g, (m, rel) => {
  const f = src(rel);
  return fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : `<!-- missing ${rel} -->`;
});

fs.writeFileSync(path.join(OUT, 'index.html'), html);

// 4. Standalone single file (app.js inlined). It is passed on by itself, so the licences of what is in it go along.
const inlineCode = appCode.replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '<\\!--');
const licences = ['assets/LICENSE-chess.js.txt', 'assets/pieces/LICENSE-chessnut.txt'].map(f => fs.readFileSync(path.join(ROOT, f), 'utf8').trim()).join('\n\n');
if (/<!--|--!?>/.test(licences)) throw new Error('a licence text would end the comment it stands in');
const standalone = html.replace(/<script src="app\.js"><\/script>/, () => `<script>\n${inlineCode}\n</script>`).trimEnd()
  + `\n<!--\nThis file contains chess.js and the Chessnut pieces.\n\n${licences}\n-->\n`;
fs.writeFileSync(path.join(OUT, 'standalone.html'), standalone);

const kb = n => (n / 1024).toFixed(1) + ' KB';
console.log(`built -> ${OUT}\n  index.html ${kb(html.length)}  app.js ${kb(appCode.length)}  worker ${kb(workerCode.length)}  css files: ${cssFiles.join(', ')}`);
