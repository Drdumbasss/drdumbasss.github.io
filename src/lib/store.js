// Progress storage. Keeps one progress object in memory, mirrors it to localStorage
// (when available) and, when the page runs on claude.ai with the `db` + `user`
// capabilities, to the viewer's private document data/users/<id>/progress so it
// follows them across devices. Every storage path is optional: the app works with none.
//
// Copies are merged, never replaced, so no recorded result is lost to another tab or device:
// every save first merges what localStorage holds, other tabs' saves arrive through the
// 'storage' event, and the cloud doc is followed with onSnapshot (or read with get(), retried
// with backoff) and merged. The doc is written only after a server read has answered, one
// set() at a time (a slow one is waited for, never overlapped), and never with empty data.
// Reset is the one deliberate loss: it stamps data.resetAt, and merge() drops what a copy that
// has not seen that reset recorded before it. merge() also leaves out records stamped more than a
// day ahead (of now, or of a later reset): a device clock that was ahead must not keep the newest
// places of the recent lists from every real result. A reset reaches the Claude account's doc only when
// it was made for that account (store.hasAccount); one made without it clears this browser only,
// and the account's progress is merged back in, untouched, when this browser next syncs with it.
//
// API (all sync unless noted):
//   store.data                         progress object (see emptyData)
//   store.prefs                        preferences object (local only)
//   store.setPref(key, value)
//   store.recordDrill(id, score, extra?) -> { best, isBest }
//   store.drill(id)                    -> { best, runs, last:[{s,t}], at }
//   store.markPuzzle(setId, pid, solved)  (solved=false records an attempt)
//   store.puzzleSet(setId)             -> { solved:{pid:t}, tried:{pid:t} }
//   store.recordGame(entry)            entry: { kind:'game'|'endgame', id, level, blind, color, result, peeks, illegal, plies }
//   store.games()                      -> array (newest last): the last MAX_GAMES, and older ones the course needs
//   store.touchDay(); store.streak()   practice-day streak
//   store.importData(backup)           merge a backup (parsed JSON); false, changing nothing, if it cannot be read
//   store.reset({ account }?)          clear all progress in this browser (and its other tabs), and in the Claude
//                                      account's doc when account is true (default: store.hasAccount)
//   store.onChange(fn)                 called after any change, including other tabs' and devices' saves
//                                      and changes of localOk or syncState
//   store.localOk                      true while saving to localStorage works
//   store.syncState                    'off' (no cloud) | 'syncing' (waiting for the server, or retrying) | 'synced'
//   store.hasAccount                   true once the viewer's account doc is known (signed in, with db and user)
import { todayKey } from './ui.js';
import { ENDGAMES } from './curriculum.js';

const LS_DATA = 'bct.progress.v1';
const LS_PREFS = 'bct.prefs.v1';
const LS_RESETS = 'bct.resets.v1'; // the newest reset of each Claude account made or seen here: { <account key>: resetAt }
const MAX_LAST = 20;
export const MAX_GAMES = 60;
const MAX_T = 8.64e15; // the latest time a Date can hold
const AHEAD = 864e5;   // a record stamped more than a day after now (or after the newest reset) came from a clock that was ahead
// Cloud timing (ms): writes wait for a quiet moment, reads are time-limited, a write slower than WRITE_LIMIT stops
// the page saying 'synced' (it is still waited for), failures retry with backoff.
const WRITE_DELAY = 1500, READ_LIMIT = 10000, WRITE_LIMIT = 30000, RETRY = [2000, 5000, 15000, 60000];

export const emptyData = () => ({ v: 1, drills: {}, puzzles: {}, games: [], days: {}, resetAt: 0 });
const defaultPrefs = () => ({ voice: true, voiceRate: 1, orientation: 'white', level: 3, color: 'white' });   // Play has its own for the rest (loadForm)

let LS = null; // the page's localStorage, captured by load(); null when it is missing or blocked
const ls = {
  raw(k) { try { return LS ? LS.getItem(k) : null; } catch { return null; } },
  get(k) { try { return JSON.parse(ls.raw(k) || 'null'); } catch { return null; } },
  set(k, v) { try { LS.setItem(k, typeof v === 'string' ? v : JSON.stringify(v)); return true; } catch { return false; } },
  remove(k) { try { LS?.removeItem(k); } catch { /* ignore */ } },
};

