// The built website in Chromium: every page opens cleanly at several widths, works from the first
// tap, reads without scripts, and carries progress from page to page.
//
// Opt-in, with Playwright and a site built for a sub-path (about a minute):
//   node build-site.mjs --site https://example.test/sub/ --out /tmp/bct-site
//   SITE_BROWSER=/tmp/bct-site node --test test/site-browser.test.mjs
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';
import { Chess } from 'chess.js';
import { serve } from '../tools/serve.mjs';
import { PAGES } from '../site/pages.mjs';
import { isLight, knightPath } from '../src/lib/squares.js';

const DIR = process.env.SITE_BROWSER;
const skip = DIR ? false : 'set SITE_BROWSER=<site dir> to run this in Chromium';
let browser, server, url;

before(async () => {
  if (!DIR) return;
  const { chromium } = createRequire(import.meta.url)('playwright');
  ({ server, url } = await serve(DIR, { base: '/sub/' }));
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); server?.close(); });

// A move of this piece after which the game goes on, from whatever position the page has drawn: the lone king can
// take nothing and still has a move.
const safeMove = (fen, piece) => {
  const c = new Chess(fen);
  return c.moves({ verbose: true }).filter(m => m.piece === piece).find(m => {
    c.move(m); const goesOn = !c.isGameOver() && !c.moves({ verbose: true }).some(r => r.captured); c.undo(); return goesOn;
  }).san;
};

// n jobs at a time, each with a page of its own that collects what goes wrong on it
async function each(jobs, options, fn, n = 4) {
  const queue = [...jobs];
  await Promise.all(Array.from({ length: n }, async () => {
    for (let job; (job = queue.shift()) !== undefined;) {
      const ctx = await browser.newContext(typeof options === 'function' ? options(job) : options);
      const page = await ctx.newPage(), wrong = [];
      page.setDefaultTimeout(8000);
      page.on('pageerror', e => wrong.push(`error: ${e.message}`));
      page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') wrong.push(`${m.type()}: ${m.text()}`); });
      page.on('request', r => { if (!r.url().startsWith(url) && !/^(data|blob):/.test(r.url())) wrong.push(`request to ${r.url()}`); });
      page.on('response', r => { if (r.status() >= 400) wrong.push(`${r.status()} ${r.url()}`); });
      try { await fn(page, job, ctx); assert.deepEqual(wrong, []); } catch (e) { e.message = `${JSON.stringify(job)}: ${e.message}`; throw e; } finally { await ctx.close(); }
    }
  }));
}
const wide = { viewport: { width: 1280, height: 900 } };
const phone = { viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 };
const ready = page => page.waitForFunction(() => window.booted || !document.querySelector('script[type=module]'));
const saved = page => page.evaluate(() => JSON.parse(localStorage.getItem('bct.progress.v1') || 'null'));

for (const [name, options] of [['wide', wide], ['on a phone', phone], ['dark', { ...wide, colorScheme: 'dark' }]]) {
  test(`every page opens cleanly, ${name}`, { skip }, async () => {
    await each(PAGES.map(p => p.path), options, async (page, path) => {
      await page.addInitScript(() => { window.shift = 0; new PerformanceObserver(l => { for (const e of l.getEntries()) if (!e.hadRecentInput) window.shift += e.value; }).observe({ type: 'layout-shift', buffered: true }); });
      const answer = await page.goto(url + path, { waitUntil: 'load' });
      assert.equal(answer.status(), 200);
      const h1 = await page.locator('h1').first().innerText();
      await ready(page);
      await page.waitForTimeout(150);
      const s = await page.evaluate(() => ({
        h1: document.querySelector('h1').innerText, focus: document.activeElement === document.body, y: scrollY, shift: window.shift,
        wide: document.documentElement.scrollWidth - innerWidth,
        out: [...document.querySelectorAll('main *')].filter(e => { const r = e.getBoundingClientRect(); return r.width && r.right > innerWidth + 1 && !e.closest('.table-wrap,.scroll,.sr,[hidden]'); }).slice(0, 3).map(e => e.outerHTML.slice(0, 90)),
        small: innerWidth > 500 ? [] : [...document.querySelectorAll('main button, main input, main summary, footer a')].filter(e => { const r = (e.closest('label') || e).getBoundingClientRect(); return r.width && r.height < 43.5 && !e.closest('.board-wrap,.sr,p,li p'); }).map(e => `${e.outerHTML.slice(0, 80)} ${Math.round(e.getBoundingClientRect().height)}`).slice(0, 5),
      }));
      assert.equal(s.h1, h1, 'the heading changed when the scripts started');
      assert.ok(s.focus, 'the page took the focus');
      assert.equal(s.y, 0, 'the page scrolled');
      assert.ok(s.wide <= 0, `${s.wide} px wider than the screen: ${s.out.join(' ')}`);
      assert.ok(s.shift < 0.02, `the page moved: ${s.shift}`);
      assert.deepEqual(s.small, [], 'small targets');
    });
  });
}

test('nothing changes place while a page arrives on a slow line', { skip }, async () => {
  // the page in n pieces, 40 ms apart; everything else at once, from the same address
  const slow = http.createServer(async (q, r) => {
    const u = new URL(q.url, 'http://x'), n = u.searchParams.get('n');
    if (!n) { const f = await fetch(url + u.pathname.slice(1)); r.writeHead(f.status, { 'content-type': f.headers.get('content-type') }).end(Buffer.from(await f.arrayBuffer())); return; }
    const html = fs.readFileSync(path.join(DIR, u.pathname, 'index.html')), size = Math.ceil(html.length / n);
    r.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    for (let i = 0; i < html.length; i += size) { r.write(html.subarray(i, i + size)); await new Promise(f => setTimeout(f, 40)); }
    r.end();
  });
  await new Promise(f => slow.listen(0, '127.0.0.1', f));
  try {
    const jobs = PAGES.flatMap(p => [[wide, 14], [phone, 9]].map(([options, n]) => [options, `http://127.0.0.1:${slow.address().port}/${p.path}?n=${n}`]));
    const moved = [];
    await Promise.all(Array.from({ length: 6 }, async () => {
      for (let job; (job = jobs.shift());) {
        const ctx = await browser.newContext(job[0]), page = await ctx.newPage();
        await page.addInitScript(() => { window.shift = 0; new PerformanceObserver(l => { for (const e of l.getEntries()) window.shift += e.value; }).observe({ type: 'layout-shift', buffered: true }); });
        await page.goto(job[1], { waitUntil: 'load' });
        await ready(page);
        await page.waitForTimeout(80);
        const shift = await page.evaluate(() => window.shift);
        if (shift > 0.02) moved.push(`${shift.toFixed(3)} ${job[1]}`);
        await ctx.close();
      }
    }));
    assert.deepEqual(moved, []);
  } finally { slow.close(); }
});

test('a tool whose scripts do not load says so', { skip }, async () => {
  const NOTE = 'The interactive part of this page did not start. Reload the page, or try a newer browser.';
  await Promise.all([['drills/square-colour/', '*'], ['puzzles/mate-in-one/', 'chunk-*'], ['play/', 'play-*'], ['progress/', '*']].map(async ([path, lost]) => {
    const ctx = await browser.newContext(phone), page = await ctx.newPage();
    try {
      await page.route(`**/assets/${lost}.js`, r => r.abort());
      await page.goto(url + path);
      await page.waitForFunction(() => document.getElementById('load-note').textContent, null, { timeout: 5000 });
      assert.equal(await page.locator('#load-note').innerText(), NOTE, path);
      const { y, bottom } = await page.locator('#load-note p').evaluate(e => ({ y: e.getBoundingClientRect().top, bottom: innerHeight }));
      assert.ok(y > 0 && y < bottom, `${path}: ${y}`);
      await page.unroute(`**/assets/${lost}.js`);
      await page.reload();
      await ready(page);
      assert.equal(await page.locator('#load-note').innerText(), '', `${path}: after it has loaded`);
    } finally { await ctx.close(); }
  }));
});

// After an update the files of the old build are gone, and a page that the browser still has asks for them.
test('a page whose styles or scripts are gone loads itself again, once', { skip }, async () => {
  await Promise.all([['back at once', 'drills/square-colour/', '*.js'], ['back at once', 'learn/knight-moves/', '*.css'], ['gone', 'play/', '*.js']].map(async ([what, path, lost]) => {
    const ctx = await browser.newContext(phone), page = await ctx.newPage();
    try {
      let pages = 0;
      page.on('request', r => { if (r.isNavigationRequest()) pages++; });
      await page.route(`**/assets/${lost}`, r => (what === 'gone' || pages < 2 ? r.fulfill({ status: 404, body: '' }) : r.continue()));
      await page.goto(url + path);
      await page.waitForFunction(n => performance.getEntriesByType('navigation')[0].type === 'reload' && document.readyState === 'complete', null, { timeout: 8000 });
      if (what === 'gone') await page.waitForFunction(() => document.getElementById('load-note').textContent, null, { timeout: 8000 });
      else { await ready(page); assert.ok(await page.evaluate(() => getComputedStyle(document.querySelector('h1')).fontFamily.includes('Archivo')), `${path}: no styles`); }
      await page.waitForTimeout(500);
      assert.equal(pages, 2, `${path}: loaded ${pages} times`);
    } finally { await ctx.close(); }
  }));
});

test('where the browser stores nothing, everything works and the pages say so', { skip }, async () => {
  await each(['', 'drills/square-colour/', 'puzzles/mate-in-one/', 'play/', 'progress/', 'learn/knight-moves/'], wide, async (page, path) => {
    await page.addInitScript(() => { for (const k of ['localStorage', 'sessionStorage']) Object.defineProperty(window, k, { get() { throw new DOMException('denied', 'SecurityError'); } }); });
    await page.goto(url + path);
    await ready(page);
    const foot = await page.locator('footer').innerText();
    if (!path.startsWith('learn')) assert.match(foot, /New progress cannot be saved in this browser and is lost when you leave this page/);
    if (path === 'progress/') assert.match(await page.locator('#pg-store-note').innerText(), /^New progress cannot be saved in this browser and is lost when you leave the page where you made it\./);
    if (path.startsWith('drills')) { await page.click('#dr-go'); assert.match(await page.locator('#dr-play').innerText(), /Light or dark\?/); }
    if (path.startsWith('puzzles')) { await page.fill('#pz-input', 'Ra4'); await page.keyboard.press('Enter'); await page.waitForSelector('#pz-done:not([hidden])'); }
    if (path === 'play/') { await page.click('#play-start'); await page.waitForSelector('#play-game:not([hidden])'); }
  });
});

test('Play starts with dots, an ending with an empty board, until a view is chosen', { skip }, async () => {
  await each(['views'], wide, async page => {
    const view = async path => { await page.goto(url + path); await ready(page); return page.locator('.play-card[data-blind][aria-pressed="true"] b').innerText(); };
    assert.equal(await view('play/queen-mate/'), 'Empty board');
    assert.equal(await view('play/'), 'Dots');
    await page.click('[data-color="black"]');   // another choice does not settle the view
    assert.equal(await view('play/rook-mate/'), 'Empty board');
    await page.click('.play-card[data-blind="3"]');
    assert.equal(await view('play/'), 'Move list only');
    assert.equal(await view('play/pawn-ending/'), 'Move list only');
  });
});

