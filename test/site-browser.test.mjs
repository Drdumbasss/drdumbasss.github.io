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
import { isLight } from '../src/lib/squares.js';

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
    // any legal queen move: the page lists none, so ask chess.js through the start position
    const line = await page.locator('#v-play').innerText();
    const q = line.match(/\bQ([a-h])([1-8])\b/);
    for (const to of ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].filter(f => f !== q[1])) {
      await page.fill('#play-input', `Q${to}${q[2]}`);
      await page.keyboard.press('Enter');
      await page.waitForTimeout(250);
      if (/1 of \d+ moves/.test(await page.locator('#v-play').innerText())) break;
    }
    assert.match(await page.locator('#v-play').innerText(), /1 of \d+ moves/);
    await page.waitForTimeout(900);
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

test('an unfinished game belongs to the tab that went on with it last', { skip }, async () => {
  const tab = async ctx => { const p = await ctx.newPage(); p.setDefaultTimeout(8000); await p.goto(url + 'play/'); await ready(p); return p; };
  const offer = p => p.locator('#play-resume-text').innerText();
  const inGame = p => p.locator('#play-input').isVisible();
  const move = async (p, san) => { const n = (await current(p)).length; await p.fill('#play-input', san); await p.keyboard.press('Enter'); await p.waitForFunction(k => { const g = JSON.parse(localStorage.getItem('bct.prefs.v1'))['play.current']; return !g || g.sans.length >= k + 2; }, n); };
  const begin = async (page, sans) => { await page.goto(url + 'about/'); await page.evaluate(g => localStorage.setItem('bct.prefs.v1', JSON.stringify({ 'play.current': g })), unfinished(sans)); };
  await each(['goes on in the other tab', 'won in the other tab', 'a new game in the other tab', 'nothing can be stored'], wide, async (page, job, ctx) => {
    if (job === 'nothing can be stored') {   // then no tab knows of another, and each keeps its game
      await page.addInitScript(() => Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('no', 'SecurityError'); } }));
      await page.goto(url + 'play/'); await ready(page);
      await page.click('#play-start'); await page.waitForSelector('#play-input');
      await page.evaluate(() => { document.dispatchEvent(new Event('visibilitychange')); window.dispatchEvent(new StorageEvent('storage')); });
      assert.ok(await inGame(page));
      return;
    }
    await begin(page, job === 'won in the other tab' ? ['e4', 'e5', 'Bc4', 'Nc6', 'Qh5', 'Nf6'] : ['e4', 'e5']);
    const A = await tab(ctx); await A.click('#play-resume-go'); await A.waitForSelector('#play-input');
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
    await page.goto(url + 'puzzles/mate-in-two/'); await ready(page);   // a new visit starts afresh
    assert.match(await page.locator('#pz-title').innerText(), /^Puzzle 1 /);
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
    assert.match(await result.innerText(), /First try\. No help used\./);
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
    assert.match((await heard(page)).at(-1), /^Computer played ?10… .+ Board check\. .+\?$/);
    assert.match(await page.locator('#play-last-check').textContent(), new RegExp(`^Board check\\. ${question.replace(/\u2011/g, '-').replace(/\?/g, '\\?')}$`));
    await page.fill('#play-input', 'skip'); await page.keyboard.press('Enter');
    assert.equal(await page.locator('#play-last-check').textContent(), '');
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
      await page.evaluate(() => { if (/Question 3|3 of 3/.test(document.getElementById('dr-mm-qnum')?.textContent)) window.heard.length = 0; });
      if (await page.locator('.dr-continue button').first().isVisible()) await press('.dr-continue button');
      else if (await page.locator('#dr-mm-w-piece').isVisible()) await press('.dr-mm-pbtn[data-piece=wK]');
      else if (await page.locator('#dr-mm-w-yn').isVisible()) await press('[data-yn=yes]');
      else if (await page.locator('.dr-mm-quiz .dr-key[data-k=h]').isVisible()) { await press('.dr-mm-quiz .dr-key[data-k=h]'); await press('.dr-mm-quiz .dr-key[data-k="8"]'); }
      await page.waitForTimeout(150);
    }
    await page.waitForSelector('#dr-mm-review:not([hidden])');
    assert.match((await heard(page)).at(-1), /^(Correct|Wrong)\. .+ (\d of 3 right this time|Level 1 passed|All three right)?.*\./);
  });
});

// ------------------------------------------------------------------------------ phones held sideways, large text

test('on a phone held sideways the task and its answers fit on the screen', { skip }, async () => {
  const drills = PAGES.filter(p => p.type === 'drill').map(p => p.path), sizes = [[844, 390], [844, 340], [667, 375], [915, 340]];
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
    const san = path === 'play/' ? 'e4' : new Chess(fen).moves().find(m => /^K/.test(m));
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
    const [top, bottom, y] = await box('play-last-san');
    assert.equal(y, before);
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
