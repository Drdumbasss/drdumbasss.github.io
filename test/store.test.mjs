// Tests for src/lib/store.js: merge() with malformed data and resets; load() and saving with
// localStorage working, missing, throwing or full; two tabs sharing one localStorage; and cloud sync
// through a fake window.claude whose db doc has get, set and onSnapshot with fromCache metadata,
// latency and failures, with two devices sharing one server doc.
import test from 'node:test';
import assert from 'node:assert/strict';

import { STAGES } from '../src/lib/curriculum.js';
import { itemStatus } from '../src/lib/progress-model.js';

const STORE = new URL('../src/lib/store.js', import.meta.url).href;
const { merge, emptyData } = await import(STORE);

// Store time runs SPEED times faster than real time, so the store's write delay (1.5 s), read limit
// (10 s) and retries (2 to 60 s) take milliseconds. Store timers do not keep Node running.
const SPEED = 50;
const realSetTimeout = globalThis.setTimeout;
globalThis.setTimeout = (fn, ms = 0, ...a) => { const h = realSetTimeout(fn, ms / SPEED, ...a); h.unref?.(); return h; };
const sleep = ms => new Promise(r => realSetTimeout(r, ms / SPEED));
async function until(cond, what, ms = 300000) {
  const end = Date.now() + ms / SPEED;
  while (!cond()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise(r => realSetTimeout(r, 2));
  }
}

const T0 = new Date(2026, 10, 2, 12).getTime(); // noon where the computer is: hand-made results are from this past time on
const drillOf = (...runs) => ({ best: Math.max(...runs.map(r => r.s)), runs: runs.length, last: runs, at: Math.max(...runs.map(r => r.t)) });
const ids = o => Object.keys(o || {}).sort().join(',');
const canon = v => JSON.stringify(v, (k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort()) : x));
const OLD = { v: 1, drills: { old: drillOf({ s: 5, t: T0 }) }, puzzles: { mate1: { solved: { 'm1-001': T0 }, tried: { 'm1-001': T0 } } },
  games: [{ t: T0 + 1, kind: 'endgame', id: 'kqk', result: 'win' }], days: { '2026-11-02': 1 } };

// ---------------------------------------------------------------- fakes

// One browser profile: a localStorage shared by its tabs. Each tab has its own view of it, and a save
// in one tab reaches the other tabs as a 'storage' event, as in a real browser.
function browser(kind = 'ok') {
  const map = new Map(), tabs = [];
  const tab = () => {
    const on = {};
    const win = { addEventListener: (type, fn) => (on[type] ||= []).push(fn), fire: (type, e) => (on[type] || []).forEach(fn => fn(e)) };
    const tell = (key, oldValue, newValue) => {
      for (const t of tabs) if (t.win !== win) realSetTimeout(() => t.win.fire('storage', { key, oldValue, newValue, storageArea: t.area }), 1);
    };
    const area = {
      getItem: k => (map.has(k) ? map.get(k) : null),
      setItem(k, v) {
        if (kind === 'full') throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
        const old = map.has(k) ? map.get(k) : null;
        map.set(k, String(v));
        tell(k, old, String(v));
      },
      removeItem(k) { const old = map.has(k) ? map.get(k) : null; map.delete(k); tell(k, old, null); },
    };
    const t = { win, area };
    tabs.push(t);
    return t;
  };
  return { map, tab, stored: () => JSON.parse(map.get('bct.progress.v1') || 'null') };
}

const freeze = o => { if (o && typeof o === 'object') { Object.freeze(o); Object.values(o).forEach(freeze); } return o; };
const snapshot = (raw, fromCache, hasPendingWrites = false, unreadable = false) => Object.freeze({
  exists: raw !== undefined,
  data: () => { if (unreadable) throw new Error('unreadable'); return raw === undefined ? undefined : freeze(JSON.parse(raw)); },
  metadata: Object.freeze({ fromCache, hasPendingWrites }),
});

// The cloud: one server doc shared by devices. Each device sees it through its own client with a cache,
// a network state and subscriptions, like the platform's db: get() answers from the server (fromCache
// false) or, offline, from the cache (fromCache true); onSnapshot gives the cached copy first, then the
// server's, then every change; set() replaces the whole doc.
function cloud({ uid = 'u1' } = {}) {
  const S = { raw: undefined, writes: 0, inflight: 0, maxInflight: 0, lat: { get: 300, set: 300, snap: 200, ack: 0 }, devices: [], transform: null, sets: [] };
  S.progress = () => (S.raw === undefined ? undefined : JSON.parse(S.raw).progress);
  S.put = progress => { S.raw = JSON.stringify({ progress }); };
  S.device = (opt = {}) => {
    const d = { online: true, cache: undefined, subs: new Set(), failGets: 0, failSets: 0, hangGets: false, subError: false,
      snapshots: true, echo: false, gets: 0, sets: 0, inflight: 0, maxInflight: 0, unreadable: 0, ...opt };
    const server = raw => snapshot(raw, false, false, d.unreadable > 0 && d.unreadable-- > 0); // the next `unreadable` ones cannot be read
    const deliver = raw => {
      for (const sub of d.subs) sleep(S.lat.snap).then(() => { if (d.subs.has(sub) && d.online) { d.cache = raw; sub.next(server(raw)); } });
    };
    d.changed = raw => { if (d.online) deliver(raw); };
    const doc = {
      async get() {
        d.gets++;
        if (d.hangGets) return new Promise(() => {});
        await sleep(S.lat.get);
        if (d.failGets > 0) { d.failGets--; throw new Error('unavailable'); }
        if (!d.online) { if (d.cache === undefined) throw new Error('offline'); return snapshot(d.cache, true); }
        d.cache = S.raw;
        return server(S.raw);
      },
      // set() takes lat.set (or this device's setLat(n) for its n-th call) to land, and its reply comes lat.ack later.
      async set(obj) {
        const n = ++d.sets;
        S.inflight++; d.inflight++;
        S.maxInflight = Math.max(S.maxInflight, d.inflight); // set() calls of one device in flight at once
        if (d.echo) for (const sub of d.subs) sub.next(snapshot(JSON.stringify(obj), false, true)); // our own write, not confirmed yet
        try {
          await sleep(d.setLat?.(n) ?? S.lat.set);
          if (!d.online || d.failSets > 0) { d.failSets = Math.max(0, d.failSets - 1); throw new Error('write failed'); }
          S.raw = JSON.stringify({ progress: S.transform ? S.transform(obj.progress) : obj.progress });
          S.writes++;
          S.sets.push(obj.progress);
          for (const x of S.devices) x.changed(S.raw);
          if (S.lat.ack) await sleep(S.lat.ack);
        } finally { S.inflight--; d.inflight--; }
      },
      onSnapshot(next, error) {
        const sub = { next };
        d.subs.add(sub);
        if (d.cache !== undefined) { const raw = d.cache; sleep(1).then(() => d.subs.has(sub) && next(snapshot(raw, true))); }
        if (d.subError) sleep(S.lat.snap).then(() => { d.subs.delete(sub); error(new Error('permission denied')); });
        else if (d.online) { const raw = S.raw; sleep(S.lat.snap).then(() => { if (d.subs.has(sub) && d.online) { d.cache = raw; next(server(raw)); } }); }
        return () => d.subs.delete(sub);
      },
    };
    if (!d.snapshots) delete doc.onSnapshot;
    const user = Object.freeze({ id: async () => uid });
    const db = Object.freeze({ doc: path => { assert.equal(path, `data/users/${uid}/progress`); return Object.freeze(doc); } });
    d.claude = { use: async name => { await sleep(20); return name === 'db' ? db : name === 'user' ? user : null; } };
    // Back online: subscriptions catch up with the server and the page hears 'online'.
    d.reconnect = (...wins) => { d.online = true; d.hangGets = false; deliver(S.raw); for (const w of wins) w.fire('online', {}); };
    S.devices.push(d);
    return d;
  };
  return S;
}