test('what is typed or pressed before the scripts have loaded counts', { skip }, async () => {
  await each(['start', 'enter', 'button', 'another puzzle', 'ending'], phone, async (page, what) => {
    if (what === 'another puzzle') {   // the first puzzle is solved: the page goes to the second
      await page.goto(url + 'puzzles/mate-in-one/'); await ready(page);
      await page.fill('#pz-input', 'Ra4'); await page.tap('#pz-submit');
      await page.waitForSelector('#pz-done:not([hidden])');
    }
    let send;   // the scripts wait until the tap or the typing is done
    const done = new Promise(f => { send = f; });
    await page.route('**/assets/*.js', async r => { await done; await r.continue(); });
    const path = { start: 'drills/square-colour/', ending: 'play/queen-mate/' }[what] || 'puzzles/mate-in-one/';
    await page.goto(url + path, { waitUntil: 'commit' });
    if (path.startsWith('puzzles')) {
      await page.fill('#pz-input', 'Ra4');
      if (what === 'enter') await page.press('#pz-input', 'Enter'); else await page.tap('#pz-submit');
    } else await page.tap(what === 'start' ? '#dr-go' : '#play-start');
    assert.equal(await page.evaluate(() => !!window.booted), false, 'too late to test this');
    send();
    await ready(page);
    await page.waitForTimeout(300);
    if (what === 'start') assert.match(await page.locator('#dr-play').innerText(), /Light or dark\?/);
    if (what === 'ending') assert.ok(await page.locator('#play-game, #play-board').first().isVisible());
    if (what === 'enter' || what === 'button') { assert.ok(await page.locator('#pz-done').isVisible(), 'not solved'); assert.equal(Object.keys((await saved(page)).puzzles || {}).length > 0, true); }
    if (what === 'another puzzle') { assert.match(await page.locator('#pz-title').innerText(), /Puzzle 2/); assert.equal(await page.inputValue('#pz-input'), ''); assert.equal(await page.locator('#pz-feedback').innerText(), ''); }
  });
});

test('without scripts the pages can be read and say what is missing', { skip }, async () => {
  await each(PAGES.map(p => p.path), { ...wide, javaScriptEnabled: false }, async (page, path) => {
    await page.goto(url + path);
    const p = PAGES.find(x => x.path === path);
    assert.equal(await page.locator('h1').first().innerText(), p.h1);
    if (p.text) assert.ok((await page.locator('.page-text').first().innerText()).length > 200);
    if (['drill', 'set', 'play', 'endgame', 'progress'].includes(p.type)) assert.match(await page.locator('main').innerText(), /JavaScript/, 'nothing says that scripts are needed');
  });
});

test('a drill, a puzzle and an ending, and their results on the other pages', { skip }, async () => {
  await each(['all'], wide, async page => {
    await page.goto(url);
    await ready(page);
    // Home leads to a drill
    await page.locator('main a[href*="drills/"]').first().click();
    await page.waitForURL(/\/sub\/drills\//);
    await page.goto(url + 'drills/square-colour/');
    await ready(page);
    await page.click('#dr-go');
    for (let i = 0; i < 6; i++) {
      const sq = (await page.locator('#dr-play').innerText()).match(/\b[a-h][1-8]\b/)[0];
      await page.keyboard.press(isLight(sq) ? 'l' : 'd');
      await page.waitForTimeout(60);
    }
    await page.goto(url + 'puzzles/mate-in-one/');
    await ready(page);
    await page.fill('#pz-input', 'rook a4');
    await page.keyboard.press('Enter');
    await page.waitForSelector('#pz-done:not([hidden])');
    await page.goto(url + 'puzzles/');
    await ready(page);
    assert.match(await page.locator('#pz-setlist').innerText(), /1 solved · target 25/);
    await page.goto(url + 'progress/');
    await ready(page);
    assert.match(await page.locator('main').innerText(), /Blind mate in one/);
  });
});

test('an unfinished game waits on every page of Play', { skip }, async () => {
  await each(['resume'], wide, async page => {
    await page.goto(url + 'play/queen-mate/');
    await ready(page);
    await page.click('#play-start');
    await page.waitForSelector('#play-input');
    const fen = await page.evaluate(() => JSON.parse(localStorage.getItem('bct.prefs.v1'))['play.current'].startFen);
    await page.fill('#play-input', safeMove(fen, 'q')); await page.keyboard.press('Enter');
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('bct.prefs.v1'))['play.current'].sans.length === 2);   // with the computer's reply
    assert.match(await page.locator('#v-play').innerText(), /1 of \d+ moves/);
    await page.goto(url + 'play/');
    await ready(page);
    assert.equal(await page.locator('#play-start').innerText(), 'Start the game', 'this page is for games, whatever was played last');
    const resume = page.locator('#v-play button', { hasText: /^Resume/ }).first();
    await resume.click();
    await page.waitForURL(/play\/queen-mate\/$/);
    await ready(page);
    await page.waitForSelector('#play-input');
    assert.match(await page.locator('#v-play').innerText(), /1 of \d+ moves/);
    assert.equal(new URL(page.url()).hash, '');
  });
});

test('Back brings a page back as it was, with what has been done since', { skip }, async () => {
  await each(['back'], wide, async page => {
    await page.goto(url + 'puzzles/');
    await ready(page);
    await page.locator('#pz-setlist a[href*="mate-in-one"]').first().click();
    await page.waitForURL(/mate-in-one/);
    await ready(page);
    await page.fill('#pz-input', 'Ra4');
    await page.keyboard.press('Enter');
    await page.waitForSelector('#pz-done:not([hidden])');
    await page.goBack();
    await ready(page);
    await page.waitForTimeout(200);
    assert.match(await page.locator('#pz-setlist').innerText(), /1 solved · target 25/);
  });
});

test('the page for a missing address works at any depth', { skip }, async () => {
  const ctx = await browser.newContext(wide), page = await ctx.newPage();
  page.setDefaultTimeout(8000);
  for (const path of ['nope', 'drills/nope/deeper/']) {
    const r = await page.goto(url + path);
    assert.equal(r.status(), 404);
    assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('h1')).fontFamily.includes('Archivo')), true, 'no styles');
    await page.locator('main a').first().click();
    assert.ok(!(await page.title()).includes('not found'));
  }
  await ctx.close();
});

// ------------------------------------------------------------------------------ one game in several tabs

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const unfinished = sans => ({ v: 1, kind: 'game', setup: 'full', ending: null, startFen: START, sans, color: 'w', level: 1, blind: 2, quiz: false, best: null, limit: null, counters: {}, inBook: false, lastQuizAt: 0, quizQ: null, elapsed: 5, over: null, review: null, recorded: false });
const current = page => page.evaluate(() => JSON.parse(localStorage.getItem('bct.prefs.v1') || '{}')['play.current']?.sans || null);

const tab = async (ctx, asleep) => { const p = await ctx.newPage(); p.setDefaultTimeout(8000); if (asleep) await p.addInitScript(() => addEventListener('storage', e => e.stopImmediatePropagation(), true)); await p.goto(url + 'play/'); await ready(p); return p; };
const inGame = p => p.locator('#play-input').isVisible();
const move = async (p, san) => { const n = (await current(p)).length; await p.fill('#play-input', san); await p.keyboard.press('Enter'); await p.waitForFunction(k => { const g = JSON.parse(localStorage.getItem('bct.prefs.v1'))['play.current']; return !g || g.sans.length >= k + 2; }, n); };
const begin = async (page, sans, more = {}) => { await page.goto(url + 'about/'); await page.evaluate(g => localStorage.setItem('bct.prefs.v1', JSON.stringify({ 'play.current': g })), { ...unfinished(sans), ...more }); };
const choose = (p, label) => p.locator('.modal-actions button', { hasText: label }).click();

test('an unfinished game belongs to the tab that went on with it last', { skip }, async () => {
  const offer = p => p.locator('#play-resume-text').innerText();
  await each(['goes on in the other tab', 'goes on while this tab is asleep', 'won in the other tab', 'a new game in the other tab', 'nothing can be stored'], wide, async (page, job, ctx) => {
    if (job === 'nothing can be stored') {   // then no tab knows of another, and each keeps its game
      await page.addInitScript(() => Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('no', 'SecurityError'); } }));
      await page.goto(url + 'play/'); await ready(page);
      await page.click('#play-start'); await page.waitForSelector('#play-input');
      await page.evaluate(() => { document.dispatchEvent(new Event('visibilitychange')); window.dispatchEvent(new StorageEvent('storage')); });
      assert.ok(await inGame(page));
      return;
    }
    await begin(page, job === 'won in the other tab' ? ['e4', 'e5', 'Bc4', 'Nc6', 'Qh5', 'Nf6'] : ['e4', 'e5']);
    const A = await tab(ctx, /asleep/.test(job)); await A.click('#play-resume-go'); await A.waitForSelector('#play-input');
    const B = await tab(ctx);
    assert.ok(await inGame(A), 'a second tab that only offers the game leaves it alone');
    if (job === 'goes on in the other tab') {
      await move(A, 'Nf3');
      await B.waitForFunction(() => /2 moves played/.test(document.getElementById('play-resume-text').textContent));   // the newest state
      await B.click('#play-resume-go'); await B.waitForSelector('#play-input');
      await A.waitForFunction(() => !document.getElementById('play-input').getClientRects().length);
      await move(B, 'Bc4');
      const now = await current(B);
      assert.equal(now.length, 6);
      await A.waitForFunction(() => /3 moves played/.test(document.getElementById('play-resume-text').textContent));
      await A.close({ runBeforeUnload: true });
      assert.deepEqual(await current(B), now, 'closing the old tab undid moves');
      assert.ok(await inGame(B));
    } else if (job === 'goes on while this tab is asleep') {   // a phone tells such a tab nothing until it is shown again
      await B.click('#play-resume-go'); await B.waitForSelector('#play-input'); await move(B, 'Nf3');
      const now = await current(B);
      assert.ok(await inGame(A));
      await A.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
      assert.equal(await inGame(A), false, 'the older game is still open');
      assert.match(await offer(A), /2 moves played/);
      await A.goto(url + 'learn/');
      assert.deepEqual(await current(B), now, 'the older game came back');
    } else if (job === 'won in the other tab') {
      await B.click('#play-resume-go'); await B.fill('#play-input', 'Qxf7'); await B.keyboard.press('Enter');
      await B.waitForSelector('#play-result:not([hidden])');
      await A.waitForFunction(() => !document.getElementById('play-input').getClientRects().length);
      assert.equal(await A.locator('#play-resume').isVisible(), false, 'a game that is over is not offered');
      await A.goto(url + 'learn/');
      assert.equal(await current(B), null);
      assert.deepEqual((await saved(B)).games.map(g => g.result), ['win']);
    } else {
      await B.click('#play-start'); await B.locator('.modal-back .modal-actions button').last().click();
      await B.waitForSelector('#play-input');
      await A.waitForFunction(() => /0 moves played/.test(document.getElementById('play-resume-text').textContent));
      await A.goto(url + 'drills/');
      assert.deepEqual(await current(B), [], 'the older game came back');
      assert.deepEqual((await saved(B)).games.map(g => g.result), ['abort']);
    }
  });
});

test('a new game takes the place of an unfinished one, also of another tab’s, only when asked', { skip }, async () => {
  const played = async p => (await saved(p)).games.map(g => `${g.result} ${g.plies}`).sort();
  await each(['after a result', 'ended meanwhile', 'gone on with meanwhile'], wide, async (A, job, ctx) => {
    const again = job === 'after a result';   // Play again there, else Start on the setup
    if (again) {
      await A.goto(url + 'play/'); await ready(A);
      await A.click('#play-start'); await A.click('#play-resign'); await choose(A, 'Resign'); await A.waitForSelector('#play-result:not([hidden])');
    }
    const B = await ctx.newPage(); B.setDefaultTimeout(8000);
    await begin(B, ['e4', 'e5', 'Nf3', 'Nc6']); await B.goto(url + 'play/'); await ready(B);
    await B.click('#play-resume-go'); await B.waitForSelector('#play-input');
    if (!again) { await A.goto(url + 'play/'); await ready(A); }
    await A.click(again ? '#play-again' : '#play-start');
    assert.match(await A.locator('.modal').innerText(), /Full game, you play White, .*, 2 moves played\.\s+It will be recorded as abandoned\./);
    if (again) {
      await A.keyboard.press('Escape');
      assert.ok(await A.locator('#play-result').isVisible(), 'closed without an answer, the question changes nothing');
      await A.click('#play-again'); await choose(A, 'Keep it');
      await A.waitForFunction(() => document.activeElement.id === 'play-resume-go');
      await move(B, 'Bc4');   // the other tab still has its game
      assert.equal((await current(B)).length, 6);
      await A.click('#play-start');
    } else if (job === 'ended meanwhile') {
      await B.click('#play-resign'); await choose(B, 'Resign'); await B.waitForSelector('#play-result:not([hidden])');
    } else {
      await move(B, 'Bc4');
    }
    await choose(A, 'Start a new game'); await A.waitForSelector('#play-input');
    assert.deepEqual(await current(A), []);
    assert.deepEqual(await played(A), again ? ['abort 6', 'resign 0'] : job === 'ended meanwhile' ? ['resign 4'] : ['abort 6'], 'each game once, with all its moves');
  });
});

