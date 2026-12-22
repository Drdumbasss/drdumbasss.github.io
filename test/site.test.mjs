// The website (site/, build-site.mjs): the list of pages, the texts written for them, and every
// built page: what search engines read, links, structure, weight.
//
// Run: node --test test/site.test.mjs
//      node --test --test-name-pattern="drills/find-square" test/site.test.mjs    one page's text
// test/site-browser.test.mjs opens the built site in Chromium.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { parseHTML as parseDocument } from 'linkedom';
import { PAGES, NOT_FOUND, REDIRECTS, CHAPTER_OF, COURSE } from '../site/pages.mjs';
import { buildSite, readConfig, writeSite } from '../build-site.mjs';
import { directives, keepTogether } from '../site/lib/compose.mjs';
import { lowerLightDark } from '../site/lib/assets.mjs';
import { textInRem } from '../tools/parts.mjs';
import { relativeLinks } from '../site/lib/links.mjs';
import { serve } from '../tools/serve.mjs';
import { DRILLS, PUZZLE_SETS, ENDGAMES, STAGES, BLIND_LEVELS } from '../src/lib/curriculum.js';
import { LEVELS } from '../src/lib/engine.js';
import { DRILL_SLUGS, PUZZLE_SLUGS, ENDGAME_SLUGS, CHAPTER_SLUGS, pathOf } from '../src/lib/routes.js';
import { SECTIONS } from '../src/views/learn.js';
import DRILL_MODULES from '../src/drills/index.js';
import {
  parseHTML, all, one, textOf, norm, hasClass, where, isEl, claimsOf, numberWord, hasToken,
  boardsIn, checkClaims, checkPositions, checkBoards, checkTargets, checkPlain, checkOutsideLinks, unclaimedSquares, unclaimedNumbers, firstPerson,
} from './claims.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const EVERY = [...PAGES, NOT_FOUND];
const byPath = new Map(PAGES.map(p => [p.path, p]));
const keys = o => Object.keys(o).sort();

// ------------------------------------------------------------------------------ the list of pages

test('every drill, puzzle set, ending and guide section has a page', () => {
  assert.deepEqual(keys(DRILL_SLUGS), keys(DRILLS));
  assert.deepEqual(keys(DRILL_MODULES), keys(DRILLS));
  assert.deepEqual(keys(PUZZLE_SLUGS), keys(PUZZLE_SETS));
  assert.deepEqual(keys(ENDGAME_SLUGS), keys(ENDGAMES));
  assert.deepEqual(keys(CHAPTER_SLUGS), [...SECTIONS].sort());
  for (const [view, ids] of [['drills', DRILLS], ['puzzles', PUZZLE_SETS], ['play', ENDGAMES]]) for (const id of Object.keys(ids)) assert.equal(byPath.get(pathOf({ view, id }))?.id, id);
  for (const id of SECTIONS) assert.equal(byPath.get(pathOf({ view: 'learn', id }))?.id, id);
  assert.deepEqual(keys(CHAPTER_OF), [...Object.keys(DRILLS), ...Object.keys(PUZZLE_SETS), ...Object.keys(ENDGAMES), 'game'].sort());
  for (const s of Object.values(CHAPTER_OF)) assert.ok(SECTIONS.includes(s), s);
  assert.equal(COURSE.length, new Set(COURSE).size);
  for (const p of COURSE) assert.ok(byPath.has(p), p);
  for (const [from, to] of Object.entries(REDIRECTS)) { assert.ok(!byPath.has(from), from); assert.ok(byPath.has(to), to); }
});

test('titles, descriptions, headings and addresses are there, fit and differ', () => {
  for (const field of ['path', 'title', 'description', 'h1']) {
    const seen = EVERY.map(p => p[field]).filter(Boolean);
    assert.deepEqual(seen.filter((x, i) => seen.indexOf(x) !== i), [], `the same ${field} twice`);
  }
  for (const p of EVERY) {
    if (p !== NOT_FOUND) assert.match(p.path, /^(([a-z0-9]+-)*[a-z0-9]+\/)*$/, p.path);
    assert.ok(p.title.length >= 15 && p.title.length <= 60, `${p.path}: the title has ${p.title.length} characters; it may have 15 to 60`);
    if (!p.noindex) assert.ok(p.description.length >= 100 && p.description.length <= 160, `${p.path}: the description has ${p.description.length} characters; it may have 100 to 160`);
    assert.ok(p.h1 && p.name, p.path);
    if (p.path && !p.noindex) assert.ok(p.summary?.length > 20, `${p.path}: summary`);
    for (const field of ['title', 'description', 'h1', 'lede', 'name', 'summary']) if (p[field]) checkPlain({ children: [{ text: p[field] }] }, p[field]);
    for (const day of p === NOT_FOUND ? [p.updated] : [p.published, p.updated]) assert.match(day, /^20\d\d-(0[1-9]|1[0-2])-([0-2]\d|3[01])$/, p.path);
    if (p !== NOT_FOUND) assert.ok(p.updated >= p.published, `${p.path}: updated before it was published`);
  }
});