// A fresh copy of the store module, loaded the way the page loads it: localStorage is a tab's view, missing
// (undefined) or 'throws'; claude is a fake device's window.claude or none; win receives the store's listeners.
let copies = 0;
async function open({ storage, claude, win } = {}) {
  if (storage === 'throws') Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { throw new DOMException('The operation is insecure.', 'SecurityError'); } });
  else Object.defineProperty(globalThis, 'localStorage', { configurable: true, writable: true, value: storage });
  if (claude) globalThis.claude = claude; else delete globalThis.claude;
  globalThis.addEventListener = win?.addEventListener;
  const { store } = await import(`${STORE}?copy=${++copies}`);
  store.load();
  delete globalThis.claude;
  delete globalThis.addEventListener;
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, writable: true, value: undefined });
  return store;
}
const states = s => { const seen = [s.syncState]; s.onChange(() => { if (seen.at(-1) !== s.syncState) seen.push(s.syncState); }); return seen; };

// ---------------------------------------------------------------- merge

test('merge never throws on malformed data and keeps the well-formed parts', () => {
  const bad = [null, 'text', 5, [], true, { v: 1 }, { drills: null }, { drills: [] }, { drills: { x: null } }, { drills: { x: { best: 3, last: 5 } } },
    { drills: { x: { last: { s: 1, t: 1 } } } }, { drills: { x: { last: [null, 7, 'a', { s: 1 }] } } }, { drills: { x: { last: 'abc' } } },
    { drills: { x: { best: '7', runs: {}, at: [] } } }, { games: {} }, { games: [null] }, { games: 'abc' }, { games: [{ id: 'x' }, 3] },
    { puzzles: { m: null } }, { puzzles: { m: { solved: ['a'], tried: 5 } } }, { puzzles: { m: { solved: { a: 'x', b: null } } } },
    { days: ['2026-12-01'] }, { days: { junk: 1, '2026-12-01': 0 } }, { resetAt: 'x' }, JSON.parse('{"drills":{"__proto__":{"best":9}}}'),
    freeze({ v: 1, drills: { x: drillOf({ s: 2, t: T0 }) }, games: [{ t: T0, id: 'g' }] })];
  for (const b of bad) {
    for (const m of [merge(b, emptyData()), merge(emptyData(), b), merge(b, b)]) {
      assert.ok(m && typeof m.drills === 'object' && typeof m.puzzles === 'object' && Array.isArray(m.games) && typeof m.days === 'object', JSON.stringify(b));
      for (const d of Object.values(m.drills)) assert.ok(Array.isArray(d.last) && d.last.every(e => Number.isFinite(e.t) && Number.isFinite(e.s)) && Number.isFinite(d.best));
      assert.ok(m.games.every(g => g && Number.isFinite(g.t)));
      assert.ok(Object.values(m.puzzles).every(p => Object.values(p.solved).every(Number.isFinite) && Object.values(p.tried).every(Number.isFinite)));
      assert.equal(Object.getPrototypeOf(m.drills), Object.prototype);
    }
  }
  // The good parts of a partly malformed copy are kept.
  const m = merge({ drills: { good: drillOf({ s: 9, t: T0 }), bad: { last: 5 } }, games: [null, { t: T0, id: 'kqk' }], puzzles: { mate1: { solved: { a: T0, b: 'x' } } } }, null);
  assert.equal(m.drills.good.best, 9);
  assert.deepEqual(m.games, [{ t: T0, id: 'kqk' }]);
  assert.deepEqual(m.puzzles.mate1.solved, { a: T0 });
  // Random nested junk never throws either.
  let seed = 7;
  const rnd = n => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
  const junk = depth => {
    const k = rnd(depth > 3 ? 5 : 8);
    if (k === 0) return null; if (k === 1) return rnd(100) - 50; if (k === 2) return ['t', 's', 'last', 'x'][rnd(4)]; if (k === 3) return true;
    if (k === 4) return T0 + rnd(1000);
    if (k === 5) return Array.from({ length: rnd(4) }, () => junk(depth + 1));
    const o = {};
    for (let i = rnd(5); i > 0; i--) o[['v', 'drills', 'puzzles', 'games', 'days', 'last', 'solved', 'tried', 't', 's', 'best', 'resetAt', 'x'][rnd(13)]] = junk(depth + 1);
    return o;
  };
  for (let i = 0; i < 3000; i++) { const a = junk(0), b = junk(0); assert.doesNotThrow(() => merge(a, b)); }
});

test('merge does not depend on the order of its arguments, and merging again changes nothing', () => {
  const a = { v: 1, drills: { 'square-color': drillOf({ s: 20, t: T0 }, { s: 22, t: T0 + 5 }), 'find-square': drillOf({ s: 9, t: T0 + 2 }) },
    puzzles: { mate1: { solved: { p1: T0 + 3 }, tried: { p1: T0 + 3, p2: T0 + 4 } } }, games: [{ t: T0 + 6, kind: 'game', id: 'full', result: 'loss', aids: { peek: 1 } }], days: { '2026-11-02': 1 } };
  const b = { v: 1, drills: { 'square-color': drillOf({ s: 20, t: T0 }, { s: 25, t: T0 + 9 }) }, puzzles: { mate1: { solved: { p1: T0 + 1 }, tried: { p3: T0 + 8 } } },
    games: [{ id: 'full', kind: 'game', result: 'loss', aids: { peek: 1 }, t: T0 + 6 }, { t: T0 + 7, kind: 'endgame', id: 'kqk', result: 'win' }], days: { '2026-11-03': 1 } };
  const ab = merge(a, b), ba = merge(b, a);
  assert.equal(canon(ab), canon(ba));
  assert.equal(canon(merge(ab, ab)), canon(ab));
  assert.equal(canon(merge(ab, b)), canon(ab));
  assert.equal(ab.drills['square-color'].best, 25);
  assert.equal(ab.drills['square-color'].last.length, 3);
  assert.equal(ab.puzzles.mate1.solved.p1, T0 + 1);
  assert.deepEqual(Object.keys(ab.puzzles.mate1.tried).sort(), ['p1', 'p2', 'p3']);
  assert.equal(ab.games.length, 2); // the same game in both copies (keys in another order) is kept once
  assert.equal(ids(ab.days), '2026-11-02,2026-11-03');
});