test('a game stays on the screen when the site’s data are cleared, and is stored again with the next move', { skip }, async () => {
  await each(['cleared'], wide, async (page, job, ctx) => {
    await begin(page, ['e4', 'e5']); await page.goto(url + 'play/'); await ready(page);
    await page.click('#play-resume-go'); await page.waitForSelector('#play-input');
    await page.evaluate(() => addEventListener('storage', () => { window.told = true; }));   // after the page's own listener
    const other = await ctx.newPage(); await other.goto(url + 'about/'); await other.evaluate(() => localStorage.clear());
    await page.waitForFunction(() => window.told);
    assert.ok(await inGame(page));
    await page.fill('#play-input', 'Nf3'); await page.keyboard.press('Enter');
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('bct.prefs.v1'))?.['play.current']?.sans.length === 4);
  });
});

test('on a low screen the last move, the move box, its messages and the result are in view', { skip }, async () => {
  // a laptop with the page enlarged, also fully blind; an ending, with its goal above the box; a phone held sideways
  const jobs = [['play/', 1024, 487, 1], ['play/', 1093, 500, 4], ['play/queen-mate/', 1280, 565, 2], ['play/', 915, 412, 1, true]];
  await each(jobs, ([, width, height, , touch]) => ({ viewport: { width, height }, isMobile: !!touch, hasTouch: !!touch }), async (page, [path, , , blind]) => {
    const inView = async (box, last = box) => {
      const [top, bottom, from, to] = await page.evaluate(([a, b]) => {
        const at = id => document.getElementById(id).getBoundingClientRect(), head = document.querySelector('.top');
        return [at(a).top, at(b).bottom, getComputedStyle(head).position === 'sticky' ? head.offsetHeight : 0, innerHeight];
      }, [box, last]);
      assert.ok(top >= from && bottom <= to + 1, `${box}: ${top} to ${bottom}, on a screen from ${from} to ${to}`);
    };
    await page.goto(url + path); await ready(page);
    // dispatchEvent: click() would scroll by itself
    await page.locator(`[data-blind="${blind}"]`).dispatchEvent('click'); await page.locator('#play-start').dispatchEvent('click'); await page.waitForSelector('#play-input');
    await inView('play-last'); await inView('play-form');
    await page.evaluate(() => { document.getElementById('play-input').value = 'xyz'; document.getElementById('play-submit').click(); });
    assert.match(await page.locator('#play-feedback').innerText(), /^Couldn’t read/);
    await inView('play-form');
    await page.evaluate(() => { const b = document.getElementById('play-resign'); b.scrollIntoView({ block: 'center' }); b.click(); });
    await page.locator('.modal-actions button').last().dispatchEvent('click'); await page.waitForSelector('#play-result:not([hidden])');
    await inView('play-result', 'play-again');
  });
});

test('a list asked for in the move box opens in view', { skip }, async () => {
  await each([[390, 664, true], [320, 568, true], [1366, 625]].flatMap(s => [['mine', 1], ['moves', 4]].map(w => [s, w])), ([[width, height, touch]]) => ({ viewport: { width, height }, isMobile: !!touch, hasTouch: !!touch }), async (page, [, [word, blind]]) => {
    await begin(page, ['e4', 'e5', 'Nf3', 'Nc6'], { blind }); await page.goto(url + 'play/'); await ready(page);
    await page.locator('#play-resume-go').dispatchEvent('click'); await page.waitForSelector('#play-input');
    await page.evaluate(w => { document.getElementById('play-input').value = w; document.getElementById('play-submit').click(); }, word);
    await whole(page, 'play-aid-out');
  });
});

test('a peek in Play shows the whole board, and the page stays there for the move that follows', { skip }, async () => {
  const jobs = [[320, 568], [390, 664], [844, 390], [1366, 657]].flatMap(size => [[1, false], [1, true], [3, true]].map(how => [...size, ...how]));
  await each(jobs, ([width, height]) => ({ viewport: { width, height }, isMobile: width < 900, hasTouch: width < 900 }), async (page, [, , blind, list]) => {
    await page.goto(`${url}play/`); await ready(page);
    await page.locator('#play-blinds button').nth(blind).dispatchEvent('click');
    await page.locator('#play-start').dispatchEvent('click');
    if (list) { await page.locator('#play-aid-all').dispatchEvent('click'); await page.waitForTimeout(650); }   // (sooner it would be a double tap)
    await page.evaluate(() => { const r = document.querySelector('#play-aid-peek').getBoundingClientRect(); if (r.bottom > innerHeight) scrollBy(0, r.bottom - innerHeight + 4); });
    await page.locator('#play-aid-peek').dispatchEvent('click');
    await whole(page, 'play-board', 'play-input');
    const y = await page.evaluate(() => scrollY);
    await page.waitForFunction(() => !document.querySelector('#play-board .board.peeking'));
    await page.waitForTimeout(100);
    assert.ok(Math.abs(await page.evaluate(() => scrollY) - y) < 2, 'the page moved when the peek was over');
  });
});

test('on a laptop a game starts with the whole board in view, and a peek does not move the page', { skip }, async () => {
  const jobs = [[1280, 720], [1366, 625], [1366, 657], [1536, 700], [1920, 950]].flatMap(size => [['play/', 1], ['play/', 3], ['play/', 4], ['play/queen-mate/', 2]].map(how => [...size, ...how]));
  await each(jobs, ([width, height]) => ({ viewport: { width, height } }), async (page, [, , path, blind]) => {
    await page.goto(url + path); await ready(page);
    await page.locator('#play-blinds button').nth(blind).dispatchEvent('click');
    await page.locator('#play-start').dispatchEvent('click');
    await whole(page, 'play-board', 'play-input', 'play-aid-peek');
    const top = () => page.evaluate(() => document.getElementById('play-aid-peek').getBoundingClientRect().top), before = await top();
    await page.locator('#play-aid-peek').dispatchEvent('click');
    await whole(page, 'play-board', 'play-input');
    assert.ok(Math.abs(await top() - before) < 2, 'Peek has gone from under the pointer');
  });
});

test('beside a hidden board nothing is covered, so a game starts with its name in view', { skip }, async () => {
  await each([[683, 657], [768, 730], [841, 600]].flatMap(size => [3, 4].map(blind => [...size, blind])), ([width, height]) => ({ viewport: { width, height } }), async (page, [, , blind]) => {
    await page.goto(`${url}play/`); await ready(page);
    await page.locator('#play-blinds button').nth(blind).dispatchEvent('click');
    await page.locator('#play-start').dispatchEvent('click'); await page.waitForTimeout(150);
    await whole(page, 'play-title', 'play-last-words', 'play-input');
  });
});

test('on a phone or a tablet the move box does not cover the start position of an ending or the last move', { skip }, async () => {
  const jobs = [[320, 568], [360, 640], [390, 664], [800, 900]].flatMap(size => ['play/', 'play/queen-mate/'].flatMap(path => [1, 2, 3].map(blind => [...size, path, blind])));
  await each(jobs, ([width, height]) => ({ viewport: { width, height }, isMobile: true, hasTouch: true }), async (page, [, , path, blind]) => {
    await page.goto(url + path); await ready(page);
    await page.locator('#play-blinds button').nth(blind).dispatchEvent('click');
    await page.locator('#play-start').dispatchEvent('click');
    const at = () => page.evaluate(() => { const r = q => document.querySelector(q).getBoundingClientRect(); const head = document.querySelector('.top'); return { last: Math.round(r('#play-last-words').bottom - r('#play-form').top), board: Math.round(r('#play-board').top - (getComputedStyle(head).position === 'sticky' ? head.offsetHeight : 0)) }; });
    await page.waitForTimeout(150);
    let r = await at();
    assert.ok(r.last <= 1 && r.board >= 0, `after Start: ${JSON.stringify(r)}`);
    await page.locator('#play-input').fill(path === 'play/' ? 'Kd1' : safeMove(await page.evaluate(() => JSON.parse(localStorage.getItem('bct.prefs.v1'))['play.current'].startFen), 'k'));
    await page.locator('#play-submit').dispatchEvent('click');
    await page.waitForFunction(() => /played/.test(document.querySelector('#play-last-label').textContent) && /…/.test(document.querySelector('#play-last-san').textContent));
    r = await at();
    assert.ok(r.last <= 1, `after a move: ${JSON.stringify(r)}`);
  });
});

test('an ending won faster than best play against the best defence is not told that best play is slower', { skip }, async () => {
  // both lines were played by the page's own computer; best play mates in 8 from here
  const line = 'Kg3 Kc3 Qb5 Kd4 Kf3 Kc3 Ke3 Kc2 Qb4 Kc1 Kd3 Kd1'.split(' ');
  await each([[8, false], [7, true]], { viewport: { width: 1366, height: 657 } }, async (page, [best, told]) => {
    await page.goto(`${url}play/queen-mate/`); await ready(page);
    await page.locator('#play-start').click();
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('bct.prefs.v1') || '{}')['play.current']);
    await page.evaluate(([sans, best]) => {
      const p = JSON.parse(localStorage.getItem('bct.prefs.v1'));
      Object.assign(p['play.current'], { startFen: '8/8/8/5Q2/1k5K/8/8/8 w - - 0 1', sans, best });
      const put = () => localStorage.setItem('bct.prefs.v1', JSON.stringify(p));
      addEventListener('pagehide', put); put();
    }, [line, best]);
    await page.goto(`${url}play/`); await ready(page);
    await page.locator('#play-resume-go').click(); await ready(page);
    await page.locator('#play-input').fill('Qb1'); await page.locator('#play-submit').click();
    await page.locator('#play-result').waitFor();
    const text = await page.locator('#play-result').innerText();
    assert.match(text, /Checkmate in 7 moves/);
    assert.equal(/Best play mates in/.test(text), told, text);
  });
});

test('after “Show all moves” the move box is in view, also when the page was scrolled while the moves were read', { skip }, async () => {
  await each([[1366, 657], [1280, 720], [1920, 950]].flatMap(size => [0, 60, 100, 140].map(by => [...size, by])), ([width, height]) => ({ viewport: { width, height } }), async (page, [, , by]) => {
    await page.goto(`${url}puzzles/opening-traps/`); await ready(page);
    await page.locator('#pz-l-start').dispatchEvent('click');
    await page.waitForTimeout(700);   // the page goes to the position smoothly
    await page.evaluate(by => scrollBy(0, by), by);
    await page.locator('#pz-l-all').dispatchEvent('click');
    await whole(page, 'pz-card', 'pz-input');
  });
});

