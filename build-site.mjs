// Builds the website, a page per screen and per chapter of the guide:
//
//   node build-site.mjs [--site <address>] [--out <dir>] [--dev]
//
// --site is the address the site will have, https://example.com/ or https://name.github.io/folder/.
// Without it, SITE_URL in the environment or "url" in site/config.json is used. The address goes
// into canonical links, the sitemap, shared links and structured data; without any address the pages
// work the same, but those are left out. Links between pages are relative, so the same files work
// under every address. --out: dist-site if not given. --dev: nothing is minified.
//
// site/pages.mjs lists the pages, site/text/ holds what is written on them, site/lib/ puts them
// together. ARCHITECTURE.md, "Website", explains the parts.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseHTML } from 'linkedom';
import { PAGES, NOT_FOUND, REDIRECTS } from './site/pages.mjs';
import { buildAssets } from './site/lib/assets.mjs';
import { createRenderer } from './site/lib/render.mjs';
import { mainOf, viewOf, linkGo, keepTogether, questionsOf, tidy } from './site/lib/compose.mjs';
import { documentOf, crumbsOf, escape } from './site/lib/document.mjs';
import { structuredData } from './site/lib/schema.mjs';
import { relativeLinks, rootOf } from './site/lib/links.mjs';
import { sprite } from './tools/parts.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));

function siteAddress(given, from) {
  if (!given) return '';
  let u = null;
  try { u = new URL(given); } catch { /* no address at all */ }
  if (!u || !/^https?:$/.test(u.protocol) || u.search || u.hash || u.username || u.pathname.includes('//') || /\.html?$/i.test(u.pathname)) {
    throw new Error(`${from} has to be the whole address of the site, such as https://www.example.com/, but is ${given}`);
  }
  return u.href.replace(/\/?$/, '/');
}