test('after a reset, merge drops what a copy that has not seen it recorded before it', () => {
  const R = T0 + 1000;
  const cleared = { ...emptyData(), resetAt: R, drills: { 'knight-jump': drillOf({ s: 3, t: R + 50 }) } };
  const stale = { v: 1, resetAt: 0,
    drills: { 'square-color': drillOf({ s: 25, t: T0 }), 'find-square': drillOf({ s: 30, t: T0 }, { s: 12, t: R + 10 }) },
    puzzles: { mate1: { solved: { old: T0 }, tried: { old: T0, fresh: R + 20 } } },
    games: [{ t: T0, id: 'kqk', result: 'win' }, { t: R + 30, id: 'krk', result: 'loss' }],
    days: { '2026-11-01': 1, '2026-11-02': 1, '2026-11-05': 1 } };
  for (const m of [merge(cleared, stale), merge(stale, cleared)]) {
    assert.equal(m.resetAt, R);
    assert.equal(ids(m.drills), 'find-square,knight-jump');
    assert.deepEqual(m.drills['find-square'], { best: 12, runs: 1, last: [{ s: 12, t: R + 10 }], at: R + 10 }); // the best from before the reset is gone
    assert.deepEqual(m.puzzles, { mate1: { solved: {}, tried: { fresh: R + 20 } } });
    assert.deepEqual(m.games.map(g => g.id), ['krk']);
    assert.equal(ids(m.days), '2026-11-02,2026-11-05'); // later days, and the reset day only through a later result
  }
  // Two copies that have both seen the reset keep everything they have.
  const both = merge(cleared, { ...emptyData(), resetAt: R, drills: { recall: drillOf({ s: 2, t: T0 }) } });
  assert.equal(ids(both.drills), 'knight-jump,recall');
});

test('merge never throws on huge lists, deep values, odd ids or times a Date cannot hold', () => {
  const n = 150000; // about 4 MB of JSON, as much as localStorage holds
  const huge = { v: 1, drills: { x: { best: 3, runs: n, last: Array.from({ length: n }, (_, i) => ({ s: i % 30, t: T0 + i })), at: T0 } },
    puzzles: { m: { solved: Object.fromEntries(Array.from({ length: n }, (_, i) => ['p' + i, T0 + i])), tried: {} } },
    games: Array.from({ length: n }, (_, i) => ({ t: T0 + i, kind: 'game', id: 'full', result: 'win' })) };
  for (const m of [merge(huge, null), merge(null, huge), merge(huge, { resetAt: T0 + n / 2 })]) {
    assert.equal(m.drills.x.last.length, 20);
    assert.equal(m.drills.x.last.at(-1).t, T0 + n - 1); // the newest are the ones kept
    assert.equal(m.games.length, 60);
    assert.equal(m.games.at(-1).t, T0 + n - 1);
  }
  assert.equal(Object.keys(merge(huge, null).puzzles.m.solved).length, n);
  // Values nested deeper than JSON.stringify can go.
  const deep = JSON.parse('['.repeat(20000) + ']'.repeat(20000));
  const d = merge({ v: 1, drills: { x: { best: 1, runs: 1, at: T0, last: [{ s: 1, t: T0, x: deep }] } }, games: [{ t: T0, id: 'kqk', aids: deep }] },
    { v: 1, drills: { x: { best: 1, runs: 1, at: T0, last: [{ s: 1, t: T0, x: [deep] }] } }, games: [{ t: T0, id: 'kqk', aids: 1 }] });
  assert.doesNotThrow(() => JSON.stringify(d));
  assert.equal(d.games.length, 1);
  assert.equal(d.drills.x.last.length, 1);
  // Values that cannot be turned into text, and ids named like members of every object.
  const odd = merge({ v: 1, games: [{ t: T0, id: JSON.parse('{"toString":5}'), result: JSON.parse('{"valueOf":1,"toString":2}') }],
    puzzles: { m: { solved: { constructor: T0, toString: T0 + 1 } } }, drills: { constructor: drillOf({ s: 2, t: T0 }) } },
  { v: 1, puzzles: { m: { solved: { a: T0 } } } });
  assert.doesNotThrow(() => odd.games.map(g => Object.values(g).map(String)));
  assert.deepEqual(odd.puzzles.m.solved, { a: T0, constructor: T0, toString: T0 + 1 });
  assert.deepEqual(merge(odd, null).puzzles.m.solved, { a: T0, constructor: T0, toString: T0 + 1 });
  assert.equal(odd.drills.constructor.best, 2);
  // Times a Date cannot hold are left out, and never give a day 'NaN-NaN-NaN'.
  const far = merge({ v: 1, drills: { x: { last: [{ s: 1, t: 1e20 }, { s: 2, t: T0 + 5 }] } }, games: [{ t: -5, id: 'g' }, { t: 9e15, id: 'h' }] }, { resetAt: T0 });
  assert.deepEqual(far.drills.x.last, [{ s: 2, t: T0 + 5 }]);
  assert.equal(far.games.length, 0);
  assert.ok(Object.keys(far.days).length && Object.keys(far.days).every(k => /^\d{4}-\d{2}-\d{2}$/.test(k)), JSON.stringify(far.days));
});

// ---------------------------------------------------------------- load and localStorage

test('load never throws on malformed stored progress, and keeps an unreadable copy', async () => {
  for (const raw of ['{oops', '"text"', '[1,2]', '{"v":1,"games":{}}', '{"v":1,"drills":{"x":{"best":3,"last":5}}}', '{"v":1,"drills":{"x":{"last":[null]}},"games":[null]}']) {
    const b = browser(), t = b.tab();
    b.map.set('bct.progress.v1', raw);
    b.map.set('bct.prefs.v1', '"zzz"');
    const s = await open({ storage: t.area, win: t.win });
    assert.ok(Array.isArray(s.data.games) && typeof s.data.drills === 'object', raw);
    assert.equal(s.prefs.level, 3);
    let parsed = null;
    try { parsed = JSON.parse(raw); } catch { /* unreadable */ }
    assert.equal(b.map.get('bct.progress.v1.unreadable') === raw, !(parsed && typeof parsed === 'object' && !Array.isArray(parsed)), raw);
    s.recordDrill('square-color', 4); // and saving works after it
    assert.equal(b.stored().drills['square-color'].best, 4);
  }
});

test('localStorage working, missing, throwing or full: nothing throws, and localOk tells whether saves work', async () => {
  for (const [kind, ok] of [['ok', true], ['missing', false], ['throws', false], ['full', false]]) {
    const b = browser(kind === 'full' ? 'full' : 'ok'), t = b.tab();
    const s = await open({ storage: kind === 'missing' ? undefined : kind === 'throws' ? 'throws' : t.area, win: t.win });
    assert.equal(s.localOk, ok, kind);
    assert.deepEqual(s.recordDrill('square-color', 7), { best: 7, isBest: true });
    s.markPuzzle('mate1', 'm1-001', true);
    s.recordGame({ kind: 'endgame', id: 'kqk', result: 'win' });
    s.setPref('level', 5);
    assert.equal(s.drill('square-color').best, 7);
    assert.equal(s.games().length, 1);
    assert.equal(s.streak(), 1);
    assert.equal(s.localOk, ok, kind);
    assert.equal(s.syncState, 'off');
    if (ok) assert.equal(b.stored().drills['square-color'].best, 7);
  }
});