test('titles, descriptions and introductions give the real numbers', () => {
  const says = (page, n, what) => assert.ok(hasToken(page.description, String(n)) || hasToken(page.description, numberWord(n) ?? '#'), `${page.path}: the description does not say ${n} ${what}`);
  for (const p of PAGES) {
    if (p.type === 'drill') {
      const d = DRILLS[p.id];
      if (d.kind === 'timed') assert.match(p.description, new RegExp(`\\b${d.seconds}[- ]second`), p.path);
      if (d.kind === 'count') says(p, d.questions, 'questions');
      if (d.kind === 'level') says(p, d.levels, 'levels');
    }
  }
  // the course, the plan, the puzzles and the games against the computer, where their own page counts them
  const guide = read('src/content/learn.html'), valueOf = new Map(Array.from({ length: 100 }, (_, i) => [[String(i), i], [numberWord(i), i]]).flat());
  for (const [at, what, n] of [
    ['learn/course/', 'stages', STAGES.length], ['learn/training-plan/', 'weeks', guide.match(/\bWeek \d+\b/g).length], ['puzzles/', 'sets', keys(PUZZLE_SETS).length],
    ['play/', 'levels of blindness', BLIND_LEVELS.length], ['play/', 'levels of strength', LEVELS.length],
  ]) for (const f of ['title', 'h1', 'description', 'lede', 'summary']) {   // “six stages”, “a four-week plan”
    for (const [, said] of (byPath.get(at)[f] ?? '').toLowerCase().matchAll(new RegExp(`([^\\s-]+)[\\s-]${what.replace(/s$/, 's?')}\\b`, 'g'))) {
      if (valueOf.has(said)) assert.equal(valueOf.get(said), n, `${at}: the ${f} says “${said} ${what}”, but there are ${n}`);
    }
  }
  const plan = byPath.get('learn/training-plan/'), often = /Practise (\S+ or \S+ days) a week, (\d+ to \d+ minutes) at a time/.exec(guide);
  assert.ok(often, 'src/content/learn.html: the plan does not say how often to practise and for how long');
  for (const words of often.slice(1)) assert.ok(plan.description.includes(words), `${plan.path}: the plan says “${words}”, the description does not`);
  // no program can work these out: they stand here as they were compared with docs/research-notes.md
  const history = byPath.get('learn/history-and-records/');
  for (const [f, words] of Object.entries({
    description: 'The official record is 48 blindfold games at once, by Timur Gareyev in 2016. The great exhibitions from Philidor in 1783 to today',
    lede: 'The official world record is 48 blindfold games at once, played by Timur Gareyev in Las Vegas in December 2016.',
    summary: 'From three boards in 1783 to 49 in 2026',
  })) assert.ok(history[f].includes(words), `${history.path}: the ${f} does not say “${words}”. If the new sentence agrees with docs/research-notes.md, change it in test/site.test.mjs too`);
});

// ------------------------------------------------------------------------------ the texts

const TAGS = new Set(['section', 'h2', 'h3', 'div', 'p', 'ul', 'ol', 'li', 'b', 'i', 'span', 'a', 'kbd', 'figure', 'figcaption', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'dl', 'dt', 'dd', 'details', 'summary']);
// words in the article: below a tool, on a page that is all text, and in what is between the two
const LENGTH = { drill: [180, 480], set: [180, 480], endgame: [220, 560], drills: [180, 600], puzzles: [180, 600], play: [220, 650], home: [250, 900], guide: [250, 900], text: [10, 900] };
const NAMED = new Map(PAGES.map(p => [p.name, p]));   // names used twice (a chapter and a puzzle set) go to either
const none = (found, what) => assert.equal(found.length, 0, `${what}: ${found.join(', ')}`);
const samename = name => PAGES.filter(p => p.name === name).map(p => '/' + p.path);

