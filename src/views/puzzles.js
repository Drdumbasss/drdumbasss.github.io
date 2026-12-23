// Puzzles view: a picker of the five puzzle sets, then one set at a time: the solving screen
// (move-sequence puzzles start with a listening phase) above a grid of the set's puzzles.
// Matching, hints and texts live in ./puzzle-logic.js (pure, tested in Node).
// In the app both screens are on the page. On the website the picker is the page /puzzles/ and each
// set a page of its own: either element may be missing, and what is not on the page is a link or
// ctx.go() away.
//
// Phases of the open puzzle: 'listen' (moves read one at a time) -> 'solve' -> 'done' (solved)
// or 'shown' (the solution was shown: counts as tried, not solved).
// View modes (pref 'puzzles.view'): 'words' (no board), 'empty' (coordinates only), 'board'.
import { Board } from '../lib/board.js';
import { anew, setOff, steadyPress, atFirstTouch, esc, modal, toast, reducedMotion } from '../lib/ui.js';
import { PUZZLE_SETS } from '../lib/curriculum.js';
import { sanToWords, positionToText } from '../lib/movetext.js';
import DATA from '../data/puzzles.json' with { type: 'json' };
import { goTag, onSite } from '../lib/links.js';
import * as L from './puzzle-logic.js';
import { parseSpoken } from './play-logic.js';

const VIEWS = ['words', 'empty', 'board'];
const PACE_MS = { slow: 4500, medium: 2800, fast: 1600, manual: 0 };
const PEEK_MS = 3000;
const REPLY_MS = 850;
const NEXT_GUARD_MS = 600;   // ignore a second Enter right after solving
const SET_IDS = Object.keys(PUZZLE_SETS);

let ctx, store, speech;
let E = {};
let board = null, peekBoard = null;
let visible = false;
let screen = 'sets';          // 'sets' | 'set'
let setId = null;
let lastSet = null;          // the set opened last, focused again in the set list
let cur = null;               // the open puzzle (see openPuzzle)
const opened = new Map();     // every puzzle opened on this visit, as it is or was left
let pending = null;           // { set, id, saved } from restore()
let keysBound = false;
let gen = 0;                  // bumped to cancel timers of the listening phase and replies
let listenTimer = null;
let sentAt = -Infinity;       // when Enter or the Play button last sent the move box
const lists = {};

const coarse = () => matchMedia('(pointer: coarse)').matches;
const narrow = matchMedia('(max-width: 559px), (max-width: 879px) and (min-height: 480px)');   // one column: see puzzles.css
const pct = (a, b) => `${Math.max(0, Math.min(100, Math.round((a / Math.max(1, b)) * 100)))}%`;
const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;

// ---------------------------------------------------------------- data and prefs

// A set's puzzles after the cheap check (L.usable): this runs for every set when the set list is
// drawn, so the moves of each puzzle are only checked when it is opened (openPuzzle).
function listOf(id) {
  if (!lists[id]) {
    const raw = Array.isArray(DATA?.sets?.[id]) ? DATA.sets[id] : [];
    lists[id] = raw.filter(p => {
      const ok = L.usable(p);
      if (!ok) console.warn('puzzle skipped:', id, p?.id);
      return ok;
    });
  }
  return lists[id];
}
const progressOf = id => store.puzzleSet(id) || { solved: {}, tried: {} };
// Only puzzles of the set count: saved progress can name a puzzle that was taken out of it.
const solvedCount = id => L.solvedIn(listOf(id), progressOf(id).solved);

const viewMode = () => (VIEWS.includes(store.prefs['puzzles.view']) ? store.prefs['puzzles.view'] : 'words');
const pace = () => (PACE_MS[store.prefs['puzzles.pace']] !== undefined ? store.prefs['puzzles.pace'] : 'medium');
function filterOf(id) {
  const f = (store.prefs['puzzles.filters'] || {})[id] || {};
  return { level: [1, 2, 3].includes(f.level) ? f.level : 0, unsolved: !!f.unsolved };
}
function saveFilter(id, f) {
  store.setPref('puzzles.filters', { ...(store.savedPref('puzzles.filters') || store.prefs['puzzles.filters']), [id]: f });   // another tab may have set those of another set
}

// ---------------------------------------------------------------- lifecycle

export function init(c) {
  ctx = c; store = c.store; speech = c.speech;
  E = grab();
  if (E.sets) bindSets();
  if (E.set) {
    board = new Board(E.board, { coords: true, mode: 'blank', label: 'Puzzle board' });
    bindSet();
  }
  store.onChange(() => {
    if (!visible) return;
    if (screen === 'sets') renderSets();
    else { renderNav(); renderHead(); }
  });
  narrow.addEventListener?.('change', () => {
    if (!visible || screen !== 'set' || !cur) return;
    renderPhase();
    if (!visibleBox().meets(E.split)) return;
    // A phone turned in the middle of a puzzle: everything is in another place now.
    if (isOver(cur)) showWhole([E.done, E.board]);
    else if (cur.phase === 'listen') { if (cur.li >= 0) bringCardUp(); }
    else if (E.last.hidden) showWhole([E.card, E.board, E.form]);
    else showBox();
  });
  if (!E.set) return;
  speech.onAvailability?.(updateSpeech);
  speech.ready?.then?.(updateSpeech);
  updateSpeech();
}

// params: { id } opens that set, { puzzle } at that puzzle. still: the page has just loaded
// (website): nothing scrolls or takes the focus.
export function show(params = {}) {
  visible = true;
  if (!keysBound) { document.addEventListener('keydown', onKey); keysBound = true; }
  if (E.voice) E.voice.checked = store.prefs.voice !== false;
  const still = !!params?.still;
  if (still) hush();
  const want = params && PUZZLE_SETS[params.id] ? params.id : null;
  if (want) {
    const p = pending?.set === want && !params.puzzle ? pending : null;   // (website) the puzzle open before a reload
    pending = null;
    if (want === setId && screen === 'set' && cur && !params.puzzle) resume();
    else openSet(want, { puzzleId: params.puzzle || p?.id, saved: p?.saved, scroll: !still });
    return;
  }
  if (pending) {
    const p = pending;
    pending = null;
    openSet(p.set, { puzzleId: p.id, saved: p.saved });
    return;
  }
  // Back from another view: the set and puzzle as they were left.
  if (screen === 'set' && setId) { resume(); return; }
  showSets({ scroll: !still });
}

function resume() {
  if (!cur) { openSet(setId); return; }
  if (E.sets) E.sets.hidden = true;
  E.set.hidden = false;
  renderAll();
  if (cur.phase === 'solve') focusInput();
}

export function hide() {
  visible = false;
  stopWork();
  if (keysBound) { document.removeEventListener('keydown', onKey); keysBound = false; }
}

// An unfinished puzzle also keeps its moves (both sides', in order) and what was used on it (wrong
// tries and aids, which decide how it counts), so a republish takes it up where it was (takeUp).
export function snapshot() {
  if (screen !== 'set' || !setId) return { set: null, id: null };
  const c = cur, out = { set: setId, id: c?.p?.id || null };
  if (c && !isOver(c)) {
    Object.assign(out, { phase: c.phase, played: c.solver.played.map(x => x.san), wrong: c.wrong, aids: { ...c.aids },
      hintLevel: c.hintLevel, showPieces: c.showPieces, triedSaved: c.triedSaved, again: c.again, seen: c.seen });
  }
  if (c && isOver(c)) out.over = true;
  return out;
}

// The set and puzzle open again when the view is shown (at once if the page comes back on it,
// main.js), the puzzle's moves too if they still fit it.
export function restore(state) {
  if (!state || typeof state !== 'object') return;
  hush();
  if (PUZZLE_SETS[state.set]) pending = { set: state.set, id: state.id || null, saved: state.phase ? state : null };
}

// A restored page comes back without anything done by the learner: nothing takes the focus until
// they press a key or touch the page (a framed page may not take it without that, and on a phone
// it would open the keyboard).
let quiet = false;
function hush() {
  if (quiet) return;
  quiet = true;
  atFirstTouch(() => { quiet = false; });
}