const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const own = (o, k) => (isObj(o) && Object.hasOwn(o, k) ? o[k] : undefined); // never an inherited member such as 'constructor'
const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const isTime = t => typeof t === 'number' && t >= 0 && t <= MAX_T; // NaN fails both tests
const keys = o => (isObj(o) ? Object.keys(o).filter(k => k !== '__proto__') : []);
const union = (p, q) => [...new Set([...p, ...q])].sort();
const resetOf = d => (isObj(d) && isTime(d.resetAt) ? d.resetAt : 0);
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const dayOf = t => { const k = todayKey(new Date(t)); return DAY.test(k) ? k : ''; };

// JSON with sorted keys: two copies compare equal whatever order they keep their keys in.
function stable(v) {
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
  if (isObj(v)) return `{${Object.keys(v).sort().filter(k => v[k] !== undefined).map(k => `${JSON.stringify(k)}:${stable(v[k])}`).join(',')}}`;
  return JSON.stringify(v) ?? 'null';
}
const same = (a, b) => stable(a) === stable(b);

// A value as plain JSON that is safe to compare, save and show: finite numbers, strings, booleans and null, in arrays
// and objects at most 6 deep. Deeper parts, and keys that would stop a value being turned into text, are left out.
function plain(v, depth = 0) {
  if (v === null || typeof v === 'string' || typeof v === 'boolean') return v;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v !== 'object' || depth >= 6) return undefined;
  if (Array.isArray(v)) return v.map(e => plain(e, depth + 1) ?? null);
  const o = {};
  for (const k of keys(v)) {
    if (k === 'toString' || k === 'valueOf') continue;
    const x = plain(v[k], depth + 1);
    if (x !== undefined) o[k] = x;
  }
  return o;
}

// Entries of a list once each; of two with the same key, the same one whichever copy it came from.
function once(list, key) {
  const m = new Map();
  for (const e of list) { const k = key(e), o = m.get(k); if (!o || stable(e) < stable(o)) m.set(k, e); }
  return [...m.values()];
}
// The n last of a list in order.
const newest = (list, order, n) => { list.sort(order); return list.length > n ? list.slice(-n) : list; };
const runKey = e => e.t + ':' + e.s;
const runOrder = (e, f) => e.t - f.t || e.s - f.s;
const gameKey = g => g.t + ':' + (typeof g.id === 'string' ? g.id : stable(g.id ?? null));
const gameOrder = (g, h) => { const a = gameKey(g), b = gameKey(h); return g.t - h.t || (a < b ? -1 : a > b ? 1 : 0); };
// What the course asks to win once (progress-model.js), if this game did it.
const goalOf = g => (g.result !== 'win' ? '' : g.kind === 'game' ? (g.blind >= 3 ? 'blind' : '')
  : g.kind === 'endgame' && typeof g.id === 'string' && Object.hasOwn(ENDGAMES, g.id) ? g.id : '');
// The last MAX_GAMES games, and of the older ones the last win for each of those goals: what is done stays done.
function lastGames(list) {
  list.sort(gameOrder);
  const from = list.length - MAX_GAMES, last = {};
  if (from <= 0) return list;
  list.forEach((g, i) => { last[goalOf(g)] = i; });
  return list.filter((g, i) => i >= from || (goalOf(g) && last[goalOf(g)] === i));
}