test('a hint asked for in a puzzle opens in view', { skip }, async () => {
  await each([[320, 568], [390, 664], [844, 390]].flatMap(s => ['words', 'board'].map(v => [s, v])), handheld, async (page, [, view]) => {
    await showAs(page, view); await page.goto(url + 'puzzles/mate-in-two/'); await ready(page);
    await page.locator('#pz-grid [data-i="3"]').dispatchEvent('click');
    await page.evaluate(() => { document.getElementById('pz-input').value = 'hint'; document.getElementById('pz-submit').click(); });
    await whole(page, 'pz-aid-out', 'pz-input');
  });
});

const mic = page => page.addInitScript(() => { window.SpeechRecognition = window.webkitSpeechRecognition = class { start() { window.rec = this; } stop() { this.onend?.(); } }; });

test('“Nothing heard” does not fetch a learner who has scrolled away since', { skip }, async () => {
  await each(['puzzles/mate-in-one/', 'play/'], { ...phone, viewport: { width: 844, height: 390 } }, async (page, path) => {
    await mic(page);
    if (path === 'play/') await begin(page, ['e4', 'e5']);
    await page.goto(url + path); await ready(page);
    if (path === 'play/') { await page.locator('#play-resume-go').dispatchEvent('click'); await page.waitForSelector('#play-input'); }
    const id = path === 'play/' ? 'play' : 'pz', say = () => page.evaluate(() => { window.rec.onerror({ error: 'no-speech' }); window.rec.onend(); });
    await page.locator(`#${id}-mic`).evaluate(e => { e.scrollIntoView({ block: 'center' }); e.click(); });
    await page.evaluate(() => window.scrollTo(0, 0)); await say();
    await page.waitForFunction(id => /^Nothing heard/.test(document.getElementById(`${id}-feedback`).textContent), id);
    await page.waitForTimeout(100);
    assert.equal(await page.evaluate(() => scrollY), 0);
  });
});

test('“Nothing heard” comes into view for whoever has not scrolled since Speak was pressed', { skip }, async () => {
  await each(['puzzles/mate-in-one/', 'play/'], { ...phone, viewport: { width: 844, height: 390 } }, async (page, path) => {
    await mic(page);
    if (path === 'play/') await begin(page, ['e4', 'e5']);
    await page.goto(url + path); await ready(page);
    if (path === 'play/') { await page.locator('#play-resume-go').dispatchEvent('click'); await page.waitForSelector('#play-input'); }
    const id = path === 'play/' ? 'play' : 'pz';
    await page.evaluate(() => window.scrollTo(0, 0));   // where only a part of the button is on the screen
    await page.locator(`#${id}-mic`).dispatchEvent('click');
    await page.evaluate(() => { window.rec.onerror({ error: 'no-speech' }); window.rec.onend(); });
    await page.waitForFunction(id => /^Nothing heard/.test(document.getElementById(`${id}-feedback`).textContent), id);
    await whole(page, `${id}-feedback`);
  });
});

test('the second half of a double tap does not press the button that has come under the finger', { skip }, async () => {
  const twice = async (page, id, above) => {   // `above`: px from the button to the lower edge of the screen
    await page.evaluate(([id, above]) => scrollBy(0, document.getElementById(id).getBoundingClientRect().bottom - innerHeight + above), [id, above]);
    await page.waitForTimeout(100);
    const at = () => page.locator(`#${id}`).evaluate(e => { const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }), [x, y] = await at();
    await page.touchscreen.tap(x, y); await page.waitForTimeout(200);
    const under = await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.closest('button')?.id, [x, y]);
    await page.touchscreen.tap(x, y); await page.waitForTimeout(100);
    return under;
  };
  const hit = [];
  await each([['hint', 40], ['hint', 60], ['hint', 80], ['mine', 160], ['mine', 170], ['mine', 180]], { ...phone, viewport: { width: 360, height: 640 } }, async (page, [what, above]) => {
    if (what === 'hint') {
      await voice(page); await page.goto(url + 'puzzles/mate-in-two/'); await ready(page);
      await page.locator('#pz-grid [data-i="1"]').dispatchEvent('click'); await page.waitForTimeout(400);
      hit.push(await twice(page, 'pz-aid-hint', above));
      assert.ok(await page.locator('#pz-solve').isVisible(), 'the solution was shown');
    } else {
      await begin(page, ['e4', 'e5'], { counters: { peek: 1, mine: 1, all: 1 } }); await page.goto(url + 'play/'); await ready(page);
      await page.locator('#play-resume-go').dispatchEvent('click'); await page.waitForTimeout(200);
      hit.push(await twice(page, 'play-aid-mine', above));
      assert.match(await page.locator('#play-last-san').innerText(), /e5/, 'a move was taken back');
    }
  });
  assert.ok(hit.includes('pz-aid-solution') && hit.includes('play-aid-takeback'), `the taps have to land on other buttons for this test: ${hit}`);
});

test('a filter set in one tab survives a filter that another tab sets for another set', { skip }, async () => {
  await each([[]], wide, async page => {
    const other = await page.context().newPage();
    await other.goto(url + 'puzzles/mate-in-two/'); await ready(other);
    await page.goto(url + 'puzzles/mate-in-one/'); await ready(page);
    const level = (p, n) => p.locator(`#pz-levels [data-level="${n}"]`).click(), kept = () => page.evaluate(() => JSON.parse(localStorage.getItem('bct.prefs.v1'))['puzzles.filters']);
    await level(page, 3); await page.waitForFunction(() => /filters/.test(localStorage.getItem('bct.prefs.v1')));
    await level(other, 1); await page.waitForFunction(() => /"mate2"/.test(localStorage.getItem('bct.prefs.v1')));
    const f = await kept();
    assert.deepEqual([f.mate1?.level, f.mate2?.level], [3, 1]);
  });
});

test('whoever reads the list of puzzles stays there when the moves above it come to their end', { skip }, async () => {
  await each([[390, 664], [844, 390]].flatMap(s => ['words', 'board'].map(v => [s, v])), handheld, async (page, [, view]) => {
    await page.addInitScript(v => localStorage.setItem('bct.prefs.v1', JSON.stringify({ 'puzzles.view': v, 'puzzles.pace': 'fast' })), view);
    await page.goto(url + 'puzzles/opening-traps/'); await ready(page);
    await page.locator('#pz-l-start').dispatchEvent('click');
    const place = () => page.evaluate(() => Math.round(document.querySelector('#pz-grid li:nth-child(8)').getBoundingClientRect().top));
    await page.evaluate(() => document.querySelector('#pz-grid li:nth-child(8)').scrollIntoView({ block: 'center' }));
    await page.waitForTimeout(100); const before = await place();
    await page.waitForSelector('#pz-solve:not([hidden])', { timeout: 15000 }); await page.waitForTimeout(100);
    assert.ok(Math.abs(await place() - before) <= 1, `from ${before} to ${await place()}`);
  });
});

test('whoever follows the moves on a large screen is not moved when the question comes', { skip }, async () => {
  await each([[1920, 1080], [1024, 1292]].flatMap(size => [0, 48].map(by => [...size, by])), ([width, height]) => ({ viewport: { width, height } }), async (page, [, , by]) => {
    await page.addInitScript(() => localStorage.setItem('bct.prefs.v1', JSON.stringify({ 'puzzles.pace': 'fast' })));
    await page.goto(url + 'puzzles/opening-traps/'); await ready(page);
    await page.locator('#pz-grid [data-i="4"]').dispatchEvent('click');
    await page.locator('#pz-l-start').dispatchEvent('click'); await page.locator('#pz-l-all').dispatchEvent('click');
    await page.waitForTimeout(700);
    await page.evaluate(() => scrollBy(0, document.getElementById('pz-card').getBoundingClientRect().top - document.querySelector('body > .top').getBoundingClientRect().bottom + 40));
    await page.locator('#pz-aid-replay').dispatchEvent('click'); await page.waitForTimeout(900);   // the page puts the card below the header
    await page.evaluate(by => scrollBy(0, by), by);   // or the learner has the top of it just under the header, and the move in view
    const before = await page.evaluate(() => scrollY);
    await page.waitForSelector('#pz-solve:not([hidden])', { timeout: 25000 }); await page.waitForTimeout(150);
    assert.ok(Math.abs(await page.evaluate(() => scrollY) - before) <= 1, `from ${before} to ${await page.evaluate(() => scrollY)}`);
    if (!by) await whole(page, 'pz-card');
  });
});

test('the board that explains a wrong answer is on the screen of a phone held sideways, also when it is turned then', { skip }, async () => {
  const timed = ['square-colour', 'same-diagonal', 'knight-jump'].flatMap(d => [[568, 320], [844, 340], [960, 331], [1006, 356]].map(s => [d, s])), counted = ['diagonal-ends', 'knight-route'].flatMap(d => [[640, 360], [844, 390]].map(s => [d, s]));
  await each([...timed, ...counted], ([drill, [width, height]]) => ({ ...phone, viewport: /ends|route/.test(drill) ? { width: 390, height: 664 } : { width, height }, reducedMotion: 'reduce' }), async (page, [drill, [width, height]]) => {
    await page.goto(url + `drills/${drill}/`); await ready(page);
    await page.locator('#dr-go').dispatchEvent('click');
    if (drill === 'diagonal-ends') for (const c of (await page.locator('.dr-prompt').innerText()).match(/[a-h][1-8]/)[0]) await page.locator(`.dr-key[data-k="${c}"]`).dispatchEvent('click');
    else if (drill === 'knight-route') {   // the start square again and again
      const [, from, n] = /from ([a-h][1-8]) .* in (\d)/.exec(await page.locator('.dr-prompt').innerText());
      await page.locator('#dr-kr-input').evaluate((e, v) => { e.value = v; }, Array(+n).fill(from).join(' ')); await page.locator('#dr-kr-check').dispatchEvent('click');
    } else await page.waitForFunction(() => { if (/^Wrong/.test(document.getElementById('dr-feedback').textContent)) return true; document.querySelector('.dr-ans').click(); return false; });
    if (/ends|route/.test(drill)) { await page.waitForSelector('#dr-continue'); await page.setViewportSize({ width, height }); await whole(page, 'dr-continue'); }
    await whole(page, 'dr-feedback', { 'square-colour': 'dr-sc-mini', 'same-diagonal': 'dr-sd-mini', 'knight-jump': 'dr-kj-mini', 'diagonal-ends': 'dr-de-mini', 'knight-route': 'dr-kr-mini' }[drill]);
  });
});

test('a second refused move is told like the first, and an aid keeps the focus it had', { skip }, async () => {
  await each(['refused twice', 'aids by touch'], job => (job === 'aids by touch' ? phone : wide), async (page, job) => {
    await begin(page, ['e4', 'e5'], { blind: job === 'aids by touch' ? 2 : 3 }); await page.goto(url + 'play/'); await ready(page);
    await page.click('#play-resume-go'); await page.waitForSelector('#play-input');
    if (job === 'refused twice') {
      const told = [];
      for (const san of ['Ke5', 'Ke5', 'Qh8']) { await page.fill('#play-input', san); await page.keyboard.press('Enter'); told.push(await page.locator('#play-feedback').evaluate(e => e.textContent)); }
      assert.deepEqual(told.map(t => t.trim()), Array(3).fill('That move isn’t legal here.'));
      assert.ok(told[0] !== told[1] && told[1] !== told[2], 'the same text again: a browser does not report it');
      return;
    }
    for (const id of ['play-aid-peek', 'play-aid-takeback']) {   // both go off by this: the board is shown, no move is left
      await page.tap(`#${id}`);
      assert.deepEqual(await page.evaluate(() => [document.activeElement.id, document.activeElement.getAttribute('aria-disabled')]), [id, 'true']);
      await page.waitForTimeout(650);   // (sooner the next press would be a double tap)
    }
    const noSwitch = await page.locator('[data-aid]:visible').evaluateAll(aids => aids.filter(b => !b.hasAttribute('aria-pressed')).map(b => b.id));
    assert.deepEqual(noSwitch, ['play-aid-takeback'], 'Take back does its work once: it is no switch that is on or off');
  });
});