// ---------------------------------------------------------------- elements

function grab() {
  const q = id => document.getElementById(id);
  const ids = {
    sets: 'pz-sets', overall: 'pz-overall', setlist: 'pz-setlist',
    set: 'pz-set', back: 'pz-back', head: 'pz-head', kicker: 'pz-kicker', state: 'pz-state', title: 'pz-title', views: 'pz-views',
    prev: 'pz-prev', next: 'pz-next', intro: 'pz-intro',
    split: 'pz-split', stage: 'pz-stage', card: 'pz-card', board: 'pz-board', side: 'pz-side', sideTop: 'pz-side-top',
    listen: 'pz-listen', lStart: 'pz-l-start', lPlay: 'pz-l-play', lBack: 'pz-l-back', lNext: 'pz-l-next',
    lRestart: 'pz-l-restart', pace: 'pz-pace', lAll: 'pz-l-all', lKeys: 'pz-l-keys',
    solve: 'pz-solve', last: 'pz-last', lastLabel: 'pz-last-label', lastSan: 'pz-last-san', lastWords: 'pz-last-words',
    form: 'pz-form', inputLabel: 'pz-input-label', input: 'pz-input', mic: 'pz-mic', submit: 'pz-submit',
    heard: 'pz-heard', feedback: 'pz-feedback', aids: 'pz-aids', nPeek: 'pz-n-peek',
    aidPeek: 'pz-aid-peek', aidPieces: 'pz-aid-pieces', aidHint: 'pz-aid-hint', aidRead: 'pz-aid-read',
    aidReplay: 'pz-aid-replay', aidSolution: 'pz-aid-solution', aidOut: 'pz-aid-out', keys: 'pz-keys',
    done: 'pz-done', doneKind: 'pz-done-kind', doneTitle: 'pz-done-title', doneLine: 'pz-done-line', doneAlt: 'pz-done-alt',
    doneNote: 'pz-done-note', doneMeta: 'pz-done-meta', doneNext: 'pz-done-next', doneAgain: 'pz-done-again',
    voiceWrap: 'pz-voice-wrap', voice: 'pz-voice',
    nav: 'pz-nav', navProg: 'pz-nav-prog', levels: 'pz-levels', unsolved: 'pz-unsolved',
    nextUnsolved: 'pz-next-unsolved', grid: 'pz-grid', gridEmpty: 'pz-grid-empty',
    live: 'pz-live', peek: 'pz-peek', peekBoard: 'pz-peek-board',
  };
  const out = {};
  for (const [k, id] of Object.entries(ids)) out[k] = q(id);
  return out;
}

function bindSets() {
  E.setlist.addEventListener('click', e => {
    const b = e.target.closest('[data-set]');
    if (b && !b.disabled) openSet(b.dataset.set);
  });
}

function bindSet() {
  E.back?.addEventListener('click', () => showSets());
  E.views.addEventListener('click', e => { const b = e.target.closest('[data-view]'); if (b) setView(b.dataset.view); });
  E.prev.addEventListener('click', () => step(-1));
  E.next.addEventListener('click', () => step(1));

  E.lStart.addEventListener('click', () => startListening());
  E.lPlay.addEventListener('click', () => togglePlay());
  E.lBack.addEventListener('click', () => listenStep(-1));
  E.lNext.addEventListener('click', () => listenStep(1));
  E.lRestart.addEventListener('click', () => restartListening());
  E.lAll.addEventListener('click', () => toQuestion());
  E.pace.addEventListener('click', e => { const b = e.target.closest('[data-pace]'); if (b) setPace(b.dataset.pace); });

  // The move box is a form, but a frame that blocks form submission (sandboxed without
  // allow-forms) never fires 'submit': Enter and the Play button send the move themselves and
  // cancel the browser's submission. 'submit' then only comes from other ways of sending a form
  // (some on-screen keyboards), and is ignored right after a move was sent, so nothing runs twice.
  E.input.addEventListener('keydown', e => {
    if (e.key !== 'Enter' || e.isComposing) return;
    e.preventDefault();
    if (!e.repeat) sendTyped();   // a held Enter sends once
  });
  E.submit.addEventListener('click', e => { e.preventDefault(); sendTyped(); });
  E.form.addEventListener('submit', e => {
    e.preventDefault();
    if (performance.now() - sentAt > 500) sendTyped();
  });
  E.mic.addEventListener('click', () => { if (!cur?.busy) toggleListening(); });
  const press = steadyPress();
  E.aids.addEventListener('click', e => { const b = e.target.closest('[data-aid]'); if (b) press(b, () => runAid(b.dataset.aid)); });
  E.doneNext.addEventListener('click', () => goNext());
  E.doneAgain.addEventListener('click', () => { if (cur) openPuzzle(cur.i, { scroll: false }); });
  E.voice.addEventListener('change', () => setVoice(E.voice.checked));

  E.levels.addEventListener('click', e => {
    const b = e.target.closest('[data-level]');
    if (b) setFilter({ ...filterOf(setId), level: +b.dataset.level });
  });
  E.unsolved.addEventListener('change', () => setFilter({ ...filterOf(setId), unsolved: E.unsolved.checked }));
  E.nextUnsolved.addEventListener('click', () => {
    const i = L.nextIndex(listOf(setId), cur ? cur.i : -1, { ...filterOf(setId), unsolved: true }, progressOf(setId).solved);
    if (i >= 0) openPuzzle(i);
    else toast('Every puzzle here is solved.', { kind: 'good' });
  });
  E.grid.addEventListener('click', e => { const b = e.target.closest('[data-i]'); if (b) openPuzzle(+b.dataset.i); });
  E.grid.addEventListener('keydown', gridKeys);
  E.peek.addEventListener('click', () => { E.peek.hidden = true; });
  // Clicking squares with a mouse keeps the focus in the move box.
  E.board.addEventListener('mousedown', e => { if (!coarse() && cur?.phase === 'solve') e.preventDefault(); });
  // The Puzzles link in the header does nothing while the hash is #puzzles: take it to the set list.
  document.addEventListener('click', e => {
    const a = e.target.closest?.('a[href="#puzzles"]');
    if (a && visible && screen === 'set' && location.hash === '#puzzles') { e.preventDefault(); showSets(); }
  });
}

// ---------------------------------------------------------------- set picker

function showSets({ scroll = true } = {}) {
  stopWork();
  if (!E.sets) { ctx.go('puzzles'); return; }
  screen = 'sets';
  if (E.set) E.set.hidden = true;
  E.sets.hidden = false;
  renderSets();
  if (scroll) window.scrollTo({ top: 0 });
  const item = lastSet && document.getElementById('pz-set-' + lastSet);
  if (item && !quiet) item.focus({ preventScroll: true });
}

function renderSets() {
  let total = 0, atTarget = 0;
  const nextUp = SET_IDS.find(id => listOf(id).length && solvedCount(id) < PUZZLE_SETS[id].target);
  const items = SET_IDS.map(id => {
    const m = PUZZLE_SETS[id], list = listOf(id), n = solvedCount(id), reached = n >= m.target;
    total += n;
    if (reached) atTarget++;
    const levels = L.levelsLabel(L.levelsOf(list));
    const size = list.length ? `${plural(list.length, 'puzzle')}${levels ? ' · ' + levels.toLowerCase() : ''}` : 'No puzzles yet';
    const chip = !list.length ? '' : reached ? '<span class="chip ok">Target reached</span>' : id === nextUp ? '<span class="chip on">Next up</span>' : '';
    return `<li>${goTag({ view: 'puzzles', id }, `
      <span class="pz-si-main">
        <span class="pz-si-name"><span>${esc(m.name)}</span> <span class="pz-si-len">${esc(size)}</span></span>
        <span class="pz-si-blurb">${esc(m.blurb)}</span>
      </span>
      <span class="pz-si-side">
        <span class="pz-si-score">${n ? `${n} solved · target ${m.target}` : `Target ${m.target} solved`}</span>
        <span class="meter${reached ? ' good' : ''}" aria-hidden="true"><i style="width:${pct(n, m.target)}"></i></span>
      </span>
      <span class="pz-si-state">${chip}</span>
      <span class="pz-si-go" aria-hidden="true">→</span>
    `, { cls: `pz-si${reached ? ' is-done' : ''}`, attrs: `id="pz-set-${esc(id)}"`, app: `data-set="${esc(id)}"${list.length ? '' : ' disabled'}` })}</li>`;
  });
  E.setlist.innerHTML = items.join('');
  E.overall.innerHTML = `
    <p class="pz-overall-num"><b>${total}</b> ${total === 1 ? 'puzzle' : 'puzzles'} solved</p>
    <div class="meter good" role="img" aria-label="${atTarget} of ${SET_IDS.length} sets at their target"><i style="width:${pct(atTarget, SET_IDS.length)}"></i></div>
    <p class="pz-overall-sub">${atTarget} of ${SET_IDS.length} sets at their target</p>`;
}

