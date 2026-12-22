// The frame every page has: the head (what search engines and shared links show), the header, the
// footer. The page's own part comes from compose.mjs.
import fs from 'node:fs';
import { parseHTML } from 'linkedom';
import { PAGES, CHAPTER_OF } from '../pages.mjs';

export const escape = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const read = rel => fs.readFileSync(new URL('../../' + rel, import.meta.url), 'utf8');
export const byPath = new Map(PAGES.map(p => [p.path, p]));

// The app's own header (src/index.html); the slot for claude.ai's buttons stays out.
const HEADER = (() => {
  const { document } = parseHTML(read('src/index.html'));
  const header = document.querySelector('header.top');
  header.querySelector('.platform').remove();
  for (const a of header.querySelectorAll('[data-nav]')) a.removeAttribute('data-nav');
  return header.outerHTML;
})();

// ------------------------------------------------------------------------------ footer

const list = pages => `<ul>${pages.map(p => `<li><a href="/${p.path}">${escape(p.name)}</a></li>`).join('')}</ul>`;
const column = (path, label, pages) => `<div class="foot-col"><h2><a href="/${path}">${label}</a></h2>${list(pages.filter(p => p.path !== path))}</div>`;
const of = type => PAGES.filter(p => p.type === type);
const FOOTER = `<footer class="foot">
<nav class="wrap foot-nav" aria-label="All pages">
${column('learn/', 'Guide', [...of('chapter'), ...of('guide')])}
${column('drills/', 'Drills', of('drill'))}
${column('puzzles/', 'Puzzles', of('set'))}
${column('play/', 'Play blind', of('endgame'))}
</nav>
<div class="wrap foot-note">
<p><span id="store-note">Progress is saved in this browser</span>. <a href="/progress/">Your progress</a> · <a href="/about/">About, privacy and credits</a></p>
</div>
</footer>`;

// ------------------------------------------------------------------------------ breadcrumbs

// Home, then the section, then the page: { name, path }. One entry or none: no breadcrumb.
export function crumbsOf(page) {
  if (page.type === 'home' || page.path === '404.html') return [];
  const section = page.nav && byPath.get(`${page.nav}/`);
  return [byPath.get(''), section && section.path !== page.path ? section : null, page].filter(Boolean)
    .map(p => ({ name: p.name, path: p.path }));
}

// ------------------------------------------------------------------------------ the page

// Until the page's script runs, a pressed button and the box that was typed in are remembered
// (site/boot/boot.js takes them up), and a move that is entered does not reload the page. When a script
// does not arrive or fails, the page says so where its tool stands.
const NOT_STARTED = 'The interactive part of this page did not start. Reload the page, or try a newer browser.';
const EARLY = `addEventListener('click',function(e){var b=e.target.closest('button[id]');if(b&&!window.booted)window.tapped=b.id});addEventListener('input',function(e){if(!window.booted)window.typed=e.target.id});addEventListener('submit',function(e){if(!window.booted)e.preventDefault()});addEventListener('error',function(e){function say(){var n=document.getElementById('load-note');if(n&&!window.booted)n.innerHTML='<p class="noscript">${NOT_STARTED}</p>'}if(e.target===window||e.target.tagName==='SCRIPT')document.readyState==='loading'?addEventListener('DOMContentLoaded',say):say()},true)`;

// A page that the browser still had while a new version of the site has replaced its styles or scripts: the
// file is gone (404), so the page is loaded afresh, once a minute at most. Stands before the first link to a file.
const AFRESH = `addEventListener('error',function(e){var t=e.target,u=t.rel==='stylesheet'?t.href:t.tagName==='SCRIPT'&&t.src,k='bct.afresh '+location.pathname;if(u&&window.fetch)fetch(u,{method:'HEAD',cache:'no-store'}).then(function(r){if(r.status===404&&!(Date.now()-sessionStorage.getItem(k)<6e4)){sessionStorage.setItem(k,Date.now());location.reload()}}).catch(function(){})},true)`;

