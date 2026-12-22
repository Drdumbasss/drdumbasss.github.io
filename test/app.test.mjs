// Tests for the app shell and the Home and Progress views: the Progress sparkline and dates (src/views/progress.js),
// the text and colours of Home and Progress, and, in Chromium, routing, focus after navigation and the republish
// restore (src/main.js), the blind-game buttons (src/views/home.js, src/views/progress.js) and the Progress page.
//
// Run: node --test test/app.test.mjs
// The last test drives the built app in Chromium; it is opt-in:
//   node build.mjs --out /tmp/bct-app && APP_BROWSER=/tmp/bct-app node --test test/app.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spark, fmtDate } from '../src/views/progress.js';
import PUZZLES from '../src/data/puzzles.json' with { type: 'json' };

const src = f => readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8');

// ------------------------------------------------------------------------------ the Progress sparkline

// The numbers a spark draws with: every coordinate, from its attributes and its path.
function geometry(svg) {
  const attr = n => [...svg.matchAll(new RegExp(` ${n}="([^"]*)"`, 'g'))].map(m => m[1]);
  const path = (svg.match(/ d="([^"]*)"/) || [, ''])[1];
  const xy = [...path.matchAll(/[ML]([-\d.]+) ([-\d.]+)/g)].map(m => [Number(m[1]), Number(m[2])]);
  return {
    label: (svg.match(/aria-label="([^"]*)"/) || [])[1],
    value: (svg.match(/<text[^>]*class="spark-val"[^>]*>([^<]*)<\/text>/) || [])[1],
    textX: Number(attr('x')[0]),
    xs: [...attr('x1'), ...attr('x2'), ...attr('cx'), ...xy.map(p => p[0])].map(Number),
    ys: [...attr('y1'), ...attr('y2'), ...attr('cy'), ...xy.map(p => p[1])].map(Number),
    points: xy,
  };
}

test('spark: the target and every score are in its name, the last score is written at the line end', () => {
  const svg = spark([21, 27], 25, 30);
  const g = geometry(svg);
  assert.equal(g.label, 'Recent scores: 21, 27; target 25');
  assert.equal(g.value, '27');
  assert.doesNotMatch(svg, /<title/); // the name is the aria-label alone (a title would only repeat it)
  assert.match(svg, /role="img"/);
  assert.match(svg, /class="spark-target"/);
  assert.match(svg, /class="spark-dot"/);
  assert.equal(g.points.length, 2);
  // The dot is on the last point; the number starts after it.
  const [cx, cy] = [Number(svg.match(/ cx="([^"]*)"/)[1]), Number(svg.match(/ cy="([^"]*)"/)[1])];
  assert.deepEqual([cx, cy], g.points[1]);
  assert.ok(g.textX >= cx + 6, `number at ${g.textX}, dot at ${cx}`);
  // A higher score is drawn higher; the target line is at the target.
  assert.ok(g.points[1][1] < g.points[0][1]);
  const ty = Number(svg.match(/ y1="([^"]*)"/)[1]);
  assert.ok(ty < g.points[0][1] && ty > g.points[1][1], `target at ${ty}`);
});

test('spark: everything stays inside its 120 by 30 box, the number too', () => {
  const cases = [[[0, 0], 25, 0], [[3, 9, 1], 8, 9], [[30, 30, 30], 25, 30], [[100, 250], 30, 0], [[5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16], 20, 20],
    [[0, 1], 0, 0], [[-3, 4], 5, 5]];
  for (const [pts, target, max] of cases) {
    const svg = spark(pts, target, max), g = geometry(svg);
    for (const x of g.xs) assert.ok(Number.isFinite(x) && x >= 0 && x <= 120, `${pts}: x ${x}`);
    for (const y of g.ys) assert.ok(Number.isFinite(y) && y >= 0 && y <= 30, `${pts}: y ${y}`);
    const textEnd = g.textX + 7.5 * g.value.length; // 12px tabular figures are under 7.5px wide
    assert.ok(textEnd <= 120, `${pts}: the number ends at ${textEnd}`);
    assert.equal(g.value, String(pts.at(-1)));
  }
});