// ---------------------------------------------------------------- one set

function openSet(id, { puzzleId, saved = null, scroll = true } = {}) {
  if (!PUZZLE_SETS[id]) return showSets();
  if (!E.set) { ctx.go('puzzles', { id }); return; }
  setId = lastSet = id;
  screen = 'set';
  if (E.sets) E.sets.hidden = true;
  E.set.hidden = false;
  const list = listOf(id);
  let i = puzzleId ? list.findIndex(p => p.id === puzzleId) : -1;
  if (i < 0) { i = L.firstIndex(list, filterOf(id), progressOf(id).solved); saved = null; }
  if (i < 0) { stopWork(); cur = null; renderEmptySet(); return; }
  openPuzzle(i, { saved, scroll, first: true });
}

function renderEmptySet() {
  const m = PUZZLE_SETS[setId];
  E.kicker.textContent = m.name;
  E.state.innerHTML = '';
  E.title.textContent = 'No puzzles yet';
  E.intro.hidden = false;
  E.intro.textContent = 'This set has no puzzles in this version of the trainer.';
  E.split.hidden = true;
  E.nav.hidden = true;
  window.scrollTo({ top: 0 });
}

// first: the set opens with it. arrows: opened by the buttons beside its number.
function openPuzzle(i, { scroll = true, saved = null, first = false, arrows = false } = {}) {
  const list = listOf(setId);
  const p = list[i];
  if (!p) return;
  stopWork();
  let solver = null;
  try { if (L.playable(p)) solver = new L.Solver(p); } catch (e) { console.error('puzzle failed to load', p.id, e); }
  if (!solver) {
    // No legal move in its tree: leave it out of the set from now on and open the one after it.
    console.warn('puzzle skipped:', setId, p.id);
    list.splice(i, 1);
    if (!list.length) { cur = null; renderEmptySet(); return; }
    openPuzzle(Math.min(i, list.length - 1), { scroll, first, arrows });
    return;
  }
  let seqInfo = null;
  if (L.isSequence(p)) {
    const r = L.replay(L.startOf(p), p.moves);
    if (r.ok) seqInfo = r;
  }
  // A puzzle left unfinished on this visit goes on: its tries and its help so far still count. Any other one that was
  // tried before is no first try (again), and it does not count straight after its solution was shown (seen).
  const old = opened.get(p), going = old && !isOver(old) ? old : null, before = L.stateOf(p.id, progressOf(setId));
  cur = {
    i, p, solver, seq: !!seqInfo, seqInfo, phase: seqInfo ? 'listen' : 'solve',
    li: -1, playing: false,                   // listening phase: index of the move shown
    aids: { peek: 0, hint: 0, pieces: 0, ...going?.aids }, wrong: going?.wrong || 0, hintLevel: 0, hintText: '',
    showPieces: false, busy: false, showFen: null, selected: null, peeking: false,
    last: null, msg: null, triedSaved: !!going?.triedSaved, doneAt: 0,
    again: going ? going.again : before !== 'new', seen: cur?.p === p && (cur.seen || cur.phase === 'shown'),
    solvedBefore: before === 'solved',
  };
  opened.set(p, cur);
  if (saved) takeUp(cur, saved);
  E.split.hidden = false;
  E.nav.hidden = false;
  E.input.value = '';
  E.heard.hidden = true;
  E.aidOut.hidden = true;
  renderAll();
  if (scroll) window.scrollTo({ top: 0 });
  // Another puzzle (phones): what it asks and the move box, not the page's heading once more. Its number is in view too
  // where there is room, and always for the arrows beside it and with an intro.
  if (!first) showWhole([arrows || p.intro ? E.head : E.card, E.board, cur.phase === 'solve' ? E.form : E.lStart], E.head);
  if (cur.phase === 'solve') focusInput();
  else if (!coarse() && !quiet) E.lStart.focus({ preventScroll: true });
  if (quiet || !visible) return;
  // For a screen reader. On touch screens the move box is left alone (it would open the keyboard), and the
  // button that was pressed may be gone: the heading takes the focus.
  if (coarse()) E.title.focus({ preventScroll: true });
  announce(inWords(!coarse()));
}

// The open puzzle in words: its number and title (unless the heading has just been read), the task, the position.
function inWords(named) {
  const p = cur.p, start = L.startOf(p), goal = L.goalText(p.goal, cur.solver.side), listen = cur.phase === 'listen';
  const title = typeof p.title === 'string' ? p.title.trim() : '';
  const from = listen ? (L.isStandardStart(start) ? '' : positionToText(start).words) : cur.seq ? '' : positionToText(p.fen).words;
  return [named && `Puzzle ${cur.i + 1} of ${listOf(setId).length}${title ? `: ${title}` : ''}`, listen ? `${plural(p.moves.length, 'single move')}, then: ${goal}` : goal, from]
    .filter(Boolean).map(t => t.replace(/[^.?!]$/, '$&.')).join(' ');
}

// A puzzle that was being solved before a republish (snapshot): its moves are played again on a
// new solver, and kept only if each one, and each reply, is still what the puzzle plays (its data
// may have changed). Otherwise the puzzle starts afresh.
function takeUp(c, saved) {
  const sans = Array.isArray(saved.played) ? saved.played : [];
  let s;
  try {
    s = new L.Solver(c.p);
    for (let i = 0; i < sans.length; i += 2) {
      const m = L.resolveSan(s.chess, sans[i], s.legal());
      const r = m ? s.play(m) : null;
      if (!r?.ok || r.done || !r.reply || r.mine.san !== sans[i] || r.reply.san !== sans[i + 1]) return;
    }
  } catch { return; }
  const n = v => (Number.isInteger(v) && v >= 0 ? v : 0);
  c.solver = s;
  if (saved.phase === 'solve') c.phase = 'solve';
  c.wrong = n(saved.wrong);
  c.aids = { peek: n(saved.aids?.peek), hint: n(saved.aids?.hint), pieces: n(saved.aids?.pieces) };
  c.triedSaved = !!saved.triedSaved || c.wrong > 0;
  c.again = !!saved.again;
  c.seen = !!saved.seen;
  c.showPieces = c.seq && !!saved.showPieces;
  c.hintLevel = Math.min(2, n(saved.hintLevel));
  c.hintText = c.hintLevel ? s.hint(c.hintLevel) : '';
  const last = s.played[s.played.length - 1];
  if (last) c.last = { label: `${L.sideName(L.otherSide(s.side))} replies`, san: last.san, words: sanToWords(last.san) };
}

function step(dir) {
  if (!cur) return;
  const i = L.stepIndex(listOf(setId), cur.i, dir, filterOf(setId), progressOf(setId).solved);
  if (i >= 0) openPuzzle(i, { arrows: true });
}

function goNext() {
  if (!cur || performance.now() - cur.doneAt < NEXT_GUARD_MS) return;
  const f = filterOf(setId);
  const i = L.nextIndex(listOf(setId), cur.i, f, progressOf(setId).solved);
  if (i >= 0) { openPuzzle(i); return; }
  toast(f.unsolved ? 'No unsolved puzzles left with these filters.' : 'That was the only puzzle here.', { kind: 'good' });
  if (E.sets) showSets();   // a set's page stays open, with the message
}