// ------------------------------------------------------------------------------ puzzles

const SETS = JSON.parse(fs.readFileSync(new URL('../src/data/puzzles.json', import.meta.url), 'utf8')).sets;
const answer = async (page, san) => { await page.fill('#pz-input', san); await page.keyboard.press('Enter'); };

test('a reload keeps the puzzle and its moves', { skip }, async () => {
  await each(['reload'], wide, async page => {
    await page.goto(url + 'puzzles/mate-in-two/'); await ready(page);
    await page.click('#pz-grid [data-i="4"]');
    await answer(page, SETS.mate2[4].line[0]);
    await page.waitForFunction(san => document.querySelector('.pz-sofar')?.textContent.includes(san), SETS.mate2[4].line[1]);   // the reply is there
    const before = [await page.locator('#pz-title').innerText(), await page.locator('.pz-sofar').innerText()];
    await page.reload(); await ready(page);
    assert.deepEqual([await page.locator('#pz-title').innerText(), await page.locator('.pz-sofar').innerText()], before);
    assert.ok(await page.evaluate(() => document.activeElement === document.body), 'nothing takes the focus');
    await page.goto(url + 'about/'); await page.goBack(); await ready(page);
    assert.deepEqual([await page.locator('#pz-title').innerText(), await page.locator('.pz-sofar').innerText()], before, 'Back');
    await page.goto(url + 'puzzles/mate-in-two/'); await ready(page);   // a new visit starts afresh
    assert.match(await page.locator('#pz-title').innerText(), /^Puzzle 1 /);
    await page.goto(url + 'puzzles/mate-in-one/'); await ready(page);   // a solved puzzle is over: the next one comes
    await answer(page, SETS.mate1[0].line[0]); await page.waitForSelector('#pz-done:not([hidden])');
    await page.reload(); await ready(page);
    assert.match(await page.locator('#pz-title').innerText(), /^Puzzle 2 /);
  });
  // a phone that puts a page away and later loads it again tells it only that it is hidden
  await each(['put away'], phone, async page => {
    await page.addInitScript(() => addEventListener('pagehide', e => e.stopImmediatePropagation(), true));
    await page.goto(url + 'puzzles/mate-in-two/'); await ready(page);
    await page.evaluate(() => { document.querySelector('#pz-grid [data-i="4"]').click(); document.dispatchEvent(new Event('visibilitychange')); });
    await page.reload(); await ready(page);
    assert.match(await page.locator('#pz-title').innerText(), /^Puzzle 5 /);
  });
});

test('a solution just shown and played is not a solved puzzle; a solved one stays solved', { skip }, async () => {
  await each(['solution'], wide, async page => {
    const san = SETS.mate1[0].line[0], result = page.locator('#pz-done');
    await listen(page);
    const show = async () => { await page.click('[data-aid="solution"]'); const sure = page.locator('.modal-back .modal-actions button'); if (await sure.count()) await sure.last().click(); await result.waitFor(); };
    await page.goto(url + 'puzzles/mate-in-one/'); await ready(page);
    await show();
    assert.match(await result.innerText(), /This counts as tried, not solved/);
    // once more by the button or by the puzzle's own number
    for (const again of ['#pz-done-again', '#pz-grid [data-i="0"]']) {
      await page.click(again); await heard(page); await answer(page, san); await result.waitFor();
      assert.match(await result.innerText(), /Solution played[\s\S]*You had just seen the solution, so this still counts as tried/);
      assert.equal((await heard(page)).at(-1), 'Checkmate. You had just seen the solution, so this counts as tried.');
      assert.deepEqual(Object.keys((await saved(page)).puzzles.mate1.solved), []);
    }
    await page.reload(); await ready(page);
    await answer(page, san); await result.waitFor();
    assert.match(await result.innerText(), /Tried before, solved now\. No help this time\./);
    await page.click('#pz-done-again'); await answer(page, san); await result.waitFor();
    assert.match(await result.innerText(), /Solved again\./);
    await page.click('#pz-done-again'); await show();
    assert.match(await result.innerText(), /You solved this one before, so it stays solved/);
    assert.equal(Object.keys((await saved(page)).puzzles.mate1.solved).length, 1);
    // a wrong try still counts after the number of the open puzzle is pressed
    const second = SETS.mate1[1], wrong = new Chess(second.fen).moves().find(m => !m.includes('#'));
    await page.click('#pz-grid [data-i="1"]'); await answer(page, wrong); await page.click('[data-aid="hint"]');
    await page.click('#pz-grid [data-i="1"]'); await answer(page, second.line[0]); await result.waitFor();
    assert.match(await result.innerText(), /1 wrong try first\. Help used: 1 hint\./);
  });
});

const wrongIn = p => new Chess(p.fen).moves().find(m => !m.includes('#') && !(m in p.tree));
const solved = page => page.waitForSelector('#pz-done:not([hidden])');
const replied = page => page.waitForFunction(() => /replies/.test(document.getElementById('pz-last-label').textContent));
const handheld = ([[width, height]]) => ({ viewport: { width, height }, isMobile: width < 950, hasTouch: width < 950, deviceScaleFactor: 1 });
const showAs = (page, view) => page.addInitScript(v => localStorage.setItem('bct.prefs.v1', JSON.stringify({ 'puzzles.view': v })), view);
// waits until all of these are whole on the screen, below the header where that stays
const whole = (page, ...ids) => page.waitForFunction(ids => {
  const head = document.querySelector('body > .top'), top = getComputedStyle(head).position === 'sticky' ? head.getBoundingClientRect().bottom : 0;
  return ids.every(id => { const r = document.getElementById(id).getBoundingClientRect(); return r.height && r.top >= top - 1 && r.bottom <= innerHeight + 1; });
}, ids);

test('the result says what was tried and used before, also after another puzzle, a replay and a reload', { skip }, async () => {
  await each(['another puzzle', 'a replay and a reload'], wide, async (page, job) => {
    const said = page.locator('#pz-done-meta'), open = i => page.click(`#pz-grid [data-i="${i}"]`);
    if (job === 'another puzzle') {
      const san = SETS.mate1[0].line[0], solve = async () => { await answer(page, san); await solved(page); return said.innerText(); };
      await page.goto(url + 'puzzles/mate-in-one/'); await ready(page);
      await answer(page, wrongIn(SETS.mate1[0])); await page.click('[data-aid="hint"]');
      await open(1); await open(0);
      assert.equal(await solve(), '1 wrong try first. Help used: 1 hint.');
      await open(1); await open(0);
      assert.equal(await solve(), 'Solved again. No help this time.');
      await page.click('#pz-done-again'); await page.click('[data-aid="solution"]'); await page.click('#pz-done-again');
      assert.equal(await solve(), 'You had just seen the solution. The puzzle stays solved.');
    } else {
      const p = SETS.games[0], since = page.locator('.pz-sofar-moves');
      await page.goto(url + 'puzzles/game-finishes/'); await ready(page);
      await page.click('#pz-l-all'); await answer(page, wrongIn(p)); await answer(page, p.line[0]); await replied(page);
      const moves = await since.innerText();
      await page.click('[data-aid="replay"]'); await page.reload(); await ready(page);
      await page.click('#pz-l-all');
      assert.equal(await since.innerText(), moves);
      await answer(page, p.line[2]); await solved(page);
      assert.equal(await said.innerText(), '1 wrong try first. No help used.');
    }
  });
});

test('on a phone held sideways a puzzle shows its whole board with the reply, the move box and the result', { skip }, async () => {
  await each([[568, 320], [667, 375], [844, 390], [932, 430]].flatMap(s => ['empty', 'board'].map(v => [s, v])), handheld, async (page, [, view]) => {
    await showAs(page, view);
    await page.goto(url + 'puzzles/mate-in-two/'); await ready(page);
    await answer(page, SETS.mate2[0].line[0]); await replied(page);
    await whole(page, 'pz-board', 'pz-last', 'pz-input');
    await answer(page, SETS.mate2[0].line[2]); await solved(page);
    await whole(page, 'pz-board', 'pz-done-title', 'pz-done-next');
  });
});

test('a phone turned in the middle of a puzzle shows the reply and the move box again', { skip }, async () => {
  await each(['words', 'empty', 'board'], () => handheld([[390, 664]]), async (page, view) => {
    await showAs(page, view);
    await page.goto(url + 'puzzles/mate-in-two/'); await ready(page);
    await answer(page, SETS.mate2[0].line[0]); await replied(page);
    await page.setViewportSize({ width: 844, height: 390 }); await whole(page, 'pz-last', 'pz-input', ...(view === 'words' ? [] : ['pz-board']));
    await page.setViewportSize({ width: 390, height: 664 }); await whole(page, 'pz-last', 'pz-input');
    await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));   // reading further down: nothing moves
    await page.setViewportSize({ width: 844, height: 390 });
    await page.waitForFunction(() => innerWidth === 844);
    assert.ok(await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done(document.getElementById('pz-split').getBoundingClientRect().bottom))))) < 0);
  });
});

test('a phone turned while the moves are read shows the move and the board again', { skip }, async () => {
  await each(['empty', 'board'], job => ({ ...handheld([[390, 664]]), reducedMotion: 'reduce' }), async (page, view) => {
    await showAs(page, view);
    await page.goto(url + 'puzzles/game-finishes/'); await ready(page);
    await page.tap('[data-pace="manual"]'); await page.tap('#pz-l-start'); await page.tap('#pz-l-next');
    for (const [width, height] of [[844, 390], [390, 664]]) { await page.setViewportSize({ width, height }); await whole(page, 'pz-card', 'pz-board'); }
  });
});

test('the next puzzle opens with its position and the move box in view', { skip }, async () => {
  await each([[320, 568], [390, 664], [844, 390], [1280, 720]].flatMap(s => ['words', 'board'].map(v => [s, v])).filter(([[w], v]) => w > 320 || v === 'words'), handheld, async (page, [, view]) => {
    await showAs(page, view);
    await page.goto(url + 'puzzles/mate-in-one/'); await ready(page);
    await page.locator('#pz-aid-solution').dispatchEvent('click'); await solved(page);
    await page.waitForFunction(() => { document.getElementById('pz-done-next').click(); return /^Puzzle 2 /.test(document.getElementById('pz-title').textContent); });   // (the button ignores the first half second)
    await whole(page, 'pz-card', 'pz-input', ...(view === 'board' ? ['pz-board'] : []));
    // a wrong move without a touch of the box (spoken, or tapped on the board): what is said about it, under the box
    await page.evaluate(san => { document.getElementById('pz-input').value = san; document.getElementById('pz-submit').click(); }, wrongIn(SETS.mate1[1]));
    await page.waitForFunction(() => document.getElementById('pz-feedback').textContent.trim());
    await whole(page, 'pz-feedback', 'pz-input');
  });
});

test('the moves before a puzzle are read with the move and the buttons in view', { skip }, async () => {
  await each([[390, 664], [768, 1024], [820, 1180], [932, 430], [1093, 520], [1280, 720]].flatMap(s => ['words', 'board'].map(v => [s, v])), job => ({ ...handheld(job), reducedMotion: 'reduce' }), async (page, [[width], view]) => {
    await showAs(page, view);
    await page.goto(url + 'puzzles/game-finishes/'); await ready(page);
    await page.locator('#pz-l-start').dispatchEvent('click');
    await whole(page, 'pz-card', 'pz-l-play', ...(view === 'board' ? ['pz-board'] : []));
    if (width > 390) return;
    await page.locator('#pz-l-all').click();   // from here on the task is above the button that was pressed
    await whole(page, 'pz-card', view === 'board' ? 'pz-board' : 'pz-input');
  });
});