test('savedPref: what is stored now, by whichever tab; prefs keeps this page’s own', async () => {
  const b = browser(), one = b.tab(), two = b.tab();
  const s1 = await open({ storage: one.area, win: one.win }), s2 = await open({ storage: two.area, win: two.win });
  assert.equal(s1.savedPref('play.current'), undefined);
  s1.setPref('play.current', { sans: ['e4'] });
  assert.deepEqual(s2.savedPref('play.current'), { sans: ['e4'] });
  assert.equal(s2.prefs['play.current'], undefined);
  s2.setPref('play.level', 5);   // another setting does not put an old copy of the game back
  assert.deepEqual(s1.savedPref('play.current'), { sans: ['e4'] });
  s2.setPref('play.current', null);
  assert.equal(s1.savedPref('play.current'), null);
  // the site's data are cleared while two pages are open: what a page saves next brings its settings back, but not its
  // copy of the unfinished game, which another tab may have gone on with
  s2.setPref('play.current', { sans: ['e4'] });
  b.map.clear(); s2.setPref('play.level', 6);
  assert.deepEqual([s1.savedPref('play.level'), s1.savedPref('play.current')], [6, undefined]);
  s2.setPref('play.current', { sans: ['e4', 'e5'] });
  assert.deepEqual(s1.savedPref('play.current'), { sans: ['e4', 'e5'] });
  // where nothing can be stored it never changes, so a page can compare it with what it saw before
  for (const storage of ['throws', undefined]) {
    const s = await open({ storage, win: b.tab().win });
    s.setPref('play.current', { sans: ['e4'] });
    assert.equal(s.savedPref('play.current'), undefined);
    assert.deepEqual(s.prefs['play.current'], { sans: ['e4'] });
  }
});

test('every record gets its own time, so none is merged away', async () => {
  const b = browser(), t = b.tab();
  const s = await open({ storage: t.area, win: t.win });
  for (let i = 0; i < 75; i++) s.recordGame({ kind: 'game', id: 'full', level: 3, result: 'win' });
  for (let i = 0; i < 30; i++) s.recordDrill('square-color', i % 7);
  assert.equal(s.games().length, 60);
  assert.equal(b.stored().games.length, 60);
  assert.equal(s.drill('square-color').last.length, 20);
  assert.equal(s.drill('square-color').runs, 30);
});

test('a win that the course asks for stays, however many games follow it', async () => {
  const b = browser(), t = b.tab();
  const s = await open({ storage: t.area, win: t.win });
  const won = () => STAGES.flatMap(st => st.items).filter(([kind]) => kind === 'endgame' || kind === 'game').map(it => itemStatus(s, it)).filter(x => x.done).map(x => `${x.name}: ${x.label}`);
  for (const id of ['kqk', 'krk', 'kqk']) s.recordGame({ kind: 'endgame', id, result: 'win' });
  for (const blind of [3, 2]) s.recordGame({ kind: 'game', id: 'pawns', blind, result: 'win' });   // 2 is not blind enough
  const before = won();
  assert.deepEqual(before, ['Queen mate: Won', 'Rook mate: Won', 'Win a blind game: Won with no board']);
  for (let i = 0; i < 70; i++) s.recordGame({ kind: 'endgame', id: 'kpk', result: 'loss' });
  const older = d => d.games.slice(0, -60).map(g => [g.id, g.blind, g.result].join(' '));
  assert.deepEqual(older(b.stored()), ['krk  win', 'kqk  win', 'pawns 3 win'], 'the last win of each kind, in order');
  assert.deepEqual(won(), before);
  // another tab, and a backup merged into an empty browser
  const again = await open({ storage: t.area, win: b.tab().win });
  assert.deepEqual(older(again.data), older(b.stored()));
  assert.deepEqual(older(merge(emptyData(), b.stored())), older(b.stored()));
  assert.deepEqual(older(merge(b.stored(), { ...emptyData(), games: [{ t: T0, kind: 'endgame', id: 'constructor', result: 'win' }, { t: T0, kind: 'endgame', id: 'kpk', result: 'win' }] })),
    ['kpk  win', ...older(b.stored())], 'an unknown ending is not kept');
});

test('a huge stored copy loads, and the next save stores a small one', async () => {
  const b = browser(), t = b.tab();
  b.map.set('bct.progress.v1', JSON.stringify({ v: 1, drills: { x: { best: 3, runs: 1, last: Array.from({ length: 150000 }, (_, i) => ({ s: 1, t: T0 + i })), at: T0 } } }));
  const s = await open({ storage: t.area, win: t.win });
  assert.equal(s.data.drills.x.last.length, 20);
  s.recordDrill('square-color', 5);
  assert.equal(b.stored().drills['square-color'].best, 5);
  assert.equal(b.stored().drills.x.last.length, 20);
  assert.ok(b.map.get('bct.progress.v1').length < 5000);
});

test('what a view records is kept as plain JSON, with the store\'s own time', async () => {
  const s = await open({ storage: undefined });
  s.recordGame({ t: 5, kind: 'game', id: 'full', result: 'win', aids: { peek: 1, f: () => 1, n: NaN, toString: 3 } });
  const g = s.games()[0];
  assert.ok(g.t > T0);
  assert.deepEqual(g.aids, { peek: 1, n: null });
  assert.deepEqual(s.recordDrill('square-color', NaN), { best: 0, isBest: false });
  s.recordDrill('square-color', 4, { level: 2, deep: { a: { b: { c: { d: { e: { f: 1 } } } } } } });
  assert.deepEqual(s.drill('square-color').last.at(-1).x, { level: 2, deep: { a: { b: { c: {} } } } }); // 6 levels below the run, at most
  assert.equal(s.drill('constructor').best, 0); // never a member every object has
  assert.deepEqual(s.puzzleSet('toString'), { solved: {}, tried: {} });
  assert.equal(JSON.stringify(merge(s.data, null)), JSON.stringify(s.data));
});

// ---------------------------------------------------------------- two tabs

test('two tabs sharing localStorage keep both tabs\' results', async () => {
  const b = browser(), ta = b.tab(), tb = b.tab();
  b.map.set('bct.progress.v1', JSON.stringify(OLD));
  const A = await open({ storage: ta.area, win: ta.win }), B = await open({ storage: tb.area, win: tb.win });
  let heardA = 0;
  A.onChange(() => heardA++);
  B.recordDrill('square-color', 10);
  A.recordDrill('knight-jump', 5);       // A has not heard of B's save yet: it merges what is stored first
  B.markPuzzle('mate2', 'm2-001', true);
  A.recordGame({ kind: 'game', id: 'full', result: 'win', blind: 3 });
  assert.equal(ids(b.stored().drills), 'knight-jump,old,square-color');
  assert.equal(ids(b.stored().puzzles), 'mate1,mate2');
  assert.equal(b.stored().games.length, 2);
  await until(() => ids(A.data.puzzles) === 'mate1,mate2' && B.games().length === 2, 'each tab to hear the other');
  assert.ok(heardA >= 2);
  const tc = b.tab(), C = await open({ storage: tc.area, win: tc.win }); // a tab opened later
  assert.equal(ids(C.data.drills), 'knight-jump,old,square-color');
  // A best set in the other tab counts: 15 is not a new best after 20 there.
  B.recordDrill('find-square', 20);
  assert.deepEqual(A.recordDrill('find-square', 15), { best: 20, isBest: false });
  // Other keys and unreadable values are ignored.
  ta.win.fire('storage', { key: 'bct.prefs.v1', newValue: '{}' });
  ta.win.fire('storage', { key: 'bct.progress.v1', newValue: '{oops' });
  ta.win.fire('storage', { key: 'bct.progress.v1', newValue: null });
  assert.equal(ids(A.data.drills), 'find-square,knight-jump,old,square-color');
});

