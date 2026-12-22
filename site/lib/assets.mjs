// The site's files other than pages: styles, scripts, fonts. All get a name that changes with their
// content, so browsers can keep them for good.
import * as esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { engineWorker, textInRem } from '../../tools/parts.mjs';

const at = rel => fileURLToPath(new URL('../../' + rel, import.meta.url));
const hashed = (name, ext, data) => `assets/${name}-${createHash('sha256').update(data).digest('hex').slice(0, 8)}${ext}`;

// ------------------------------------------------------------------------------ fonts

// Both faces the design uses, in the Latin range (SIL Open Font License 1.1), served from the site
// itself. site/fonts/ holds one file each with the weights and widths the styles use:
// tools/make-fonts.py makes them.
const RANGE = 'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD';
const FONTS = [
  { family: 'Archivo', name: 'archivo', faces: 'font-weight:800;font-stretch:75% 100%;' },
  { family: 'Inter', name: 'inter', faces: 'font-weight:400 700;' },
];
// The local fonts used until then, scaled so that lines break in the same places and nothing moves
// when the web fonts arrive: Arial, or Roboto on Android. [family, weights, widths, local names,
// scale], measured by tools/fallbacks.cjs; site.css puts the families in line.
const REGULAR = ['Arial', 'ArialMT', 'Liberation Sans'], BOLD = ['Arial Bold', 'Arial-BoldMT', 'Liberation Sans Bold'];
const ANDROID = ['Roboto', 'Roboto-Regular'], ANDROID_BOLD = ['Roboto Bold', 'Roboto-Bold'];
const STAND_INS = [
  ['Inter fallback', '100 500', '', REGULAR, 1.064],
  ['Inter fallback', '600 900', '', BOLD, 1.01],
  ['Inter fallback 2', '100 500', '', ANDROID, 1.072],
  ['Inter fallback 2', '600 900', '', ANDROID_BOLD, 1.074],
  ['Archivo fallback', '600 900', '62% 83%', BOLD, 0.859],
  ['Archivo fallback', '600 900', '84% 125%', BOLD, 0.89],
  ['Archivo fallback 2', '600 900', '62% 83%', ANDROID_BOLD, 0.917],
  ['Archivo fallback 2', '600 900', '84% 125%', ANDROID_BOLD, 0.95],
];
const HEIGHT = { Inter: [0.96875, 0.2412], Archivo: [0.878, 0.21] };   // above and below the line, in em
const FALLBACKS = STAND_INS.map(([family, weights, widths, names, scale]) => {
  const pc = x => `${+(100 * x).toFixed(1)}%`, [up, down] = HEIGHT[family.split(' ')[0]];
  return `@font-face{font-family:'${family}';src:${names.map(n => `local('${n}')`).join(',')};font-weight:${weights};${widths && `font-stretch:${widths};`}size-adjust:${pc(scale)};ascent-override:${pc(up / scale)};descent-override:${pc(down / scale)};line-gap-override:0%}\n`;
}).join('');

function fonts(files) {
  return FONTS.map(f => {
    const data = fs.readFileSync(at(`site/fonts/${f.name}.woff2`));
    const name = hashed(f.name, '.woff2', data);
    files.set(name, data);
    files.set(`licences/${f.name}-font.txt`, fs.readFileSync(at(`site/fonts/${f.name}-license.txt`)));
    return { path: name, css: `@font-face{font-family:'${f.family}';font-style:normal;font-display:swap;${f.faces}src:url(${path.posix.basename(name)}) format('woff2');unicode-range:${RANGE}}\n` };
  });
}

// ------------------------------------------------------------------------------ styles

// light-dark(a, b) needs a browser from 2024 or later. The site follows the system's setting only,
// so the older media query says the same: every declaration with light-dark() becomes the light one,
// and a copy with the dark value in @media (prefers-color-scheme: dark) follows its rule.
export function lowerLightDark(css) {
  const pick = (decl, dark) => {
    let out = '', i = 0, k;
    while ((k = decl.indexOf('light-dark(', i)) >= 0) {
      let depth = 0, j = k + 'light-dark('.length, comma = -1;
      const from = j;
      for (; j < decl.length; j++) {
        if (decl[j] === '(') depth++;
        else if (decl[j] === ')') { if (!depth) break; depth--; }
        else if (decl[j] === ',' && !depth && comma < 0) comma = j;
      }
      out += decl.slice(i, k) + (dark ? decl.slice(comma + 1, j) : decl.slice(from, comma)).trim();
      i = j + 1;
    }
    return out + decl.slice(i);
  };
  // innermost blocks only: rules, not the at-rules around them
  return css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/([^{};]+)\{([^{}]*)\}/g, (m, sel, body) => {
    if (!body.includes('light-dark(')) return m;
    const decls = body.split(';').filter(d => d.trim());
    const dark = decls.filter(d => d.includes('light-dark(')).map(d => pick(d, true));
    return `${sel}{${decls.map(d => pick(d, false)).join(';')}}@media (prefers-color-scheme:dark){${sel}{${dark.join(';')}}}`;
  });
}