test('a learner who reads on while the reply comes is not brought back to the move box', { skip }, async () => {
  await each([[390, 664], [1366, 625]].map(s => [s]), handheld, async page => {
    await page.goto(url + 'puzzles/mate-in-two/'); await ready(page);
    await answer(page, SETS.mate2[0].line[0]);
    await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
    await replied(page);
    assert.ok(await page.evaluate(() => document.getElementById('pz-form').getBoundingClientRect().bottom) < 0);
  });
});

test('a button that goes off by its own press keeps the focus, and a held Enter presses only one', { skip }, async () => {
  // (a browser takes the focus from a disabled button with the next picture)
  const focus = page => page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done(document.activeElement.id)))));
  await each(['touch', 'Back', 'held'], job => (job === 'touch' ? phone : wide), async (page, job) => {
    await page.goto(url + { touch: 'puzzles/mate-in-two/', Back: 'puzzles/opening-traps/', held: 'puzzles/mate-in-one/' }[job]); await ready(page);
    if (job === 'touch') {
      await page.fill('#pz-input', SETS.mate2[0].line[0]); await page.tap('#pz-submit');
      assert.equal(await focus(page), 'pz-submit'); await replied(page); assert.equal(await focus(page), 'pz-submit');
      for (const id of ['pz-aid-hint', 'pz-aid-hint', 'pz-aid-peek']) { await page.tap(`#${id}`); assert.equal(await focus(page), id); }
      assert.equal(await page.getAttribute('#pz-aid-hint', 'aria-disabled'), 'true');
    } else if (job === 'Back') {
      await page.click('[data-pace="manual"]'); await page.click('#pz-l-start'); await page.click('#pz-l-next');
      await page.focus('#pz-l-back'); await page.keyboard.press('Enter'); await page.keyboard.press('Enter');
      assert.equal(await focus(page), 'pz-l-back');
      assert.match(await page.locator('.pz-l-count').innerText(), /^Move 1 /);
    } else {
      await page.focus('#pz-aid-solution');
      for (const end = Date.now() + 900; Date.now() < end;) await page.keyboard.down('Enter');   // longer than the button ignores a second press
      await page.keyboard.up('Enter');
      assert.match(await page.locator('#pz-title').innerText(), /^Puzzle 1 /);
      await page.keyboard.press('Enter');
      assert.match(await page.locator('#pz-title').innerText(), /^Puzzle 2 /);
    }
  });
});

test('a screen reader hears a puzzle opened before any key was pressed, what a button shows, and a refused move each time', { skip }, async () => {
  await each(['first press', 'moves and pieces', 'refused twice'], wide, async (page, job) => {
    await listen(page);
    // Firefox and Safari send no pointerdown when a screen reader presses a button
    if (job === 'first press') await page.addInitScript(() => addEventListener('pointerdown', e => e.stopImmediatePropagation(), true));
    await page.goto(url + (job === 'moves and pieces' ? 'puzzles/opening-traps/' : 'puzzles/mate-in-two/')); await ready(page); await heard(page);
    if (job === 'first press') {
      await page.click('#pz-next');
      assert.match((await heard(page)).join(' | '), /^Puzzle 2 of 80\. White to play and mate in 2\. White: .+ White to move\.$/);
      assert.equal(await page.evaluate(() => document.activeElement.id), 'pz-input');
    } else if (job === 'moves and pieces') {
      await page.click('#pz-l-all');
      assert.deepEqual(await heard(page), ['1. f3. e5. 2. g4. Black to play and mate in 1.']);
      await page.click('#pz-aid-pieces');
      assert.match((await heard(page)).join(' | '), /^White: king e1, .+ Black: king e8, .+ Black to move\.$/);
    } else {   // a browser reports only a text that has changed
      const text = async () => { await answer(page, 'zz'); return page.locator('#pz-feedback').textContent(); }, first = await text(), second = await text();
      assert.notEqual(first, second);
      assert.equal(first.trim(), second.trim());
    }
  });
});

// ------------------------------------------------------------------------------ screen readers

// what the live regions say, in order, since the last look
const listen = page => page.addInitScript(() => {
  window.heard = [];
  addEventListener('DOMContentLoaded', () => new MutationObserver(list => {
    for (const m of list) {
      const e = (m.target.nodeType === 1 ? m.target : m.target.parentElement)?.closest('[aria-live]:not([aria-live=off]),[role=status],[role=alert]'), text = e?.textContent.trim().replace(/\s+/g, ' ');
      if (text && window.heard.at(-1) !== text) window.heard.push(text);
    }
  }).observe(document.body, { subtree: true, childList: true, characterData: true }));
});
const heard = page => page.evaluate(() => window.heard.splice(0));

test('a screen reader hears the next puzzle, and each answer once', { skip }, async () => {
  await each(['keyboard', 'touch', 'reply', 'levels'], job => (job === 'touch' ? phone : wide), async (page, job) => {
    await listen(page);
    await page.goto(url + (job === 'reply' ? 'puzzles/mate-in-two/' : 'puzzles/mate-in-one/')); await ready(page);
    if (job === 'levels') {
      await page.focus('#pz-levels [data-level="2"]'); await page.keyboard.press('Enter');
      assert.equal(await page.evaluate(() => document.activeElement?.dataset.level), '2', 'the button that was pressed keeps the focus');
      return;
    }
    await heard(page);
    const p = SETS[job === 'reply' ? 'mate2' : 'mate1'][0];
    await answer(page, p.line[0]);
    if (job === 'reply') {
      await page.waitForFunction(() => window.heard.length);
      await page.waitForTimeout(900);
      const said = await heard(page);
      assert.equal(said.length, 1, said.join(' | '));
      assert.match(said[0], /^Correct\. Black replies /);
      return;
    }
    await page.waitForSelector('#pz-done:not([hidden])');
    assert.deepEqual(await heard(page), ['Checkmate. Solved.']);
    await page.waitForTimeout(700);   // the button ignores the key press that solved the puzzle
    await page.locator('#pz-done-next').click();
    const [said, ...more] = await heard(page), [focus, title] = await page.evaluate(() => [document.activeElement.id, document.getElementById('pz-title').textContent]);
    assert.deepEqual(more, []);
    assert.match(said, /White to play and mate in 1\. White: .*White to move\.$/);
    assert.match(title, /^Puzzle 2 of \d+$/);
    // with a keyboard the move box has the focus; on touch screens it would open the keyboard, so the heading has it, and is read
    if (job === 'touch') { assert.equal(focus, 'pz-title'); assert.ok(!said.includes(title)); } else { assert.equal(focus, 'pz-input'); assert.ok(said.startsWith(`${title}. `)); }
  });
});

test('a screen reader hears a board check with the move it follows', { skip }, async () => {
  await each(['check'], phone, async page => {
    await listen(page);
    await page.goto(url + 'about/');
    await page.evaluate(g => localStorage.setItem('bct.prefs.v1', JSON.stringify({ 'play.current': g })), { ...unfinished('e4 e5 Nf3 Nc6 Bc4 Bc5 d3 Nf6 c3 d6 O-O O-O Re1 a6 a3 Ba7 Nbd2 h6'.split(' ')), quiz: true });
    await page.goto(url + 'play/'); await ready(page);
    await page.locator('#play-resume-go').click(); await page.waitForSelector('#play-input'); await heard(page);
    await page.fill('#play-input', 'h3'); await page.keyboard.press('Enter');
    await page.waitForSelector('#play-quiz:not([hidden])');
    const question = await page.locator('#play-quiz-text').textContent();
    // in one text each: lines that change together are read in any order
    const [mine, theirs, ...more] = await heard(page);
    assert.equal(mine, 'Computer is thinking. 10. h3.');
    assert.match(theirs, new RegExp(`^Computer played\\. 10… .+\\. Board check\\. ${question.replace(/\u2011/g, '-').replace(/\?/g, '\\?')}$`));
    assert.deepEqual(more, []);
    await page.fill('#play-input', 'skip'); await page.keyboard.press('Enter');
    assert.match((await heard(page)).join('|'), /^Not quite\. [^|]+$/);   // the move is not told again
  });
});

test('after Start the focus goes on from the button that is gone', { skip }, async () => {
  const drills = PAGES.filter(p => p.type === 'drill').map(p => p.path);
  await each([...drills, 'play/', 'play/rook-mate/', 'puzzles/opening-traps/'].flatMap(p => [[p, 'touch'], [p, 'keyboard']]), ([, by]) => (by === 'touch' ? phone : wide), async (page, [path, by]) => {
    await page.goto(url + path); await ready(page);
    const start = page.locator(path.startsWith('drills/') ? '.dr-go' : path.startsWith('play/') ? '#play-start' : '#pz-l-start').first();
    if (by === 'touch') await start.click(); else { await start.focus(); await page.keyboard.press('Enter'); }
    await page.waitForTimeout(150);
    const at = await page.evaluate(() => { const a = document.activeElement; return { tag: a.tagName, seen: a.getClientRects().length > 0, card: !!a.closest('#dr-card'), id: a.id }; });
    assert.ok(at.tag !== 'BODY' && at.seen, `the focus is on ${at.tag} ${at.id}`);
    if (path.startsWith('drills/')) assert.ok(at.card);
    if (path.startsWith('play/')) assert.equal(at.id, by === 'touch' ? 'play-title' : 'play-input');
    if (!path.startsWith('puzzles/')) return;
    await page.locator('#pz-l-all').click();   // the question: the box for the move, or on touch screens the heading
    assert.equal(await page.evaluate(() => document.activeElement.id), by === 'touch' ? 'pz-title' : 'pz-input');
  });
});

test('a screen reader hears how the last question of Follow the moves went, and the result', { skip }, async () => {
  await each(['follow'], phone, async page => {
    await listen(page);
    await page.goto(url + 'drills/follow-the-moves/'); await ready(page);
    await page.locator('button', { hasText: /^Manual$/ }).first().click();
    await page.locator('.dr-go').first().click();
    const press = sel => page.locator(sel).first().dispatchEvent('click');
    await page.waitForSelector('#dr-mm-next');
    for (let i = 0; i < 40 && !(await page.locator('.dr-mm-qtext').first().isVisible()); i++) { await press('#dr-mm-next'); await page.waitForTimeout(120); }
    for (let i = 0; i < 60 && !(await page.locator('#dr-mm-review').isVisible()); i++) {
      await page.evaluate(() => { if (/^Question 3/.test(document.getElementById('dr-mm-count').textContent)) window.heard.length = 0; });
      if (await page.locator('.dr-continue button').first().isVisible()) await press('.dr-continue button');
      else if (await page.locator('#dr-mm-w-piece').isVisible()) await press('.dr-mm-pbtn[data-piece=wK]');
      else if (await page.locator('#dr-mm-w-yn').isVisible()) await press('[data-yn=yes]');
      else if (await page.locator('.dr-mm-quiz .dr-key[data-k=h]').isVisible()) { await press('.dr-mm-quiz .dr-key[data-k=h]'); await press('.dr-mm-quiz .dr-key[data-k="8"]'); }
      await page.waitForTimeout(150);
    }
    await page.waitForSelector('#dr-mm-review:not([hidden])');
    const said = (await heard(page)).filter(x => /^(Correct|Wrong)\./.test(x)), last = page.locator('#dr-mm-answers li').last();
    assert.equal(said.length, 1, `once, with the result: ${said.join(' | ')}`);
    assert.match(said[0], /^(Correct|Wrong)\. .+ (\d of 3 right this time|Level 1 passed)\. .+\.$/);
    assert.equal(said[0].split('.')[0], await last.locator('.chip').innerText() === 'Right' ? 'Correct' : 'Wrong');
    assert.ok(said[0].includes((await last.locator('.dr-mm-aa').innerText()).replace(/ You answered \w+\.$/, '')), `not the explanation shown: ${said[0]}`);
  });
});