function setView(v) {
  if (!VIEWS.includes(v)) return;
  store.setPref('puzzles.view', v);
  if (!cur) { renderHead(); return; }
  cur.selected = null;
  E.peek.hidden = true;
  renderAll();
}

function setFilter(f) {
  const level = document.activeElement?.closest?.('#pz-levels [data-level]')?.dataset.level;
  saveFilter(setId, f);
  renderNav();   // draws the level buttons anew: the one that was pressed keeps the focus
  if (level != null) E.levels.querySelector(`[data-level="${level}"]`)?.focus({ preventScroll: true });
}

// ---------------------------------------------------------------- rendering

function renderAll() {
  renderHead();
  renderPhase();
  renderNav();
}

function renderHead() {
  for (const b of E.views.querySelectorAll('[data-view]')) b.setAttribute('aria-pressed', String(b.dataset.view === viewMode()));
  if (!cur || screen !== 'set') return;
  const m = PUZZLE_SETS[setId], list = listOf(setId), p = cur.p;
  const num = `Puzzle ${cur.i + 1} of ${list.length}`;
  const titled = typeof p.title === 'string' && p.title.trim();
  E.kicker.textContent = [onSite() ? null : m.name, titled ? num : null, `Level ${p.level}`].filter(Boolean).join(' · ');   // (a set's page has its name as the heading)
  E.title.textContent = titled ? p.title.trim() : num;
  // Only for a puzzle solved on an earlier visit: solving it now is said by the result panel.
  E.state.innerHTML = cur.solvedBefore ? '<span class="chip ok">Solved before</span>' : '';
  E.intro.hidden = !p.intro;
  E.intro.textContent = p.intro || '';
  const f = filterOf(setId), solved = progressOf(setId).solved;
  E.prev.disabled = L.stepIndex(list, cur.i, -1, f, solved) < 0;
  E.next.disabled = L.stepIndex(list, cur.i, 1, f, solved) < 0;
}

function renderPhase() {
  const v = viewMode(), ph = cur.phase;
  const over = ph === 'done' || ph === 'shown';
  E.split.dataset.view = v;
  E.split.dataset.phase = ph;
  // The card (the position, or the move being read) is the main thing in Words view. With a
  // board it goes beside the board, or above it on narrow screens so the goal is read first.
  const big = v === 'words' && !over;
  const home = big || narrow.matches ? E.stage : E.sideTop;
  if (home.firstElementChild !== E.card) home.prepend(E.card);
  E.card.className = `pz-card ${big ? 'is-big' : 'is-small'} pz-card-${ph}`;
  E.card.hidden = over;
  E.sideTop.hidden = home === E.stage || over;
  renderCard();
  renderBoard();
  E.listen.hidden = ph !== 'listen';
  E.solve.hidden = ph !== 'solve';
  E.done.hidden = !over;
  if (ph === 'listen') renderListen();
  if (ph === 'solve') renderSolve();
  if (over) renderDone();
}

function renderCard() {
  if (cur.phase === 'listen') E.card.innerHTML = listenCardHtml();
  else if (cur.phase === 'solve') E.card.innerHTML = positionCardHtml();
  else E.card.innerHTML = '';
}

function piecesHtml(fen) {
  const t = positionToText(fen);
  const row = (c, list) => `<div class="pz-row">
      <p class="pz-who"><span class="dot ${c}"></span>${c === 'w' ? 'White' : 'Black'}</p>
      <p class="pz-pcs">${list.split(', ').filter(Boolean).map(x => `<span>${esc(x)}</span>`).join(' ')}</p>
    </div>`;
  return `<div class="pz-pos"><p class="visually-hidden">${esc(t.words)}</p>
    <div class="pz-pos-rows" aria-hidden="true">${row('w', t.white)}${row('b', t.black)}</div></div>`;
}

function pairsHtml(fen, sans) {
  return L.movePairs(fen, sans).map(r => {
    const n = r.w ? `${r.num}.` : `${r.num}…`;
    return `<span class="pz-mp"><span class="pz-mn">${n}</span> ${esc([r.w?.san, r.b?.san].filter(Boolean).join(' '))}</span>`;
  }).join(' ');
}

function listenCardHtml() {
  const p = cur.p, n = p.moves.length, start = L.startOf(p), std = L.isStandardStart(start);
  const then = `Then: ${L.goalText(p.goal, cur.solver.side)}.`;
  if (cur.li < 0) {
    return `<p class="pz-l-count">${std ? 'From the starting position' : 'From this position'}</p>
      <p class="pz-l-big">${plural(n, 'single move')}</p>
      ${std ? '' : piecesHtml(start)}
      <p class="pz-l-text">${esc(L.sidesText(start, n))}. They are shown and read one at a time. Picture each one on the board in your head.</p>
      <p class="pz-l-then">${esc(then)}</p>`;
  }
  const m = cur.seqInfo.moves[cur.li];
  return `<div class="pz-l-top">
      <p class="pz-l-count">Move ${cur.li + 1} of ${n}</p>
      <div class="meter accent" aria-hidden="true"><i style="width:${pct(cur.li + 1, n)}"></i></div>
    </div>
    <div class="pz-l-move">
      <p class="pz-l-san">${esc(L.moveLabel(start, cur.li, m.san))}</p>
      <p class="pz-l-words">${esc(sanToWords(m.san))}</p>
    </div>
    <p class="pz-l-then">${esc(then)}</p>`;
}

function positionCardHtml() {
  const p = cur.p, s = cur.solver;
  const played = cur.busy ? s.played.slice(0, -1) : s.played;
  const left = s.mateN ? Math.max(1, s.mateN - played.filter(x => x.by === 'me').length) : undefined;
  let html = `<p class="pz-goal">${esc(L.goalText(p.goal, s.side, left))}</p>`;
  if (cur.seq) {
    const start = L.startOf(p);
    html += `<div class="pz-seq"><p class="pz-who">${L.isStandardStart(start) ? 'The moves from the start' : 'The moves'}</p>
      <p class="pz-seq-moves">${pairsHtml(start, p.moves)}</p></div>`;
    if (cur.showPieces) html += `<div class="pz-revealed"><p class="pz-who">The position after these moves</p>${piecesHtml(p.fen)}</div>`;
  } else {
    html += piecesHtml(p.fen);
  }
  if (played.length) {
    html += `<p class="pz-sofar"><span class="pz-who">Played since</span> <span class="pz-sofar-moves">${pairsHtml(p.fen, played.map(x => x.san))}</span></p>`;
  }
  return html;
}

function renderBoard() {
  const v = viewMode(), ph = cur.phase, s = cur.solver;
  const over = ph === 'done' || ph === 'shown';
  const showIt = over || v !== 'words';
  E.board.hidden = !showIt;
  board.setOnSquare(ph === 'solve' && v !== 'words' ? onSquare : null);
  if (!showIt) return;
  board.setOrientation(s.side === 'b' ? 'black' : 'white');
  board.clearMarks();
  board.setArrows([]);
  board.setLabels({});
  const mode = over || v === 'board' ? 'pieces' : 'blank';
  if (!cur.peeking) board.setMode(mode);
  if (ph === 'listen') {
    const start = L.startOf(cur.p);
    board.setPosition(cur.li >= 0 ? cur.seqInfo.fens[cur.li] : start);
    if (cur.li >= 0) { const m = cur.seqInfo.moves[cur.li]; board.setLastMove(m.from, m.to); }
    return;
  }
  if (ph === 'solve') {
    board.setPosition(cur.busy ? cur.showFen : s.fen);
    const played = cur.busy ? s.played.slice(0, -1) : s.played;
    const last = played[played.length - 1] || (cur.seq ? cur.seqInfo.moves[cur.seqInfo.moves.length - 1] : null);
    if (last) board.setLastMove(last.from, last.to);
    if (cur.selected) {
      board.mark(cur.selected, 'sel');
      if (v === 'board') board.mark(s.chess.moves({ square: cur.selected, verbose: true }).map(m => m.to), 'target');
    }
    return;
  }
  // Solved or shown: the final position with the solution line as arrows.
  board.setPosition(s.fen);
  board.setArrows(s.played.map(r => [r.from, r.to, r.by === 'me' ? 'good' : 'alt']));
  if (s.chess.isCheckmate()) {
    const k = s.chess.board().flat().find(x => x && x.type === 'k' && x.color === s.chess.turn());
    if (k) board.mark(k.square, 'check');
  }
}