for (const page of EVERY.filter(p => p.text)) {
  test(`text ${page.text}`, () => {
    const html = read(`site/text/${page.text}`), doc = parseHTML(html);
    assert.ok(!/STUB/.test(html), 'not written yet');

    // sections: a heading, the text, a picture
    const top = doc.children.filter(isEl);
    assert.ok(doc.children.every(n => isEl(n) || !n.text.trim()), 'text outside a section');
    for (const s of top) {
      assert.ok(s.tag === 'section' && hasClass(s, 'ln-sec'), where(s));
      const kids = s.children.filter(isEl);
      assert.equal(kids[0]?.tag, 'h2', `${where(s)}: a section starts with its h2`);
      assert.equal(all(s, n => n.tag === 'h2').length, 1, where(s));
      for (const k of kids.slice(1)) assert.ok((k.tag === 'div' && hasClass(k, 'ln-text')) || (k.tag === 'figure' && hasClass(k, 'ln-fig')), where(k));
    }
    for (const h of all(doc, n => n.tag === 'h2' || n.tag === 'h3')) assert.ok(!/[.:!]$/.test(textOf(h)), textOf(h));
    for (const n of all(doc, () => true)) {
      assert.ok(TAGS.has(n.tag), `${where(n)}: not used in page texts`);
      for (const a of ['id', 'style', 'data-go']) assert.ok(!(a in n.attrs), `${where(n)}: no ${a} in page texts`);
    }

    // links lead to pages, from the site's root, and a page's name leads to that page
    for (const a of all(doc, n => n.tag === 'a')) {
      const href = a.attrs.href || '';
      if (/^https:/.test(href)) continue;
      assert.match(href, /^\//, `${where(a)}: write links from the root: /drills/`);
      const to = href.slice(1);
      assert.ok(byPath.has(to) || /^licences\/[\w.-]+\.txt$/.test(to), `${href} is not a page`);
      assert.notEqual(to, page.path, 'a link to the page itself');
      if (NAMED.has(textOf(a))) assert.ok(samename(textOf(a)).includes(href), `“${textOf(a)}” leads to ${href}`);
    }

    // facts
    checkPositions(doc);
    checkClaims(doc);
    checkBoards(doc);
    checkTargets(doc);
    for (const f of all(doc, n => n.tag === 'figure')) assert.ok([f, ...all(f, () => true)].some(n => claimsOf(n).length), `${where(f)}: nothing in the picture is checked`);
    checkOutsideLinks(doc);
    none(unclaimedSquares(doc), 'a statement about a square without data-claim (ARCHITECTURE.md explains the marks)');
    none(unclaimedNumbers(doc), 'a number without data-claim (ARCHITECTURE.md explains the marks)');

    // language
    none(firstPerson(doc), 'these texts never say I or we (who runs the site stands in site/config.json)');
    checkPlain(doc, html);
    const words = textOf(doc).split(' ').length, [lo, hi] = LENGTH[page.type];
    assert.ok(words >= lo && words <= hi, `this text has ${words} words; a page of this kind has ${lo} to ${hi} (LENGTH in test/site.test.mjs)`);

    // questions: h3 with an answer, inside data-faq
    for (const f of all(doc, n => 'data-faq' in n.attrs)) {
      const kids = f.children.filter(isEl), qs = kids.filter(n => n.tag === 'h3');
      assert.ok(qs.length >= 3);
      for (const q of qs) { assert.match(textOf(q), /\?$/); assert.equal(kids[kids.indexOf(q) + 1]?.tag, 'p', textOf(q)); }
    }
  });
}

test('README.md tells the owner the same limits', () => {
  assert.equal(LENGTH.drill[1], LENGTH.set[1]);
  assert.ok(read('README.md').includes(`more than ${LENGTH.set[1]} words below a drill or a puzzle set, ${LENGTH.endgame[1]} below an ending or ${LENGTH.play[1]} on Play blind`));
});

test('every text belongs to a page', () => {
  const files = fs.readdirSync(path.join(ROOT, 'site/text'), { recursive: true }).map(f => f.split(path.sep).join('/')).filter(f => f.endsWith('.html'));
  assert.deepEqual(files.sort(), EVERY.filter(p => p.text).map(p => p.text).sort());
});

// ------------------------------------------------------------------------------ the built site

const URL_ = 'https://example.test/sub/';
const built = await buildSite({ url: URL_ });
const files = built.files;
const fileOf = p => (p.path.endsWith('.html') ? p.path : p.path + 'index.html');
const DOCS = new Map(EVERY.map(p => [p, parseDocument(String(files.get(fileOf(p)))).document]));
const each = fn => { for (const [p, d] of DOCS) { try { fn(p, d); } catch (e) { e.message = `${fileOf(p)}: ${e.message}`; throw e; } } };
const attr = (d, sel, a = 'content') => d.querySelector(sel)?.getAttribute(a) ?? null;
const visible = d => {   // the text a reader gets, without scripts and drawings
  const c = parseDocument(d.toString()).document;
  for (const el of c.querySelectorAll('script,style,svg,noscript')) el.remove();
  return norm(c.body.textContent);
};

test('each page has the head search engines and shared links need', () => {
  each((p, d) => {
    assert.equal(d.documentElement.getAttribute('lang'), 'en');
    assert.equal(d.querySelectorAll('title').length, 1);
    assert.equal(d.querySelector('title').textContent, p.title);
    assert.equal(attr(d, 'meta[name=description]'), p.description);
    assert.equal(attr(d, 'meta[name=viewport]'), 'width=device-width, initial-scale=1');
    assert.equal(attr(d, 'link[rel=canonical]', 'href'), p.noindex ? null : URL_ + p.path);
    assert.equal(attr(d, 'meta[name=robots]'), p.noindex ? 'noindex' : null);
    if (p.noindex) return;
    assert.equal(attr(d, 'meta[property="og:url"]'), URL_ + p.path);
    assert.equal(attr(d, 'meta[property="og:title"]'), p.title);
    assert.equal(attr(d, 'meta[property="og:image"]'), URL_ + 'share.png');
  });
  assert.ok(files.get('share.png').length > 20000);
});

test('structured data is valid and says what the page says', () => {
  const NEED = { home: ['WebSite'], guide: ['Article', 'BreadcrumbList'], chapter: ['Article', 'BreadcrumbList'], drills: ['LearningResource', 'BreadcrumbList'], drill: ['LearningResource', 'BreadcrumbList'], puzzles: ['LearningResource', 'BreadcrumbList'], set: ['LearningResource', 'BreadcrumbList'], play: ['LearningResource', 'BreadcrumbList'], endgame: ['LearningResource', 'BreadcrumbList'], text: ['BreadcrumbList'] };
  each((p, d) => {
    const scripts = d.querySelectorAll('script[type="application/ld+json"]');
    assert.equal(scripts.length, p.noindex ? 0 : 1);
    if (p.noindex) return;
    const data = JSON.parse(scripts[0].textContent), types = data['@graph'].map(x => x['@type']);
    assert.equal(data['@context'], 'https://schema.org');
    for (const t of NEED[p.type]) assert.ok(types.includes(t), t);
    const crumbs = data['@graph'].find(x => x['@type'] === 'BreadcrumbList');
    if (crumbs) {
      assert.deepEqual(crumbs.itemListElement.map(x => x.name), [...d.querySelectorAll('.crumbs li')].map(li => li.textContent.trim()));
      assert.equal(crumbs.itemListElement.at(-1).item, URL_ + p.path);
      for (const x of crumbs.itemListElement) assert.ok(byPath.has(x.item.slice(URL_.length)), x.item);
    }
    for (const x of data['@graph']) {
      if (x.datePublished) assert.equal(x.datePublished, p.published);
      if (x.dateModified) assert.equal(x.dateModified, p.updated);
    }
    const text = visible(d);
    for (const f of data['@graph'].filter(x => x['@type'] === 'FAQPage')) for (const q of f.mainEntity) { assert.ok(text.includes(q.name), q.name); assert.ok(text.includes(q.acceptedAnswer.text), q.name); }
    assert.ok(!/undefined|null|NaN|\[object/.test(JSON.stringify(data)), 'a gap in the structured data');
  });
});

test('each page has one h1, headings in order, unique ids and references that lead somewhere', () => {
  each((p, d) => {
    const h1 = [...d.querySelectorAll('h1')];
    assert.deepEqual(h1.map(h => norm(h.textContent)), [p.h1]);
    let last = 0;
    for (const h of d.querySelectorAll('h1,h2,h3,h4')) {
      if (h.closest('[hidden]')) continue;
      const level = +h.tagName[1];
      assert.ok(level <= last + 1, `h${level} “${norm(h.textContent)}” after h${last}`);
      last = level;
    }
    const ids = [...d.querySelectorAll('[id]')].map(e => e.id);
    assert.deepEqual(ids.filter((x, i) => ids.indexOf(x) !== i), [], 'the same id twice');
    for (const a of ['aria-labelledby', 'aria-describedby', 'aria-controls', 'for']) {
      for (const e of d.querySelectorAll(`[${a}]`)) for (const id of e.getAttribute(a).split(/\s+/)) assert.ok(d.getElementById(id), `${a}="${id}"`);
    }
    for (const u of d.querySelectorAll('use')) assert.ok(d.getElementById(u.getAttribute('href').slice(1)), u.getAttribute('href'));
  });
});

test('the finished pages hold nothing of the workshop', () => {
  const html = p => String(files.get(fileOf(p)));
  each(p => {
    const t = html(p);
    assert.ok(!/data-(claim|position|line|target|faq|fen|knight-from|moves|min|go|only)\b/.test(t), t.match(/.{60}data-(claim|position|line|target|faq|fen|knight-from|moves|min|go|only)\b.{40}/)?.[0]);
    assert.ok(!/<!-- @|STUB|TODO/.test(t));
    assert.ok(!/href="#(home|learn|drills|puzzles|play|progress)"/.test(t), 'a link of the app');
  });
  each((p, d) => assert.ok(!/undefined|\[object|\bNaN\b/.test(visible(d)), 'a gap in the text'));
});

test('links lead to pages and files of the site, whatever its address', () => {
  each((p, d) => {
    const base = new URL(p.path, URL_);
    const linked = new Set();
    for (const el of d.querySelectorAll('[href],[src]')) {
      const tag = el.tagName.toLowerCase(), raw = el.getAttribute('href') ?? el.getAttribute('src');
      if (tag === 'use') continue;
      if (tag === 'link' && el.getAttribute('rel') === 'canonical') continue;
      if (/^https?:/.test(raw)) { assert.equal(tag, 'a', `loads something from elsewhere: ${raw}`); assert.match(el.getAttribute('rel') || '', /noreferrer/, raw); continue; }
      if (/^mailto:/.test(raw)) continue;
      if (p === NOT_FOUND) assert.match(raw, /^(\/sub\/|#)/, 'the page for a missing address needs full paths');
      else assert.ok(!raw.startsWith('/'), `${raw} fits one address only`);
      const u = new URL(raw, base);
      assert.ok(u.href.startsWith(URL_), raw);
      const to = u.pathname.slice('/sub/'.length), page = byPath.get(to) ?? (to === NOT_FOUND.path ? NOT_FOUND : null);
      assert.ok(page || files.has(to), `${raw} -> ${to}`);
      if (u.hash && tag === 'a') assert.ok((page ? DOCS.get(page) : d).getElementById(u.hash.slice(1)) || (raw.startsWith('#') && d.getElementById(u.hash.slice(1))), raw);
      if (tag === 'a') linked.add(to);
    }
    // every page is one step from every other page
    for (const other of PAGES) if (other !== p) assert.ok(linked.has(other.path), `no link to /${other.path}`);
    const marked = d.querySelectorAll('header .nav [aria-current]');
    assert.equal(marked.length, p.nav ? 1 : 0, 'the marked section in the header');
  });
});

test('each section of the guide is on its own page, whole, and on no other', () => {
  const guide = parseDocument(`<!DOCTYPE html><body>${read('src/content/learn.html')}</body>`).document;
  const blocks = el => [...el.querySelectorAll('h2,h3,p,li,dt,dd,td,figcaption')].filter(x => !x.querySelector('p,li,dd,h3')).map(x => norm(x.textContent)).filter(t => t.length > 3);
  each((p, d) => {
    for (const id of SECTIONS) {
      const here = d.getElementById(id);
      assert.equal(!!here, p.type === 'chapter' && p.id === id, `#${id}`);
      if (!here) continue;
      const text = norm(here.textContent);
      for (const b of blocks(guide.getElementById(id))) assert.ok(text.includes(b), `missing: ${b}`);
    }
    if (p.type === 'chapter') assert.ok(d.querySelector('.crumbs') && d.querySelector('.more'), 'breadcrumb and what follows');
  });
});

test('tools and boards are drawn before any script runs', () => {
  each((p, d) => {
    for (const b of d.querySelectorAll('.static-board')) assert.ok(b.children.length, 'an empty board');
    if (p.type === 'drill') { assert.ok(d.getElementById('dr-go')); assert.ok(visible(d).includes(DRILLS[p.id].blurb), 'the task'); }
    if (p.type === 'set') assert.match(visible(d), /Puzzle 1 of \d+/);
    if (p.type === 'play' || p.type === 'endgame') assert.ok(d.getElementById('play-start'));
    if (p.type === 'play' || p.type === 'endgame') {   // a first visit starts easy
      const chosen = [...d.querySelectorAll('.play-card[aria-pressed="true"] b')].map(e => e.textContent);
      for (const name of p.type === 'play' ? ['Kings and pawns', 'Dots'] : ['Empty board']) assert.ok(chosen.includes(name), `${name}, but ${chosen.join(' and ')} chosen`);
    }
    if (p.type === 'progress') assert.match(visible(d), /Progress is saved in this browser/, 'what a visitor with working storage sees');
    if (p.type === 'drills') for (const x of Object.values(DRILLS)) assert.ok(visible(d).includes(x.blurb), x.name);
    if (p.text) for (const h of all(parseHTML(read(`site/text/${p.text}`)), n => n.tag === 'h2')) assert.ok(visible(d).includes(textOf(h)), textOf(h));
  });
});

test('sitemap, robots.txt, manifest and the rest', () => {
  const locs = [...String(files.get('sitemap.xml')).matchAll(/<loc>([^<]+)<\/loc><lastmod>([\d-]+)<\/lastmod>/g)];
  assert.deepEqual(locs.map(m => m[1]), PAGES.filter(p => !p.noindex).map(p => URL_ + p.path));
  for (const [, loc, day] of locs) assert.equal(day, byPath.get(loc.slice(URL_.length)).updated);
  assert.match(String(files.get('robots.txt')), /^User-agent: \*\nAllow: \/\n\nSitemap: https:\/\/example\.test\/sub\/sitemap\.xml\n$/);
  const m = JSON.parse(files.get('site.webmanifest'));
  const { name, shortName } = readConfig(read('site/config.json'));
  assert.equal(m.short_name, shortName || name, 'the name below the icon on a phone');
  for (const i of m.icons) assert.ok(files.get(i.src).length > 1000, i.src);
  for (const f of ['favicon.ico', 'icon.svg', 'apple-touch-icon.png', '.nojekyll', 'licences/archivo-font.txt', 'licences/inter-font.txt', 'licences/chess.js.txt', 'licences/chessnut-pieces.txt']) assert.ok(files.has(f), f);
  assert.deepEqual([...files.keys()].filter(f => /(^|\/)(\.(?!nojekyll)|node_modules)|\.map$|\.mjs$/.test(f)), []);
});

test('pages stay light', () => {
  const gz = f => (/\.(woff2|png)$/.test(f) ? files.get(f).length : gzipSync(files.get(f)).length);
  each((p, d) => {
    const base = new URL(p.path, URL_), rel = x => new URL(x, base).pathname.slice(5);
    const refs = (sel, a) => [...d.querySelectorAll(sel)].map(e => rel(e.getAttribute(a)));
    const sum = l => l.reduce((n, f) => n + gz(f), 0) / 1000;
    const js = sum([...refs('script[src]', 'src'), ...refs('link[rel=modulepreload]', 'href')]);
    const css = sum(refs('link[rel=stylesheet]', 'href')), fonts = sum(refs('link[rel=preload][as=font]', 'href')), html = gz(fileOf(p)) / 1000;
    assert.ok(html < 24, `HTML ${html} KB`); assert.ok(css < 14, `styles ${css} KB`); assert.ok(fonts < 60, `fonts ${fonts} KB`);
    assert.ok(js < (['chapter', 'guide', 'text'].includes(p.type) ? 0.001 : 115), `scripts ${js} KB`);
    assert.ok(html + css + fonts + js < 200, 'the first visit');
  });
});

test('styles and scripts load nothing from elsewhere and suit older browsers', () => {
  for (const [f, data] of files) {
    if (f.endsWith('.css')) {
      const css = String(data);
      assert.ok(!css.includes('light-dark('), f);
      for (const m of css.matchAll(/url\(([^)]+)\)/g)) if (!/^["']?data:/.test(m[1])) assert.ok(files.has('assets/' + m[1].replace(/["']/g, '')), `${f}: ${m[1]}`);
    }
    if (f.endsWith('.js')) assert.ok(!/googleapis|gstatic|unpkg|jsdelivr|cdnjs/.test(String(data)), f);
  }
});

test('without an address nothing pretends to have one', async () => {
  const { files: plain } = await buildSite({ url: '' });
  assert.ok(!plain.has('sitemap.xml'));
  assert.ok(!String(plain.get('robots.txt')).includes('Sitemap'));
  const html = String(plain.get('index.html'));
  assert.ok(!/canonical|og:url|og:image|ld\+json|example\.test/.test(html));
  assert.match(String(plain.get('404.html')), /href="\/drills\/"/);
  for (const wrong of ['example.com', 'https://', 'https://example.com//', 'https://example.com/index.html']) await assert.rejects(buildSite({ url: wrong }), /has to be the whole address/, wrong);
  await assert.rejects(buildSite({ url: 'https://example.com/?a=1' }), /address/);
});

// ------------------------------------------------------------------------------ the parts

test('directives in a text: cards, puzzles, the contact line', () => {
  assert.equal((directives('<!-- @pages endgame -->').match(/<li>/g) || []).length, Object.keys(ENDGAMES).length);
  const m1 = directives('<!-- @puzzle mate1/m1-00pc3fo -->');
  assert.match(m1, /White: king c6, rook h4\. Black: king a6\.<\/p><p><b>White to move: mate in one\.<\/b>/);
  assert.match(m1, /<summary>Show the answer<\/summary><p><span class="notation">Ra4#<\/span>, in words: rook a4, checkmate\./i);
  assert.match(directives('<!-- @puzzle traps/tr-fools-mate -->'), /1\.f3 e5 2\.g4/);
  assert.match(directives('<!-- @puzzle mate2/m2-1r76cnr -->'), /<span class="notation">1\. Kc6 Ka6 2\. Ra4#<\/span>, in words: king c6, then rook a4, checkmate\./i);   // whose move is whose
  const index = PAGES.find(p => p.path === 'learn/'), cards = directives('<!-- @pages guide -->', {}, index);
  assert.ok(cards.includes('href="/learn/chess-visualization/"') && !cards.includes('href="/learn/"'), 'a page does not list itself');
  assert.equal(directives('<!-- @contact -->'), '');
  assert.throws(() => directives('<!-- @contact -->', { contact: 'example.test' }), /config\.json: “contact”/);
  assert.match(directives('<!-- @contact -->', { contact: 'hello@example.test' }), /href="mailto:hello@example\.test"/);
  assert.match(directives('<!-- @contact -->', { author: 'A <b> C', contact: 'https://example.test/' }), /run by A &lt;b&gt; C \(<a href="https:\/\/example\.test\/" rel="noreferrer">example\.test<\/a>\)/);
  assert.throws(() => directives('<!-- @puzzle mate1/nope -->'), /no such puzzle/);
  assert.throws(() => directives('<!-- @pages nope -->'), /no such pages/);
  assert.throws(() => directives('<!-- @nope -->'), /unknown directive/);
});

test('a slip in site/config.json is named, with its field', () => {
  const ok = { name: 'A', url: '', googleVerification: '+nxG/aB-1_c=', bingVerification: '' };
  assert.deepEqual(readConfig(JSON.stringify(ok)), ok);
  assert.throws(() => readConfig('{ "name": "A", }'), /site\/config\.json cannot be read\. Every value stands in one pair of straight quotation marks/);
  assert.throws(() => readConfig('{ “name”: “A” }'), /cannot be read/);
  assert.throws(() => readConfig('{ "name": " " }'), /“name” is missing/);
  assert.throws(() => readConfig(JSON.stringify({ ...ok, googleVerification: '<meta name="google-site-verification" content="aB1">' })), /“googleVerification” is only the code/);
  assert.throws(() => readConfig(JSON.stringify({ ...ok, bingVerification: 'aB 1' })), /“bingVerification” is only the code/);
});

test('names of files and lines and short routes stay on one line', () => {
  const kept = text => { const { document } = parseDocument(`<!DOCTYPE html><body><div class="ln-body"><p>${text}</p></div></body>`); keepTogether(document); assert.equal(document.querySelector('p').textContent, text); return [...document.querySelectorAll('.nb')].map(e => e.textContent); };
  assert.deepEqual(kept('The h-pawn on the d-file, the a1–h8 diagonal and b1–c3–d5–f6–g8.'), ['h-pawn', 'd-file', 'a1–h8', 'b1–c3–d5–f6–g8']);
  assert.deepEqual(kept('a1–b3–c5–d7–f8–h7 is too long for a phone, and 1–3 is no route.'), []);
  each((p, d) => { for (const e of d.querySelectorAll('.ln-body')) assert.ok(!/[a-h][1-8]–[a-h][1-8]/.test([...e.querySelectorAll('p,li,td,dd')].flatMap(x => [...x.childNodes]).filter(n => n.nodeType === 3 && !n.parentNode.closest('.nb')).map(n => n.data).join('|').replace(/[a-h][1-8](–[a-h][1-8]){5,}/g, '')), 'a route that can break'); });
});

test('stacked tables carry their column headings before any script runs', () => {
  let n = 0;
  each((p, d) => { for (const c of d.querySelectorAll('.stack-t td')) { n++; assert.ok(c.getAttribute('data-l') !== null, norm(c.textContent)); } });
  assert.ok(n > 20, `${n} cells`);
});

test('text follows the size set in the browser; the coordinates on a board stay with the board', () => {
  assert.equal(textInRem('a{font:600 16px/1.1 var(--font);font-size:clamp(24px,2.6vw,30px);padding:8px}'), 'a{font:600 1rem/1.1 var(--font);font-size:clamp(1.5rem,2.6vw,1.875rem);padding:8px}');
  assert.equal(textInRem('.co{font:700 clamp(10PX,8cqw,14PX)/1 x}'), '.co{font:700 clamp(10PX,8cqw,14PX)/1 x}');
  assert.equal(textInRem(':root{--font:16px}@font-face{font-family:x}'), ':root{--font:16px}@font-face{font-family:x}');
  let n = 0;
  for (const [f, data] of files) {
    if (!f.endsWith('.css')) continue;
    for (const [, decl] of String(data).matchAll(/[{;]font(?:-size)?:([^;}]+)/g)) { n++; assert.ok(!/\dpx/.test(decl), `${f}: ${decl}`); }
  }
  assert.ok(n > 100, `${n} sizes`);
  // a label on a square leaves the colour around it in view, however large the text
  const label = /\n\.lbl\{[^}]*\bfont:\d+ (.+?)\/1 /.exec(textInRem(read('src/css/base.css')))[1];
  const size = (square, text) => new Function('min', 'max', 'clamp', `return ${label.replace(/([\d.]+)(PX|rem|cqw)/g, (m, n, unit) => n * { PX: 1, rem: text, cqw: square / 100 }[unit])}`)(Math.min, Math.max, (lo, x, hi) => Math.min(hi, Math.max(lo, x)));
  for (const text of [16, 24, 32]) for (const square of [18, 22.5, 30, 45, 60]) assert.ok(size(square, text) <= square * .451, `a label of ${size(square, text)} px on a square of ${square} px`);
  assert.ok(size(60, 24) > size(60, 16), 'where there is room it follows the text too');
});

test('light-dark() becomes the light value and a rule for dark screens', () => {
  assert.equal(lowerLightDark('a{color:light-dark(#fff,rgb(0,0,0));margin:0}'), 'a{color:#fff;margin:0}@media (prefers-color-scheme:dark){a{color:rgb(0,0,0)}}');
  assert.equal(lowerLightDark('@media print{b{margin:0}}'), '@media print{b{margin:0}}');
});

test('a link that leads nowhere stops the build', () => {
  const page = html => parseDocument(`<!DOCTYPE html><html><body>${html}</body></html>`).document;
  const go = html => { const d = page(html); relativeLinks(d, { path: 'drills/', root: '../', exists: p => p === '' || p === 'learn/' }); return d.querySelector('a').getAttribute('href'); };
  assert.equal(go('<a href="/learn/">x</a>'), '../learn/');
  assert.equal(go('<a href="/">x</a>'), '../');
  assert.equal(go('<a href="/learn/#a">x</a>'), '../learn/#a');
  assert.throws(() => go('<a href="/nope/">x</a>'), /not a page/);
  assert.throws(() => go('<a href="nope/">x</a>'), /from the site's root/);
  assert.throws(() => go('<a href="#nope">x</a>'), /nothing on the page/);
});

test('a build replaces an earlier build and nothing else; the preview serves it like GitHub Pages', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bct-site-'));
  try {
    writeSite(files, dir);
    writeSite(files, dir);
    assert.ok(fs.existsSync(path.join(dir, 'drills/square-colour/index.html')));
    const other = path.join(dir, 'other');
    fs.mkdirSync(other);
    fs.writeFileSync(path.join(other, 'notes.txt'), 'keep');
    assert.throws(() => writeSite(files, other), /holds something other/);
    assert.equal(fs.readFileSync(path.join(other, 'notes.txt'), 'utf8'), 'keep');

    const { server, url } = await serve(dir, { base: '/sub/' });
    try {
      const get = (p, o = {}) => fetch(new URL(p, url), { redirect: 'manual', ...o });
      assert.equal((await get('drills/')).status, 200);
      const moved = await get('drills');
      assert.equal(moved.status, 301); assert.equal(moved.headers.get('location'), '/sub/drills/');
      const missing = await get('nope/');
      assert.equal(missing.status, 404); assert.match(await missing.text(), /Page not found/);
      assert.equal((await get('..%2f..%2fetc/passwd')).status, 404);
      assert.equal((await get('/')).status, 404);
    } finally { server.close(); }
  } finally { fs.rmSync(dir, { recursive: true }); }
});