test('spark: points and the target go through Number(), so nothing else reaches the markup', () => {
  const svg = spark(['21', '"><script>alert(1)</script>', null, '27'], '25', 'x');
  const g = geometry(svg);
  assert.equal(g.label, 'Recent scores: 21, 0, 0, 27; target 25');
  assert.equal(g.value, '27');
  assert.doesNotMatch(svg, /script|NaN|undefined/);
  const odd = spark([NaN, Infinity, {}], undefined, undefined);
  assert.equal(geometry(odd).label, 'Recent scores: 0, 0, 0; target 0');
  assert.doesNotMatch(odd, /NaN|Infinity|object/);
});

test('spark: fewer than two runs is said in words', () => {
  assert.match(spark([], 25, 30), /No runs yet/);
  assert.match(spark([12], 25, 30), />1 run</);
  assert.doesNotMatch(spark([12], 25, 30), /<svg/);
});

test('dates in the games table show the year only when it is not this year', () => {
  const y = new Date().getFullYear();
  assert.doesNotMatch(fmtDate(Date.now()), /\d{4}/);
  assert.doesNotMatch(fmtDate(new Date(y, 0, 1, 12).getTime()), /\d{4}/);
  // the year as this computer's language and calendar write it
  const year = t => new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'short', day: 'numeric' }).formatToParts(t).find(p => /year/i.test(p.type)).value;
  for (const t of [new Date(y - 1, 11, 17, 12).getTime(), new Date(y + 1, 0, 2, 12).getTime()]) assert.ok(fmtDate(t).includes(year(t)), fmtDate(t));
});

// ------------------------------------------------------------------------------ text and colours

