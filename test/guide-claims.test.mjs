// The written guide (src/content/learn.html): every checkable statement in it is true, and its lists,
// targets, plan and history agree with the app and the research notes. test/claims.mjs explains the
// data-claim markup and does the checking. More markup of the guide:
//   data-go / data-id                  buttons into the app: labels must be the curriculum names
//   data-mode="game"                   on the blind-game buttons (no data-id): Play opens its Game tab
//   data-min / data-claim="minutes N"  the four-week plan adds up
//   <i style="--v:N">                  history bars
//
// Run: node --test test/guide-claims.test.mjs
// The last test drives the built app in Chromium (deep links, the section-link row, Back/Forward,
// the blind-game buttons);
// it is opt-in: node build.mjs --out /tmp/bct-guide && GUIDE_BROWSER=/tmp/bct-guide node --test test/guide-claims.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import * as S from '../src/lib/squares.js';
import { fenToMap } from '../src/lib/board.js';
import { DRILLS, PUZZLE_SETS, ENDGAMES, BLIND_LEVELS, STAGES } from '../src/lib/curriculum.js';
import { itemStatus } from '../src/lib/progress-model.js';
import { SECTIONS, targetText, knightLabels, hasAnchor } from '../src/views/learn.js';
import {
  parseHTML, all, one, textOf, hasClass, where, claimsOf, hasToken, NUMBER_WORDS, START, PAIRS, KNIGHT_DIST, hasKings, NOTES, PLAY_JS,
  boardsIn, checkClaims, checkBoards, checkTargets, checkPlain, checkOutsideLinks, unclaimedSquares, firstPerson,
} from './claims.mjs';

const VIEWS = ['home', 'learn', 'drills', 'puzzles', 'play', 'progress'];
const read = p => readFileSync(new URL(p, import.meta.url), 'utf8');
const HTML = read('../src/content/learn.html');
const DOC = parseHTML(HTML);
const CSS = read('../src/css/learn.css');

// ------------------------------------------------------------------------------------ tests

test('the guide is well-formed and has the sections learn.js knows', () => {
  const secs = all(DOC, n => n.tag === 'section');
  assert.deepEqual(secs.map(s => s.attrs.id), SECTIONS);
  for (const s of secs) {
    assert.ok(hasClass(s, 'ln-sec'));
    assert.equal(s.attrs['aria-labelledby'], `${s.attrs.id}-h`);
    const h2 = one(s, n => n.tag === 'h2');
    assert.equal(h2.attrs.id, `${s.attrs.id}-h`);
    assert.equal(h2.attrs.tabindex, '-1');
    assert.equal(all(s, n => n.tag === 'h2').length, 1);
    assert.ok(!/[.:]$/.test(textOf(h2)), textOf(h2));
  }
  const toc = one(DOC, n => n.attrs.id === 'ln-toc');
  const links = all(toc, n => n.tag === 'a');
  assert.deepEqual(links.map(a => a.attrs.href), SECTIONS.map(id => '#' + id));
  for (const a of links) assert.ok(textOf(a).length > 1);
  for (const id of SECTIONS) assert.ok(hasAnchor(id), id);
  for (const id of [...VIEWS, '', 'v-learn', 'ln-toc', undefined, null]) assert.equal(hasAnchor(id), false, String(id));
  // in-page links go to sections
  for (const a of all(DOC, n => n.tag === 'a' && n.attrs.href?.startsWith('#'))) assert.ok(hasAnchor(a.attrs.href.slice(1)), where(a));
});