// One copy made well formed (malformed parts are left out), its lists cut to what a merge can keep. R is the newest
// reset of the copies being merged: a copy that has not seen it (older resetAt) keeps only what it recorded after it.
// Records stamped more than a day after now are left out too (a device clock that was ahead): kept, they would hold
// the newest places of the lists for good and push every real result out. Records after a reset are stamped after it,
// so the day counts from the reset when that is later. Times are never rewritten: they are part of the merge keys.
// Lists are walked with loops, never spread into a call, so no length of list can overflow the stack.
function clean(d, R) {
  if (!isObj(d)) d = {};
  const late = Math.max(Date.now(), R) + AHEAD;
  const stale = resetOf(d) < R, keep = t => isTime(t) && t <= late && (!stale || t > R);
  const out = { drills: {}, puzzles: {}, games: [], days: {} }, times = [];
  for (const id of keys(d.drills)) {
    const x = isObj(d.drills[id]) ? d.drills[id] : {};
    let last = [];
    for (const e of Array.isArray(x.last) ? x.last : []) {
      if (!isObj(e) || !keep(e.t)) continue;
      const extra = plain(e.x, 1);
      last.push(extra === undefined ? { s: num(e.s), t: e.t } : { s: num(e.s), t: e.t, x: extra });
      if (stale) times.push(e.t);
    }
    last = newest(once(last, runKey), runOrder, MAX_LAST);
    let r;
    if (stale) {
      let best = 0, at = 0;
      for (const e of last) { best = Math.max(best, e.s); at = Math.max(at, e.t); }
      r = { best, runs: last.length, last, at };
    } else r = { best: num(x.best), runs: num(x.runs), last, at: isTime(x.at) && x.at <= late ? x.at : 0 };
    if (r.best || r.runs || r.at || last.length) out.drills[id] = r;
  }
  for (const id of keys(d.puzzles)) {
    const p = isObj(d.puzzles[id]) ? d.puzzles[id] : {};
    const pick = m => {
      const o = {};
      for (const k of keys(m)) if (keep(m[k])) { o[k] = m[k]; if (stale) times.push(m[k]); }
      return o;
    };
    const solved = pick(p.solved), tried = pick(p.tried);
    if (keys(solved).length || keys(tried).length) out.puzzles[id] = { solved, tried };
  }
  const games = [];
  for (const g of Array.isArray(d.games) ? d.games : []) {
    if (!isObj(g) || !keep(g.t)) continue;
    games.push(plain(g));
    if (stale) times.push(g.t);
  }
  out.games = lastGames(once(games, gameKey));
  const resetDay = stale ? dayOf(R) : '';
  for (const k of keys(d.days)) if (DAY.test(k) && d.days[k] && k > resetDay) out.days[k] = 1;
  for (const t of times) { const k = dayOf(t); if (k) out.days[k] = 1; }
  return out;
}

// Merge two progress objects without losing anything either side has, except what a reset cleared.
// Never throws (malformed parts are left out), and the result does not depend on the argument order.
export function merge(a, b) {
  const R = Math.max(resetOf(a), resetOf(b));
  const x = clean(a, R), y = clean(b, R), out = emptyData();
  out.resetAt = R;
  for (const id of union(keys(x.drills), keys(y.drills))) {
    const p = own(x.drills, id) || {}, q = own(y.drills, id) || {};
    const last = newest(once([...(p.last || []), ...(q.last || [])], runKey), runOrder, Infinity);
    out.drills[id] = { best: Math.max(p.best ?? 0, q.best ?? 0), runs: Math.max(p.runs ?? 0, q.runs ?? 0, last.length),
      last: last.slice(-MAX_LAST), at: Math.max(p.at ?? 0, q.at ?? 0) };
  }
  for (const id of union(keys(x.puzzles), keys(y.puzzles))) {
    const p = own(x.puzzles, id) || {}, q = own(y.puzzles, id) || {};
    const m = (u, v) => Object.fromEntries(union(keys(u), keys(v)).map(k => [k, Math.min(own(u, k) ?? Infinity, own(v, k) ?? Infinity)]));
    out.puzzles[id] = { solved: m(p.solved, q.solved), tried: m(p.tried, q.tried) };
  }
  out.games = lastGames(once([...x.games, ...y.games], gameKey));
  out.days = Object.fromEntries(union(keys(x.days), keys(y.days)).map(k => [k, 1]));
  return out;
}

const isEmpty = d => !keys(d.drills).length && !keys(d.puzzles).length && !d.games.length && !keys(d.days).length && !d.resetAt;
// The newest time anything in d (a merged copy) was recorded.
function latest(d) {
  let m = d.resetAt;
  const see = t => { if (t > m) m = t; };
  for (const g of d.games) see(g.t);
  for (const x of Object.values(d.drills)) { see(x.at); for (const e of x.last) see(e.t); }
  for (const p of Object.values(d.puzzles)) { for (const t of Object.values(p.solved)) see(t); for (const t of Object.values(p.tried)) see(t); }
  return m;
}