test('Home and Progress text uses curly apostrophes', () => {
  for (const f of ['content/home.html', 'content/progress.html']) {
    const text = src(f).replace(/<[^>]*>/g, ' '); // text, not tags or attributes
    const bad = text.split('\n').filter(l => /'/.test(l));
    assert.deepEqual(bad, [], f);
  }
  assert.match(src('content/home.html'), /Today’s 20 minutes/);
});

test('Home and Progress colours: red text uses --accent-text, and nothing fades text', () => {
  for (const f of ['css/home.css', 'css/progress.css']) {
    const css = src(f);
    // color: var(--accent) is for fills and borders; text on the page background needs the darker --accent-text.
    assert.doesNotMatch(css, /(^|[{;\s])color:\s*var\(--accent\)/m, f);
    assert.doesNotMatch(css, /opacity\s*:/, f);
  }
  assert.match(src('css/home.css'), /\.hero-labels span:nth-child\(3\)\{[^}]*color:var\(--accent-text\)/);
});

test('Progress names the games column for what it counts, and the dashed line', () => {
  const js = src('views/progress.js'), html = src('content/progress.html');
  assert.match(js, /<th>Board looks<\/th>/);
  assert.doesNotMatch(js, /<th>Peeks<\/th>/);
  assert.match(html, /the dashed line is the target/);
  // The import error is shown under the field as well as in a toast; only the toast is read out.
  assert.match(html, /<textarea[^>]*id="pg-import-text"[^>]*aria-describedby="pg-import-error"/);
  assert.match(html, /<p class="feedback bad" id="pg-import-error"><\/p>/);
});

// ------------------------------------------------------------------------------ in a real browser
// Opt-in: needs Playwright's Chromium and a build of the app.
//   node build.mjs --out /tmp/bct-app && APP_BROWSER=/tmp/bct-app node --test test/app.test.mjs
const BUILD = process.env.APP_BROWSER;

test('in Chromium: routing, focus after navigation, the republish restore, blind-game buttons, Progress and Home', {
  skip: !BUILD && 'set APP_BROWSER=<build dir> to run this in Chromium', timeout: 400000,
}, async () => {
  const { createRequire } = await import('node:module');
  const http = await import('node:http');
  const path = await import('node:path');
  const { chromium } = createRequire(import.meta.url)('playwright');
  const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml' };
  // As on claude.ai: the page can run in a sandboxed frame (host.html), under a CSP.
  const CSP = "default-src 'none'; script-src 'self' 'unsafe-inline' blob:; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src data: blob:; media-src data: blob:";
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    if (url.pathname === '/host.html') {
      res.writeHead(200, { 'content-type': TYPES['.html'] });
      res.end(`<!doctype html><style>html,body,iframe{margin:0;border:0;width:100%;height:100%;display:block}</style><iframe sandbox="allow-scripts allow-forms" src="index.html"></iframe>`);
      return;
    }
    const p = path.join(BUILD, decodeURIComponent(url.pathname).replace(/\/$/, '/index.html'));
    try {
      const buf = readFileSync(p);
      res.writeHead(200, { 'content-type': TYPES[path.extname(p)] || 'application/octet-stream', ...(p.endsWith('.html') ? { 'content-security-policy': CSP } : {}) });
      res.end(buf);
    } catch { res.writeHead(404); res.end(); }
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch();
  const fails = [];
  const check = (cond, msg) => { if (!cond) fails.push(msg); };
  const now = Date.now();

  // A page of the app. seed: saved progress; prefs: saved preferences; hot: what a republish hands back
  // (claude.hot.ready's data; with hot, window.__snap() returns the app's snapshot); sandbox: run it in host.html.
  async function open(hash, { seed = null, prefs = null, hot = undefined, sandbox = false } = {}) {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 });
    await context.addInitScript(({ seed, prefs, hot }) => {
      try {
        if (seed) localStorage.setItem('bct.progress.v1', JSON.stringify(seed));
        if (prefs) localStorage.setItem('bct.prefs.v1', JSON.stringify(prefs));
      } catch { /* a sandboxed frame has no storage */ }
      if (hot !== undefined) {
        let fn = null;
        window.__snap = () => (fn ? JSON.parse(JSON.stringify(fn())) : null);
        window.claude = Object.freeze({
          use: () => Promise.reject(new Error('not offered')),
          hot: Object.freeze({ snapshot(f) { fn = f; }, ready(cb) { setTimeout(() => cb(hot), 0); }, data: hot }),
        });
      }
    }, { seed, prefs, hot });
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(sandbox ? `${base}/host.html` : `${base}/index.html${hash ? '#' + hash : ''}`);
    let frame = page.mainFrame();
    if (sandbox) {
      for (let i = 0; i < 100 && frame === page.mainFrame(); i++) {
        frame = page.frames().find(f => f !== page.mainFrame()) || frame;
        if (frame === page.mainFrame()) await page.waitForTimeout(50);
      }
    }
    await frame.waitForFunction(() => document.querySelector('main > .view:not([hidden])'));
    await frame.waitForTimeout(300);
    return { page, frame, errors, close: () => context.close() };
  }
  const shown = f => f.evaluate(() => document.querySelector('main > .view:not([hidden])')?.dataset.view);
  const focus = f => f.evaluate(() => {
    const a = document.activeElement, cs = getComputedStyle(a);
    return { tag: a.tagName, id: a.id, view: a.closest('main > .view')?.dataset.view || null, ring: cs.outlineStyle, y: Math.round(scrollY), hash: location.hash };
  });
  // Each part reports its own failures, and the next part runs anyway.
  const section = async (name, fn) => {
    const apps = [];
    const openApp = async (...a) => { const app = await open(...a); apps.push(app); return app; };
    try { await fn(openApp); } catch (e) { fails.push(`${name}: ${e.message.split('\n')[0]}`); }
    for (const app of apps) { check(!app.errors.length, `${name}: page errors ${app.errors}`); await app.close().catch(() => {}); }
  };

  // All of the course done but the blind game; the last setup was an endgame.
  const { DRILLS, PUZZLE_SETS } = await import('../src/lib/curriculum.js');
  const stage6 = {
    v: 1, days: {}, resetAt: 0,
    drills: Object.fromEntries(Object.entries(DRILLS).map(([id, d]) => [id, { best: d.target, runs: 1, last: [{ s: d.target, t: now - 5e6 }], at: now - 5e6 }])),
    puzzles: Object.fromEntries(Object.entries(PUZZLE_SETS).map(([id, m]) => {
      const solved = Object.fromEntries(PUZZLES.sets[id].slice(0, m.target).map(p => [p.id, now - 4e6]));
      return [id, { solved, tried: { ...solved } }];
    })),
    games: ['kqk', 'krk', 'kpk'].map((id, i) => ({ t: now - 3e6 + i, kind: 'endgame', id, level: 3, blind: 2, result: 'win', peeks: 0, illegal: 0, plies: 30 })),
  };
  const endgamePrefs = { 'play.mode': 'endgame', 'play.ending': 'krk' };
  const playTab = f => f.evaluate(() => ({ view: document.querySelector('main > .view:not([hidden])')?.dataset.view, mode: document.querySelector('#play-mode [aria-pressed=true]')?.dataset.mode }));

  try {
    await section('unknown and prototype names', async openApp => {
      const { frame } = await openApp('constructor');
      check(await shown(frame) === 'home', `#constructor shows Home (${await shown(frame)})`);
      for (const name of ['toString', '__proto__', 'valueOf', 'hasOwnProperty', 'isPrototypeOf', 'no-such-view']) {
        await frame.evaluate(n => { location.hash = n; }, name);
        await frame.waitForTimeout(150);
        check(await shown(frame) === 'home', `#${name} shows Home (${await shown(frame)})`);
      }
      await frame.evaluate(() => { location.hash = 'progress'; });
      await frame.waitForTimeout(150);
      await frame.evaluate(() => { const b = document.createElement('button'); b.dataset.go = 'toString'; b.id = 'x-go'; document.querySelector('#v-progress').append(b); });
      await frame.click('#x-go');
      await frame.waitForTimeout(200);
      check(await shown(frame) === 'home', `a data-go="toString" button opens Home (${await shown(frame)})`);
    });

    await section('focus after navigation', async openApp => {
      const { page, frame } = await openApp('drills');
      let f = await focus(frame);
      check(f.tag === 'BODY', `the first load focuses nothing (${JSON.stringify(f)})`);
      for (const v of ['learn', 'drills', 'puzzles', 'play', 'progress', 'home']) {
        await frame.focus(`.nav a[data-nav="${v}"]`);
        await page.keyboard.press('Enter');
        await frame.waitForTimeout(300);
        f = await focus(frame);
        check(f.tag === 'H1' && f.view === v && f.ring === 'none' && f.y === 0, `the nav link to ${v} focuses its h1, with no ring (${JSON.stringify(f)})`);
      }
      await frame.click('.nav a[data-nav="progress"]');
      await frame.waitForTimeout(300);
      await frame.evaluate(() => history.back());
      await frame.waitForTimeout(300);
      f = await focus(frame);
      check(f.tag === 'H1' && f.view === 'home', `Back focuses the previous view's h1 (${JSON.stringify(f)})`);
      await frame.evaluate(() => { location.hash = 'knights'; });
      await frame.waitForTimeout(700);
      f = await focus(frame);
      check(f.tag === 'H2' && f.view === 'learn' && f.ring === 'none' && f.y > 500, `a guide section link focuses the section heading (${JSON.stringify(f)})`);
      // A view that puts focus inside itself keeps it (Home's step to a drill opens the drill).
      await frame.click('.nav a[data-nav="home"]');
      await frame.waitForTimeout(300);
      await frame.click('#home-today [data-go="drills"]');
      await frame.waitForTimeout(400);
      f = await focus(frame);
      check(f.view === 'drills' && f.y === 0, `a step to a drill keeps the focus the drill chose (${JSON.stringify(f)})`);
    });

    await section('a republish', async openApp => {
      const takes = {};
      let app = await openApp('drills', { hot: {} });
      await app.frame.click('#dr-item-knight-route');
      await app.frame.waitForTimeout(300);
      takes.drills = await app.frame.evaluate(() => window.__snap());
      app = await openApp('knights', { hot: {} });
      await app.frame.waitForTimeout(800);
      takes.learn = await app.frame.evaluate(() => window.__snap());
      app = await openApp('puzzles', { hot: {} });
      await app.frame.click('#pz-setlist [data-set="mate1"]');
      await app.frame.waitForTimeout(300);
      takes.puzzles = await app.frame.evaluate(() => window.__snap());
      app = await openApp('play', { hot: {} });
      await app.frame.click('#play-start');
      await app.frame.waitForFunction(() => !document.querySelector('#play-game')?.hidden);
      takes.play = await app.frame.evaluate(() => window.__snap());
      app = await openApp('progress', { hot: {} });
      takes.progress = await app.frame.evaluate(() => window.__snap());
      for (const [view, snap] of Object.entries(takes)) {
        check(snap?.view === view && snap.views && typeof snap.views === 'object', `the snapshot names the view: { view, views } (${JSON.stringify(snap).slice(0, 100)})`);
        for (const sandbox of [false, true]) {
          const where = sandbox ? 'sandboxed' : 'direct';
          const b = await openApp('', { hot: snap, sandbox });
          await b.frame.waitForTimeout(900);
          const st = await b.frame.evaluate(() => ({
            view: document.querySelector('main > .view:not([hidden])')?.dataset.view, hash: location.hash, y: Math.round(scrollY),
            focus: document.activeElement?.tagName, runner: !document.querySelector('#dr-runner')?.hidden,
            set: !document.querySelector('#pz-set')?.hidden, game: !document.querySelector('#play-game')?.hidden,
          }));
          check(st.view === view, `${view} comes back with no hash (${where}): ${JSON.stringify(st)}`);
          check(st.focus === 'BODY', `nothing takes focus on a restore of ${view} (${where}): ${st.focus}`);
          if (view === 'learn') check(st.hash === '#knights' && st.y > 500, `the guide comes back at its section (${where}): ${JSON.stringify(st)}`);
          else check(st.hash === '#' + view, `the hash names the view again (${where}): ${st.hash}`);
          if (view === 'drills') check(st.runner, `the drill comes back open (${where})`);
          if (view === 'puzzles') check(st.set, `the puzzle set comes back open (${where})`);
          if (view === 'play') check(st.game, `the game comes back (${where})`);
        }
      }
      // A hash that survived wins; a snapshot with junk does no harm.
      const c = await openApp('progress', { hot: takes.drills });
      check(await shown(c.frame) === 'progress', `a kept hash wins over the snapshot (${await shown(c.frame)})`);
      for (const junk of [{ view: 'constructor', views: { constructor: 1, toString: 2 } }, { view: 5, views: [1, 2] }, 'text', null]) {
        const j = await openApp('', { hot: junk });
        check(await shown(j.frame) === 'home', `a snapshot ${JSON.stringify(junk)} opens Home (${await shown(j.frame)})`);
      }
    });

    await section('static boards', async openApp => {
      const { frame } = await openApp('learn');
      const r = await frame.evaluate(() => [...document.querySelectorAll('.static-board')].map(w => ({
        wrapper: w.getAttribute('aria-label'), inner: w.querySelector('.board')?.getAttribute('aria-label'), role: w.querySelector('.board')?.getAttribute('role') })));
      const bad = r.filter(x => x.wrapper !== null || x.role !== 'img' || !x.inner || x.inner === 'Illustration board');
      check(r.length >= 10 && !bad.length, `the board image carries the name, the wrapper none (${r.length} boards; ${JSON.stringify(bad.slice(0, 2))})`);
    });

    await section('blind-game buttons', async openApp => {
      const { frame } = await openApp('home', { seed: stage6, prefs: endgamePrefs });
      const items = await frame.evaluate(() => [...document.querySelectorAll('#home-stages [data-go="play"]')].map(b => [b.dataset.id || '', b.dataset.mode || '']));
      check(items.some(([id, m]) => !id && m === 'game') && items.filter(([id]) => id).every(([, m]) => !m), `the roadmap's blind game has data-mode="game", the endgames do not (${JSON.stringify(items)})`);
      await frame.click('#home-stages [data-go="play"][data-mode="game"]');
      await frame.waitForTimeout(400);
      let p = await playTab(frame);
      check(p.view === 'play' && p.mode === 'game', `"Win a blind game" opens the Game tab (${JSON.stringify(p)})`);
      await frame.click('.nav a[data-nav="home"]');
      await frame.waitForTimeout(300);
      await frame.click('#home-stages [data-id="kqk"]');
      await frame.waitForTimeout(400);
      p = await playTab(frame);
      check(p.mode === 'endgame', `an endgame opens the Endgame tab (${JSON.stringify(p)})`);
      await frame.click('.nav a[data-nav="home"]');
      await frame.waitForTimeout(300);
      await frame.click('#home-continue');
      await frame.waitForTimeout(400);
      p = await playTab(frame);
      check(p.view === 'play' && p.mode === 'game', `Continue (the blind game) opens the Game tab after an endgame (${JSON.stringify(p)})`);
      // Today's finish once the endgames are next.
      const b = await openApp('home', { seed: { ...stage6, games: [] }, prefs: endgamePrefs });
      const fin = await b.frame.evaluate(() => [...document.querySelectorAll('#home-today [data-go]')].map(x => [x.textContent.trim(), x.dataset.mode || '']).find(([n]) => n === 'A blind game'));
      check(fin?.[1] === 'game', `Today's "A blind game" has data-mode="game" (${JSON.stringify(fin)})`);
      if (fin) {
        await b.frame.click('#home-today [data-mode="game"]');
        await b.frame.waitForTimeout(400);
        p = await playTab(b.frame);
        check(p.view === 'play' && p.mode === 'game', `Today's "A blind game" opens the Game tab (${JSON.stringify(p)})`);
      }
      const c = await openApp('progress', { prefs: endgamePrefs });
      await c.frame.click('#pg-games [data-go="play"]');
      await c.frame.waitForTimeout(400);
      p = await playTab(c.frame);
      check(p.view === 'play' && p.mode === 'game', `Progress "Play a blind game" opens the Game tab (${JSON.stringify(p)})`);
    });

    await section('Progress', async openApp => {
      const ids = PUZZLES.sets.mate1.slice(0, 3).map(p => p.id);
      const solved = Object.fromEntries([...ids, 'm1-gone-a', 'm1-gone-b'].map(id => [id, now - 9e5]));
      const ahead = now + 400 * 864e5;
      const lastYear = new Date(); lastYear.setFullYear(lastYear.getFullYear() - 1);
      const seed = {
        v: 1, days: {}, resetAt: 0,
        drills: { 'square-color': { best: 27, runs: 22, at: ahead, last: [...Array(20)].map((_, i) => ({ s: 10 + (i % 8), t: ahead + i })).concat([{ s: 21, t: now - 7200e3 }, { s: 27, t: now - 3600e3 }]) } },
        puzzles: { mate1: { solved, tried: { ...solved } } },
        games: [...Array(15)].map((_, i) => ({ t: ahead + i, kind: 'game', id: 'full', level: 3, blind: 2, result: 'loss', peeks: 0, illegal: 0, plies: 40 }))
          .concat([{ t: lastYear.getTime(), kind: 'endgame', id: 'kqk', level: 3, blind: 3, result: 'win', peeks: 2, illegal: 1, plies: 20 },
            { t: now - 1800e3, kind: 'game', id: 'full', level: 3, blind: 2, result: 'win', peeks: 1, illegal: 0, plies: 50 }]),
      };
      const { page, frame } = await openApp('progress', { seed });
      const r = await frame.evaluate(() => {
        const sc = document.querySelector('#pg-drills [data-id="square-color"]')?.closest('.mrow');
        return {
          kpis: document.querySelector('#pg-kpis').textContent.replace(/\s+/g, ' '),
          mate1: document.querySelector('#pg-puzzles [data-id="mate1"]')?.closest('.mrow')?.textContent.replace(/\s+/g, ' '),
          label: sc?.querySelector('svg.spark')?.getAttribute('aria-label'), value: sc?.querySelector('.spark-val')?.textContent,
          head: [...document.querySelectorAll('#pg-games th')].map(t => t.textContent),
          dates: [...document.querySelectorAll('#pg-games tbody tr')].map(tr => tr.cells[0].textContent),
        };
      });
      check(/Puzzles solved ?3(?!\d)/.test(r.kpis), `"Puzzles solved" counts only puzzles in the sets (${r.kpis})`);
      check(/3 \/ 25/.test(r.mate1) && /3 tried/.test(r.mate1), `the set's row counts only its puzzles (${r.mate1})`);
      check(r.label === 'Recent scores: 21, 27; target 25' && r.value === '27', `runs stamped far ahead are left out of the line (${r.label} | ${r.value})`);
      check(r.head.includes('Board looks') && !r.head.includes('Peeks'), `the games column is "Board looks" (${r.head})`);
      const y = new Date().getFullYear();
      check(r.dates.length === 2 && !/\d{4}/.test(r.dates[0]) && r.dates[1].includes(String(y - 1)), `games stamped far ahead are left out; last year's date has its year (${r.dates})`);
      // The reset dialog starts on the safe answer.
      await frame.focus('#pg-reset');
      await page.keyboard.press('Enter');
      await frame.waitForTimeout(300);
      const dlg = await frame.evaluate(() => ({ focus: document.activeElement?.textContent.trim(), reset: document.querySelector('.modal-actions .primary')?.textContent.trim() }));
      check(dlg.focus === 'Keep my progress' && dlg.reset === 'Reset everything', `the reset dialog opens on "Keep my progress" (${JSON.stringify(dlg)})`);
      await page.keyboard.press('Escape');
      await frame.waitForTimeout(200);
      // A backup that cannot be read: the error stays under the field (and is also a toast) until the text changes.
      await frame.click('#pg-import-open');
      await frame.fill('#pg-import-text', 'x');
      await frame.click('#pg-import-go');
      await frame.waitForTimeout(3200);
      let im = await frame.evaluate(() => ({ err: document.querySelector('#pg-import-error').textContent, role: document.querySelector('#pg-import-error').getAttribute('role'),
        invalid: document.querySelector('#pg-import-text').getAttribute('aria-invalid'), toast: [...document.querySelectorAll('.toast')].map(t => t.textContent).join() }));
      check(/not valid JSON/.test(im.err) && im.role === null && im.invalid === 'true' && /not valid JSON/.test(im.toast), `the import error is shown under the field (${JSON.stringify(im)})`);
      await frame.type('#pg-import-text', 'y');
      im = await frame.evaluate(() => ({ err: document.querySelector('#pg-import-error').textContent, invalid: document.querySelector('#pg-import-text').getAttribute('aria-invalid') }));
      check(im.err === '' && im.invalid === null, `typing clears it (${JSON.stringify(im)})`);
      await frame.fill('#pg-import-text', '{"v":2}');
      await frame.click('#pg-import-go');
      await frame.waitForTimeout(100);
      await frame.fill('#pg-import-text', JSON.stringify({ v: 1, drills: { recall: { best: 2, runs: 1, last: [{ s: 2, t: now - 5000 }], at: now - 5000 } } }));
      await frame.click('#pg-import-go');
      await frame.waitForTimeout(200);
      im = await frame.evaluate(() => ({ err: document.querySelector('#pg-import-error').textContent, open: !document.querySelector('#pg-import').hidden }));
      check(im.err === '' && !im.open, `a good backup merges and leaves no error (${JSON.stringify(im)})`);
    });

    await section('Home for a returning learner', async openApp => {
      const day = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      const yesterday = new Date(); yesterday.setDate(yesterday.getDate() - 1);
      const seed = { v: 1, drills: {}, puzzles: { mate1: { solved: {}, tried: Object.fromEntries(PUZZLES.sets.mate1.slice(0, 4).map(p => [p.id, now - 864e5])) } },
        games: [{ t: now - 1000, kind: 'game', id: 'full', level: 3, blind: 2, result: 'loss' }], days: { [day(new Date())]: 1, [day(yesterday)]: 1 } };
      let { frame } = await openApp('home', { seed });
      let h = await frame.evaluate(() => ({ meta: document.querySelector('#home-meta').textContent, button: document.querySelector('#home-continue').textContent }));
      check(!/New here/.test(h.meta) && /Practice streak: 2 days/.test(h.meta) && /^Continue: /.test(h.button), `a learner with games and puzzle attempts is not new (${JSON.stringify(h)})`);
      ({ frame } = await openApp('home'));
      h = await frame.evaluate(() => ({ meta: document.querySelector('#home-meta').textContent, button: document.querySelector('#home-continue').textContent }));
      check(/New here/.test(h.meta) && h.button === 'Start with the first drill', `with nothing saved, Home greets a new learner (${JSON.stringify(h)})`);
    });
  } finally {
    await browser.close();
    server.close();
  }
  assert.deepEqual(fails, []);
});