test('reset in one tab clears the other tab, and the cleared results do not come back', async () => {
  const b = browser(), ta = b.tab(), tb = b.tab();
  b.map.set('bct.progress.v1', JSON.stringify(OLD));
  const A = await open({ storage: ta.area, win: ta.win }), B = await open({ storage: tb.area, win: tb.win });
  A.recordDrill('square-color', 10);
  await until(() => B.data.drills['square-color'], 'B to hear A');
  const backup = JSON.parse(JSON.stringify(A.data));
  let heardB = 0;
  B.onChange(() => heardB++);
  A.reset();
  assert.deepEqual([ids(A.data.drills), ids(A.data.puzzles), A.games().length, ids(A.data.days), A.streak()], ['', '', 0, '', 0]);
  B.recordDrill('knight-jump', 4);       // before B hears of the reset: what is stored wins over B's old copy
  assert.equal(ids(B.data.drills), 'knight-jump');
  await until(() => heardB > 0 && ids(A.data.drills) === 'knight-jump', 'the tabs to hear each other');
  assert.equal(ids(B.data.puzzles), '');
  assert.equal(B.games().length, 0);
  const tc = b.tab(), C = await open({ storage: tc.area, win: tc.win });
  assert.equal(ids(C.data.drills), 'knight-jump');
  // A backup copied before the reset can still be pasted back, and it stays.
  assert.equal(A.importData(backup), true);
  assert.equal(ids(A.data.drills), 'knight-jump,old,square-color');
  await until(() => ids(B.data.drills) === 'knight-jump,old,square-color', 'B to get the pasted backup');
  B.recordDrill('recall', 2);
  assert.equal(ids(b.stored().drills), 'knight-jump,old,recall,square-color');
  await until(() => A.data.drills.recall, 'A to hear B');
  assert.equal(ids(merge(OLD, A.data).drills), 'knight-jump,old,recall,square-color');
});

test('importData merges a backup and refuses one that cannot be read, changing nothing', async () => {
  const b = browser(), t = b.tab();
  const s = await open({ storage: t.area, win: t.win });
  s.recordDrill('square-color', 12);
  const before = JSON.stringify(s.data);
  for (const bad of [null, 'x', [], { v: 2 }, { v: 1, drills: { x: { best: 3, last: 5 } } }, { v: 1, games: {} }, { v: 1, games: [null] },
    { v: 1, drills: { x: null } }, { v: 1, puzzles: { m: { solved: ['a'] } } }, { v: 1, days: [] }, { v: 1, drills: { x: { last: [{ s: 1 }] } } }]) {
    assert.equal(s.importData(bad), false, JSON.stringify(bad));
    assert.equal(JSON.stringify(s.data), before);
  }
  assert.equal(s.importData({ ...OLD, drills: { ...OLD.drills, 'square-color': drillOf({ s: 30, t: T0 }) } }), true);
  assert.equal(s.drill('square-color').best, 30);
  assert.equal(ids(b.stored().drills), 'old,square-color');
});

// ---------------------------------------------------------------- cloud

test('cloud: no starter data is written; this device\'s progress is pushed once the server has answered', async () => {
  { // empty here, no doc there: nothing is written until something is recorded
    const S = cloud(), dev = S.device();
    const s = await open({ storage: undefined, claude: dev.claude });
    await until(() => s.syncState === 'synced', 'synced');
    await sleep(5000);
    assert.equal(S.writes, 0);
    s.recordDrill('square-color', 3);
    await until(() => S.writes === 1, 'a write');
    assert.equal(S.progress().drills['square-color'].best, 3);
  }
  { // progress here and a doc there: the union is written once; an empty device with the same doc writes nothing
    const S = cloud(); S.put(OLD);
    const b = browser(), t = b.tab();
    b.map.set('bct.progress.v1', JSON.stringify({ v: 1, drills: { local: drillOf({ s: 4, t: T0 + 9 }) } }));
    const s = await open({ storage: t.area, win: t.win, claude: S.device().claude });
    await until(() => S.writes === 1, 'the union written');
    assert.equal(ids(S.progress().drills), 'local,old');
    assert.equal(ids(s.data.drills), 'local,old');
    assert.equal(ids(b.stored().drills), 'local,old');
    const e = await open({ claude: S.device().claude });
    await until(() => e.syncState === 'synced', 'synced');
    await sleep(5000);
    assert.equal(S.writes, 1);
    assert.equal(ids(e.data.drills), 'local,old');
  }
});

test('cloud: a cached, hung or failed first read does not switch sync off, and nothing is written before a server read', async () => {
  const cases = {
    'cached first read (offline, cache from an earlier visit)': S => S.device({ online: false, cache: JSON.stringify({ progress: { v: 1, drills: {} } }) }),
    'hung first read': S => S.device({ online: false, hangGets: true }),
    'failed reads and a failed subscription': S => S.device({ failGets: 3, subError: true }),
    'failed reads, no onSnapshot': S => S.device({ failGets: 4, snapshots: false }),
    'unreadable server snapshots': S => S.device({ unreadable: 3 }),
  };
  for (const [name, make] of Object.entries(cases)) {
    const S = cloud(); S.put(OLD);
    const dev = make(S), t = browser().tab();
    const s = await open({ storage: 'throws', claude: dev.claude, win: t.win });
    const seen = states(s);
    s.recordDrill('square-color', 9);
    s.markPuzzle('mate2', 'm2-001', true);
    await sleep(15000); // past the 10 s limit on the first read
    if (!dev.online) {
      assert.equal(s.syncState, 'syncing', name);
      assert.equal(S.writes, 0, name);
      assert.equal(ids(S.progress().drills), 'old', name);
      dev.reconnect(t.win);
    }
    await until(() => S.writes > 0 && ids(S.progress().drills) === 'old,square-color', `${name}: the session's results saved`);
    assert.equal(ids(S.progress().puzzles), 'mate1,mate2', name);
    assert.equal(ids(s.data.drills), 'old,square-color', name);
    assert.equal(s.syncState, 'synced', name);
    assert.ok(!seen.includes('off'), `${name}: ${seen}`);
    const r = await open({ claude: S.device().claude }); // reload, still no localStorage
    await until(() => r.syncState === 'synced', 'synced after reload');
    assert.equal(ids(r.data.drills), 'old,square-color', name);
  }
});