// main: the page's own part; assets: { css, fonts, scripts, preloads }, paths from the root;
// jsonld: structured data or ''. Links are written from the root (links.mjs makes them relative).
export function documentOf(page, { main, site, assets, jsonld, sprite, root }) {
  const url = site.url ? site.url + page.path : '';
  const meta = [];
  const name = (n, content) => meta.push(`<meta name="${n}" content="${escape(content)}">`);
  const og = (p, content) => meta.push(`<meta property="og:${p}" content="${escape(content)}">`);

  name('description', page.description);
  if (page.noindex) name('robots', 'noindex');
  else if (url) meta.push(`<link rel="canonical" href="${escape(url)}">`);
  if (page.type === 'home') {
    if (site.googleVerification) name('google-site-verification', site.googleVerification);
    if (site.bingVerification) name('msvalidate.01', site.bingVerification);
  }
  if (!page.noindex) {
    og('type', page.type === 'chapter' || page.type === 'guide' ? 'article' : 'website');
    og('site_name', site.name);
    og('title', page.title);
    og('description', page.description);
    if (url) {
      og('url', url);
      og('image', site.url + 'share.png');
      og('image:width', '1200');
      og('image:height', '630');
      og('image:alt', 'A chessboard whose pieces fade to dots and then to nothing, beside the words Blindfold chess trainer');
      name('twitter:card', 'summary_large_image');
    }
  }

  const header = HEADER.replace(/<a href="#(\w+)">/g, (m, view) =>
    page.nav !== view ? m : `<a href="#${view}" aria-current="${page.path === (view === 'home' ? '' : view + '/') ? 'page' : 'true'}">`);
  const id = page.id ? ` data-id="${escape(page.id)}"` : '';
  // On a slow line the first paint waits for the mark after the tool: the tool's parts do not all stand
  // in the order of the file, and would move. Browsers that do not know rel=expect paint at once.
  const wait = main.includes('id="tool-read"') ? '<link rel="expect" href="#tool-read" blocking="render">' : '';

  return `<!DOCTYPE html>
<html lang="en" data-root="${escape(root)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(page.title)}</title>
${meta.join('\n')}
<meta name="theme-color" content="#ffffff" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="#121212" media="(prefers-color-scheme: dark)">
<link rel="icon" href="/favicon.ico" sizes="32x32">
<link rel="icon" href="/icon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="manifest" href="/site.webmanifest">
<script>${AFRESH}</script>
${wait}
${assets.fonts.map(f => `<link rel="preload" href="/${f}" as="font" type="font/woff2" crossorigin>`).join('\n')}
<link rel="stylesheet" href="/${assets.css}">
${assets.preloads.map(f => `<link rel="modulepreload" href="/${f}">`).join('\n')}
${assets.script ? `<script>${EARLY}</script>
<script type="module" src="/${assets.script}"></script>` : ''}
${jsonld ? `<script type="application/ld+json">${jsonld}</script>` : ''}
</head>
<body>
<a class="skip" href="#main">Skip to the content</a>
${sprite}
${header}
<main id="main" tabindex="-1"${id}>
${main}
</main>
${FOOTER}
</body>
</html>
`.replace(/\n{2,}/g, '\n');
}

// ------------------------------------------------------------------------------ other pages to go to

// The chapter behind an exercise, the exercises before and after it: { kind, page }.
export function relatedOf(page, course) {
  const out = [];
  const at = course.indexOf(page.path);
  if (page.type === 'chapter') {
    const all = PAGES.filter(p => p.type === 'chapter'), i = all.indexOf(page);
    if (i > 0) out.push({ kind: 'Previous chapter', page: all[i - 1] });
    if (i < all.length - 1) out.push({ kind: 'Next chapter', page: all[i + 1] });
    return out;
  }
  const chapter = page.id && CHAPTER_OF[page.id];
  if (chapter) out.push({ kind: 'In the guide', page: PAGES.find(p => p.type === 'chapter' && p.id === chapter) });
  if (at > 0) out.push({ kind: 'Previous exercise', page: byPath.get(course[at - 1]) });
  if (at >= 0 && at < course.length - 1) out.push({ kind: 'Next exercise', page: byPath.get(course[at + 1]) });
  return out;
}