function renderListen() {
  const started = cur.li >= 0, manual = pace() === 'manual', n = cur.p.moves.length;
  E.lStart.hidden = started;
  E.lPlay.hidden = !started || manual;
  // The label says what the button does; no aria-pressed, which would read as the opposite.
  E.lPlay.textContent = cur.playing ? 'Pause' : 'Play';
  E.lBack.hidden = !started;
  setOff(E.lBack, cur.li <= 0);
  E.lNext.hidden = !started;
  E.lNext.textContent = cur.li >= n - 1 ? 'To the question' : 'Next move';
  E.lRestart.hidden = !started;
  for (const b of E.pace.querySelectorAll('[data-pace]')) b.setAttribute('aria-pressed', String(b.dataset.pace === pace()));
  E.lKeys.innerHTML = manual
    ? '<kbd>Space</kbd> or <kbd>→</kbd> next move · <kbd>←</kbd> back · <kbd>R</kbd> restart · <kbd>A</kbd> show all'
    : '<kbd>Space</kbd> pause · <kbd>←</kbd> <kbd>→</kbd> step · <kbd>R</kbd> restart · <kbd>A</kbd> show all';
}

function renderSolve() {
  const v = viewMode(), s = cur.solver;
  E.last.hidden = !cur.last;
  if (cur.last) {
    E.last.classList.toggle('mine', !!cur.last.mine);
    E.lastLabel.textContent = cur.last.label;
    E.lastSan.textContent = cur.last.san;
    E.lastWords.textContent = cur.last.words;
  }
  const replier = L.sideName(L.otherSide(s.side));
  E.inputLabel.textContent = cur.busy ? `${replier} is replying` : s.played.length ? 'Your next move' : 'Your move';
  // The box stays usable while the reply comes (a disabled box would lose the focus and close
  // a phone keyboard); Enter waits for the reply.
  setOff(E.submit, cur.busy);
  E.mic.hidden = !speech.canListen();
  setOff(E.mic, cur.busy);
  setFeedback(cur.msg?.text || '', cur.msg?.kind || '');
  // aids
  E.aidPeek.hidden = v === 'board';
  setOff(E.aidPeek, cur.peeking || cur.busy);
  E.nPeek.textContent = cur.aids.peek ? String(cur.aids.peek) : '';
  E.aidPieces.hidden = !cur.seq || v === 'board';
  setOff(E.aidPieces, cur.showPieces);
  setOff(E.aidHint, cur.hintLevel >= 2 || cur.busy);
  E.aidHint.textContent = cur.hintLevel === 0 ? 'Hint' : cur.hintLevel === 1 ? 'Second hint' : 'No more hints';
  E.aidRead.hidden = !speech.canSpeak();
  E.aidReplay.hidden = !cur.seq;
  setOff(E.aidSolution, cur.busy);
  E.aidOut.hidden = !cur.hintText;
  E.aidOut.textContent = cur.hintText ? `Hint: ${cur.hintText}` : '';
  const words = [v !== 'board' && 'peek', 'hint', cur.seq && v !== 'board' && !cur.showPieces && 'pieces',
    speech.canSpeak() && 'read', cur.seq && 'replay', 'solution'].filter(Boolean);
  E.keys.innerHTML = `Type a move like <kbd>Nf3</kbd> or <kbd>knight f3</kbd> and press <span class="pz-nb"><kbd>Enter</kbd>${v !== 'words' ? ',</span> or click the squares.' : '.</span>'} Words that also work: ${words.map((w, i) => (i < words.length - 1 ? `<kbd>${w}</kbd>` : `<span class="pz-nb"><kbd>${w}</kbd>.</span>`)).join(' ')}`;
}

const isOver = c => c.phase === 'done' || c.phase === 'shown';
const copied = c => c.seen && !c.solvedBefore;   // solved, but with the solution still in mind

function renderDone() {
  const solved = cur.phase === 'done', s = cur.solver, p = cur.p;
  E.doneKind.innerHTML = !solved ? '<span class="chip">Solution shown</span>' : copied(cur) ? '<span class="chip">Solution played</span>' : '<span class="chip ok">Solved</span>';
  E.doneTitle.textContent = solved ? (s.chess.isCheckmate() ? 'Checkmate' : 'Solved') : 'The solution';
  const sans = s.played.map(x => x.san);
  E.doneLine.textContent = L.numberedLine(p.fen, sans);
  // Another correct route than the book line: show the book line too (the note is about it).
  const main = L.otherLine(p, sans);
  E.doneAlt.hidden = !main;
  E.doneAlt.innerHTML = main ? `<span class="pz-who">${solved ? 'Also possible' : 'The usual solution'}</span> <span class="notation">${esc(L.numberedLine(p.fen, main))}</span>` : '';
  E.doneNote.textContent = p.note || '';
  E.doneNote.hidden = !p.note;
  const help = [];
  if (cur.aids.hint) help.push(plural(cur.aids.hint, 'hint'));
  if (cur.aids.peek) help.push(plural(cur.aids.peek, 'peek'));
  if (cur.aids.pieces) help.push('the piece list');
  const tries = cur.wrong ? `${plural(cur.wrong, 'wrong try', 'wrong tries')} first.` : cur.solvedBefore ? 'Solved again.' : cur.again ? 'Tried before, solved now.' : 'First try.';
  E.doneMeta.textContent = cur.solvedBefore && !solved ? 'You solved this one before, so it stays solved.'
    : !solved ? 'This counts as tried, not solved. Come back to it later and solve it without help.'
    : copied(cur) ? 'You had just seen the solution, so this still counts as tried. Come back to it later.'
    : cur.seen ? 'You had just seen the solution. The puzzle stays solved.'
    : `${tries} ${help.length ? `Help used: ${help.join(', ')}.` : cur.again ? 'No help this time.' : 'No help used.'}`;
}

function renderNav() {
  if (!setId) return;
  const list = listOf(setId), prog = progressOf(setId), m = PUZZLE_SETS[setId], f = filterOf(setId);
  const n = solvedCount(setId), reached = n >= m.target;
  E.navProg.innerHTML = `<p><b>${n}</b> solved · target ${m.target}${reached ? ' <span class="chip ok">Target reached</span>' : ''}</p>
    <div class="meter${reached ? ' good' : ''}" aria-hidden="true"><i style="width:${pct(n, m.target)}"></i></div>`;
  const levels = L.levelsOf(list);
  E.levels.hidden = levels.length < 2;
  E.levels.innerHTML = [0, ...levels].map(l =>
    `<button type="button" data-level="${l}" aria-pressed="${f.level === l}">${l ? `Level ${l}` : 'All levels'}</button>`).join('');
  E.unsolved.checked = f.unsolved;
  const idx = L.filteredIndices(list, f, prog.solved);
  const focusI = idx.includes(cur?.i) ? cur.i : idx[0];
  E.grid.innerHTML = idx.map(i => {
    const p = list[i], st = L.stateOf(p.id, prog), here = cur && cur.i === i;
    const label = `Puzzle ${i + 1}${p.title ? `: ${p.title}` : ''}, level ${p.level}, ${st === 'solved' ? 'solved' : st === 'tried' ? 'tried' : 'not tried'}${here ? ', open now' : ''}`;
    return `<li><button type="button" class="pz-cell ${st}" data-i="${i}" aria-label="${esc(label)}" title="${esc(label)}"${here ? ' aria-current="true"' : ''} tabindex="${i === focusI ? 0 : -1}">${i + 1}<span class="pz-lv" aria-hidden="true">${'<i></i>'.repeat(p.level)}</span></button></li>`;
  }).join('');
  E.gridEmpty.hidden = idx.length > 0;
  E.gridEmpty.textContent = f.unsolved ? 'Every puzzle that fits these filters is solved.' : 'No puzzles at this level.';
  const more = L.nextIndex(list, cur ? cur.i : -1, { ...f, unsolved: true }, prog.solved);
  E.nextUnsolved.disabled = more < 0;
}