test('cloud: two devices sharing one doc keep both devices\' results', async () => {
  const S = cloud(); S.put(OLD);
  const P = await open({ storage: 'throws', claude: S.device().claude }), L = await open({ storage: 'throws', claude: S.device().claude });
  await until(() => P.syncState === 'synced' && L.syncState === 'synced', 'both synced');
  let heardL = 0;
  L.onChange(() => heardL++);
  P.recordDrill('phone', 20);
  await until(() => S.progress().drills.phone && L.data.drills.phone, 'the phone\'s result on the server and the laptop');
  assert.ok(heardL > 0);
  L.recordDrill('laptop', 7);
  await until(() => ids(S.progress().drills) === 'laptop,old,phone' && ids(P.data.drills) === 'laptop,old,phone', 'the laptop\'s result everywhere');
  // Both record at once, before either hears of the other's write.
  P.markPuzzle('mate2', 'p-phone', true);
  L.markPuzzle('mate2', 'p-laptop', true);
  await until(() => ids(S.progress().puzzles.mate2?.solved) === 'p-laptop,p-phone' && ids(P.data.puzzles.mate2.solved) === 'p-laptop,p-phone'
    && ids(L.data.puzzles.mate2.solved) === 'p-laptop,p-phone', 'both puzzles kept everywhere');
  const P2 = await open({ storage: 'throws', claude: S.device().claude }); // the phone reloads
  await until(() => P2.syncState === 'synced', 'synced');
  assert.equal(ids(P2.data.drills), 'laptop,old,phone');
  assert.equal(S.maxInflight, 1);
});

test('cloud: one set() at a time, and a failed set() is retried with backoff', async () => {
  { // slow writes and a change every second: never two set() calls at once, and the last one has everything
    const S = cloud(); S.lat.set = 4000;
    const s = await open({ claude: S.device().claude });
    await until(() => s.syncState === 'synced', 'synced');
    for (let i = 0; i < 8; i++) { s.recordDrill(`d${i}`, i + 1); await sleep(1000); }
    await until(() => ids(S.progress()?.drills) === 'd0,d1,d2,d3,d4,d5,d6,d7', 'every drill on the server');
    assert.equal(S.maxInflight, 1);
    assert.ok(S.writes < 8, `${S.writes} writes`);
  }
  { // two failures, then success; the sync state says so meanwhile
    const S = cloud(), dev = S.device({ failSets: 2 });
    const s = await open({ claude: dev.claude });
    await until(() => s.syncState === 'synced', 'synced');
    const seen = states(s);
    s.recordDrill('square-color', 5);
    await until(() => S.progress()?.drills['square-color'], 'the write to succeed');
    assert.deepEqual(seen, ['synced', 'syncing', 'synced']);
    assert.equal(dev.failSets, 0);
  }
  { // our own write shows in a snapshot before the server confirms it, and then fails: it is still retried
    const S = cloud(), dev = S.device({ echo: true, failSets: 1 });
    const s = await open({ claude: dev.claude });
    await until(() => s.syncState === 'synced', 'synced');
    s.recordDrill('square-color', 5);
    await until(() => S.progress()?.drills['square-color'], 'the retried write');
  }
});

test('cloud without onSnapshot: the doc is read right before each write', async () => {
  const S = cloud(); S.put(OLD);
  const A = await open({ claude: S.device({ snapshots: false }).claude }), B = await open({ claude: S.device({ snapshots: false }).claude });
  await until(() => A.syncState === 'synced' && B.syncState === 'synced', 'both synced');
  A.recordDrill('a', 1);
  await until(() => S.progress().drills.a, 'A\'s write');
  B.recordDrill('b', 2); // B never saw A's write before this
  await until(() => S.progress().drills.b, 'B\'s write');
  assert.equal(ids(S.progress().drills), 'a,b,old');
  assert.equal(ids(B.data.drills), 'a,b,old');
});

test('cloud: reset clears the doc and every device, and old results do not come back', async () => {
  const S = cloud(); S.put(OLD);
  const bl = browser(), tl = bl.tab(), bp = browser(), tp = bp.tab(), bo = browser(), to = bo.tab();
  const L = await open({ storage: tl.area, win: tl.win, claude: S.device().claude });
  const P = await open({ storage: tp.area, win: tp.win, claude: S.device().claude });
  const offDev = S.device(), O = await open({ storage: to.area, win: to.win, claude: offDev.claude }); // goes offline before the reset
  await until(() => [L, P, O].every(s => s.syncState === 'synced'), 'all synced');
  P.recordDrill('square-color', 20);
  await until(() => [L, O].every(s => s.data.drills['square-color']) && bo.stored()?.drills['square-color'], 'everyone has it');
  offDev.online = false;
  L.reset();
  await until(() => S.progress().resetAt === L.data.resetAt && ids(P.data.drills) === '', 'the reset on the server and the phone');
  assert.deepEqual([ids(S.progress().drills), ids(S.progress().puzzles), S.progress().games.length], ['', '', 0]);
  assert.equal(ids(bp.stored().drills), '');
  P.recordDrill('knight-jump', 3);
  O.recordDrill('recall', 2); // offline, after the reset: it keeps this but must lose the rest
  await until(() => ids(S.progress().drills) === 'knight-jump' && ids(L.data.drills) === 'knight-jump', 'the new result everywhere');
  offDev.reconnect(to.win);
  await until(() => ids(S.progress().drills) === 'knight-jump,recall' && ids(O.data.drills) === 'knight-jump,recall', 'the offline device catches up');
  assert.equal(ids(bo.stored().drills), 'knight-jump,recall');
  assert.equal(ids(S.progress().puzzles), '');
  const P2 = await open({ storage: bp.tab().area, claude: S.device().claude }); // the phone reloads
  await until(() => P2.syncState === 'synced', 'synced');
  await sleep(3000);
  assert.equal(ids(P2.data.drills), 'knight-jump,recall');
  assert.equal(ids(S.progress().drills), 'knight-jump,recall');
});

test('cloud: a server that changes what it stores gets the write again only now and then', async () => {
  const S = cloud(); S.transform = p => ({ ...p, days: {} }); // drops the practice days
  const s = await open({ claude: S.device().claude });
  await until(() => s.syncState === 'synced', 'synced');
  s.recordDrill('square-color', 3);
  await until(() => S.writes > 0, 'a write');
  await sleep(60000);
  assert.ok(S.writes >= 3 && S.writes <= 5, `${S.writes} writes in a minute`); // after 2, 5 and 15 s, then once a minute
  await sleep(120000);
  assert.ok(S.writes <= 7, `${S.writes} writes in three minutes`);
  assert.equal(S.progress().drills['square-color'].best, 3);
});

test('cloud: a doc overwritten with an older copy is repaired, every time', async () => {
  const S = cloud();
  const s = await open({ claude: S.device().claude });
  await until(() => s.syncState === 'synced', 'synced');
  s.recordDrill('square-color', 3);
  await until(() => S.progress()?.drills['square-color'], 'the write');
  for (let i = 0; i < 5; i++) {
    S.put({ v: 1, drills: {} }); // another copy (say an old page still open) writes what it had
    for (const d of S.devices) d.changed(S.raw);
    await until(() => S.progress().drills['square-color'], `repair ${i + 1}`);
  }
  assert.equal(S.maxInflight, 1);
});