test('in a drill the focus goes on from every button that disappears', { skip }, async () => {
  // where it goes on touch screens and by keyboard: a box to type in takes it only by keyboard (on touch screens that would open the keys)
  const jobs = Object.entries({ 'knight-distance': 'dr-card', 'follow-the-moves': 'dr-card', 'position-recall': 'dr-rc-input', 'knight-route': 'dr-kr-input' }).flatMap(([drill, own]) => [[drill, 'touch', 'dr-card'], [drill, 'keyboard', own]]);
  await each(jobs, ([, by]) => (by === 'touch' ? phone : wide), async (page, [drill, by, to]) => {
    const press = async sel => { await page.waitForSelector(sel); await (by === 'touch' ? page.locator(sel).tap() : page.locator(sel).press('Enter')); };
    await page.addInitScript(() => localStorage.setItem('bct.prefs.v1', JSON.stringify({ 'drills.move-memory.pace': 'manual' })));
    await page.goto(url + `drills/${drill}/`); await ready(page);
    await press('#dr-go');
    if (drill === 'position-recall') await press('#dr-rc-ready');
    else if (drill === 'follow-the-moves') do await press('#dr-mm-next'); while (await page.locator('#dr-mm-next').isVisible());   // the last time it is “Go to the questions”
    else if (drill === 'knight-distance') {
      do await page.locator('.dr-ans').last().click(); while (await page.locator('#dr-continue').isHidden());   // a right answer goes on by itself
      await press('#dr-continue');
    } else {
      await page.fill('#dr-kr-input', knightPath(...(await page.locator('#dr-kr-prompt').innerText()).match(/[a-h][1-8]/g)).join(' '));
      await press('#dr-kr-check');
      await page.waitForSelector('#dr-kr-check:enabled');   // the next question
    }
    assert.equal(await page.evaluate(() => document.activeElement.id), to);
  });
});

test('after a right answer in Follow the moves the focus goes on to the next question', { skip }, async () => {
  await each(['touch', 'keyboard'], by => (by === 'touch' ? phone : wide), async (page, by) => {
    await page.addInitScript(() => localStorage.setItem('bct.prefs.v1', JSON.stringify({ 'drills.move-memory.pace': 'manual' })));
    await page.goto(url + 'drills/follow-the-moves/'); await ready(page);
    await page.locator('#dr-go').click(); await page.waitForSelector('#dr-mm-next');
    const game = new Chess(), next = page.locator('#dr-mm-next');
    for (let seen = ''; await next.isVisible(); await next.click()) {   // the moves, as they are shown
      const now = await page.locator('#dr-mm-san').innerText();
      if (/^\d/.test(now) && now !== seen) { game.move(now.replace(/^[\d.\s…]+/, '').trim()); seen = now; }
    }
    const [, sq] = /What stands on ([a-h][1-8])/.exec(await page.locator('.dr-mm-qtext').first().innerText()), at = game.get(sq);
    const right = page.locator(`.dr-mm-pbtn[data-piece="${at ? at.color + at.type.toUpperCase() : 'empty'}"]`);
    if (by === 'touch') await right.tap(); else await right.press('Enter');
    await page.waitForFunction(() => /^Question 2/.test(document.getElementById('dr-mm-count').textContent));
    assert.equal(await page.evaluate(() => document.activeElement.id), 'dr-card');
  });
});

test('a held answer key answers one question', { skip }, async () => {
  await each(['square-colour', 'find-the-square'], wide, async (page, drill) => {
    await listen(page);
    await page.goto(url + `drills/${drill}/`); await ready(page);
    await page.click('#dr-go');
    const sq = (await page.locator('.dr-prompt').first().innerText()).trim();
    let key = 'Enter';
    if (drill === 'square-colour') key = isLight(sq) ? 'l' : 'd';
    else {   // the cursor to the square that is asked for
      const way = () => page.evaluate(sq => {
        const [to, at] = [`[data-sq=${sq}]`, '.m-hint'].map(s => document.querySelector(`#dr-fs-board ${s}`)?.getBoundingClientRect());
        return !at ? 'ArrowUp' : to.left > at.left + 1 ? 'ArrowRight' : to.left < at.left - 1 ? 'ArrowLeft' : to.top < at.top - 1 ? 'ArrowUp' : to.top > at.top + 1 ? 'ArrowDown' : '';
      }, sq);
      for (let k; (k = await way());) await page.keyboard.press(k);
    }
    await heard(page);
    for (const end = Date.now() + 700; Date.now() < end;) { await page.keyboard.down(key); await page.waitForTimeout(30); }
    await page.keyboard.up(key);
    assert.deepEqual((await heard(page)).filter(x => /^(Correct|Wrong)/.test(x)), ['Correct.']);
  });
});

test('a phone turned in a drill shows the task again, and Stop shows Start', { skip }, async () => {
  await each(['name-the-square', 'square-colour', 'position-recall'], { ...phone, viewport: { width: 390, height: 664 }, reducedMotion: 'reduce' }, async (page, drill) => {
    await page.goto(url + `drills/${drill}/`); await ready(page);
    await page.tap('#dr-go');
    if (drill === 'position-recall') { await page.waitForSelector('[data-phase=study]'); await page.tap('#dr-rc-ready'); }
    await page.setViewportSize({ width: 844, height: 390 });
    const parts = { 'name-the-square': ['dr-ns-board', 'dr-ns-entry'], 'square-colour': ['dr-sc-prompt'], 'position-recall': ['dr-rc-board', 'dr-rc-pal'] }[drill];
    await page.waitForFunction(ids => {
      const bar = document.querySelector('.dr-runner .dr-top').getBoundingClientRect().bottom;
      return ids.every(id => { const r = document.getElementById(id).getBoundingClientRect(); return r.top >= bar - 1 && r.bottom <= innerHeight + 1; });
    }, parts);
    await page.setViewportSize({ width: 667, height: 375 });
    await page.tap('#dr-stop'); await whole(page, 'dr-go');
  });
});

test('a held Enter presses one button, not also the one that has the focus next; in a review it goes on through the moves', { skip }, async () => {
  const hold = async (page, sel) => { await page.focus(sel); for (let i = 0; i < 12; i++) await page.keyboard.down('Enter'); await page.keyboard.up('Enter'); };
  await each(['a drill', 'a dialog', 'a game'], wide, async (page, job) => {
    if (job === 'a drill') {
      await page.goto(url + 'drills/knight-distance/'); await ready(page);
      await page.click('#dr-go'); await hold(page, '#dr-stop');
      assert.deepEqual([await page.getAttribute('#dr-runner', 'data-state'), await page.evaluate(() => document.activeElement.id)], ['idle', 'dr-go']);
    } else if (job === 'a dialog') {
      await page.goto(url + 'progress/'); await ready(page);
      await page.click('#pg-reset'); await page.waitForTimeout(400);   // (a dialog takes no key at first)
      await hold(page, '.modal-actions button');
      assert.deepEqual([await page.locator('.modal').count(), await page.evaluate(() => document.activeElement.id)], [0, 'pg-reset']);
    } else {
      await begin(page, ['e4', 'e5', 'Nf3', 'Nc6']); await page.goto(url + 'play/'); await ready(page);
      await page.click('#play-resume-go'); await page.click('#play-resign'); await choose(page, 'Resign'); await page.waitForSelector('#play-result:not([hidden])');
      await hold(page, '#play-rv-back');
      assert.equal(await page.locator('#play-rv-pos').innerText(), 'Start position');
      await hold(page, '#play-settings');
      assert.deepEqual([await inGame(page), await page.evaluate(() => document.activeElement.id)], [false, 'play-start']);
    }
  });
});

test('an answer in a drill does not carry the page away from the question', { skip }, async () => {
  const sizes = [[1280, 720], [1366, 768], [1920, 950], [768, 1024]];
  const jobs = sizes.flatMap(s => ['square-colour', 'knight-distance'].map(d => [s, d])).concat([[[844, 390], 'position-recall'], [[998, 448], 'position-recall']]);
  await each(jobs, ([[width, height]]) => ({ viewport: { width, height } }), async (page, [, drill]) => {
    await page.goto(url + `drills/${drill}/`); await ready(page);
    await page.click('#dr-go');
    if (drill === 'position-recall') { await page.waitForSelector('[data-phase=study]'); await page.click('#dr-rc-ready'); }
    await page.waitForTimeout(400);
    // every place the page is at from here on, also for one frame
    await page.evaluate(() => { window.at = [scrollY]; const look = () => { if (scrollY !== window.at.at(-1)) window.at.push(scrollY); requestAnimationFrame(look); }; look(); });
    if (drill === 'position-recall') await page.click('#dr-rc-check');
    else {
      const sq = (await page.locator('.dr-prompt').first().innerText()).match(/[a-h][1-8]/g);
      const right = drill === 'square-colour' ? (isLight(sq[0]) ? 'light' : 'dark') : String(knightPath(...sq).length - 1);
      await page.locator(`.dr-ans:not([data-value="${right}"])`).first().click();
      await page.waitForFunction(() => /^Wrong\./.test(document.getElementById('dr-feedback').textContent));
    }
    await page.waitForTimeout(700);
    const at = await page.evaluate(() => window.at.map(Math.round));
    assert.ok(at.every(y => Math.abs(y - at[0]) <= 1), `the page went ${at.join(' → ')}`);
  });
});

test('beside a big board the clock, the pieces and the keys are on the screen', { skip }, async () => {
  const sizes = [[1024, 768], [1080, 706], [1151, 760], [962, 500], [998, 368], [667, 375], [568, 320], [600, 460]];
  await each([...sizes.flatMap(s => ['position-recall', 'name-the-square'].map(d => [s, d])), [[320, 568], 'name-the-square'], [[640, 500], 'name-the-square']], ([[width, height]]) => ({ viewport: { width, height }, hasTouch: true }), async (page, [[width], drill]) => {
    await page.goto(url + `drills/${drill}/`); await ready(page);
    await page.locator('#dr-go').dispatchEvent('click');
    if (drill === 'name-the-square') {
      await whole(page, 'dr-ns-board', 'dr-ns-entry', 'dr-feedback');
      if (width === 640) assert.ok(await page.locator('#dr-ns-board').evaluate(e => e.offsetWidth) > 300, 'a small board where there is room for a big one');
      return;
    }
    await page.waitForSelector('[data-phase=study]');
    await whole(page, 'dr-rc-board', 'dr-rc-clock', 'dr-rc-ready');
    await page.locator('#dr-rc-ready').dispatchEvent('click');
    await whole(page, 'dr-rc-pal', 'dr-rc-form', 'dr-rc-check');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth) <= width, 'wider than the screen');
  });
});

// ------------------------------------------------------------------------------ phones held sideways, large text

test('on a phone held sideways the task and its answers fit on the screen', { skip }, async () => {
  const drills = PAGES.filter(p => p.type === 'drill').map(p => p.path), sizes = [[844, 390], [844, 340], [667, 375], [915, 340], [640, 360], [568, 320]];
  await each(sizes.flatMap(s => drills.map(d => [s, d])), ([[width, height]]) => ({ viewport: { width, height }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 }), async (page, [, path]) => {
    await page.goto(url + path); await ready(page);
    await page.locator('.dr-go').first().dispatchEvent('click');
    if (path.includes('position-recall')) await page.waitForSelector('[data-phase=study]');
    if (path.includes('follow-the-moves')) await page.waitForFunction(() => document.getElementById('dr-mm-san').textContent);
    await page.waitForTimeout(400);
    const box = await page.evaluate(() => {
      const r = [...document.querySelectorAll('.dr-runner[data-state=running] :is(.dr-prompt,.dr-los-q,.dr-ans,.dr-key,.dr-num,.dr-kd-num,.dr-boardbox,.dr-rc-board,#dr-mm-san,.dr-mm-ctrl .btn)')].filter(e => e.getClientRects().length).map(e => e.getBoundingClientRect());
      return { n: r.length, top: Math.min(...r.map(x => x.top)), bottom: Math.max(...r.map(x => x.bottom)), h: innerHeight, bar: document.querySelector('.dr-runner .dr-top').getBoundingClientRect().bottom, wide: document.documentElement.scrollWidth - innerWidth };
    });
    assert.ok(box.n > 0, 'nothing to measure');
    assert.ok(box.top >= box.bar - 1 && box.bottom <= box.h + 1, `from ${box.top} to ${box.bottom} on a screen of ${box.h}, under a bar of ${box.bar}`);
    assert.ok(box.wide <= 0);
  });
});