// A backup made with Copy progress: v 1 and every part well formed.
function readable(d) {
  const opt = (v, f) => v === undefined || f(v);
  const all = (o, f) => isObj(o) && Object.values(o).every(f);
  const n = v => v === undefined || v === null || isTime(v);
  return isObj(d) && d.v === 1 && n(d.resetAt)
    && opt(d.drills, o => all(o, x => isObj(x) && n(x.best) && n(x.runs) && n(x.at)
      && opt(x.last, l => Array.isArray(l) && l.every(e => isObj(e) && isTime(e.t) && n(e.s)))))
    && opt(d.puzzles, o => all(o, p => isObj(p) && opt(p.solved, s => all(s, isTime)) && opt(p.tried, s => all(s, isTime))))
    && opt(d.games, g => Array.isArray(g) && g.every(e => isObj(e) && isTime(e.t)))
    && opt(d.days, isObj);
}

// p, or a rejection once ms have passed.
const limit = (p, ms) => new Promise((res, rej) => {
  const t = setTimeout(() => rej(new Error('timeout')), ms);
  Promise.resolve(p).then(v => { clearTimeout(t); res(v); }, e => { clearTimeout(t); rej(e); });
});

// A short fingerprint of the account id: enough to tell apart the accounts used in this browser, without keeping the id.
function fingerprint(s) {
  let a = 0x811c9dc5, b = 0x9747b28c;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = Math.imul(b ^ c, 0x5bd1e995); b ^= b >>> 15;
  }
  return (a >>> 0).toString(36) + '.' + (b >>> 0).toString(36);
}

// The newest reset of each Claude account made or seen in this browser, by account key. It is kept in localStorage too,
// so a reset made just before the page closed (or while offline) still reaches the account's doc on a later visit, and
// a doc that lost it (say, to an old copy of this page) gets it back. Resets made without an account are never in it.
const resets = {};
function accountReset(key) {
  const s = ls.get(LS_RESETS), m = own(resets, key), t = own(s, key);
  return Math.max(isTime(m) ? m : 0, isTime(t) ? t : 0);
}
function noteReset(key, t) {
  if (!isTime(t) || t <= accountReset(key)) return;
  resets[key] = t;
  const s = ls.get(LS_RESETS), o = {};
  for (const k of keys(s)) if (isTime(s[k])) o[k] = s[k];
  o[key] = t;
  ls.set(LS_RESETS, o);
}

const listeners = new Set();
let cloud = null;     // the doc and its sync state, once the db capability and the user id are known
let hooked = false;   // window listeners added
let lastT = 0;        // time of the last record: each record gets a later one, so none share a merge key