test('ids are unique across the app and never shadow a view', () => {
  const ids = all(DOC, n => n.attrs.id).map(n => n.attrs.id);
  assert.equal(new Set(ids).size, ids.length, 'duplicate id in learn.html');
  for (const id of ids) assert.ok(!VIEWS.includes(id), id);
  const dir = new URL('../src/content/', import.meta.url);
  const others = readdirSync(dir).filter(f => f.endsWith('.html') && f !== 'learn.html').map(f => readFileSync(new URL(f, dir), 'utf8'));
  others.push(read('../src/index.html'));
  const otherIds = new Set(others.flatMap(h => [...h.matchAll(/\sid="([^"]+)"/g)].map(m => m[1])));
  for (const id of ids) assert.ok(!otherIds.has(id), `#${id} is also used by another view`);
});

test('buttons into the app use the curriculum names and targets', () => {
  const NAMES = { drills: DRILLS, puzzles: PUZZLE_SETS, play: ENDGAMES };
  const buttons = all(DOC, n => 'data-go' in n.attrs);
  assert.ok(buttons.length > 40);
  for (const b of buttons) {
    assert.equal(b.tag, 'button', where(b));
    assert.equal(b.attrs.type, 'button', where(b));
    const view = b.attrs['data-go'], id = b.attrs['data-id'];
    assert.ok(NAMES[view], `${where(b)}: data-go="${view}"`);
    const label = hasClass(b, 'ln-item') ? textOf(one(b, n => hasClass(n, 'ln-item-name'))) : textOf(b);
    if (id === undefined) {
      assert.equal(view, 'play', where(b));
      assert.ok(['Play a blind game', 'Win a blind game'].includes(label), label);
      // without it Play opens on whichever tab was used last, often an endgame
      assert.equal(b.attrs['data-mode'], 'game', `${where(b)}: data-mode="game"`);
    } else {
      assert.equal(b.attrs['data-mode'], undefined, where(b));
      assert.ok(NAMES[view][id], `${where(b)}: no ${view} “${id}”`);
      assert.equal(label, NAMES[view][id].name, where(b));
    }
    if (hasClass(b, 'ln-item')) {
      const meta = one(b, n => 'data-target' in n.attrs);
      assert.equal(meta.attrs['data-target'], id ?? 'blind-game', where(b));
    }
  }
  assert.match(PLAY_JS, /params\?\.mode === 'game'/, 'Play opens its Game tab for data-mode="game"');
  checkTargets(DOC);
});

test('targets read the same as the curriculum and the progress page', () => {
  for (const [id, d] of Object.entries(DRILLS)) {
    const t = targetText(id);
    assert.ok(t.includes(String(d.target)), id);
    if (d.kind === 'timed') assert.equal(t, `${d.target} correct in ${d.seconds} s`);
    if (d.kind === 'count') { assert.equal(t, `${d.target} of ${d.questions} correct`); assert.ok(d.target <= d.questions); }
    if (d.kind === 'level') { assert.equal(t, `level ${d.target} of ${d.levels}`); assert.ok(d.target <= d.levels); }
  }
  for (const [id, p] of Object.entries(PUZZLE_SETS)) assert.equal(targetText(id), `${p.target} solved`);
  for (const [id, e] of Object.entries(ENDGAMES)) {
    assert.ok(targetText(id).endsWith(`within ${e.moveLimit} moves`));
    assert.ok(e.blurb.toLowerCase().includes(id === 'kpk' ? 'promote' : `mate within ${e.moveLimit} moves`), id);
  }
  const store = { games: () => [], drill: () => ({}), puzzleSet: () => ({}) };
  const blind = itemStatus(store, ['game', 'blind']);
  assert.ok(blind.label.includes(BLIND_LEVELS[3].name));
  assert.ok(targetText('blind-game').includes(BLIND_LEVELS[3].name));
  assert.equal(targetText('nope'), '');
});

test('the roadmap lists every stage and item of the curriculum, in order', () => {
  const stages = all(DOC, n => hasClass(n, 'ln-stage'));
  assert.equal(stages.length, STAGES.length);
  const GO = { drill: 'drills', puzzles: 'puzzles', endgame: 'play', game: 'play' };
  STAGES.forEach((st, i) => {
    const el = stages[i];
    assert.equal(el.attrs['data-stage'], String(st.id));
    assert.equal(textOf(one(el, n => n.tag === 'h3')), `Stage ${st.id}: ${st.name}`);
    assert.equal(textOf(one(el, n => hasClass(n, 'ln-goal'))), st.goal);
    const items = all(el, n => hasClass(n, 'ln-item'));
    assert.deepEqual(items.map(b => [b.attrs['data-go'], b.attrs['data-id'] ?? null]),
      st.items.map(([kind, id]) => [GO[kind], kind === 'game' ? null : id]), `stage ${st.id}`);
  });
});

test('the four-week plan adds up', () => {
  const weeks = all(DOC, n => hasClass(n, 'ln-week'));
  assert.equal(weeks.length, 4);
  const intro = textOf(one(one(DOC, n => n.attrs.id === 'plan'), n => n.tag === 'p'));
  const [lo, hi] = intro.match(/(\d+) to (\d+) minutes/).slice(1).map(Number);
  const minutes = weeks.map((w, i) => {
    assert.equal(textOf(one(w, n => hasClass(n, 'ln-week-n'))), `Week ${i + 1}`);
    const total = one(w, n => hasClass(n, 'ln-week-total'));
    const [[type, n]] = claimsOf(total);
    assert.equal(type, 'minutes');
    for (const m of all(w, x => 'data-min' in x.attrs)) assert.equal(textOf(m), `${m.attrs['data-min']} min`);
    assert.ok(all(w, n => hasClass(n, 'ln-item')).length >= 3);
    return +n;
  });
  assert.deepEqual([lo, hi], [Math.min(...minutes), Math.max(...minutes)], 'the introduction gives the minutes of the shortest and of the longest day');
});

test('every claim in the guide is true', () => {
  const count = checkClaims(DOC);
  assert.ok(count > 150, `${count} claims`);
});

test('every board is legal, labelled and drawn with known marks', () => {
  assert.ok(boardsIn(DOC).length >= 12);
  checkBoards(DOC);
  // a picture of a game position is checked by an 'after' or 'mate' claim
  for (const b of boardsIn(DOC)) {
    if (hasKings(b) && b.attrs['data-fen'].split(' ')[0] !== START.split(' ')[0]) {
      assert.ok(claimsOf(b).some(([t]) => t === 'after' || t === 'mate'), `${where(b)}: no after/mate claim`);
    }
  }
});

test('knight distance pictures show the true distances', () => {
  const pics = boardsIn(DOC).filter(b => b.attrs['data-knight-from']);
  assert.equal(pics.length, 2);
  for (const b of pics) {
    const from = b.attrs['data-knight-from'];
    assert.deepEqual(fenToMap(b.attrs['data-fen']), { [from]: 'wN' });
    const labels = knightLabels(from);
    assert.equal(Object.keys(labels).length, 63);
    for (const sq of S.SQUARES) if (sq !== from) assert.equal(labels[sq], KNIGHT_DIST[from][sq], `${from}-${sq}`);
  }
  // squares.js agrees with chess.js move generation on every pair
  for (const [a, b] of PAIRS) assert.equal(S.knightDistance(a, b), KNIGHT_DIST[a][b], `${a}-${b}`);
});

test('every keyboard example is a move the app understands', () => {
  for (const k of all(DOC, n => n.tag === 'kbd')) {
    if (textOf(k) === 'Enter') continue;
    assert.ok(claimsOf(k).some(([t]) => t === 'parse' || t === 'command'), `${where(k)} “${textOf(k)}” has no parse or command claim`);
  }
  // the spoken-words table covers each kind of move
  const rows = all(DOC, n => n.tag === 'td' && 'data-claim' in n.attrs);
  assert.ok(rows.length >= 8);
});

test('history: figures add up, bars share one scale, facts come from the research notes', () => {
  const items = all(DOC, n => hasClass(n, 'ln-tl-item'));
  assert.ok(items.length >= 10);
  const bars = [];
  let lastYear = 0;
  for (const it of items) {
    const when = textOf(one(it, n => hasClass(n, 'ln-tl-when')));
    const year = +when.slice(0, 4);
    assert.ok(year >= lastYear, `${when} is out of order`);
    lastYear = year;
    const t = textOf(one(it, n => hasClass(n, 'ln-tl-body')));
    // every number in the entry is in the notes the guide was written from
    const [, y1, y2] = when.match(/^(\d{4})(?:–(\d{2,4}))?$/);
    if (!NOTES.includes(when)) for (const y of [y1, y2 && (y2.length === 2 ? y1.slice(0, 2) + y2 : y2)].filter(Boolean)) assert.ok(NOTES.includes(y), `${when}: ${y}`);
    for (const num of new Set(t.match(/\d+/g))) {
      const said = new RegExp(`(^|[^0-9])${num}($|[^0-9])`).test(NOTES) || (+num < NUMBER_WORDS.length && hasToken(NOTES, NUMBER_WORDS[+num]));
      assert.ok(said, `${when}: ${num} is not in docs/research-notes.md`);
    }
    const sources = all(it, n => n.tag === 'a' && !n.attrs.href.startsWith('#'));   // the others lead to a chapter
    assert.ok(sources.length, `${when}: no source`);
    for (const a of sources) assert.ok(NOTES.includes(a.attrs.href), `${when}: source ${a.attrs.href}`);
    const bar = one(it, n => 'data-claim' in n.attrs && claimsOf(n).some(([k]) => k === 'boards'));
    if (!bar) continue;
    const v = +claimsOf(bar).find(([k]) => k === 'boards')[1];
    bars.push({ year, v, rec: hasClass(bar, 'ln-rec') });
    // the bar shows the largest event of the entry
    const ns = all(it, n => 'data-claim' in n.attrs).flatMap(claimsOf).filter(([k]) => k === 'score' || k === 'boards-text').map(([, n]) => +n);
    if (ns.length) assert.equal(v, Math.max(...ns), `${when}: bar ${v}`);
  }
  const max = Math.max(...bars.map(b => b.v));
  assert.ok(CSS.includes(`calc(var(--v) / ${max} *`), `the bar scale in learn.css must be / ${max}`);
  assert.deepEqual(bars.filter(b => b.rec).map(b => b.v), [48], 'the red bar is the official record');
  assert.ok(items.find(it => one(it, n => hasClass(n, 'ln-rec'))) && textOf(items.find(it => one(it, n => hasClass(n, 'ln-rec')))).includes('still the official record'), 'the colour is said in words too');
  // each record beats the one before it
  const records = [];
  for (const b of bars) if (!records.length || b.v > records.at(-1).v) records.push(b);
  assert.equal(records.at(-1).v, max);
  // the heading and the opening section quote the same first and last figures
  const first = bars[0], last = bars.find(b => b.v === max), rec = bars.find(b => b.rec);
  const h2 = textOf(one(one(DOC, n => n.attrs.id === 'history'), n => n.tag === 'h2'));
  assert.equal(h2, `From ${NUMBER_WORDS[first.v]} boards in ${first.year} to ${last.v} in ${last.year}`);
  const intro = textOf(one(DOC, n => n.attrs.id === 'how-it-works'));
  assert.ok(intro.includes(`played ${rec.v} blindfold games at once in ${rec.year}`));
  for (const y of new Set(intro.match(/\b1[89]\d\d\b|\b20\d\d\b/g))) assert.ok(NOTES.includes(y), y);
  // the history's own opening, which dates blindfold play before the timeline starts
  const opening = textOf(one(one(DOC, n => n.attrs.id === 'history'), n => n.tag === 'p'));
  for (const num of new Set(opening.match(/\d+/g))) assert.ok(new RegExp(`(^|[^0-9])${num}($|[^0-9])`).test(NOTES), `history opening: ${num} is not in docs/research-notes.md`);
});

test('outside links are sourced and open safely', () => {
  assert.ok(checkOutsideLinks(DOC) >= 15);
});

test('statements about squares are all claimed', () => {
  assert.deepEqual(unclaimedSquares(DOC), []);
});

test('the guide never speaks in the first person', () => {
  assert.deepEqual(firstPerson(DOC), []);
});

test('plain text: no emoji, no placeholder, no doubled words', () => {
  checkPlain(DOC, HTML);
});

// ------------------------------------------------------------------ navigation, in a real browser
// Opt-in: needs Playwright's Chromium and a build of the app.
//   node build.mjs --out /tmp/bct-guide && GUIDE_BROWSER=/tmp/bct-guide node --test test/guide-claims.test.mjs
const BUILD = process.env.GUIDE_BROWSER;

test('navigation lands on the right heading and Back returns to the reading position', {
  skip: !BUILD && 'set GUIDE_BROWSER=<build dir> to run this in Chromium', timeout: 300000,
}, async () => {
  const { createRequire } = await import('node:module');
  const http = await import('node:http');
  const path = await import('node:path');
  const { chromium } = createRequire(import.meta.url)('playwright');
  const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml' };
  const server = http.createServer((req, res) => {
    const p = path.join(BUILD, decodeURIComponent(req.url.split('?')[0]).replace(/\/$/, '/index.html'));
    try { const buf = readFileSync(p); res.writeHead(200, { 'content-type': TYPES[path.extname(p)] || 'application/octet-stream' }); res.end(buf); }
    catch { res.writeHead(404); res.end(); }
  });
  await new Promise(r => server.listen(0, r));
  const base = `http://localhost:${server.address().port}/index.html`;
  const browser = await chromium.launch();
  const fails = [];
  try {
    for (const width of [1280, 400]) {
      const check = (cond, msg) => { if (!cond) fails.push(`${width}px: ${msg}`); };
      const page = await browser.newPage({ viewport: { width, height: 800 } });
      const errors = [];
      page.on('pageerror', e => errors.push(e.message));
      page.on('console', m => { if (m.type() === 'error' && !/fonts\.|ERR_FAILED/.test(m.text())) errors.push(m.text()); });
      await page.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort()); // offline: no web fonts
      const wait = ms => page.waitForTimeout(ms);
      const js = (fn, arg) => page.evaluate(fn, arg);
      const headTop = id => js(id => Math.round(document.getElementById(id + '-h').getBoundingClientRect().top), id);
      const current = () => js(() => [...document.querySelectorAll('#ln-toc a[aria-current]')].map(a => a.getAttribute('href')).join());
      const hash = () => js(() => location.hash);
      const button = () => js(() => Math.round(document.querySelector('#knights button[data-id="knight-route"]').getBoundingClientRect().top));
      const bars = () => js(() => ['header.top', '#ln-toc'].map(s => document.querySelector(s))
        .reduce((h, el) => h + (getComputedStyle(el).position === 'sticky' ? el.getBoundingClientRect().height : 0), 0));
      const landsOn = async (id, what) => {
        const top = await headTop(id), want = Math.round(await bars()) + 16;
        check(Math.abs(top - want) <= 2, `${what}: heading of #${id} at ${top}, want ${want}`);
      };

      // A deep link lands on the heading below the sticky bars, after the page has loaded.
      await page.goto(`${base}#knights`);
      await wait(700);
      check(await js(() => !document.getElementById('v-learn').hidden), 'a deep link opens the guide');
      await landsOn('knights', 'deep link');
      check(await current() === '#knights', `deep link marks Knights (${await current()})`);
      const tocSticky = await js(() => getComputedStyle(document.getElementById('ln-toc')).position === 'sticky');
      check(tocSticky === (width >= 900), 'the link row is sticky on wide screens only');

      // The link row: smooth scroll, the chosen link stays current on the way, no history entry.
      const target = width >= 900 ? 'patterns' : 'history';
      const entries = await js(() => history.length);
      await js(() => {
        window.__seen = new Set();
        const iv = setInterval(() => {
          for (const a of document.querySelectorAll('#ln-toc a[aria-current]')) window.__seen.add(a.getAttribute('href'));
          window.__seen.add(location.hash);
        }, 20);
        setTimeout(() => clearInterval(iv), 2500);
      });
      await page.click(`#ln-toc a[href="#${target}"]`);
      await wait(2600);
      const seen = await js(() => [...window.__seen]);
      check(seen.every(h => h === '#knights' || h === '#' + target), `no other section marked on the way (${seen})`);
      await landsOn(target, 'link row');
      check(await hash() === '#' + target && await current() === '#' + target, 'the address and the row follow the link');
      check(await js(t => document.activeElement?.id === t + '-h', target), 'focus moves to the heading');
      check(await js(() => history.length) === entries, 'no history entry added');
      check(await js(t => {
        const a = document.querySelector(`#ln-toc a[href="#${t}"]`), r = a.parentElement.getBoundingClientRect(), b = a.getBoundingClientRect();
        return b.left >= r.left - 1 && b.right <= r.right + 1;
      }, target), 'the current link is scrolled into view in the row');

      // A cross-reference in the text.
      await js(() => document.getElementById('in-game').scrollIntoView());
      await wait(300);
      await page.click('#in-game a[href="#following-moves"]');
      await wait(2000);
      await landsOn('following-moves', 'cross-reference');

      // Bottom of the page: the last section; top: none, and the address is #learn.
      await js(() => scrollTo(0, document.documentElement.scrollHeight));
      await wait(400);
      check(await current() === '#further', `the bottom marks Further reading (${await current()})`);
      await js(() => scrollTo(0, 0));
      await wait(400);
      check(await current() === '' && await hash() === '#learn', 'the top marks no section and shows #learn');

      // Illustrations.
      const labels = await js(() => [...document.querySelectorAll('#v-learn [data-knight-from]')].map(b => b.querySelectorAll('.lbl').length).join());
      check(labels === '63,63', `knight boards show 63 numbers each (${labels})`);
      check(await js(() => [...document.querySelectorAll('#v-learn .static-board')].every(b => b.dataset.ready && b.firstElementChild)), 'every board is drawn');

      // Practise, then Back: the same reading position; Forward and Back again; the guide's own
      // #learn address and Back.
      await js(() => document.querySelector('#knights button[data-id="knight-route"]').scrollIntoView({ block: 'center' }));
      await page.mouse.wheel(0, 40);
      await wait(500);
      const spot = { hash: await hash(), b: await button() };
      const atSpot = async what => {
        const now = { hash: await hash(), b: await button() };
        check(now.hash === spot.hash && Math.abs(now.b - spot.b) <= 2, `${what} returns to the reading position (${JSON.stringify(spot)} -> ${JSON.stringify(now)})`);
      };
      await page.click('#knights button[data-id="knight-route"]');
      await wait(600);
      check(await js(() => !document.getElementById('v-drills').hidden && /knight/i.test(document.getElementById('v-drills').innerText)), 'Practise opens the knight drill');
      check(await hash() === '#drills', 'the address is #drills');
      await page.goBack(); await wait(700);
      await atSpot('Back');
      await page.goForward(); await wait(500);
      check(await hash() === '#drills', 'Forward goes to the drill');
      await page.goBack(); await wait(600);
      await atSpot('Forward then Back');
      await js(() => { location.hash = '#learn'; });
      await wait(500);
      check(await js(() => scrollY === 0), 'the Guide address opens the guide at the top');
      await page.goBack(); await wait(500);
      await atSpot('Back from the top');
      await page.goForward(); await wait(400);
      check(await js(() => scrollY === 0) && await hash() === '#learn', 'Forward goes to the top again');
      await page.goBack(); await wait(500);

      // A new link to the same section lands on its start; Back twice stays in the section.
      await page.click('#knights button[data-id="knight-route"]');
      await wait(400);
      await js(() => { location.hash = '#knights'; });
      await wait(500);
      await landsOn('knights', 'a new link to the section');
      await page.goBack(); await wait(400);
      check(await hash() === '#drills', 'Back goes to the drill');
      await page.goBack(); await wait(500);
      check(await hash() === '#knights' && await current() === '#knights', `Back again stays in #knights (${await hash()}, ${await current()})`);

      // Reload keeps the section.
      await page.goto(`${base}#plan`);
      await wait(500);
      await page.reload();
      await wait(700);
      const planTop = await headTop('plan');
      check(planTop >= 0 && planTop <= (await bars()) + 40, `reload of #plan shows the plan (${planTop})`);

      // Keyboard: Enter on a link, focus on the heading; then the reader scrolling takes over.
      await js(() => scrollTo(0, 0));
      await page.focus('#ln-toc a[href="#mistakes"]');
      await page.keyboard.press('Enter');
      await wait(2500);
      await landsOn('mistakes', 'Enter on a link');
      check(await js(() => document.activeElement?.id) === 'mistakes-h', 'Enter moves focus to the heading');
      await page.mouse.wheel(0, -2500);
      await wait(800);
      const after = await current();
      check(after !== '' && after !== '#mistakes', `scrolling up marks an earlier section (${after})`);

      // Reduced motion: no smooth scrolling.
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await js(() => scrollTo(0, 0));
      await wait(200);
      await page.click('#ln-toc a[href="#lines"]');
      await wait(60);
      await landsOn('lines', 'reduced motion');

      // Keyboard in the link row: each link reached with Tab is scrolled fully into the row, so its
      // focus ring is not cut off by the row's edge (Chromium leaves a link that shows 32px as it is).
      if (width < 900) {
        await js(() => { scrollTo(0, 0); document.querySelector('#ln-toc .ln-toc-in').scrollLeft = 0; });
        await page.focus('#ln-toc a[href="#how-it-works"]');
        const cut = [];
        for (let i = 1; i < SECTIONS.length; i++) {
          await page.keyboard.press('Tab');
          await wait(120);
          const r = await js(() => {
            const a = document.activeElement, row = a.parentElement, b = a.getBoundingClientRect(), c = row.getBoundingClientRect();
            return { name: a.textContent, ok: b.left >= c.left - 1 && b.right <= c.left + row.clientLeft + row.clientWidth + 1 };   // 1px: scroll offsets are whole pixels
          });
          if (!r.ok) cut.push(r.name);
        }
        check(cut.length === 0, `links reached with Tab show in full in the row (cut off: ${cut})`);
      }

      // The blind-game buttons open Play on its Game tab, also after an endgame was opened from the
      // guide (Play otherwise keeps the tab used last).
      if (width >= 900) {
        const tab = () => js(() => document.querySelector('#play-mode [aria-pressed="true"]')?.dataset.mode);
        for (const sec of ['in-game', 'roadmap']) {
          await page.goto(`${base}#${sec}`);
          await wait(600);
          await page.click(`#${sec} button[data-id="${sec === 'roadmap' ? 'krk' : 'kqk'}"]`);
          await wait(500);
          check(await tab() === 'endgame', `${sec}: an endgame button opens the Endgame tab`);
          await page.goBack(); await wait(600);
          await page.click(`#${sec} button[data-go="play"]:not([data-id])`);
          await wait(500);
          check(await tab() === 'game' && await hash() === '#play', `${sec}: the blind-game button opens the Game tab`);
        }
      }

      check(errors.length === 0, `no errors: ${errors.join(' | ')}`);
      await page.close();
    }
  } finally {
    await browser.close();
    server.close();
  }
  assert.deepEqual(fails, []);
});