// A phone has a voice, so the page shows what goes with it; this Chromium has none.
const voice = page => page.addInitScript(() => {
  const none = () => {}, said = u => { setTimeout(() => u.onstart?.(), 5); setTimeout(() => u.onend?.(), 40); };
  Object.defineProperty(window, 'speechSynthesis', { value: { speaking: false, pending: false, paused: false, speak: said, cancel: none, pause: none, resume: none, getVoices: () => [{ name: 'Test', lang: 'en-US', default: true, localService: true }], addEventListener: none, removeEventListener: none } });
  window.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
});

test('on a computer that can speak the question and the reply of a puzzle stay below the header', { skip }, async () => {
  await each([[1280, 720], [1366, 625]].flatMap(s => ['traps', 'games'].map(k => [s, k])), handheld, async (page, [, set]) => {
    const p = SETS[set].find(x => x.line.length > 1) || SETS[set][0];
    await voice(page);
    await page.goto(`${url}puzzles/${set === 'traps' ? 'opening-traps' : 'game-finishes'}/`); await ready(page);
    await page.locator(`#pz-grid [data-i="${SETS[set].indexOf(p)}"]`).dispatchEvent('click');
    for (const id of ['pz-l-start', 'pz-l-all']) await page.locator(`#${id}`).dispatchEvent('click');   // (a click of Playwright's scrolls the page itself)
    await page.waitForTimeout(700);   // the smooth way to the card has come to its end
    await whole(page, 'pz-card', 'pz-input');
    await answer(page, p.line[0]); if (p.line.length === 1) return;
    await replied(page); await page.waitForTimeout(300);
    await whole(page, 'pz-last', 'pz-input');
  });
});

test('on a phone held sideways the computer’s move and the move box are in view together', { skip }, async () => {
  const jobs = [[844, 390], [844, 340], [667, 331], [915, 340]].flatMap(s => ['Dots', 'Fully blind'].flatMap(v => ['play/', 'play/rook-mate/'].map(p => [s, v, p])));
  await each(jobs, ([[width, height]]) => ({ viewport: { width, height }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 }), async (page, [, view, path]) => {
    await voice(page);
    await page.goto(url + path); await ready(page);
    await page.locator('#play-blinds button', { hasText: view }).dispatchEvent('click');
    await page.locator('#play-start').dispatchEvent('click');
    await page.waitForSelector('#play-input');
    const look = async when => {
      for (const id of ['play-last-san', 'play-input']) {
        const seen = await page.evaluate(id => { const e = document.getElementById(id), r = e.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight + 1 && [r.top + 2, r.bottom - 2].every(y => { const t = document.elementFromPoint(r.left + 12, y); return t && (e.contains(t) || t.contains(e)); }); }, id);
        assert.ok(seen, `${when}, ${id} is cut off or covered`);
      }
    };
    await look('at the start');
    const fen = await page.evaluate(() => JSON.parse(localStorage.getItem('bct.prefs.v1'))['play.current'].startFen);
    const san = path === 'play/' ? 'e4' : safeMove(fen, 'k');
    await page.evaluate(san => { document.getElementById('play-input').value = san; document.getElementById('play-submit').click(); }, san);
    await page.waitForFunction(() => /…/.test(document.getElementById('play-last-san').textContent));
    await page.waitForTimeout(200);
    assert.ok(await page.locator('#play-repeat').isVisible(), 'the page can speak');
    await look('after the reply');
  });
});

test('in a puzzle of several moves the reply and the move box are in view together', { skip }, async () => {
  const jobs = [[390, 664], [360, 640], [844, 390], [667, 375], [1280, 720]].flatMap(s => ['words', 'empty'].map(v => [s, v]));
  await each(jobs, ([[width, height]]) => ({ viewport: { width, height }, isMobile: width < 900, hasTouch: width < 900, deviceScaleFactor: 1 }), async (page, [[width, height], view]) => {
    await page.addInitScript(v => localStorage.setItem('bct.prefs.v1', JSON.stringify({ 'puzzles.view': v })), view);
    await page.goto(url + 'puzzles/mate-in-two/'); await ready(page);
    await page.evaluate(san => { const i = document.getElementById('pz-input'); scrollBy(0, Math.max(0, i.getBoundingClientRect().bottom - innerHeight + 8)); i.focus({ preventScroll: true }); i.value = san; }, SETS.mate2[0].line[0]);
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => /replies/.test(document.getElementById('pz-last-label').textContent));
    const box = await page.evaluate(() => Object.fromEntries(['pz-card', 'pz-last', 'pz-input', 'pz-feedback'].map(id => { const r = document.getElementById(id).getBoundingClientRect(); return [id, [r.top, r.bottom]]; })));
    for (const id of ['pz-last', 'pz-input', 'pz-feedback']) assert.ok(box[id][0] >= 0 && box[id][1] <= height + 1, `${id} from ${box[id][0]} to ${box[id][1]}`);
    if (view === 'words' && width === 390) assert.ok(box['pz-card'][0] >= 0, 'the position too, where there is room');
  });
});

test('Position recall shows the whole board while it is studied', { skip }, async () => {
  await each([[1024, 600], [1000, 490], [1133, 670], [1600, 500], [768, 1024], [390, 664], [320, 568]], ([width, height]) => ({ viewport: { width, height } }), async (page, [, height]) => {
    await page.goto(url + 'drills/position-recall/'); await ready(page);
    await page.locator('.dr-go').first().click();
    await page.waitForSelector('[data-phase=study]'); await page.waitForTimeout(300);
    const [top, bottom] = await page.evaluate(() => { const r = document.getElementById('dr-rc-board').getBoundingClientRect(); return [r.top, r.bottom]; });
    assert.ok(top >= 0 && bottom <= height + 1, `from ${top} to ${bottom}`);
  });
});

test('a board check moves the page only while it is open', { skip }, async () => {
  const moves = 'e4 e5 Nf3 Nc6 Bc4 Bc5 d3 Nf6 c3 d6 O-O O-O Re1 a6 a3 Ba7 Nbd2 h6'.split(' ');
  await each([[844, 340], [667, 331], [1000, 560]], ([width, height]) => ({ viewport: { width, height } }), async (page, [, height]) => {
    await page.goto(url + 'about/');
    await page.evaluate(g => localStorage.setItem('bct.prefs.v1', JSON.stringify({ 'play.current': g })), { ...unfinished(moves), quiz: true });
    await page.goto(url + 'play/'); await ready(page);
    await page.click('#play-resume-go'); await page.waitForSelector('#play-input');
    const box = id => page.evaluate(id => { const r = document.getElementById(id).getBoundingClientRect(); return [r.top, r.bottom, scrollY]; }, id);
    const [, , before] = await box('play-input');
    await page.fill('#play-input', 'h3'); await page.keyboard.press('Enter');
    await page.waitForSelector('#play-quiz:not([hidden])');
    for (const id of ['play-quiz-text', 'play-input']) { const [top, bottom] = await box(id); assert.ok(top >= 0 && bottom <= height, `${id} from ${top} to ${bottom}`); }
    await page.fill('#play-input', 'skip'); await page.keyboard.press('Enter');
    await page.waitForSelector('#play-quiz', { state: 'hidden' });
    const [top, bottom, y] = await box('play-last-san'), [, answer] = await box('play-feedback');
    assert.ok(answer < height + 1, `the answer ends at ${answer}`);
    assert.ok(y === before || (y > before && answer > height - 2), `the page is at ${y}, it was at ${before}`);   // further down only for an answer of two lines
    assert.ok(top >= 0 && bottom <= height, `the last move from ${top} to ${bottom}`);
  });
});

test('very large text in the browser makes no page wider than the screen', { skip }, async () => {
  await each([390, 768, 1280].flatMap(w => PAGES.map(p => [w, p.path])), ([width]) => ({ viewport: { width, height: 900 } }), async (page, [, path]) => {
    await page.goto(url + path); await ready(page);
    await page.addStyleTag({ content: 'html{font-size:24px}th,td{overflow-wrap:anywhere;padding-inline:4px}' });   // as with a browser set to 24 px (the two rules for tables are media queries in em)
    const s = await page.evaluate(() => ({ body: getComputedStyle(document.body).fontSize, wide: document.documentElement.scrollWidth - innerWidth }));
    assert.equal(s.body, '24px');
    assert.ok(s.wide <= 0, `${s.wide} px too wide`);
  }, 5);
});

test('a label on a small board leaves the colour of its square in view', { skip }, async () => {
  await each([[390, 664, 24], [390, 664, 16], [667, 375, 16], [568, 320, 16], [320, 568, 16]], ([width, height]) => ({ viewport: { width, height } }), async (page, [, , size]) => {
    await page.goto(url + 'drills/name-the-square/'); await ready(page);
    await page.addStyleTag({ content: `html{font-size:${size}px}` });
    await page.locator('.dr-go').first().click();
    const lit = await page.locator('.dr-boardbox .sq.m-focus').getAttribute('data-sq');
    for (const k of lit === 'a1' ? 'h8' : 'a1') await page.locator(`.dr-key[data-k="${k}"]`).click();   // a wrong answer: both squares get their name
    await page.waitForFunction(() => document.querySelectorAll('.dr-boardbox .lbl').length === 2);
    const rims = await page.evaluate(() => [...document.querySelectorAll('.dr-boardbox .lbl')].map(l => { const a = l.getBoundingClientRect(), b = l.closest('.sq').getBoundingClientRect(); return Math.min(b.width - a.width, b.height - a.height) / 2; }));
    assert.ok(rims.every(x => x >= 2), `${rims.map(x => x.toFixed(1)).join(' and ')} px on each side of the label`);
  });
});

test('on a small board no coordinate covers a piece', { skip }, async () => {
  await each([[390, 664, 160], [390, 664, 320]], ([width, height]) => ({ viewport: { width, height } }), async (page, [, , size]) => {
    await page.goto(url + 'drills/line-of-sight/'); await ready(page);
    const shown = await page.evaluate(size => {
      document.querySelector('main').insertAdjacentHTML('beforeend', `<div id="try" style="width:${size}px"><div class="board"><div class="board-grid">${'<div class="sq l"><span class="pc"></span><span class="co rk">8</span></div><div class="sq d"><span class="co rk">7</span></div>'.repeat(32)}</div></div></div>`);
      return [...document.querySelectorAll('#try .co')].slice(0, 2).map(e => getComputedStyle(e).display !== 'none');
    }, size);
    assert.deepEqual(shown, [size > 240, true]);
  });
});

test('a backup that cannot be read is said once and stays under its field', { skip }, async () => {
  await each(['x', '{"v":2}'], wide, async (page, text) => {
    await page.goto(url + 'progress/'); await ready(page);
    await page.click('#pg-import-open'); await page.fill('#pg-import-text', text); await page.click('#pg-import-go');
    await page.waitForSelector('.toast.bad');
    const error = await page.locator('#pg-import-error').innerText();
    assert.match(error, /not a progress backup/);
    assert.equal(await page.evaluate(error => [...document.querySelectorAll('[role=alert],[role=status],[aria-live]')].filter(e => e.textContent.includes(error)).length, error), 1, 'live regions with the message');
  });
});