// The text of site/config.json, with a message that names the file and the field when something in it cannot be right.
export function readConfig(text) {
  const FILE = 'site/config.json';
  let config;
  try { config = JSON.parse(text); } catch (e) { throw new Error(`${FILE} cannot be read. Every value stands in one pair of straight quotation marks, with a comma after each line but the last. (${e.message})`); }
  if (typeof config.name !== 'string' || !config.name.trim()) throw new Error(`${FILE}: “name” is missing`);
  for (const field of ['googleVerification', 'bingVerification']) {
    config[field] = String(config[field] ?? '').trim();
    if (/[<>"'\s.]|^google-site-verification/i.test(config[field])) throw new Error(`${FILE}: “${field}” is only the code, the part between the quotation marks after content=, but is ${config[field]}`);
  }
  return config;
}

// Builds everything and returns { files: Map(path -> content), pages, external }.
// url: the address; '' for none, undefined for the one in site/config.json.
export async function buildSite({ url, minify = true } = {}) {
  const config = readConfig(fs.readFileSync(path.join(ROOT, 'site/config.json'), 'utf8'));
  const site = { ...config, url: siteAddress(url ?? config.url, url === undefined ? 'site/config.json: “url”' : 'The address after --site') };
  const assets = await buildAssets({ drillIds: PAGES.filter(p => p.type === 'drill').map(p => p.id), minify });
  const files = new Map(assets.files);
  const external = new Set();

  // files that are copied: icons, the picture for shared links, licences
  const copy = (from, to) => files.set(to, fs.readFileSync(path.join(ROOT, from)));
  for (const f of fs.readdirSync(path.join(ROOT, 'site/static'))) if (!f.startsWith('.')) copy(`site/static/${f}`, f);   // not .DS_Store
  copy('assets/pieces/LICENSE-chessnut.txt', 'licences/chessnut-pieces.txt');
  copy('assets/LICENSE-chess.js.txt', 'licences/chess.js.txt');
  files.set('site.webmanifest', JSON.stringify({
    name: site.name, short_name: site.shortName || site.name, start_url: './', scope: './', display: 'minimal-ui',
    background_color: '#ffffff', theme_color: '#ffffff',
    icons: [{ src: 'icon-192.png', sizes: '192x192', type: 'image/png' }, { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
      { src: 'icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' }],
  }, null, 2) + '\n');
  files.set('.nojekyll', '');   // GitHub Pages: serve the files as they are

  const known = new Set([...PAGES.map(p => p.path), ...files.keys()]);
  const draw = await createRenderer();

  for (const page of [...PAGES, NOT_FOUND]) {
    // the page for a missing address is shown at that address, so its links start at the site's root
    const root = page === NOT_FOUND ? (site.url ? new URL(site.url).pathname : '/') : rootOf(page.path);
    const html = documentOf(page, { main: mainOf(page, site), site, assets: assets.of(page), jsonld: '', sprite: '<!-- @sprite -->', root });
    const window = parseHTML(html), { document } = window;

    const out = draw(window), view = viewOf(page);
    if (view) out.view(...view);
    for (const el of document.querySelectorAll('.guide')) out.fill(el);
    linkGo(document);

    if (site.url && !page.noindex) {
      const data = structuredData({ page, site, crumbs: crumbsOf(page), questions: questionsOf(document) });
      if (data) {
        const s = document.createElement('script');
        s.setAttribute('type', 'application/ld+json');
        s.textContent = data;
        document.head.append(s, '\n');
      }
    }
    keepTogether(document);
    tidy(document);
    for (const link of relativeLinks(document, { path: page.path || '/', root, exists: p => known.has(p) })) external.add(link);

    let text = document.toString();
    // all pieces where a script draws boards; elsewhere the ones on the page
    const used = [...new Set([...text.matchAll(/#pc-([wb][KQRBNP])/g)].map(m => m[1]))];
    text = text.replace('<!-- @sprite -->', () => sprite(view ? undefined : used));
    files.set(page.path.endsWith('.html') ? page.path : page.path + 'index.html', text);
  }

  // Old addresses: a page that leads to the new one, which GitHub Pages has no other way to do.
  for (const [from, to] of Object.entries(REDIRECTS)) {
    const why = !/^([\w.-]+\/)+$/.test(from) ? 'the old address is written like old/path/, without a slash at the start and with one at the end'
      : known.has(from) ? 'the old address is still a page' : !known.has(to) ? 'the new address is not a page (written like new/path/)' : '';
    if (why) throw new Error(`site/pages.mjs, REDIRECTS: '${from}': '${to}': ${why}`);
    const href = rootOf(from) + to;
    files.set(from + 'index.html', `<!DOCTYPE html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<title>Page moved</title>\n${site.url ? `<link rel="canonical" href="${escape(site.url + to)}">\n` : ''}<meta http-equiv="refresh" content="0; url=${escape(href)}">\n</head>\n<body><p><a href="${escape(href)}">This page has moved.</a></p></body>\n</html>\n`);
  }

  if (site.url) {
    const urls = PAGES.filter(p => !p.noindex).map(p => `  <url><loc>${escape(site.url + p.path)}</loc><lastmod>${p.updated}</lastmod></url>`);
    files.set('sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>\n`);
  }
  files.set('robots.txt', `User-agent: *\nAllow: /\n${site.url ? `\nSitemap: ${site.url}sitemap.xml\n` : ''}`);
  return { files, site, external: [...external].sort() };
}

// Writes the files into dir, which must be empty or hold an earlier build (then it is replaced).
export function writeSite(files, dir) {
  if (fs.existsSync(dir)) {
    const there = fs.readdirSync(dir);
    if (there.length && !(there.includes('.nojekyll') && there.includes('404.html'))) throw new Error(`${dir} holds something other than a build of this site. Choose another folder.`);
    for (const f of there) fs.rmSync(path.join(dir, f), { recursive: true });
  }
  for (const [name, data] of files) {
    const to = path.join(dir, ...name.split('/'));
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.writeFileSync(to, data);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const value = name => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : ''; };
  const out = path.resolve(value('--out') || path.join(ROOT, 'dist-site'));
  try {
    const { files, site } = await buildSite({ url: value('--site') || process.env.SITE_URL || undefined, minify: !args.includes('--dev') });
    writeSite(files, out);
    const size = [...files.values()].reduce((n, d) => n + Buffer.byteLength(d), 0);
    console.log(`built ${PAGES.length} pages, ${files.size} files, ${(size / 1e6).toFixed(1)} MB -> ${out}`);
    console.log(site.url ? `for ${site.url}` : 'without an address: no canonical links, sitemap, picture for shared links or structured data (use --site)');
  } catch (e) {
    console.error(String(e?.stack || e));
    process.exit(1);
  }
}