function gridKeys(e) {
  const cells = [...E.grid.querySelectorAll('.pz-cell')];
  const k = cells.indexOf(document.activeElement);
  if (k < 0) return;
  const cols = Math.max(1, Math.round(E.grid.clientWidth / (cells[0].offsetWidth + 6)));
  const to = { ArrowRight: k + 1, ArrowLeft: k - 1, ArrowDown: k + cols, ArrowUp: k - cols, Home: 0, End: cells.length - 1 }[e.key];
  if (to === undefined) return;
  e.preventDefault();
  const t = cells[Math.max(0, Math.min(cells.length - 1, to))];
  for (const c of cells) c.tabIndex = c === t ? 0 : -1;
  t.focus();
}

function setFeedback(text, kind) {
  E.feedback.textContent = text || '';
  E.feedback.className = `feedback pz-feedback${kind ? ' ' + kind : ''}`;
}
// from: where the page was when Speak was pressed. Such a message comes by itself, seconds later, and does not fetch
// back whoever has scrolled away from the box in the meantime.
function setMsg(text, kind = '', from = scrollY) {
  text = anew(E.feedback, text);
  if (cur) cur.msg = text ? { text, kind } : null;
  setFeedback(text, kind);
  const away = Math.abs(scrollY - from) > 1 && !visibleBox().fits(E.input);
  if (text && visible && cur?.phase === 'solve' && !away) showWhole([E.form]);   // it stands under the move box, which may end at the edge of a phone's screen
}
function announce(text) { E.live.textContent = anew(E.live, text); }

// ---------------------------------------------------------------- listening phase

function startListening() {
  if (!cur || cur.phase !== 'listen') return;
  cur.li = -1;
  cur.playing = pace() !== 'manual';
  advance();
  (cur.playing ? E.lPlay : E.lNext).focus({ preventScroll: true });
  bringCardUp();
}

// The card, the board and the buttons are in view while the moves are read: if they are not, they go to the top of the
// screen, below the header where that stays.
function bringCardUp() {
  const box = visibleBox();
  if (box.fits(E.split)) return;
  const top = Math.max(0, E.split.getBoundingClientRect().top + scrollY - box.top - 8);
  if (Math.abs(scrollY - top) > 4) window.scrollTo({ top, behavior: reducedMotion() ? 'auto' : 'smooth' });
}

function showMove(i) {
  const c = cur;
  c.li = i;
  renderCard();
  renderBoard();
  renderListen();
  const start = L.startOf(c.p), san = c.seqInfo.moves[i].san;
  const { color, num } = L.plyInfo(start, i);
  const words = sanToWords(san);
  announce(`${color === 'w' ? `${num}. ` : ''}${words}`);
  c.speaking = say((color === 'w' || i === 0 ? `${num}. ` : '') + words);
}

// The moves read by themselves change the height of the puzzle, most of all when the question follows. A learner who has
// gone on to the list or the text below keeps their place: the browser's own anchoring is off in the puzzle (puzzles.css),
// and WebKit has none.
function inPlace(change) {
  const top = () => E.nav.getBoundingClientRect().top, box = visibleBox();
  const read = E.card.querySelector('.pz-l-move') || E.card;
  const gone = read.getBoundingClientRect().top < box.top - 1 && top() < (box.top + box.bottom) / 2;   // the move being read is above the window, the list begins in its upper half
  const at = visible && gone ? top() : null;
  change();
  if (at !== null) window.scrollBy(0, top() - at);
}

function advance() {
  const c = cur;
  if (!c || c.phase !== 'listen') return;
  if (c.li >= c.p.moves.length - 1) { toQuestion(); return; }
  showMove(c.li + 1);
  schedule();
}

// After a move: wait for the voice (if any) and the pace, then show the next one.
function schedule() {
  clearTimeout(listenTimer);
  const c = cur;
  if (!c || c.phase !== 'listen' || !c.playing || pace() === 'manual') return;
  const g = ++gen, t0 = performance.now(), wait = PACE_MS[pace()];
  Promise.resolve(c.speaking).then(() => {
    if (g !== gen || cur !== c || !c.playing) return;
    const rest = Math.max(350, wait - (performance.now() - t0));
    listenTimer = setTimeout(() => { if (g === gen && cur === c && c.playing) inPlace(advance); }, rest);
  });
}

function togglePlay() {
  const c = cur;
  if (!c || c.phase !== 'listen') return;
  if (c.li < 0) { startListening(); return; }
  c.playing = !c.playing;
  gen++;
  clearTimeout(listenTimer);
  if (c.playing) {
    if (c.li >= c.p.moves.length - 1) toQuestion();
    else advance();
  } else speech.stopSpeaking();
  renderListen();
}

function listenStep(dir) {
  const c = cur;
  if (!c || c.phase !== 'listen') return;
  if (c.li < 0) { startListening(); return; }
  if (dir < 0 && !c.li) return;   // nothing before the first move
  gen++;
  clearTimeout(listenTimer);
  if (dir < 0) {
    c.playing = false;
    showMove(c.li - 1);
    return;
  }
  if (c.li >= c.p.moves.length - 1) { toQuestion(); return; }
  showMove(c.li + 1);
  schedule();
}

function restartListening() {
  const c = cur;
  if (!c || c.phase !== 'listen') return;
  gen++;
  clearTimeout(listenTimer);
  speech.stopSpeaking();
  startListening();
}

function setPace(p) {
  if (PACE_MS[p] === undefined) return;
  store.setPref('puzzles.pace', p);
  const c = cur;
  if (c && c.phase === 'listen' && c.li >= 0) {
    gen++;
    clearTimeout(listenTimer);
    c.playing = p !== 'manual';
    schedule();
  }
  if (c && c.phase === 'listen') renderListen();
}

function toQuestion() {
  const c = cur;
  if (!c) return;
  gen++;
  clearTimeout(listenTimer);
  speech.stopSpeaking();
  c.phase = 'solve';
  c.playing = false;
  const inPanel = E.listen.contains(document.activeElement), all = c.li < c.p.moves.length - 1;
  renderPhase();
  // “Show all moves” before the last one: they are in the card now, above the button that was pressed.
  if (all) showWhole([E.card, E.board, E.form]);
  const goal = `${L.goalText(c.p.goal, c.solver.side, c.solver.movesLeft)}.`;
  announce(`${all ? `${L.spokenLine(L.startOf(c.p), c.p.moves)} ` : ''}${sinceText(c)}${goal}`);
  say(goal);
  // As in openPuzzle: on touch screens the heading takes the focus of a button that is gone.
  if (inPanel && coarse()) E.title.focus({ preventScroll: true }); else focusInput();
}

// ---------------------------------------------------------------- answering

function focusInput(force = false) {
  if (!visible || !cur || cur.phase !== 'solve' || cur.busy || quiet) return;
  if (document.querySelector('.modal-back')) return;
  if (coarse() && !force) return; // do not pop up a phone keyboard unasked
  E.input.focus({ preventScroll: true });
}

function sendTyped() {
  sentAt = performance.now();
  submitText(E.input.value);
}

// alternatives: the recogniser's other transcripts, tried only when the text names no move
// (parseSpoken, as in Play). spoken: the text came from voice input (see submitSpoken).
function submitText(raw, alternatives, spoken = false) {
  const c = cur;
  if (!c || c.phase !== 'solve' || c.busy) return;
  const text = String(raw || '').trim();
  const cmd = L.parseCommand(text);
  if (cmd) { E.input.value = ''; runAid(cmd); return; }
  const res = parseSpoken(c.solver.chess, text, alternatives);
  if (!res.ok) {
    // Only a move that cannot be played counts as a wrong try. A typed one is said why; a spoken
    // one has every refusal said (submitSpoken).
    if (res.code === 'illegal') { countWrong(); if (!spoken) say(res.message); }
    setMsg(res.message || 'That is not a move in this position.', res.code === 'empty' ? '' : 'bad');
    renderSolve();
    E.input.select();
    return;
  }
  E.input.value = '';
  tryMove(res.move, true);
}