test('cloud: a set() slower than the write limit is waited for, never overlapped', async () => {
  const S = cloud(), dev = S.device({ setLat: n => (n === 1 ? 45000 : 300) }); // the first set() takes 45 s
  const s = await open({ claude: dev.claude });
  await until(() => s.syncState === 'synced', 'synced');
  const seen = states(s);
  s.recordDrill('a', 1);
  await sleep(35000);
  assert.equal(s.syncState, 'syncing'); // past the 30 s limit the page no longer says 'synced'
  assert.equal(S.writes, 0);
  s.recordDrill('b', 2);
  await until(() => ids(S.progress()?.drills) === 'a,b', 'both drills in the doc');
  await sleep(5000);
  assert.deepEqual(S.sets.map(p => ids(p.drills)), ['a', 'a,b']); // in order: the older body never lands last
  assert.equal(S.maxInflight, 1);
  assert.equal(s.syncState, 'synced');
  assert.deepEqual(seen, ['synced', 'syncing', 'synced']);
});

test('cloud: when the doc changes while a write waits for its reply, the store goes by the doc', async () => {
  const S = cloud(); S.lat.ack = 4000; // a write lands at once, and its reply comes 4 s later
  const s = await open({ claude: S.device().claude });
  await until(() => s.syncState === 'synced', 'synced');
  s.recordDrill('mine', 5);
  await until(() => S.progress()?.drills.mine, 'the write landed');
  S.put({ v: 1, drills: {} }); // an old copy of the page saves what it had before the reply comes
  for (const d of S.devices) d.changed(S.raw);
  await until(() => S.writes >= 2 && S.progress().drills.mine, 'the doc repaired');
  await sleep(10000);
  assert.equal(ids(S.progress().drills), 'mine');
  assert.equal(S.maxInflight, 1);
});

test('hasAccount is true once the account\'s doc is known, and only then', async () => {
  const s = await open({ claude: cloud().device().claude });
  assert.equal(s.hasAccount, false); // the capabilities have not answered yet
  await until(() => s.hasAccount, 'the account');
  for (const claude of [undefined, { use: async () => null }, { use: async n => (n === 'user' ? { id: async () => null } : { doc() {} }) }]) {
    const o = await open({ claude });
    await sleep(1000);
    assert.equal(o.hasAccount, false);
    assert.equal(o.syncState, 'off');
  }
});

test('a reset made without the account clears this browser only, never the account\'s progress', async () => {
  const S = cloud(); S.put(OLD); // progress made on the phone, in the account
  const b = browser(), t1 = b.tab();
  const out = await open({ storage: t1.area, win: t1.win, claude: { use: async () => null } }); // signed out
  await until(() => out.syncState === 'off', 'off');
  out.recordDrill('find-square', 9);
  out.reset({ account: out.hasAccount }); // as the Progress page does: its dialog says 'in this browser'
  assert.equal(ids(b.stored().drills), '');
  // Later this browser is signed in: the account's progress comes back here, and the doc is left as it was.
  const t2 = b.tab(), s = await open({ storage: t2.area, win: t2.win, claude: S.device().claude });
  await until(() => s.syncState === 'synced' && ids(s.data.drills) === 'old', 'synced, with the account\'s progress');
  await sleep(5000);
  assert.equal(S.writes, 0);
  assert.deepEqual(S.progress(), OLD);
  assert.equal(ids(b.stored().drills), 'old');
  await until(() => ids(out.data.drills) === 'old', 'the signed-out tab to hear it');
  // What this browser records from now on reaches the account, next to what was there.
  s.recordDrill('knight-jump', 4);
  await until(() => ids(S.progress().drills) === 'knight-jump,old', 'the new result in the account');
  assert.equal(ids(S.progress().puzzles), 'mate1');
  assert.equal(S.progress().games.length, 1);
  const phone = await open({ storage: 'throws', claude: S.device().claude });
  await until(() => phone.syncState === 'synced', 'the phone synced');
  assert.equal(ids(phone.data.drills), 'knight-jump,old');
  assert.equal(phone.games().length, 1);
  // A reset confirmed in a dialog that opened before the account was known clears this browser only, too.
  const S2 = cloud(); S2.put(OLD);
  const s2 = await open({ storage: browser().tab().area, claude: S2.device().claude });
  await until(() => s2.syncState === 'synced', 'synced');
  s2.reset({ account: false });
  await sleep(5000);
  assert.deepEqual(S2.progress(), OLD);
});

test('a reset made for one account never clears another account\'s progress', async () => {
  const U1 = cloud({ uid: 'u1' }), U2 = cloud({ uid: 'u2' });
  U1.put(OLD);
  U2.put({ v: 1, drills: { theirs: drillOf({ s: 7, t: T0 + 3 }) }, games: [{ t: T0 + 4, kind: 'game', id: 'full', result: 'win' }] });
  const b = browser();
  const s1 = await open({ storage: b.tab().area, claude: U1.device().claude });
  await until(() => s1.syncState === 'synced', 'synced');
  s1.reset();
  await until(() => U1.progress().resetAt > 0 && ids(U1.progress().drills) === '', 'the reset in u1\'s doc');
  const s2 = await open({ storage: b.tab().area, claude: U2.device().claude }); // another account signs in, in this browser
  await until(() => s2.syncState === 'synced' && ids(s2.data.drills) === 'theirs', 'u2 synced');
  await sleep(5000);
  assert.equal(U2.writes, 0);
  assert.equal(ids(U2.progress().drills), 'theirs');
  assert.equal(s2.games().length, 1);
  assert.ok(!b.map.get('bct.resets.v1').includes('u1'), 'the account id itself is not kept');
});

test('an account reset that could not be saved reaches the doc on a later visit, even after a signed-out one', async () => {
  const S = cloud(); S.put(OLD);
  const b = browser(), dev = S.device();
  const s1 = await open({ storage: b.tab().area, claude: dev.claude });
  await until(() => s1.syncState === 'synced', 'synced');
  dev.online = false; // the connection drops, and the page is closed before it comes back
  s1.reset();
  await sleep(20000);
  assert.deepEqual(S.progress(), OLD);
  const off = await open({ storage: b.tab().area, claude: { use: async () => null } }); // a signed-out visit
  await until(() => off.syncState === 'off', 'off');
  off.recordDrill('recall', 2);
  const s2 = await open({ storage: b.tab().area, claude: S.device().claude }); // signed in again
  await until(() => S.progress().resetAt > 0 && ids(S.progress().drills) === 'recall', 'the reset and the new result in the doc');
  assert.equal(ids(S.progress().puzzles), '');
  assert.equal(S.progress().games.length, 0);
  assert.equal(ids(s2.data.drills), 'recall');
  assert.equal(ids(s2.data.puzzles), '');
});