export const store = {
  data: emptyData(),
  prefs: defaultPrefs(),
  localOk: false,
  syncState: 'off',
  get hasAccount() { return cloud !== null; },

  load() {
    try { LS = globalThis.localStorage || null; } catch { LS = null; }
    this.localOk = ls.set('bct.probe', '1');
    ls.remove('bct.probe');
    const raw = ls.raw(LS_DATA);
    let stored = null;
    try { stored = JSON.parse(raw); } catch { /* not JSON */ }
    if (raw && !isObj(stored)) ls.set(LS_DATA + '.unreadable', raw); // kept for whoever can repair it; start afresh
    this.data = merge(stored, null);
    const p = ls.get(LS_PREFS);
    this.prefs = { ...defaultPrefs(), ...(isObj(p) ? p : {}) };
    this._listen();
    this._connect(); // async, optional
    return this;
  },

  onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  _notify() { for (const fn of listeners) { try { fn(this); } catch (e) { console.error(e); } } },
  // Merge what localStorage holds (another tab may have saved since) into memory.
  _pull() { const stored = ls.get(LS_DATA); if (stored) this.data = merge(stored, this.data); },
  _saveLocal() { this._pull(); this.localOk = ls.set(LS_DATA, this.data); },
  _changed() {
    this._saveLocal();
    this._notify();
    this._scheduleWrite();
  },
  // Merge another copy into memory; when that changes anything, save it and tell listeners and the cloud.
  _adopt(other, save = true) {
    const next = merge(this.data, other);
    if (same(next, this.data)) return false;
    this.data = next;
    if (save) this._saveLocal();
    this._notify();
    this._scheduleWrite();
    return true;
  },
  // Another tab saved: its copy is in e.newValue.
  _onStorage(e) {
    if (e?.key !== LS_DATA || !e.newValue || (e.storageArea && LS && e.storageArea !== LS)) return;
    let theirs = null;
    try { theirs = JSON.parse(e.newValue); } catch { return; }
    this._adopt(theirs, false);
  },

  // Only this preference is written: another tab may have saved others since this page loaded. Where the site's data
  // have been cleared, this page's own come back with it, but not its copy of the unfinished game: that may be an old one.
  setPref(k, v) {
    this.prefs[k] = v;
    const { 'play.current': _, ...mine } = this.prefs, p = ls.get(LS_PREFS);
    ls.set(LS_PREFS, { ...mine, ...(isObj(p) ? p : {}), [k]: v });
  },
  // What is stored under k at this moment (prefs does not follow other tabs); undefined if nothing can be read.
  savedPref(k) { const p = ls.get(LS_PREFS); return isObj(p) ? p[k] : undefined; },
  // Take over what other pages have saved since this one loaded: a page of the website that the
  // browser brings back as it was left (Back) has missed their storage events.
  refresh() {
    this._pull();
    const p = ls.get(LS_PREFS);
    if (isObj(p)) this.prefs = { ...defaultPrefs(), ...p };
    this._notify();
  },
  _now() { return (lastT = Math.min(MAX_T, Math.max(Date.now(), lastT + 1, this.data.resetAt + 1))); },

  drill(id) { return own(this.data.drills, id) || { best: 0, runs: 0, last: [], at: 0 }; },
  recordDrill(id, score, extra) {
    this._pull();
    score = num(score);
    const d = own(this.data.drills, id) || (this.data.drills[id] = { best: 0, runs: 0, last: [], at: 0 });
    const isBest = score > d.best;
    d.best = Math.max(d.best, score);
    d.runs += 1;
    d.at = this._now();
    const x = extra ? plain(extra, 1) : undefined;
    d.last = [...d.last, x === undefined ? { s: score, t: d.at } : { s: score, t: d.at, x }].slice(-MAX_LAST);
    this.touchDay(false);
    this._changed();
    return { best: d.best, isBest };
  },

  puzzleSet(setId) { return own(this.data.puzzles, setId) || { solved: {}, tried: {} }; },
  markPuzzle(setId, pid, solved) {
    this._pull();
    const p = own(this.data.puzzles, setId) || (this.data.puzzles[setId] = { solved: {}, tried: {} });
    const t = this._now();
    if (!own(p.tried, pid)) p.tried[pid] = t;
    if (solved && !own(p.solved, pid)) p.solved[pid] = t;
    this.touchDay(false);
    this._changed();
  },

  games() { return this.data.games; },
  recordGame(entry) {
    this._pull();
    const e = isObj(entry) ? plain(entry) : {};
    delete e.t; // the store's own time, so that no two records share a merge key
    this.data.games = lastGames([...this.data.games, { t: this._now(), ...e }]);
    this.touchDay(false);
    this._changed();
  },

  touchDay(notify = true) {
    if (notify) this._pull();
    this.data.days[todayKey()] = 1;
    if (notify) this._changed();
  },
  streak() {
    let n = 0;
    const d = new Date();
    if (!this.data.days[todayKey(d)]) d.setDate(d.getDate() - 1); // today not practised yet: count up to yesterday
    while (this.data.days[todayKey(d)]) { n++; d.setDate(d.getDate() - 1); }
    return n;
  },

  // Merge a backup made with Copy progress. Returns false, changing nothing, when it cannot be read.
  importData(backup) {
    if (!readable(backup)) return false;
    this._pull();
    // Pasting a backup is a deliberate choice, even of results from before a reset: it gets this copy's resetAt.
    this.data = merge(this.data, { ...backup, resetAt: this.data.resetAt });
    this._changed();
    return true;
  },
  // Clear all progress in this browser and its other tabs, and, when account is true, in the Claude account's doc and
  // so on every device that syncs with it. merge() then drops whatever another copy recorded before resetAt, so the
  // cleared results do not come back. A reset made without the account never reaches the account's doc: the account's
  // progress comes back into this browser, untouched, the next time this browser syncs with it.
  reset({ account = this.hasAccount } = {}) {
    this._pull();
    const c = cloud;
    let R = Math.max(Date.now(), latest(merge(this.data, null)) + 1);
    if (c) R = Math.max(R, latest(c.server) + 1);
    R = Math.min(R, MAX_T);
    this.data = { ...emptyData(), resetAt: R };
    if (account && c) noteReset(c.key, R);
    this._changed();
  },

  _listen() {
    if (hooked) return;
    hooked = true;
    const on = (target, type, fn) => { try { target?.addEventListener?.(type, fn); } catch { /* no events here */ } };
    const doc = globalThis.document;
    on(globalThis, 'storage', e => this._onStorage(e));
    on(globalThis, 'online', () => this._retryNow());
    on(globalThis, 'pagehide', () => this._flush());
    on(doc, 'visibilitychange', () => (doc.visibilityState === 'hidden' ? this._flush() : this._retryNow()));
  },

  // ----- optional cloud sync through the artifact runtime -----
  _sync(state) { if (this.syncState !== state) { this.syncState = state; this._notify(); } },
  // 'synced' once a server read has answered, while no write is failing or taking longer than WRITE_LIMIT.
  _state() { const c = cloud; if (c) this._sync(c.answered && !c.failures && !c.slow ? 'synced' : 'syncing'); },
  async _connect() {
    const claude = globalThis.claude;
    if (typeof claude?.use !== 'function') return this._sync('off');
    this._sync('syncing');
    let doc = null, key = '';
    try {
      const [user, db] = await Promise.all([claude.use('user'), claude.use('db')]);
      const id = user && db ? await user.id() : null;
      if (id) { doc = db.doc(`data/users/${id}/progress`); key = fingerprint(String(id)); }
    } catch { doc = null; }
    if (!doc) return this._sync('off');
    const c = cloud = { doc, key, live: false, answered: false, server: emptyData(), writing: false, again: false, slow: false,
      timer: 0, failures: 0, reading: false, readTimer: 0, tries: 0, body: '', repeats: 0, due: false, seen: 0 };
    if (typeof doc.onSnapshot === 'function') { // subscribe once
      try { c.live = true; c.stop = doc.onSnapshot(snap => this._fromServer(snap), () => this._lost()); } catch { c.live = false; }
    }
    // No server answer within 10 s, or no subscription: read with get(), retrying with backoff.
    if (c.live) setTimeout(() => { if (!c.answered) this._read(); }, READ_LIMIT);
    else this._read();
  },
  // The subscription ended with an error: read and write with get() and set() from now on.
  _lost() {
    const c = cloud;
    if (!c?.live) return;
    c.live = false;
    try { c.stop?.(); } catch { /* already stopped */ }
    if (!c.answered) this._read();
  },
  async _read() {
    const c = cloud;
    if (!c || c.reading) return;
    c.reading = true;
    clearTimeout(c.readTimer);
    let ok = false;
    try { ok = this._fromServer(await limit(c.doc.get(), READ_LIMIT)); } catch { ok = false; }
    c.reading = false;
    if (ok) c.tries = 0;
    else if (!c.answered) c.readTimer = setTimeout(() => this._read(), RETRY[Math.min(c.tries++, RETRY.length - 1)]);
  },
  // A snapshot from get() or onSnapshot. Only a server answer counts: a cached copy can be older than
  // what another device saved, and a cached "nothing stored" does not mean that nothing is stored.
  _fromServer(snap) {
    const c = cloud;
    if (!c || !snap || snap.metadata?.fromCache) return false;
    let theirs = null;
    try { if (typeof snap.exists === 'function' ? snap.exists() : snap.exists) theirs = snap.data()?.progress; } catch { return false; } // unreadable: not an answer
    const server = merge(theirs, null);
    if (!snap.metadata?.hasPendingWrites) { // a write of ours not yet confirmed is not the server's copy
      c.server = server;
      c.seen++;
      noteReset(c.key, server.resetAt);
    }
    c.answered = true;
    clearTimeout(c.readTimer);
    this._adopt(this._fromAccount(server));
    this._state();
    this._scheduleWrite(); // what this device has that the server lacks
    return true;
  },
  // The account's copy without what the account's own reset cleared (counting one made here for this account that
  // the doc has not had yet), and that reset. A reset made only in this browser does not apply to the account's progress.
  _account(server) {
    const A = Math.max(server.resetAt, accountReset(cloud.key));
    return [A > server.resetAt ? merge(server, { resetAt: A }) : server, A];
  },
  // The account's copy to merge into this browser's: the account's reset applies here, a reset made only here not to it.
  _fromAccount(server) { const [s, A] = this._account(server); return { ...s, resetAt: Math.max(A, this.data.resetAt) }; },
  // What the account's doc should hold: its copy and everything here, with the account's reset.
  _body() {
    const [s, A] = this._account(cloud.server);
    const next = merge({ ...s, resetAt: Math.max(A, this.data.resetAt) }, this.data);
    next.resetAt = A;
    return next;
  },
  _scheduleWrite(delay = WRITE_DELAY) {
    const c = cloud;
    if (!c?.answered) return;                   // never write before a server read has answered
    if (c.writing) { c.again = true; return; }  // one set() at a time: write again once it settles
    if (c.failures || c.due || same(this._body(), c.server)) return; // a (re)try is due anyway, or nothing new
    clearTimeout(c.timer);
    c.timer = setTimeout(() => this._write(), delay);
  },
  async _write() {
    const c = cloud;
    if (!c?.answered) return;
    if (c.writing) { c.again = true; return; }
    clearTimeout(c.timer);
    c.timer = 0; c.writing = true; c.again = false;
    let ok = true;
    try {
      // Without a subscription the server copy may be old: read it right before writing.
      if (!c.live && !this._fromServer(await limit(c.doc.get(), READ_LIMIT))) throw new Error('no server read');
      const next = this._body(), body = stable(next);
      if (body === stable(c.server) || isEmpty(next)) c.due = false; // nothing the server lacks; never empty data
      else if (body === c.body && !c.due) {
        // The server lost or changed our last write (another copy overwrote it, or it alters what it
        // stores): write it again, after a pause that grows each time, never in a tight loop.
        c.due = true;
        c.timer = setTimeout(() => this._write(), RETRY[Math.min(c.repeats++, RETRY.length - 1)]);
      } else {
        const seen = c.seen;
        // A slow set() is waited for, never overlapped by another (the older could land last); after WRITE_LIMIT
        // the page just stops saying 'synced'.
        const slow = setTimeout(() => { c.slow = true; this._state(); }, WRITE_LIMIT);
        try { await c.doc.set({ progress: JSON.parse(JSON.stringify(next)) }); } finally { clearTimeout(slow); c.slow = false; }
        if (body !== c.body) c.repeats = 0;
        c.body = body; // the last body the server took
        c.due = false;
        if (c.seen === seen) c.server = next; // else a server snapshot came meanwhile, and it says better what the doc holds
        noteReset(c.key, next.resetAt);
      }
      c.failures = 0;
    } catch {
      ok = false;
      c.failures++;
    }
    c.writing = false;
    this._state();
    if (!ok) c.timer = setTimeout(() => this._write(), RETRY[Math.min(c.failures - 1, RETRY.length - 1)]);
    else if (c.again) this._scheduleWrite();
  },
  // Back online, or the page is visible again: read now if no server read has answered yet (or nothing
  // keeps the copy current), and retry a failed write now.
  _retryNow() {
    const c = cloud;
    if (!c) return;
    if (!c.answered || !c.live) { c.tries = 0; this._read(); }
    if (c.failures && !c.writing) this._write();
  },
  // The page is being hidden or closed: send a waiting write now.
  _flush() {
    const c = cloud;
    if (c?.timer && !c.failures && !c.writing) this._write();
  },
};