// Voice input is answered aloud as well as on screen, as in Play: an eyes-free solver would hear
// nothing else. The move box's new message (a refusal, a note) is said, unless the answer spoke
// for itself (a wrong move's feedback, a hint, the other side's reply, Solved).
function submitSpoken(text, alternatives) {
  const c = cur;
  if (!c) return;
  const msg = c.msg, said = saidCount;
  submitText(text, alternatives, true);
  if (cur === c && saidCount === said && c.msg && c.msg !== msg) say(c.msg.text);
}

function countWrong() {
  const c = cur;
  c.wrong++;
  if (!c.triedSaved) { c.triedSaved = true; store.markPuzzle(setId, c.p.id, false); }
}

// fromBox: typed or spoken, not played on the board.
function tryMove(move, fromBox = false) {
  const c = cur, s = c.solver;
  const r = s.play(move);
  if (!r.ok) {
    if (r.kind === 'wrong') {
      countWrong();
      const f = L.wrongFeedback(r, s.side);
      setMsg(f.text, 'bad');
      say(f.say);
      if (viewMode() !== 'words') board.flash([r.move.from, r.move.to], 'bad', 900);
    } else if (r.kind === 'illegal') {
      countWrong();
      setMsg(`${move.from} to ${move.to} is not a legal move.`, 'bad');
    }
    c.selected = null;
    renderSolve();
    renderBoard();
    return;
  }
  c.hintLevel = 0;
  c.hintText = '';
  c.selected = null;
  E.heard.hidden = true;
  if (r.done) { finish(true); return; }
  // Correct, and the other side replies after a short pause (the solver has played both).
  c.busy = true;
  c.showFen = r.mine.fen;
  c.pendingReply = r.reply;
  c.last = { label: 'Correct. You played', san: r.mine.san, words: sanToWords(r.mine.san), mine: true };
  setMsg('', '');
  renderPhase();
  if (fromBox) showBox();
  const g = gen;
  setTimeout(() => {
    if (g !== gen || cur !== c || !c.busy) return;
    const there = visibleBox().meets(E.form);
    settleReply(c);
    renderPhase();
    if (fromBox && there) showBox();   // a learner who has scrolled on from the box in the meantime stays there
    const who = L.sideName(L.otherSide(s.side)), words = sanToWords(r.reply.san);
    announce(`Correct. ${who} replies ${words}.`);
    say(`Correct. ${who} replies: ${words}.`);
    focusInput();
  }, reducedMotion() ? 250 : REPLY_MS);
}

// Show the reply that was waiting (also when the wait is cut short by leaving the puzzle).
function settleReply(c) {
  if (!c?.busy) return;
  c.busy = false;
  c.showFen = null;
  const r = c.pendingReply;
  c.pendingReply = null;
  if (r) c.last = { label: `${L.sideName(L.otherSide(c.solver.side))} replies`, san: r.san, words: sanToWords(r.san) };
}

function finish(solved) {
  const c = cur;
  gen++;
  clearTimeout(listenTimer);
  stopVoiceInput();
  c.phase = solved ? 'done' : 'shown';
  c.busy = false;
  c.selected = null;
  c.last = null;
  c.doneAt = performance.now();
  E.peek.hidden = true;
  if (solved && !c.seen) store.markPuzzle(setId, c.p.id, true);
  else if (!c.triedSaved) { c.triedSaved = true; store.markPuzzle(setId, c.p.id, false); }
  renderAll();
  E.doneNext.focus({ preventScroll: true });
  showWhole([E.done, E.board]);
  if (solved) {
    const words = [c.solver.chess.isCheckmate() && 'Checkmate.', copied(c) ? 'You had just seen the solution, so this counts as tried.' : 'Solved.'].filter(Boolean).join(' ');
    announce(words);
    say(words);
  } else {
    announce(`The solution: ${L.numberedLine(c.p.fen, c.solver.played.map(x => x.san))}`);
  }
}

// ---------------------------------------------------------------- aids

function runAid(aid) {
  const c = cur;
  if (!c || c.phase !== 'solve' || c.busy) return;
  const v = viewMode();
  switch (aid) {
    case 'peek':
      if (v === 'board') setMsg('The pieces are already on the board.');
      else peek();
      break;
    case 'hint':
      if (c.hintLevel >= 2) { setMsg('No more hints. Show the solution if you are stuck.'); break; }
      c.hintLevel++;
      c.aids.hint++;
      c.hintText = c.solver.hint(c.hintLevel);
      say(c.hintText);
      break;
    case 'pieces':
      if (!c.seq) { setMsg('The pieces are listed above.'); break; }
      if (!c.showPieces) { c.showPieces = true; c.aids.pieces++; }
      renderCard();
      // The list opens in the card, above the button and the move box.
      showWhole([E.card.querySelector('.pz-revealed'), E.form], E.card);
      announce(positionToText(c.p.fen).words);
      break;
    case 'read':
      readAloud();
      break;
    case 'replay':
      if (!c.seq) break;
      c.phase = 'listen';
      c.li = -1;
      c.playing = false;
      renderPhase();
      startListening();
      return;
    case 'solution':
      showSolution();
      return;
    default: break;
  }
  renderSolve();
  if (aid === 'hint') showWhole([E.aidOut], E.form);   // it opens below the buttons, on a phone below the screen
  focusInput();
}

async function peek() {
  const c = cur;
  if (c.peeking) return;
  c.peeking = true;
  c.aids.peek++;
  renderSolve();
  announce('The board is shown for three seconds.');
  const fen = c.busy ? c.showFen : c.solver.fen;
  if (viewMode() === 'words') {
    if (!peekBoard) peekBoard = new Board(E.peekBoard, { coords: true, mode: 'blank', label: 'The position, shown for three seconds' });
    peekBoard.setOrientation(c.solver.side === 'b' ? 'black' : 'white');
    peekBoard.setPosition(fen);
    const last = c.solver.played[c.solver.played.length - 1] || (c.seq ? c.seqInfo.moves[c.seqInfo.moves.length - 1] : null);
    peekBoard.setLastMove(last?.from, last?.to);
    E.peek.hidden = false;
    await peekBoard.peek(PEEK_MS);
    E.peek.hidden = true;
  } else {
    // The pieces appear on the page's own board: the whole of it must be in view for the peek
    // (on a phone it is often partly scrolled away). Afterwards, back to the move box if the
    // scroll took it out of view (a phone keyboard leaves little room).
    const y = scrollY, moved = showWhole([E.board]);
    await board.peek(PEEK_MS);
    if (moved && visible && cur === c && document.activeElement === E.input && !visibleBox().fits(E.input)) {
      window.scrollTo({ top: y });
    }
  }
  c.peeking = false;
  // Board.peek restores the mode it saw when the peek began: draw the board again for whatever
  // is open now (the view or the puzzle may have changed meanwhile).
  if (visible && screen === 'set' && cur) renderBoard();
  if (cur !== c) return;
  if (c.phase === 'solve') { renderSolve(); focusInput(); }
}

// The part of the window the learner can see, in client coordinates: the visual viewport (a phone
// keyboard takes the rest) below the sticky header, if there is one.
function visibleBox() {
  const vv = window.visualViewport, head = document.querySelector('body > .top');
  const stuck = head && /sticky|fixed/.test(getComputedStyle(head).position);
  const top = Math.max(vv ? vv.offsetTop : 0, stuck ? head.getBoundingClientRect().bottom : 0);
  const bottom = vv ? vv.offsetTop + vv.height : innerHeight;
  const fits = el => { const r = el.getBoundingClientRect(); return r.top >= top - 1 && r.bottom <= bottom + 1; };
  const meets = el => { const r = el.getBoundingClientRect(); return r.bottom > top && r.top < bottom; };   // at least a part of it
  return { top, bottom, fits, meets };
}