test('cloud: a doc that loses its reset to an old copy of the page gets it back', async () => {
  const S = cloud(); S.put(OLD);
  const s = await open({ claude: S.device().claude });
  await until(() => s.syncState === 'synced', 'synced');
  s.reset();
  await until(() => S.progress().resetAt > 0 && ids(S.progress().drills) === '', 'the reset in the doc');
  S.put(OLD); // a copy of the page that never heard of the reset saves what it had
  for (const d of S.devices) d.changed(S.raw);
  await until(() => S.progress().resetAt > 0 && ids(S.progress().drills) === '', 'the reset back in the doc');
  assert.equal(ids(s.data.drills), '');
  assert.equal(S.maxInflight, 1);
});

test('cloud: signed out, missing capabilities or no user id switch sync off', async () => {
  for (const claude of [{ use: async () => null }, { use: async n => (n === 'db' ? {} : null) }, { use: async n => (n === 'user' ? { id: async () => null } : { doc() {} }) },
    { use: async () => { throw new Error('denied'); } }, { use: 'not a function' }]) {
    const s = await open({ claude });
    await until(() => s.syncState === 'off', 'off');
    s.recordDrill('square-color', 1);
    assert.equal(s.drill('square-color').best, 1);
  }
});

// ---------------------------------------------------------------- a device clock that was ahead

const DAY = 864e5;
// What a clock a month ahead recorded: 20 runs of one drill, a run of another, 60 games and a puzzle mark.
const AHEAD = (F, now) => ({ v: 1, resetAt: 0,
  drills: { x: { best: 27, runs: 22, at: F + 19, last: [...Array(20)].map((_, i) => ({ s: 10 + (i % 8), t: F + i })).concat([{ s: 26, t: now - 2000 }, { s: 27, t: now - 1000 }]) },
    y: { best: 9, runs: 1, at: F, last: [{ s: 9, t: F }] } },
  puzzles: { mate1: { solved: { a: F, b: now - 5 }, tried: { a: F, b: now - 5, c: now + DAY / 2 } } },
  games: [...Array(60)].map((_, i) => ({ t: F + i, kind: 'game', id: 'full', result: 'loss' })).concat([{ t: now - 500, kind: 'game', id: 'full', result: 'win' }]),
  days: { '2026-11-02': 1 } });

test('merge leaves out what was stamped more than a day ahead, and changes no time', () => {
  const now = Date.now(), F = now + 30 * DAY;
  const ahead = AHEAD(F, now);
  const near = { v: 1, drills: { x: { best: 25, runs: 1, at: now + DAY / 2, last: [{ s: 25, t: now + DAY / 2 }] } } }; // half a day ahead: kept
  const results = [merge(ahead, near), merge(near, ahead), merge(merge(ahead, null), near)];
  for (const m of results) {
    assert.deepEqual(m.drills.x.last, [{ s: 26, t: now - 2000 }, { s: 27, t: now - 1000 }, { s: 25, t: now + DAY / 2 }]); // the real runs, as they were
    assert.equal(m.drills.x.best, 27); // best and runs stay as recorded
    assert.equal(m.drills.x.runs, 22);
    assert.equal(m.drills.x.at, now + DAY / 2);
    assert.deepEqual(m.drills.y, { best: 9, runs: 1, last: [], at: 0 });
    assert.deepEqual(m.puzzles.mate1, { solved: { b: now - 5 }, tried: { b: now - 5, c: now + DAY / 2 } });
    assert.deepEqual(m.games.map(g => g.t), [now - 500]);
    assert.equal(canon(merge(m, m)), canon(m));
  }
  assert.equal(canon(results[0]), canon(results[1]));
  // After a reset stamped ahead (made by such a clock), what was recorded after it is kept, up to a day after it.
  const R = F + 100;
  const m = merge({ v: 1, resetAt: R, drills: { z: drillOf({ s: 3, t: R + 5 }) }, games: [{ t: R + 6, id: 'kqk' }, { t: R + 2 * DAY, id: 'krk' }] }, ahead);
  assert.equal(m.resetAt, R);
  assert.deepEqual(m.drills.z.last, [{ s: 3, t: R + 5 }]);
  assert.deepEqual(m.games.map(g => g.id), ['kqk']);
  assert.equal(ids(m.drills), 'z'); // the reset cleared the rest
});

test('a run or game recorded now is kept and shown, whatever a clock that was ahead recorded before', async () => {
  const now = Date.now(), F = now + 30 * DAY;
  const b = browser(), t = b.tab();
  b.map.set('bct.progress.v1', JSON.stringify({ ...AHEAD(F, now), puzzles: { mate1: { solved: { a: F }, tried: { a: F } } },
    drills: { 'square-color': { best: 17, runs: 20, at: F + 19, last: [...Array(20)].map((_, i) => ({ s: 10 + (i % 8), t: F + i })) } } }));
  const s = await open({ storage: t.area, win: t.win });
  s.recordDrill('square-color', 26);
  s.recordDrill('square-color', 27);
  s.recordGame({ kind: 'game', id: 'full', result: 'draw' });
  for (const d of [s.data, b.stored()]) {
    assert.deepEqual(d.drills['square-color'].last.map(e => e.s), [26, 27]);
    assert.equal(d.drills['square-color'].best, 27);
    assert.deepEqual(d.games.map(g => g.result), ['win', 'draw']);
  }
  // A reset afterwards is not pushed ahead either (it is stamped after the newest result kept): what is recorded after it is stamped now.
  s.reset();
  assert.ok(s.data.resetAt <= Date.now() + 5, `${s.data.resetAt - Date.now()} ms ahead`);
  s.recordDrill('recall', 2);
  assert.ok(s.drill('recall').at <= Date.now() + 5, 'stamped now');
});

test('cloud: what a clock that was ahead recorded leaves the doc when this device saves, with no write loop', async () => {
  const now = Date.now(), F = now + 30 * DAY;
  const S = cloud();
  S.put({ v: 1, drills: { 'square-color': { best: 17, runs: 20, at: F + 19, last: [...Array(20)].map((_, i) => ({ s: 10 + (i % 8), t: F + i })) } },
    games: [...Array(60)].map((_, i) => ({ t: F + i, kind: 'game', id: 'full', result: 'loss' })) });
  const s = await open({ claude: S.device().claude });
  await until(() => s.syncState === 'synced', 'synced');
  await sleep(5000);
  assert.equal(S.writes, 0); // nothing new here: the doc is left as it is
  assert.deepEqual([s.drill('square-color').last.length, s.games().length], [0, 0]);
  s.recordDrill('square-color', 26);
  s.recordGame({ kind: 'endgame', id: 'kqk', result: 'win' });
  await until(() => S.progress().drills['square-color'].last.length === 1 && S.progress().games.length === 1, 'the new results in the doc');
  assert.equal(S.progress().drills['square-color'].last[0].s, 26);
  assert.equal(S.progress().games[0].id, 'kqk');
  const writes = S.writes;
  await sleep(15000);
  assert.equal(S.writes, writes);
  const other = await open({ claude: S.device().claude }); // another device reads them
  await until(() => other.syncState === 'synced', 'synced');
  assert.deepEqual(other.drill('square-color').last.map(e => e.s), [26]);
});