// The style sheets of each type of page; one file per set.
const STYLES = {
  home: ['home', 'learn'],
  text: ['learn'],
  drills: ['drills', 'learn'],
  drill: ['drills', 'drills-memory', 'learn'],
  puzzles: ['puzzles', 'learn'],
  play: ['play', 'learn'],
  progress: ['progress'],
};
const STYLE_OF = { home: 'home', guide: 'text', chapter: 'text', text: 'text', drills: 'drills', drill: 'drill', puzzles: 'puzzles', set: 'puzzles', play: 'play', endgame: 'play', progress: 'progress' };

async function styles(files, fontCss, minify) {
  const read = f => fs.readFileSync(at(f), 'utf8');
  const out = {};
  for (const [name, parts] of Object.entries(STYLES)) {
    const css = lowerLightDark(textInRem([fontCss, FALLBACKS, read('src/css/base.css'), ...parts.map(p => read(`src/css/${p}.css`)), read('site/css/site.css')].join('\n')));
    if (css.includes('light-dark(')) throw new Error(`styles ${name}: light-dark() left over`);
    const { code } = await esbuild.transform(css, { loader: 'css', minify });
    out[name] = hashed(name, '.css', code);
    files.set(out[name], code);
  }
  return out;
}

// ------------------------------------------------------------------------------ scripts

// One entry per kind of page and one per drill; what they share is split off by esbuild.
const SCRIPT_OF = { home: 'home', drills: 'drills', puzzles: 'puzzles', set: 'puzzles', play: 'play', endgame: 'play', progress: 'progress' };

async function scripts(files, drillIds, minify) {
  const worker = await engineWorker({ minify });
  const entries = Object.fromEntries([...new Set(Object.values(SCRIPT_OF))].map(n => [n, at(`site/boot/${n}.js`)]));
  for (const id of drillIds) entries[`drill-${id}`] = `drill:${id}`;
  const site = {
    name: 'site',
    setup(b) {
      b.onResolve({ filter: /^drill:/ }, a => ({ path: a.path.slice(6), namespace: 'drill' }));
      b.onLoad({ filter: /.*/, namespace: 'drill' }, a => ({
        contents: `import mod from '../../src/drills/${a.path}.js';\nimport { drill } from './drill.js';\ndrill(${JSON.stringify(a.path)}, mod);\n`,
        resolveDir: at('site/boot'), loader: 'js',
      }));
      // course progress needs to know which puzzles exist, not the puzzles
      b.onResolve({ filter: /data\/puzzles\.json$/ }, a => (/progress-model\.js$/.test(a.importer) ? { path: 'puzzle-ids', namespace: 'site' } : null));
      b.onLoad({ filter: /^puzzle-ids$/, namespace: 'site' }, () => {
        const { sets } = JSON.parse(fs.readFileSync(at('src/data/puzzles.json'), 'utf8'));
        return { contents: JSON.stringify({ sets: Object.fromEntries(Object.entries(sets).map(([k, list]) => [k, list.map(p => ({ id: p.id }))])) }), loader: 'json' };
      });
    },
  };
  const r = await esbuild.build({
    entryPoints: entries, bundle: true, write: false, metafile: true, format: 'esm', splitting: true, minify, target: 'es2020',
    outdir: at('.site-scripts'), entryNames: 'assets/[name]-[hash]', chunkNames: 'assets/[name]-[hash]', platform: 'browser', logLevel: 'warning',
    legalComments: 'inline', plugins: [worker.plugin, site], absWorkingDir: at('.'),
  });
  const rel = p => path.relative(at('.site-scripts'), path.resolve(at('.'), p)).split(path.sep).join('/');
  for (const f of r.outputFiles) files.set(rel(f.path), f.text);
  const out = {};
  for (const [file, o] of Object.entries(r.metafile.outputs)) {
    if (!o.entryPoint) continue;
    const name = rel(file).replace(/^assets\/(.+)-[A-Z0-9]+\.js$/, '$1');
    const seen = new Set();
    const visit = f => { for (const i of r.metafile.outputs[f].imports) if (i.kind === 'import-statement' && !seen.has(i.path)) { seen.add(i.path); visit(i.path); } };
    visit(file);
    out[name] = { script: rel(file), preloads: [...seen].map(rel) };
  }
  return out;
}

// ------------------------------------------------------------------------------ all of them

// Returns { files: Map(path -> content), of(page) -> { css, fonts, script, preloads } }.
export async function buildAssets({ drillIds, minify = true }) {
  const files = new Map();
  const faces = fonts(files);
  const [css, js] = await Promise.all([styles(files, faces.map(f => f.css).join(''), minify), scripts(files, drillIds, minify)]);
  return {
    files,
    of(page) {
      const name = page.type === 'drill' ? `drill-${page.id}` : SCRIPT_OF[page.type];
      const s = name ? js[name] : null;
      if (name && !s) throw new Error(`no script ${name}`);
      return { css: css[STYLE_OF[page.type]], fonts: faces.map(f => f.path), script: s?.script || '', preloads: s?.preloads || [] };
    },
  };
}