// Scrolls the page so that all of these parts are in view (the top first, if they do not fit), and
// the one above or beside them too if there is room for it. -> whether the page moved.
function showWhole(parts, above = parts[0]) {
  const box = visibleBox(), at = parts.filter(e => !e.hidden).map(e => e.getBoundingClientRect());
  const bottom = Math.max(...at.map(r => r.bottom)), first = Math.min(...at.map(r => r.top));
  const high = Math.min(first, above.getBoundingClientRect().top);   // (on a wide page it stays in view beside a box that has gone up)
  const top = bottom - high <= box.bottom - box.top ? high : first;
  if (top >= box.top - 1 && bottom <= box.bottom + 1) return false;
  const dy = top < box.top ? top - box.top : Math.min(bottom - box.bottom, top - box.top);
  const y = scrollY;
  window.scrollBy(0, dy);
  return Math.abs(scrollY - y) >= 1;
}

// The panel with the last move opens above the move box, and would push it off a phone's screen.
// Both are brought into view, with the position if there is room for it (a phone keyboard leaves none).
function showBox() {
  if (visible && !E.last.hidden) showWhole([E.last, E.form], E.stage);
}

// The moves played in the puzzle so far, to be heard.
const sinceText = ({ p, solver: { played } }) => (played.length ? `Played since: ${L.spokenLine(p.fen, played.map(x => x.san))} ` : '');

function readAloud() {
  const c = cur, p = c.p, s = c.solver;
  const parts = [];
  if (c.seq) {
    parts.push(`The moves: ${L.spokenLine(L.startOf(p), p.moves)}`);
    if (c.showPieces) parts.push(positionToText(p.fen).words);
  } else {
    parts.push(positionToText(p.fen).words);
  }
  parts.push(`${sinceText(c)}${L.goalText(p.goal, s.side, s.movesLeft)}.`);
  speakNow(parts.join(' '));
}

function showSolution() {
  const c = cur;
  if (!c || c.phase !== 'solve') return;
  gen++;
  c.busy = false;
  c.solver.reveal();
  finish(false);
}

// ---------------------------------------------------------------- click to move

function onSquare(sq) {
  const c = cur;
  if (!c || c.phase !== 'solve' || c.busy || c.peeking) return;
  const v = viewMode();
  const pc = c.solver.chess.get(sq), own = !!pc && pc.color === c.solver.side;
  if (!c.selected) {
    // On the empty board any square can be picked: knowing where the pieces are is the exercise.
    if (own || v === 'empty') { c.selected = sq; renderBoard(); }
    return;
  }
  if (sq === c.selected) { c.selected = null; renderBoard(); return; }
  if (own) { c.selected = sq; renderBoard(); return; }
  clickMove(c.selected, sq);
}

async function clickMove(from, to) {
  const c = cur;
  c.selected = null;
  const moves = c.solver.chess.moves({ square: from, verbose: true }).filter(m => m.to === to);
  if (!moves.length) {
    renderBoard();
    if (viewMode() === 'board') return; // pieces in view: a stray click just deselects
    countWrong();
    setMsg(`${from} to ${to} is not a legal move.`, 'bad');
    renderSolve();
    return;
  }
  let promotion;
  if (moves.some(m => m.promotion)) {
    promotion = await modal({
      title: 'Promote the pawn', html: `<p>Choose the new piece on ${esc(to)}.</p>`,
      actions: [{ label: 'Queen', primary: true, value: 'q' }, { label: 'Rook', value: 'r' }, { label: 'Bishop', value: 'b' }, { label: 'Knight', value: 'n' }],
    });
    if (cur !== c || c.phase !== 'solve') return;
    if (!promotion) { renderBoard(); return; }
  }
  tryMove({ from, to, promotion });
}

// ---------------------------------------------------------------- keyboard

function onKey(e) {
  if (!visible || screen !== 'set' || !cur) return;
  if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
  if (document.querySelector('.modal-back')) return;
  const t = e.target, tag = t?.tagName || '';
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(tag) || t?.isContentEditable;
  const onControl = /^(BUTTON|A|SUMMARY)$/.test(tag);
  const k = e.key;
  if (k === 'Escape') {
    if (!E.peek.hidden) E.peek.hidden = true;
    if (cur.selected) { cur.selected = null; renderBoard(); }
    return;
  }
  if (typing || E.grid.contains(t)) return;
  if (cur.phase === 'listen') {
    if ((k === ' ' || k === 'Enter') && onControl) return; // the focused button handles it
    const map = {
      ' ': () => (pace() === 'manual' ? listenStep(1) : togglePlay()),
      Enter: () => listenStep(1),
      ArrowRight: () => listenStep(1),
      ArrowLeft: () => listenStep(-1),
      r: () => restartListening(), R: () => restartListening(),
      a: () => toQuestion(), A: () => toQuestion(),
    };
    if (map[k]) { e.preventDefault(); map[k](); }
    return;
  }
  if (cur.phase === 'solve') {
    if (k === 'Enter' && !onControl) { e.preventDefault(); focusInput(true); return; }
    // Typing a move while the focus is elsewhere: send it to the move box.
    if (k.length === 1 && k !== ' ' && /[\w=+#-]/.test(k) && !cur.busy) focusInput(true);
    return;
  }
  if (k === 'Enter' && !onControl && !e.repeat) { e.preventDefault(); goNext(); }
}

// ---------------------------------------------------------------- voice

let saidCount = 0; // calls of say() and speakNow(), so submitSpoken can tell whether an answer spoke for itself
function say(text) {
  saidCount++;
  if (!text || store.prefs.voice === false || !speech.canSpeak()) return Promise.resolve();
  return speech.speak(text, { rate: store.prefs.voiceRate || 1 });
}

// "Read aloud" is an explicit request: speak even when automatic speech is off.
function speakNow(text) {
  saidCount++;
  if (!text || !speech.canSpeak()) return Promise.resolve();
  const was = speech.enabled;
  speech.enabled = true; // speak() checks the switch synchronously
  const p = speech.speak(text, { rate: store.prefs.voiceRate || 1 });
  speech.enabled = was;
  return p;
}

function setVoice(on) {
  store.setPref('voice', !!on);
  speech.enabled = !!on;
  if (!on) speech.stopSpeaking();
}

function updateSpeech() {
  if (!E.voiceWrap) return;
  E.voiceWrap.hidden = !speech.canSpeak();
  E.mic.hidden = !speech.canListen();
  if (visible && cur?.phase === 'solve') renderSolve();
}

function toggleListening() {
  if (speech.listening) { speech.stopListening(); setMic(false); return; }
  const from = scrollY;
  // Must stay synchronous: speech.listen needs the click's user gesture.
  const ok = speech.listen({
    onPartial: t => showHeard(t, false),
    onFinal: (t, alts) => { showHeard(t, true); setMic(false); submitSpoken(t, alts); },
    onState: (state, reason) => {
      setMic(state === 'listening');
      if (state !== 'listening' && reason === 'no-speech') setMsg('Nothing heard. Press Speak and say a move.', '', from);
      else if (state !== 'listening' && reason && !/^(stopped|ended|end|done|aborted)$/.test(reason)) setMsg('Voice input stopped.', '', from);
    },
  });
  if (ok) setMic(true);
  else setMsg('Voice input could not start here.', 'bad');
}

function setMic(on) {
  E.mic.setAttribute('aria-pressed', String(!!on));
  E.mic.textContent = on ? 'Listening' : 'Speak';
}

function showHeard(text, final) {
  E.heard.hidden = !text;
  E.heard.textContent = final ? `Heard: “${text}”` : `Hearing: ${text}`;
}

function stopVoiceInput() {
  if (speech?.listening) speech.stopListening();
  if (E.mic) { setMic(false); E.heard.hidden = true; }
}

// Cancel everything that runs on its own: listening timer, reply delay, speech, voice input.
function stopWork() {
  gen++;
  clearTimeout(listenTimer);
  speech?.stopSpeaking();
  stopVoiceInput();
  if (E.peek) E.peek.hidden = true;
  if (cur) { cur.playing = false; settleReply(cur); }
}
