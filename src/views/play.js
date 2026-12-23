// Play blind: games and endgame drills against the computer, with as much of the board hidden
// as the player chooses (BLIND_LEVELS). Setup screen -> game screen -> result with review.
// Rules, texts and other pure helpers live in ./play-logic.js.
// In the app one setup screen serves games and endgames (#play-mode switches). On the website games
// are the page /play/ and each ending a page of its own, without the switch, the other's options and
// the ending cards; an unfinished game is resumed on its own page.
import { Chess } from 'chess.js';
import { Board } from '../lib/board.js';
import { esc, anew, setOff, isOff, steadyPress, atFirstTouch, pick, sleep, fmtClock, toast, modal } from '../lib/ui.js';
import { ENDGAMES, GAME_SETUPS, BLIND_LEVELS } from '../lib/curriculum.js';
import { createEngine, LEVELS } from '../lib/engine-client.js';
import { sanToWords, pieceList, positionToText } from '../lib/movetext.js';
import { onSite, hrefFor } from '../lib/links.js';
import { OPENINGS } from '../data/openings.js';
import ENDGAME_DATA from '../data/endgames.json' with { type: 'json' };
import * as L from './play-logic.js';

const THINK_MS = 500;      // minimum "thinking" time, so a reply never lands unnoticed
const PEEK_MS = 3000;
const QUIZ_EVERY = 10;     // board check after every 10 of the player's moves
const SETUP_NOTES = {
  pawns: 'Kings and 16 pawns. The best place to start.',
  rooks: 'Rooks join the pawns. Castling is allowed.',
  minors: 'Knights and bishops with the pawns. No queens or rooks.',
  full: 'The normal start. The computer opens from a book.',
};
const VEIL_TEXT = { 3: 'Board hidden', 4: 'Fully blind' };

let ctx, store, speech;
let engine = null;
let els = null;
let form = null;            // setup choices (mirrored in store prefs)
let game = null;            // the current or last game
let screen = 'setup';       // 'setup' | 'game'
let previewBoard = null, board = null;
let pendingResume = null;   // unfinished game saved in prefs, before a reload or by another tab
let seen = null;            // what was saved there when this page last wrote or read it (savedNow)
let visible = false;
let here = null;            // website: what this page is for, 'game' or an ending's id
let clockIv = null;
let seq = 0;
const nextEnd = {}, lastEndFen = {};

const levelList = () => (Array.isArray(LEVELS) && LEVELS.length ? LEVELS : [1, 2, 3, 4, 5, 6, 7, 8].map(level => ({ level, name: '', desc: '' })));
const levelInfo = n => levelList().find(l => l.level === n) || { level: n, name: '', desc: '' };
const topLevel = () => Math.max(...levelList().map(l => l.level));
const coarse = () => matchMedia('(pointer: coarse)').matches;
const sideName = c => (c === 'w' ? 'White' : 'Black');
const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
const getEngine = () => (engine ||= createEngine());
// Endgame defender: level 6 (0.7 s a move) defends almost as well as level 8 (KQK 34/40
// optimal and every move within 2 plies; KRK 39/40; KPK exact through the bitbase) and
// keeps the drill snappy.
const ENDGAME_LEVEL = 6;
let engineBusy = false;
// Abandon a search that is still running (new game, resignation, leaving the game) so the
// next request does not queue behind it. Only while busy: stop() restarts the worker.
function stopEngine() {
  if (!engineBusy || !engine) return;
  engineBusy = false;
  try { engine.stop(); } catch { /* ignore */ }
}
// The computer's opening book (see L.bookIndex). Indexing it takes a few hundred milliseconds
// of main-thread work, so it is done in short slices while the browser is idle after the view
// first shows: neither the setup screen nor the first computer move of a full game freezes.
const book = L.bookIndex(OPENINGS);
const BOOK_SLICE_MS = 8;
let bookQueued = false;
function warmBook() {
  if (bookQueued || book.done) return;
  bookQueued = true;
  const later = typeof requestIdleCallback === 'function' ? fn => requestIdleCallback(fn, { timeout: 1000 }) : fn => setTimeout(fn, 50);
  const slice = () => {
    const end = performance.now() + BOOK_SLICE_MS;
    while (book.step() && performance.now() < end) { /* next line */ }
    if (!book.done) later(slice);
  };
  later(slice);
}
// A full game started before the book was ready: finish it now, still in short slices.
async function bookReady() {
  let end = performance.now() + BOOK_SLICE_MS;
  while (book.step()) {
    if (performance.now() > end) { await sleep(0); end = performance.now() + BOOK_SLICE_MS; }
  }
}

// ---------------------------------------------------------------- lifecycle

export function init(c) {
  ctx = c; store = c.store; speech = c.speech;
  els = grab();
  loadForm();
  buildSetupControls();
  previewBoard = new Board(els.preview, { coords: true, mode: 'pieces', label: 'Preview of the board you will see' });
  bindSetup();
  bindGame();
  speech.onAvailability(updateSpeechControls);
  speech.ready?.then?.(updateSpeechControls);
  store.onChange(() => { if (visible && screen === 'setup') renderEndingStatus(); });
  const raw = store.prefs['play.current'];
  const saved = L.cleanSaved(raw);
  seen = savedNow();
  if (saved && !saved.over) pendingResume = saved;
  else if (raw) save(null);
  document.addEventListener('keydown', onKeyDown);
  addEventListener('pagehide', leave);
  addEventListener('storage', catchUp);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') catchUp(); });
}

// params: { id } opens that ending's setup, { mode: 'game' } the games' setup. resume: go on with
// the unfinished game at once (the website, after Resume on another page). back: the browser brought
// the page back as it was left (website), with the game that was on it.
export function show(params = {}) {
  catchUp();
  visible = true;
  warmBook();
  form.voice = store.prefs.voice !== false;
  const id = params?.id;
  if (onSite() && (id || params?.mode)) here = id || 'game';
  if (params?.back && screen === 'game' && game) { showGame(false); return; }
  if (id && ENDGAMES[id]) {
    form.mode = 'endgame'; form.ending = id;
    store.setPref('play.mode', 'endgame'); store.setPref('play.ending', id);
    screen = 'setup';
  } else if (params?.mode === 'game') {
    // A button for a blind game (data-mode="game", e.g. the guide's 'Play a blind game'): the Game
    // tab, whatever was played last. A game still going is not lost: the Resume panel offers it.
    form.mode = 'game';
    store.setPref('play.mode', 'game');
    screen = 'setup';
  }
  if (screen === 'game' && game) showGame(false);
  else showSetup(false);
  if (params?.resume && unfinished()) resumeGame();
}

export function hide() {
  leave();
  visible = false;
  stopClock();
  stopVoiceInput();
  speech.stopSpeaking();
}

export function snapshot() {
  return { screen, form: { ...form }, game: game ? snapshotOf(game) : null };
}

export function restore(state) {
  if (!state || typeof state !== 'object') return;
  hush();
  if (state.form) applyForm(state.form);
  const s = L.cleanSaved(state.game);
  if (s) {
    game = gameFrom(s);
    pendingResume = null;
    screen = state.screen === 'game' ? 'game' : 'setup';
  }
}

// A restored page comes back without anything done by the learner: nothing takes the focus until
// they press a key or touch the page (a framed page may not take it without that, and on a phone
// it would open the keyboard). The game shown, or the computer's reply in it, waits for them.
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
    setup: 'play-setup', gameEl: 'play-game', resume: 'play-resume', resumeText: 'play-resume-text', resumeGo: 'play-resume-go', resumeDrop: 'play-resume-drop',
    mode: 'play-mode', gameOpts: 'play-game-opts', endOpts: 'play-end-opts', setups: 'play-setups', colors: 'play-colors', levels: 'play-levels',
    levelDesc: 'play-level-desc', endings: 'play-endings', blinds: 'play-blinds', voiceRow: 'play-voice-row', voiceOpt: 'play-voice-opt',
    quizRow: 'play-quiz-row', quizOpt: 'play-quiz-opt', quizNote: 'play-quiz-note', start: 'play-start', preview: 'play-preview', previewCap: 'play-preview-cap',
    title: 'play-title', chips: 'play-chips', clock: 'play-clock', voice: 'play-voice', voiceWrap: 'play-voice-wrap',
    left: 'play-left', right: 'play-right', board: 'play-board',
    review: 'play-review', rvStart: 'play-rv-start', rvBack: 'play-rv-back', rvNext: 'play-rv-next', rvEnd: 'play-rv-end', rvPos: 'play-rv-pos',
    result: 'play-result', resKind: 'play-res-kind', resTitle: 'play-res-title', resDetail: 'play-res-detail', stats: 'play-stats', resAids: 'play-res-aids',
    again: 'play-again', settings: 'play-settings', copy: 'play-copy',
    last: 'play-last', lastLabel: 'play-last-label', lastSan: 'play-last-san', lastWords: 'play-last-words', live: 'play-live', repeat: 'play-repeat',
    goal: 'play-goal', goalText: 'play-goal-text', goalBar: 'play-goal-bar', goalMeta: 'play-goal-meta',
    quiz: 'play-quiz', quizLast: 'play-quiz-last', quizText: 'play-quiz-text', quizSkip: 'play-quiz-skip',
    form: 'play-form', inputLabel: 'play-input-label', entryGoal: 'play-entry-goal', input: 'play-input', mic: 'play-mic', submit: 'play-submit',
    heard: 'play-heard', feedback: 'play-feedback', why: 'play-why', hint: 'play-hint',
    tools: 'play-tools', aids: 'play-aids', counts: 'play-counts', aidOut: 'play-aid-out',
    movesBox: 'play-moves-box', moves: 'play-moves', foot: 'play-foot', resign: 'play-resign', newGame: 'play-new',
  };
  const out = {};
  for (const [k, id] of Object.entries(ids)) out[k] = q(id);
  return out;
}

// ---------------------------------------------------------------- setup screen

function loadForm() {
  const p = store.prefs;
  const lv = levelList().map(l => l.level);
  form = {
    mode: p['play.mode'] === 'endgame' ? 'endgame' : 'game',
    setup: GAME_SETUPS[p.setup] ? p.setup : 'pawns',   // on a first visit the start the page recommends
    color: ['white', 'black', 'random'].includes(p.color) ? p.color : 'white',
    level: lv.includes(+p.level) ? +p.level : (lv.includes(3) ? 3 : lv[0]),
    blind: p.blind == null ? null : L.clampBlind(p.blind),   // null until a view is chosen, see viewOf
    voice: p.voice !== false,
    quiz: p['play.quiz'] !== false,
    ending: ENDGAMES[p['play.ending']] ? p['play.ending'] : 'kqk',
  };
}

// The chosen view of the board. Until there is one: dots for a game, and an empty board for an
// ending with its three pieces.
const viewOf = f => f.blind ?? (f.mode === 'game' ? 1 : 2);

function applyForm(f) {
  if (f.mode === 'game' || f.mode === 'endgame') form.mode = f.mode;
  if (GAME_SETUPS[f.setup]) form.setup = f.setup;
  if (['white', 'black', 'random'].includes(f.color)) form.color = f.color;
  if (levelList().some(l => l.level === +f.level)) form.level = +f.level;
  if (f.blind != null) form.blind = L.clampBlind(f.blind);
  if (typeof f.quiz === 'boolean') form.quiz = f.quiz;
  if (ENDGAMES[f.ending]) form.ending = f.ending;
}

function saveForm() {
  const p = { 'play.mode': form.mode, setup: form.setup, color: form.color, level: form.level, blind: form.blind, 'play.quiz': form.quiz, 'play.ending': form.ending };
  for (const [k, v] of Object.entries(p)) if (v !== null) store.setPref(k, v);
}

function buildSetupControls() {
  const fill = (el, html) => { if (el) el.innerHTML = html; };
  fill(els.setups, Object.entries(GAME_SETUPS).map(([id, s]) =>
    `<button type="button" class="play-card" data-setup="${esc(id)}" aria-pressed="false"><b>${esc(s.name)}</b><span>${esc(SETUP_NOTES[id] || '')}</span></button>`).join(''));
  fill(els.levels, levelList().map(l =>
    `<button type="button" data-level="${esc(l.level)}" aria-pressed="false" aria-label="Level ${esc(l.level)}${l.name ? ': ' + esc(l.name) : ''}">${esc(l.level)}</button>`).join(''));
  fill(els.endings, Object.entries(ENDGAMES).map(([id, e]) =>
    `<button type="button" class="play-card" data-ending="${esc(id)}" aria-pressed="false"><b>${esc(e.name)}</b><span>${esc(e.blurb)}</span><span class="play-card-status" data-status="${esc(id)}"></span></button>`).join(''));
  fill(els.blinds, BLIND_LEVELS.map(b =>
    `<button type="button" class="play-card" data-blind="${esc(b.id)}" aria-pressed="false"><b>${esc(b.name)}</b><span>${esc(b.desc)}</span></button>`).join(''));
}

function bindSetup() {
  const choose = (container, key, apply) => container?.addEventListener('click', e => {
    const b = e.target.closest(`[data-${key}]`);
    if (!b || !container.contains(b)) return;
    apply(b.dataset[key]);
    saveForm();
    renderSetup();
  });
  choose(els.mode, 'mode', v => { form.mode = v; });
  choose(els.setups, 'setup', v => { form.setup = v; });
  choose(els.colors, 'color', v => { form.color = v; });
  choose(els.levels, 'level', v => { form.level = +v; });
  choose(els.endings, 'ending', v => { form.ending = v; });
  choose(els.blinds, 'blind', v => { form.blind = L.clampBlind(v); });
  els.voiceOpt.addEventListener('change', () => setVoice(els.voiceOpt.checked));
  els.quizOpt.addEventListener('change', () => { form.quiz = els.quizOpt.checked; saveForm(); });
  els.start.addEventListener('click', startFromForm);
  els.resumeGo.addEventListener('click', resumeGame);
  els.resumeDrop.addEventListener('click', abandonUnfinished);
}

function pressed(container, key, value) {
  if (container) for (const b of container.querySelectorAll(`[data-${key}]`)) b.setAttribute('aria-pressed', String(b.dataset[key] === String(value)));
}

function renderSetup() {
  pressed(els.mode, 'mode', form.mode);
  if (els.gameOpts) els.gameOpts.hidden = form.mode !== 'game';
  if (els.endOpts) els.endOpts.hidden = form.mode !== 'endgame';
  pressed(els.setups, 'setup', form.setup);
  pressed(els.colors, 'color', form.color);
  pressed(els.levels, 'level', form.level);
  const li = levelInfo(form.level);
  if (els.levelDesc) els.levelDesc.textContent = [li.name, li.desc].filter(Boolean).join('. ').replace(/\.\.$/, '.') || `Level ${form.level} of ${topLevel()}.`;
  pressed(els.endings, 'ending', form.ending);
  const blind = viewOf(form);
  pressed(els.blinds, 'blind', blind);
  els.voiceOpt.checked = form.voice;
  els.quizOpt.checked = form.quiz;
  els.quizOpt.disabled = blind < 2;
  els.quizRow.classList.toggle('off', blind < 2);
  els.quizRow.hidden = form.mode !== 'game';
  els.quizNote.textContent = blind < 2 ? `(from ${BLIND_LEVELS[2].name.toLowerCase()} up)` : '';
  els.start.textContent = form.mode === 'game' ? 'Start the game' : `Start: ${ENDGAMES[form.ending].name.toLowerCase()}`;
  renderEndingStatus();
  renderPreview();
  renderResume();
  updateSpeechControls();
}

function renderEndingStatus() {
  const games = store.games();
  for (const el of els.setup.querySelectorAll('[data-status]')) {
    const tries = games.filter(g => g.kind === 'endgame' && g.id === el.dataset.status && g.result !== 'abort');
    const won = tries.some(g => g.result === 'win');   // not how often: the store lets old games go
    el.textContent = won ? 'Solved' : tries.length ? `${plural(tries.length, 'try', 'tries')}, not solved yet` : '';
    el.classList.toggle('ok', won);
  }
}

function endgameFor(id) { return (nextEnd[id] ||= L.pickEndgame(id, ENDGAME_DATA?.[id], { avoid: lastEndFen[id] })); }
function takeEndgame(id) { const p = endgameFor(id); nextEnd[id] = null; lastEndFen[id] = p.fen; return p; }

function renderPreview() {
  const fen = form.mode === 'game' ? GAME_SETUPS[form.setup].fen : endgameFor(form.ending).fen;
  previewBoard.setOrientation(form.mode === 'game' && form.color === 'black' ? 'black' : 'white');
  previewBoard.setPosition(fen);
  const blind = viewOf(form), v = L.viewFor(blind);
  previewBoard.setMode(v.mode);
  previewBoard.setVeil(v.veil ? VEIL_TEXT[blind] : false);
  const b = BLIND_LEVELS[blind];
  els.previewCap.textContent = `${b.name}: ${b.desc}`;
}

function unfinished() {
  if (game && !game.over) return snapshotOf(game);
  return pendingResume;
}

function describeSaved(s) {
  const what = s.kind === 'endgame' ? ENDGAMES[s.ending]?.name : GAME_SETUPS[s.setup]?.name || 'Game';
  const n = L.countMovesBy(s.startFen, s.sans.length, s.color);
  const parts = [what];
  if (s.kind === 'game') parts.push(`you play ${sideName(s.color)}`);
  parts.push(BLIND_LEVELS[s.blind].name.toLowerCase(), `${plural(n, 'move')} played`);
  return parts.join(', ') + '.';
}

function renderResume() {
  const s = unfinished();
  els.resume.hidden = !s;
  if (s) els.resumeText.textContent = describeSaved(s);
}

function setVoice(on) {
  form.voice = !!on;
  store.setPref('voice', form.voice);
  speech.enabled = form.voice;
  if (!form.voice) speech.stopSpeaking();
  els.voiceOpt.checked = form.voice;
  els.voice.checked = form.voice;
  if (game && screen === 'game') renderLast();
}

function updateSpeechControls() {
  const speak = speech.canSpeak(), listen = speech.canListen();
  els.voiceRow.hidden = !speak;
  els.voiceWrap.hidden = !speak;
  els.mic.hidden = !listen;
  if (game && screen === 'game') { renderLast(); renderEntry(); }
}

function showSetup(scroll = true) {
  screen = 'setup';
  stopClock();
  stopVoiceInput();
  els.gameEl.hidden = true;
  els.setup.hidden = false;
  tell('');
  renderSetup();
  if (scroll) { window.scrollTo({ top: 0 }); els.start.focus({ preventScroll: true }); }
}

// ---------------------------------------------------------------- starting, resuming, leaving

// Every new game takes the place of the unfinished one, this page's or another tab's: with moves in it, only when
// asked. -> true, false (keep that game) or null (the question was closed)
async function makeRoom() {
  catchUp();
  let u = unfinished();
  if (u && L.countMovesBy(u.startFen, u.sans.length, u.color) > 0) {
    const ok = await modal({
      title: 'Start a new game?', html: `<p>You have an unfinished game: ${esc(describeSaved(u))}</p><p>It will be recorded as abandoned.</p>`,
      actions: [{ label: 'Keep it', value: false }, { label: 'Start a new game', danger: true, value: true }],
    });
    if (!ok) return ok;
    catchUp();
    u = unfinished();   // another tab may have gone on with it, or ended it, meanwhile
  }
  if (u) recordAbort(u);
  if (game && !game.over) game = null;
  pendingResume = null;
  return true;
}

async function startFromForm() {
  saveForm();
  if (!await makeRoom()) return;
  if (form.mode === 'endgame') {
    const pos = takeEndgame(form.ending);
    startNew({ kind: 'endgame', ending: form.ending, fen: pos.fen, best: pos.moves, blind: viewOf(form), color: 'w', level: Math.min(ENDGAME_LEVEL, topLevel()), quiz: false });
  } else {
    startNew({ kind: 'game', setup: form.setup, fen: GAME_SETUPS[form.setup].fen, color: L.resolveColor(form.color), level: form.level, blind: viewOf(form), quiz: form.quiz });
  }
}

function startNew(o) {
  stopEngine();
  stopVoiceInput();
  speech.stopSpeaking();
  const chess = new Chess(o.fen);
  const blind = L.clampBlind(o.blind);
  game = {
    id: ++seq, ver: 0, kind: o.kind, setup: o.setup || null, ending: o.ending || null, startFen: chess.fen(), chess,
    color: o.color, level: o.level, blind, quiz: !!o.quiz && blind >= 2,
    best: o.best ?? null, limit: o.kind === 'endgame' ? L.endgameLimit(o.ending, o.best) : null,
    counters: L.newCounters(), inBook: o.kind === 'game' && o.setup === 'full', lastQuizAt: 0, quizQ: null,
    elapsed: 0, since: null, over: null, recorded: false, review: null,
    thinking: false, selected: null, aidOut: null, peeking: false, msg: null, why: null, voiceMove: null,
  };
  showGame(true);
  announceStart();
}

function gameFrom(s) {
  const chess = L.replay(s.startFen, s.sans);
  if (!chess) return null;
  return {
    id: ++seq, ver: 0, kind: s.kind, setup: s.setup, ending: s.ending, startFen: s.startFen, chess, color: s.color,
    level: s.level, blind: s.blind, quiz: s.quiz && s.blind >= 2, best: s.best,
    limit: s.kind === 'endgame' ? (s.limit || L.endgameLimit(s.ending, s.best)) : null,
    counters: s.counters, inBook: s.inBook, lastQuizAt: s.lastQuizAt, quizQ: s.quizQ, elapsed: s.elapsed, since: null,
    over: s.over, recorded: s.recorded || !!s.over, review: s.over ? Math.min(s.review ?? s.sans.length, s.sans.length) : null,
    thinking: false, selected: null, aidOut: null, peeking: false, msg: null, why: null, voiceMove: null,
  };
}

function snapshotOf(g) {
  return {
    v: 1, kind: g.kind, setup: g.setup, ending: g.ending, startFen: g.startFen, sans: g.chess.history(), color: g.color,
    level: g.level, blind: g.blind, quiz: g.quiz, best: g.best, limit: g.limit, counters: { ...g.counters }, inBook: g.inBook,
    lastQuizAt: g.lastQuizAt, quizQ: g.quizQ, elapsed: elapsedOf(g), over: g.over, review: g.review, recorded: g.recorded,
  };
}

function resumeGame() {
  catchUp();
  const s = unfinished();
  if (!s) return;   // another tab has just ended it, and it is no longer offered
  if (here && here !== (s.kind === 'endgame' ? s.ending : 'game')) {
    persist();
    location.href = `${hrefFor({ view: 'play', id: s.kind === 'endgame' ? s.ending : null })}#resume`;
    return;
  }
  if (game && !game.over) { showGame(true); return; }
  const g = pendingResume && gameFrom(pendingResume);
  pendingResume = null;
  if (!g) { save(null); toast('That game could not be restored.', { kind: 'bad' }); renderSetup(); return; }
  game = g;
  showGame(true);
}

function recordAbort(s) {
  if (L.countMovesBy(s.startFen, s.sans.length, s.color) < 1) return;
  store.recordGame(L.buildRecord({
    kind: s.kind, id: s.kind === 'endgame' ? s.ending : s.setup, level: s.level, blind: s.blind, color: s.color,
    result: 'abort', counters: s.counters, plies: s.sans.length, secs: s.elapsed,
  }));
}

function abandonUnfinished() {
  stopEngine();
  const s = unfinished();
  if (s) recordAbort(s);
  if (game && !game.over) game = null;
  pendingResume = null;
  save(null);
  renderSetup();
  els.start.focus();
}

async function leaveGame() {
  const g = game;
  if (g && !g.over && playerMovesOf(g) > 0) {
    const ok = await modal({
      title: 'Leave this game?', html: '<p>It will be recorded as abandoned.</p>',
      actions: [{ label: 'Keep playing', value: false }, { label: 'Leave the game', danger: true, value: true }],
    });
    if (!ok || game !== g) { focusInput(); return; }
    recordAbort(snapshotOf(g));
  }
  if (g && !g.over) { stopEngine(); save(null); game = null; }
  showSetup();
}

async function playAgain() {
  const g = game;
  if (!g) return;
  const free = await makeRoom();
  if (free === false) { showSetup(); els.resumeGo.focus({ preventScroll: true }); }   // to the game that was kept
  if (!free) return;
  if (g.kind === 'endgame') {
    lastEndFen[g.ending] = g.startFen;
    const pos = takeEndgame(g.ending);
    startNew({ kind: 'endgame', ending: g.ending, fen: pos.fen, best: pos.moves, blind: g.blind, color: 'w', level: g.level, quiz: false });
  } else {
    const color = form.color === 'random' ? L.resolveColor('random') : g.color;
    startNew({ kind: 'game', setup: g.setup, fen: GAME_SETUPS[g.setup]?.fen || g.startFen, color, level: g.level, blind: g.blind, quiz: g.quiz });
  }
}

// ---------------------------------------------------------------- game screen

function showGame(fresh) {
  screen = 'game';
  els.setup.hidden = true;
  els.gameEl.hidden = false;
  if (!board || board.gameId !== game.id) buildBoard();
  renderGame();
  if (!game.over) startClock();
  if (fresh) scrollToGame();
  if (game.over) { if (fresh) els.result.focus({ preventScroll: true }); }
  else if (fresh && coarse() && !quiet && visible) els.title.focus({ preventScroll: true });   // the button that was pressed is gone
  else focusInput();
  maybeComputerMove();
  persist();
}

function buildBoard() {
  board?.destroy();
  board = new Board(els.board, { orientation: game.color === 'b' ? 'black' : 'white', coords: true, mode: 'pieces', onSquare, label: 'Game board' });
  board.gameId = game.id;
}

// To the top of the page where the board, the last move and the move box are whole there, else to the game, and on to
// them if they are still too low. On a phone always to the game.
function scrollToGame() {
  const phone = matchMedia('(max-width: 879px), (max-height: 479px)').matches, y = window.scrollY;
  const boxes = phone ? [els.form] : [els.board, els.last, els.form];
  if (!phone && boxes.every(el => el.getBoundingClientRect().bottom + y <= innerHeight)) { window.scrollTo({ top: 0 }); return; }
  window.scrollTo({ top: els.gameEl.getBoundingClientRect().top + y - headerBottom() - 8 });
  for (const el of boxes) reveal(el);
  // The move box sticks to the bottom of a phone's screen and covers what does not fit above it: the last move, or the
  // start position of an ending, which stands nowhere else. The board stays whole.
  if (!phone || getComputedStyle(els.form).position !== 'sticky') return;
  const form = els.form.getBoundingClientRect();
  if (els.last.getBoundingClientRect().right <= form.left) return;   // side by side, with a hidden board
  const under = els.lastWords.getBoundingClientRect().bottom - form.top;
  if (under > 0) window.scrollBy(0, Math.min(under, Math.max(0, els.board.getBoundingClientRect().top - headerBottom())));
}

// Scrolls no further than it takes to have a box on the screen, and never its top under the sticky site header. Worked
// out (L.revealScroll) rather than left to scrollIntoView, which adds the page's scroll padding for that header and then
// aligned the move box by its top, leaving the input off screen. -> px scrolled
function reveal(el, gap = 0) {
  const dy = L.revealScroll(el.getBoundingClientRect(), { top: headerBottom() + gap, height: innerHeight - gap });
  if (dy) window.scrollBy(0, dy);
  return dy;
}
function headerBottom() {
  const head = document.querySelector('.top');
  return head && getComputedStyle(head).position === 'sticky' ? head.offsetHeight : 0;
}

// Verbose history, cached per change of the game.
function histOf(g) {
  if (g._hv !== g.ver || !g._h) { g._h = g.chess.history({ verbose: true }); g._hv = g.ver; }
  return g._h;
}
const playerMovesOf = g => L.countMovesBy(g.startFen, histOf(g).length, g.color);
const isPlayerTurn = (g = game) => !!g && !g.over && g.chess.turn() === g.color;

function renderGame() {
  const g = game;
  if (!g || !els) return;
  els.gameEl.classList.toggle('is-over', !!g.over);
  els.gameEl.dataset.blind = String(g.blind);
  renderHead();
  placeLast();
  applyBoardView();
  renderBoard();
  renderLast();
  renderGoal();
  renderQuiz();
  renderEntry();
  renderAids();
  renderAidOut();
  renderMoves();
  renderResult();
  renderReview();
  els.foot.hidden = !!g.over;
}

function renderHead() {
  const g = game;
  const chips = [];
  if (g.kind === 'game') {
    els.title.textContent = GAME_SETUPS[g.setup]?.name || 'Game';
    chips.push(`You play ${sideName(g.color)}`);
    const li = levelInfo(g.level);
    chips.push(`Computer level ${g.level}${li.name ? ': ' + li.name : ''}`);
  } else {
    els.title.textContent = ENDGAMES[g.ending].name;
    chips.push('You play White', 'Computer at full strength');
  }
  chips.push(BLIND_LEVELS[g.blind].name);
  if (g.quiz) chips.push('Board checks on');
  els.chips.textContent = chips.join(' · ');
  els.voice.checked = form.voice;
  updateClock();
}

// At levels 3–4 the big last move sits under the veil (left); otherwise it heads the right column.
function placeLast() {
  const left = game.blind >= 3 && !game.over;
  els.left.classList.toggle('compact', left);
  if (left && els.last.parentNode !== els.left) els.left.insertBefore(els.last, els.review);
  if (!left && els.last.parentNode !== els.right) els.right.insertBefore(els.last, els.goal);
}

function applyBoardView() {
  if (!board) return;
  if (game.over) { board.setVeil(false); board.setMode('pieces'); board.setOnSquare(null); return; }
  if (game.peeking) return; // Board.peek restores mode and veil itself
  const v = L.viewFor(game.blind);
  board.setMode(v.mode);
  board.setVeil(v.veil ? VEIL_TEXT[game.blind] : false);
  board.setOnSquare(v.clickable ? onSquare : null);
}

function renderBoard() {
  const g = game;
  if (!board) return;
  if (g.over) { showReviewPly(); return; }
  board.setPosition(g.chess.fen());
  board.clearMarks();
  const hist = histOf(g), last = hist[hist.length - 1];
  if (last) board.setLastMove(last.from, last.to);
  const v = L.viewFor(g.blind);
  if (v.checkMark && g.chess.inCheck()) board.mark(L.kingSquare(g.chess, g.chess.turn()), 'check');
  if (g.selected) {
    board.mark(g.selected, 'sel');
    if (v.targets) board.mark(L.legalTargets(g.chess, g.selected), 'target');
  }
}

function startWords(g) {
  const t = positionToText(g.startFen);
  return t.words;
}

// The last move, and the board check it opened, for screen readers: in one piece, because lines that change
// together are read in any order. The panel itself is drawn far more often than there is something new.
let told = '';
function tell(move, check = '') {
  const text = [move, check].filter(Boolean).join(' ');
  if (text === told || (move && !check && told.startsWith(move))) return;   // an answered check does not make the move new
  told = els.live.textContent = text;
}

function renderLast() {
  const g = game;
  if (!g) return;
  // While a board check is open, Say it again sits in the check panel, by the question it repeats
  // (on short screens the move box covers the last-move panel then). Moved, like placeLast: one button.
  const home = g.quizQ && !g.over ? els.quiz : els.last;
  if (els.repeat.parentNode !== home) {
    const had = document.activeElement === els.repeat;
    home.append(els.repeat);
    if (had) els.repeat.focus({ preventScroll: true });
  }
  els.last.hidden = !!g.over;
  if (g.over) { tell(''); return; }
  const hist = histOf(g), n = hist.length, last = hist[n - 1];
  let label, san = '', words = '', start = false;
  if (g.thinking) {
    label = 'Computer is thinking';
    if (last) { san = L.moveLabel(g.startFen, n - 1, last.san); words = sanToWords(last.san); }
  } else if (!last) {
    if (g.kind === 'endgame') {
      start = true;
      label = 'Start position';
      const pl = pieceList(g.startFen);
      san = `White ${pl.w.join(' ')}\nBlack ${pl.b.join(' ')}`;
      words = 'White to move.';
    } else if (isPlayerTurn(g)) {
      label = `New game. You play ${sideName(g.color)}.`;
      san = 'Your move';
      words = g.blind >= 3 ? 'Nothing has moved yet.' : '';   // one line on a phone (the panel keeps its height)
    } else {
      label = 'Computer to move';
    }
  } else {
    label = last.color === g.color ? 'You played' : 'Computer played';
    san = L.moveLabel(g.startFen, n - 1, last.san);
    words = sanToWords(last.san);
  }
  // The panel keeps one height through the game, so the move box below it does not move under the
  // learner's finger on every half-move: the move and words lines keep their room when empty
  // (play.css), an endgame keeps room for its two-line start position, and Say it again keeps its
  // row while voice is on, shown only when there is something to say again.
  els.last.classList.toggle('thinking', !!g.thinking);
  els.last.classList.toggle('start', start);
  els.last.classList.toggle('eg', g.kind === 'endgame');
  els.lastLabel.textContent = label;
  els.lastSan.textContent = san;
  // Pawn moves read the same in words ('e4'): show the words line only when it adds something.
  els.lastWords.textContent = last && words === last.san ? '' : words;
  // A board check opens in the move box, which says nothing by itself: it is told after the move it follows.
  const lines = [label, ...san.split('\n'), els.lastWords.textContent].filter(Boolean);
  tell(lines.map(t => t.replace(/[^.]$/, '$&.')).join(' '), g.quizQ ? `Board check. ${g.quizQ.text}` : '');
  const voice = speech.canSpeak() && form.voice;
  const canRepeat = voice && !g.thinking && (start || (last && last.color !== g.color));
  els.repeat.hidden = !voice;
  els.repeat.style.visibility = canRepeat ? '' : 'hidden';
}

function renderGoal() {
  const g = game;
  els.goal.hidden = g.kind !== 'endgame' || !!g.over;
  if (els.goal.hidden) return;
  const used = playerMovesOf(g);
  els.goalText.textContent = L.goalText(g.ending, g.limit);
  els.goalBar.style.width = `${Math.min(100, (used / g.limit) * 100)}%`;
  els.goalMeta.textContent = [`${used} of ${g.limit} moves used.`, L.bestText(g.ending, g.best)].filter(Boolean).join(' ');
}

function renderQuiz() {
  const g = game, q = g.quizQ;
  els.quiz.hidden = !q || !!g.over;
  if (els.quiz.hidden) return;
  // Keep 'a-pawn' on one line (non-breaking hyphen); the spoken text keeps the plain hyphen.
  els.quizText.textContent = q.text.replace(/\b([a-h])-pawn/g, '$1\u2011pawn');
  // The check also names the computer's move it follows (which may have taken the piece asked
  // about): on small screens the last-move panel is not in view while it is open. Below 880px the
  // move box, with the check in it, sticks to the bottom of the screen and covers that panel; a
  // phone held sideways has no room for both.
  const hist = histOf(g), n = hist.length, last = hist[n - 1];
  const theirs = !!last && last.color !== g.color;
  els.quizLast.hidden = !theirs;
  if (theirs) {
    const san = document.createElement('b');
    san.className = 'notation';
    san.textContent = L.moveLabel(g.startFen, n - 1, last.san);
    els.quizLast.replaceChildren('Computer played ', san);
  }
}

function renderEntry() {
  const g = game;
  els.form.hidden = !!g.over;
  els.hint.hidden = !!g.over;
  if (g.over) return;
  let label, check = false;
  if (g.quizQ) label = 'Your answer';
  else if (g.thinking || !isPlayerTurn(g)) label = 'Wait for the computer';
  else if (g.chess.inCheck()) { label = 'Your move. You are in check.'; check = true; }
  else label = 'Your move';
  els.inputLabel.textContent = label;
  els.inputLabel.classList.toggle('accent', check);
  // Endgames: the moves used, also in the move box (on a phone the goal panel can be out of view).
  els.entryGoal.hidden = g.kind !== 'endgame';
  if (g.kind === 'endgame') els.entryGoal.textContent = `${playerMovesOf(g)} of ${g.limit} moves used`;
  els.input.setAttribute('aria-describedby', g.quizQ ? 'play-quiz-text play-feedback play-hint' : 'play-feedback play-hint');
  const examples = L.moveExamples(g);
  els.input.placeholder = g.quizQ ? 'A square' : examples.slice(0, 2).join(' or ');   // short: the box shares its row with Speak and Play
  els.submit.textContent = g.quizQ ? 'Answer' : 'Play';
  const words = L.commandWords(g.blind, { repeat: speech.canSpeak() && form.voice });
  els.hint.innerHTML = g.quizQ
    ? `Type the square, for example <kbd>d1</kbd>${L.viewFor(g.blind).clickable ? ', or pick it on the board' : ''}.`
    : `Type moves like ${examples.map(m => `<kbd>${m}</kbd>`).join(' ')} and press <kbd>Enter</kbd>. Words that also work: ${words.map(w => `<kbd>${w}</kbd>`).join(' ')}.`;
  setFeedback(g.msg?.text || '', g.msg?.kind);
}

function renderAids() {
  const g = game;
  els.tools.hidden = !!g.over;
  if (g.over) return;
  const a = L.aidsFor(g.blind), c = g.counters;
  for (const b of els.aids.querySelectorAll('[data-aid]')) {
    const k = b.dataset.aid;
    b.hidden = !a[k];
    b.querySelector('.n').textContent = c[k] ? String(c[k]) : '';
    // the others show something as long as they are on; Take back does its work once
    if (k !== 'takeback') b.setAttribute('aria-pressed', String(g.aidOut === k || (k === 'peek' && g.peeking)));
    // A board check is answered from memory: no aids (or take-backs) until it is.
    setOff(b, g.quizQ);
  }
  setOff(els.aids.querySelector('[data-aid="peek"]'), g.peeking || g.quizQ);
  setOff(els.aids.querySelector('[data-aid="takeback"]'), g.thinking || g.quizQ || !L.takebackPlies(g.startFen, histOf(g).length, g.color));
  const parts = [`Illegal tries: ${c.illegal}`];
  const asked = c.quizRight + c.quizWrong;
  if (g.quiz && asked) parts.push(`Board checks: ${c.quizRight} of ${asked} right`);
  els.counts.textContent = parts.join(' · ');
}

function fmtPieces(list) {
  const pieces = list.filter(s => /^[KQRBN]/.test(s)), pawns = list.filter(s => !/^[KQRBN]/.test(s));
  return [pieces.join(', '), pawns.length ? `${pawns.length === 1 ? 'pawn' : 'pawns'} ${pawns.join(', ')}` : ''].filter(Boolean).join('; ');
}

function renderAidOut() {
  const g = game, k = g.aidOut;
  els.aidOut.hidden = !k || !!g.over;
  if (els.aidOut.hidden) { els.aidOut.textContent = ''; return; }
  if (k === 'moves') {
    const sans = histOf(g).map(m => m.san);
    els.aidOut.innerHTML = `<p class="play-aid-title">Moves so far</p><p class="notation">${esc(sans.length ? L.movetext(g.startFen, sans) : 'No moves yet.')}</p>`;
    return;
  }
  const pl = pieceList(g.chess.fen());
  const sides = k === 'mine' ? [g.color] : [g.color, g.color === 'w' ? 'b' : 'w'];
  els.aidOut.innerHTML = `<p class="play-aid-title">${k === 'mine' ? 'Your pieces' : 'All pieces'}</p>` + sides.map(c =>
    `<p class="notation"><span class="muted">${sideName(c)}${c === g.color ? ' (you)' : ''}:</span> ${esc(fmtPieces(pl[c]))}</p>`).join('');
}

function renderMoves() {
  const g = game;
  const show = !!g.over || L.viewFor(g.blind).moveList;
  els.movesBox.hidden = !show;
  if (!show) return;
  const hist = histOf(g);
  if (!hist.length) { els.moves.innerHTML = '<p class="small muted play-moves-empty">No moves yet.</p>'; return; }
  const cur = g.over ? (g.review ?? hist.length) - 1 : hist.length - 1;
  const cell = c => {
    if (!c) return '<span class="mv-empty"></span>';
    const cls = `mv${c.ply === cur ? ' cur' : ''}`;
    return g.over
      ? `<button type="button" class="${cls}" data-ply="${c.ply + 1}" aria-label="Go to ${esc(L.moveLabel(g.startFen, c.ply, c.san))}">${esc(c.san)}</button>`
      : `<span class="${cls}">${esc(c.san)}</span>`;
  };
  els.moves.innerHTML = L.moveRows(g.startFen, hist.map(m => m.san)).map(r => `<span class="n">${r.num}.</span>${cell(r.w)}${cell(r.b)}`).join('');
  const curEl = els.moves.querySelector('.cur');
  if (curEl) {
    const box = els.moves;
    const top = curEl.offsetTop, bottom = top + curEl.offsetHeight;
    if (top < box.scrollTop || bottom > box.scrollTop + box.clientHeight) box.scrollTop = Math.max(0, bottom - box.clientHeight + 8);
  }
}

function renderResult() {
  const g = game;
  els.result.hidden = !g.over;
  if (!g.over) return;
  const o = g.over, c = g.counters;
  const win = o.result === 'win';
  const kind = g.kind === 'endgame' ? (win ? 'Solved' : 'Not solved') : (win ? 'Win' : o.result === 'draw' ? 'Draw' : 'Loss');
  els.resKind.textContent = kind;
  els.resKind.className = `play-res-kind chip${win ? ' ok' : ''}`;
  els.resTitle.textContent = o.title;
  // The computer does not always hold out longest: whoever was faster than best play is not told of it.
  els.resDetail.textContent = [o.detail, g.kind === 'endgame' && win && playerMovesOf(g) >= g.best ? L.bestText(g.ending, g.best) : ''].filter(Boolean).join(' ');
  const asked = c.quizRight + c.quizWrong;
  const stats = [
    ['Your moves', String(playerMovesOf(g))],
    ['Board looks', String(L.peekCount(c))],   // the 'Aids used' line below says what they were
    ['Illegal tries', String(c.illegal)],
    ...(asked ? [['Board checks', `${c.quizRight} of ${asked}`]] : []),
    ['Time', fmtClock(Math.floor(elapsedOf(g)))],
  ];
  els.stats.innerHTML = stats.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('');
  els.resAids.textContent = `Aids used: ${L.aidSummary(c)}.`;
  els.again.textContent = g.kind === 'endgame' ? 'Try another position' : 'Play again';
}

function renderReview() {
  const g = game;
  els.review.hidden = !g.over;
  if (!g.over) return;
  const hist = histOf(g), n = hist.length, p = g.review ?? n;
  // The focus stays on the button pressed: moved to the nearest working one, it let a held Enter go on with
  // that one (Next at the end then went Back).
  for (const [b, off] of [[els.rvStart, p <= 0], [els.rvBack, p <= 0], [els.rvNext, p >= n], [els.rvEnd, p >= n]]) setOff(b, off);
  els.rvPos.textContent = p === 0 ? 'Start position' : `After ${L.moveLabel(g.startFen, p - 1, hist[p - 1].san)} · move ${p} of ${n}`;
}

function showReviewPly() {
  const g = game, hist = histOf(g), p = g.review ?? hist.length;
  const fen = p === 0 ? g.startFen : hist[p - 1].after;
  board.setPosition(fen);
  board.clearMarks();
  if (p > 0) {
    const m = hist[p - 1];
    board.setLastMove(m.from, m.to);
    if (/[+#]$/.test(m.san)) { const c = new Chess(fen); board.mark(L.kingSquare(c, c.turn()), 'check'); }
  }
}

function reviewTo(p) {
  const g = game;
  if (!g?.over) return;
  const n = histOf(g).length;
  const had = document.activeElement;
  g.review = Math.max(0, Math.min(n, p));
  showReviewPly();
  renderMoves();
  renderReview();
  keepReviewFocus(had);
}

// renderMoves replaces the move buttons: keep keyboard focus on the move list (the button of the
// position shown) instead of losing it to the page. The review buttons keep theirs (renderReview).
function keepReviewFocus(had) {
  if (!had?.dataset?.ply || had.isConnected) return;
  const to = els.moves.querySelector(`[data-ply="${game.review}"]`) || els.moves.querySelector(`[data-ply="${had.dataset.ply}"]`);
  to?.focus({ preventScroll: true });
}

function setFeedback(text, kind) {
  els.feedback.textContent = text || '';
  els.feedback.className = `feedback${kind ? ' ' + kind : ''}`;
  els.why.hidden = !game?.why || !!game.over || !!game.quizQ;
  els.why.querySelector('.n').textContent = game?.counters?.explain ? String(game.counters.explain) : '';
}
// why: the full reason behind a refused move whose message leaves it out (levels 3–4); the
// Explain button beside the message shows it. Any other message drops it.
// from: where the page was when Speak was pressed. Such a message comes by itself, seconds later, and does not fetch
// back whoever has scrolled away from the box in the meantime.
function feedback(text, kind, why = null, from = window.scrollY) {
  text = anew(els.feedback, text);
  if (game) { game.msg = text ? { text, kind } : null; game.why = text ? why : null; }
  setFeedback(text, kind);
  const box = els.input.getBoundingClientRect();
  const away = Math.abs(window.scrollY - from) > 1 && (box.top < headerBottom() || box.bottom > innerHeight);
  if (text && els.form.getClientRects().length && !away) revealEntry();   // two lines can end below a low screen
}

// ---------------------------------------------------------------- binding

function bindGame() {
  // The move box is a form, but a frame that blocks form submission (sandboxed without
  // allow-forms) never fires 'submit': Enter and the Play button send the move themselves and
  // cancel the browser's submission. 'submit' then only comes from other ways of sending a form
  // (some on-screen keyboards), and is ignored right after a move was sent, so nothing runs twice.
  els.input.addEventListener('keydown', e => {
    if (e.key !== 'Enter' || e.isComposing) return;
    e.preventDefault();
    if (!e.repeat) sendTyped();   // a held Enter sends once (it would count a refused move again and again)
  });
  els.submit.addEventListener('click', e => { e.preventDefault(); sendTyped(); });
  els.form.addEventListener('submit', e => {
    e.preventDefault();
    if (performance.now() - sentAt > 500) sendTyped();
  });
  els.mic.addEventListener('click', toggleListening);
  els.voice.addEventListener('change', () => { setVoice(els.voice.checked); focusInput(); });
  els.repeat.addEventListener('click', () => { repeatLast(); focusInput(); });
  els.why.addEventListener('click', () => { runCommand('explain'); keepFocusAfter(els.why); });
  els.quizSkip.addEventListener('click', () => { if (game?.quizQ) gradeQuiz(false); keepFocusAfter(els.quizSkip); });
  const press = steadyPress();
  els.aids.addEventListener('click', e => {
    const b = e.target.closest('[data-aid]');
    if (!b || isOff(b)) return;
    press(b, () => runCommand({ peek: 'peek', mine: 'mine', all: 'all', moves: 'moves', takeback: 'undo' }[b.dataset.aid]));
  });
  els.resign.addEventListener('click', () => press(els.resign, resign));
  els.newGame.addEventListener('click', leaveGame);
  els.again.addEventListener('click', playAgain);
  els.settings.addEventListener('click', () => showSetup());
  els.copy.addEventListener('click', copyMoves);
  const review = (b, to) => b.addEventListener('click', () => { if (!isOff(b)) reviewTo(to()); });
  review(els.rvStart, () => 0);
  review(els.rvBack, () => (game?.review ?? 0) - 1);
  review(els.rvNext, () => (game?.review ?? 0) + 1);
  review(els.rvEnd, () => Infinity);
  els.moves.addEventListener('click', e => { const b = e.target.closest('button[data-ply]'); if (b) reviewTo(+b.dataset.ply); });
  // Keep the move box focused while clicking squares with a mouse.
  els.board.addEventListener('mousedown', e => { if (!coarse() && game && !game.over) e.preventDefault(); });
}

function onKeyDown(e) {
  if (!visible || screen !== 'game' || !game) return;
  if (e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return;
  if (document.querySelector('.modal-back')) return;
  const t = e.target, tag = t?.tagName || '';
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(tag) || t?.isContentEditable;
  if (game.over) {
    if (typing) return;
    const n = histOf(game).length, p = game.review ?? n;
    const to = { ArrowLeft: p - 1, ArrowRight: p + 1, Home: 0, End: n }[e.key];
    if (to !== undefined) { e.preventDefault(); reviewTo(to); }
    return;
  }
  if (e.key === 'Escape') {
    if (game.selected) { game.selected = null; renderBoard(); }
    if (game.aidOut) { game.aidOut = null; renderAidOut(); renderAids(); }
    return;
  }
  // Typing a move while focus is elsewhere on the game screen: send it to the move box.
  if (!typing && e.key.length === 1 && /[\w=+#?-]/.test(e.key) && (t === document.body || els.gameEl.contains(t))) {
    els.input.focus({ preventScroll: true });
  }
}

function focusInput() {
  if (!visible || screen !== 'game' || !game || game.over || quiet) return;
  if (document.querySelector('.modal-back')) return;
  if (coarse() && document.activeElement !== els.input) return; // do not pop up a phone keyboard unasked
  els.input.focus({ preventScroll: true });
}

// Explain and I don’t know hide themselves once used. Where focusInput leaves the move box alone
// (touch screens), focus would drop to the page: it moves to the message the button left in the
// feedback line instead, so a screen reader goes on from there.
function keepFocusAfter(btn) {
  const a = document.activeElement;
  if (a !== btn && a !== document.body) return;
  if (btn.getClientRects().length || !els.feedback.textContent) return;
  els.feedback.focus({ preventScroll: true });
}

// ---------------------------------------------------------------- moves

let sentAt = -Infinity;   // when Enter or the Play button last sent the move box
function sendTyped() {
  sentAt = performance.now();
  submitText(els.input.value);
}

// spoken: the text came from voice input (the move is always shown back in words, and said back,
// as it may have been misheard; see submitSpoken). alternatives: the recogniser's other
// transcripts, tried only when the text names no move (L.parseSpoken).
function submitText(raw, alternatives, spoken = false) {
  const g = game;
  if (!g || g.over || screen !== 'game') return;
  const text = String(raw || '').trim();
  if (g.quizQ) { answerQuiz(text); return; }
  const cmd = L.parseCommand(text);
  if (cmd) { els.input.value = ''; runCommand(cmd); return; }
  if (!isPlayerTurn(g) || g.thinking) { feedback('Wait for the computer’s move.'); return; }
  const res = L.parseSpoken(g.chess, text, alternatives);
  const echo = spoken || !L.sanShaped(text);
  if (!res.ok) {
    const promo = res.code === 'ambiguous' ? L.promotionOnly(g.chess, res.candidates) : null;
    if (promo) { els.input.value = ''; askPromotion(promo.from, promo.to, { echo, spoken }); return; }
    if (res.code === 'illegal') { g.counters.illegal++; persist(); renderAids(); }
    // Levels 3–4: no squares in the message; the full reason waits behind Explain.
    const r = L.refusalText(res, { blind: g.blind, inCheck: g.chess.inCheck(), examples: L.moveExamples(g) });
    feedback(r.text, res.code === 'empty' ? '' : 'bad', r.full);
    els.input.select();
    return;
  }
  els.input.value = '';
  playerMove(res.move, { echo, spoken });
}

// Voice input is answered aloud as well as on screen: an eyes-free player would hear nothing
// else. The move box's reply (a refusal, help, an explanation) is said, unless the reply spoke for
// itself (Say it again, a board-check answer). A move that was played is said back together with
// the computer's answer instead (afterMove): said alone, the answer would cut it off.
function submitSpoken(text, alternatives) {
  const g = game;
  if (!g) return;
  const msg = g.msg, ver = g.ver, said = saidCount;
  submitText(text, alternatives, true);
  if (game === g && g.ver === ver && saidCount === said && g.msg && g.msg !== msg) say(g.msg.text);
}

// echo: show the move back in words with both squares ('You played: rook f1 to d1.'), for moves
// typed in words or spoken, so that a misread one is noticed. spoken: it came from the mic, so it
// is also said back, before the computer's answer (g.voiceMove, see L.spokenAfter).
function playerMove(m, { echo = false, spoken = false } = {}) {
  const g = game;
  let mv = null;
  try { mv = g.chess.move({ from: m.from, to: m.to, ...(m.promotion ? { promotion: m.promotion } : {}) }); } catch { mv = null; }
  if (!mv) { feedback('That move is not legal here.', 'bad'); return; }
  g.ver++;
  g.selected = null;
  g.aidOut = null;
  g.voiceMove = spoken ? { ply: histOf(g).length - 1, move: mv } : null;
  feedback(echo ? `You played: ${L.moveWords(mv)}.` : '');
  afterMove(mv);
}

// The player's move at ply when it was given by voice, else null.
const voiceMoveAt = (g, ply) => (g.voiceMove?.ply === ply ? g.voiceMove.move : null);

function endCheck(g, mv, byPlayer) {
  if (g.kind === 'endgame') {
    return byPlayer
      ? L.endgameAfterPlayer(g.ending, g.chess, mv, playerMovesOf(g), g.limit)
      : L.endgameAfterComputer(g.ending, g.chess, mv);
  }
  const st = L.gameStatus(g.chess);
  return st.over ? L.describeGameEnd(st, g.color) : null;
}

function afterMove(mv) {
  const g = game;
  const byPlayer = mv.color === g.color;
  const ply = histOf(g).length - 1;
  const end = endCheck(g, mv, byPlayer);
  if (end) {
    const text = byPlayer ? L.spokenAfter({ heard: voiceMoveAt(g, ply), title: end.title })
      : L.spokenAfter({ heard: voiceMoveAt(g, ply - 1), san: mv.san, title: end.title });
    finish(end);
    say(text);
    return;
  }
  if (byPlayer) {
    g.thinking = true;
    persist();
    renderGame();
    computerMove();
    return;
  }
  const asked = maybeQuiz();
  persist();
  renderGame();
  say(announcement(g, ply));
  if (asked) revealEntry();
  focusInput();
}

// What is said for the computer's move at ply (when it is made, and by Say it again): the
// player's move before it when that was given by voice, the move, and the board check it opened.
const announcement = (g, ply) => L.spokenAfter({ heard: voiceMoveAt(g, ply - 1), san: histOf(g)[ply].san, quiz: g.quizQ?.text });

// Where the page stood before a board check, or a message under one, moved it. Once the check is answered it goes
// back there, unless the learner has scrolled since: the last move, above the check, is needed again.
let moved = null;
const wayBack = () => (moved && Math.abs(window.scrollY - moved.to) < 2 ? moved.from : null);

// Scroll the move box (and the board check in it) into view if the learner scrolled away from it.
function revealEntry() {
  if (!visible || screen !== 'game') return;
  const from = wayBack() ?? window.scrollY;
  if (reveal(els.form)) moved = game.quizQ ? { from, to: window.scrollY } : null;
}

function maybeComputerMove() {
  const g = game;
  if (g && !g.over && g.chess.turn() !== g.color && !g._busy) computerMove();
}

async function computerMove() {
  const g = game;
  if (!g || g.over || g._busy || g.chess.turn() === g.color) return;
  g._busy = true;
  g.thinking = true;
  renderGame();
  const fen = g.chess.fen(), ver = g.ver, t0 = performance.now();
  // Endgame drills: the lone king takes a piece left hanging at once (see L.drawingCapture).
  let move = g.kind === 'endgame' ? L.drawingCapture(g.chess) : null;
  if (!move && g.inBook) {
    if (!book.done) {
      await bookReady();
      if (game !== g || g.over || g.ver !== ver) { g._busy = false; return; }
    }
    let moves = [];
    try { moves = book.moves(fen); } catch { moves = []; }
    if (moves.length) move = pick(moves);
    else g.inBook = false;
  }
  if (!move) {
    engineBusy = true;
    try {
      const r = await getEngine().bestMove(fen, { level: g.level, history: L.historyFens(g.chess) });
      move = L.uciToMove(r?.uci);
    } catch (err) {
      if (err?.message === 'stopped') {
        // Abandoned on purpose. If this game is somehow still waiting for a reply, ask again.
        g._busy = false;
        if (game === g && !g.over && g.ver === ver) { g.thinking = false; setTimeout(maybeComputerMove, 0); }
        return;
      }
      console.warn('Engine failed; playing a random legal move.', err);
    } finally {
      if (game === g) engineBusy = false;
    }
  }
  const wait = THINK_MS - (performance.now() - t0);
  if (wait > 0) await sleep(wait);
  g._busy = false;
  if (game !== g || g.over || g.ver !== ver) return; // new game, resignation or take-back meanwhile
  let mv = null;
  if (move) { try { mv = g.chess.move(move); } catch { mv = null; } }
  if (!mv) {
    const legal = g.chess.moves({ verbose: true });
    if (!legal.length) { g.thinking = false; renderGame(); return; }
    mv = g.chess.move(pick(legal));
  }
  g.thinking = false;
  g.ver++;
  afterMove(mv);
}

function finish(end) {
  const g = game;
  stopEngine();
  stopClock();
  stopVoiceInput();
  Object.assign(g, { thinking: false, selected: null, aidOut: null, quizQ: null, peeking: false, msg: null, why: null, voiceMove: null });
  g.over = { result: end.result, reason: end.reason || null, title: end.title, detail: end.detail || '', success: !!end.success };
  g.review = histOf(g).length;
  if (!g.recorded) {
    store.recordGame(L.buildRecord({
      kind: g.kind, id: g.kind === 'endgame' ? g.ending : g.setup, level: g.level, blind: g.blind, color: g.color,
      result: end.result, counters: g.counters, plies: histOf(g).length, secs: elapsedOf(g),
    }));
    g.recorded = true;
  }
  if (g.kind === 'endgame') lastEndFen[g.ending] = g.startFen;
  save(null);
  renderGame();
  if (!visible || screen !== 'game' || quiet) return;
  els.result.focus({ preventScroll: true });
  reveal(els.result, 8);   // whoever has scrolled down to Resign would not see it
}

async function resign() {
  const g = game;
  if (!g || g.over) return;
  const ok = await modal({
    title: g.kind === 'endgame' ? 'Give up this position?' : 'Resign this game?',
    html: `<p>${g.kind === 'endgame' ? 'It will count as not solved.' : 'It will count as a loss.'}</p>`,
    actions: [{ label: 'Keep playing', value: false }, { label: 'Resign', danger: true, value: true }],
  });
  if (!ok || game !== g || g.over) { focusInput(); return; }
  finish({ result: 'resign', reason: 'resign', title: 'You resigned',
    detail: g.kind === 'endgame' ? 'Every start position in this drill can be won. Try another one.' : 'The computer wins this one.' });
  say('You resigned.');
}

// ---------------------------------------------------------------- click to move

function onSquare(sq) {
  const g = game;
  if (!g || g.over || g.thinking || !isPlayerTurn(g) || !L.viewFor(g.blind).clickable) return;
  if (g.quizQ) { answerQuiz(sq); return; } // a board check is answered by picking the square too
  const p = g.chess.get(sq), own = !!p && p.color === g.color;
  if (!g.selected) {
    // On the empty board any square can be picked: the player has to know where the pieces are.
    if (own || g.blind === 2) { g.selected = sq; renderBoard(); }
    return;
  }
  if (sq === g.selected) { g.selected = null; renderBoard(); return; }
  if (own) { g.selected = sq; renderBoard(); return; }
  clickMove(g.selected, sq);
}

async function clickMove(from, to) {
  const g = game;
  g.selected = null;
  const moves = g.chess.moves({ square: from, verbose: true }).filter(m => m.to === to);
  if (!moves.length) {
    renderBoard();
    if (g.blind === 0) return; // pieces in view: a stray click just deselects
    g.counters.illegal++;
    persist();
    renderAids();
    feedback(`${from} to ${to} is not a legal move.`, 'bad');
    return;
  }
  let promotion;
  if (moves.some(m => m.promotion)) {
    promotion = await choosePromotion(to);
    if (game !== g || !isPlayerTurn(g)) return;
    if (!promotion) { renderBoard(); return; }
  }
  playerMove({ from, to, promotion });
}

function choosePromotion(to) {
  return modal({
    title: 'Promote the pawn', html: `<p>Choose the new piece on ${esc(to)}.</p>`,
    actions: [{ label: 'Queen', primary: true, value: 'q' }, { label: 'Rook', value: 'r' }, { label: 'Bishop', value: 'b' }, { label: 'Knight', value: 'n' }],
  });
}

// opts: playerMove's echo and spoken.
async function askPromotion(from, to, opts = {}) {
  const g = game;
  const p = await choosePromotion(to);
  if (!p || game !== g || !isPlayerTurn(g)) { focusInput(); return; }
  playerMove({ from, to, promotion: p }, opts);
  focusInput();
}

// ---------------------------------------------------------------- aids and commands

const QUIZ_FIRST = 'Answer the board check first: type the square, or skip.';

function runCommand(cmd) {
  const g = game;
  if (!g || g.over) return;
  const a = L.aidsFor(g.blind);
  // During a board check only hearing it again, help and resigning work (the aids are disabled).
  if (g.quizQ && !['repeat', 'help', 'resign'].includes(cmd)) { feedback(QUIZ_FIRST); focusInput(); return; }
  switch (cmd) {
    case 'peek': if (a.peek) peek(); else feedback('The board is already in full view.'); break;
    case 'mine': case 'all': showList(cmd); break;
    case 'moves': if (a.moves) showList('moves'); else feedback('The moves are listed under Moves.'); break;
    case 'undo': if (a.takeback) takeBack(); else feedback(`Take-backs are off at ${BLIND_LEVELS[g.blind].name.toLowerCase()}.`); break;
    case 'explain': explainRefusal(); break;
    case 'repeat': repeatLast(); break;
    case 'resign': resign(); break;
    case 'help':
      feedback(g.quizQ ? 'Type the square where the piece stands, for example d1, or skip.'
        : `Type a move such as ${L.moveExamples(g).slice(0, 2).join(' or ')}. Words: ${L.commandWords(g.blind, { resign: true }).join(', ')}.`);
      break;
  }
  focusInput();
}

// The full reason for the last refused move, held back at levels 3–4 because it says where
// pieces stand. Counts as a peek.
function explainRefusal() {
  const g = game;
  if (!g.why) { feedback('Nothing to explain right now.'); return; }
  const full = g.why;
  L.countAid(g.counters, 'explain');
  persist();
  feedback(full, 'bad');
}

function peek() {
  const g = game;
  if (!g || g.over || g.peeking || !L.aidsFor(g.blind).peek) return;
  L.countAid(g.counters, 'peek');
  g.peeking = true;
  persist();
  renderAids();
  // The whole board has to be in view for these three seconds: on a phone the button stands far below it, and a low window
  // cuts it off. The page stays there: the move box is in view too, and a board must not move under a finger about to play.
  const b = board, shown = b.peek(PEEK_MS);
  reveal(els.board);   // (a hidden board has grown by now)
  shown.then(() => {
    if (game !== g || board !== b) return;
    g.peeking = false;
    applyBoardView();
    renderBoard();
    renderAids();
  });
}

function showList(kind) {
  const g = game;
  if (g.aidOut === kind) { g.aidOut = null; renderAidOut(); renderAids(); return; } // second press hides it
  L.countAid(g.counters, kind);
  g.aidOut = kind;
  persist();
  renderAids();
  renderAidOut();
  reveal(els.aidOut, 8);   // it opens below the buttons, on a phone below the screen
}

function takeBack() {
  const g = game;
  if (!g || g.over || g.thinking || !L.aidsFor(g.blind).takeback) return;
  const n = L.takebackPlies(g.startFen, histOf(g).length, g.color);
  if (!n) { feedback('Nothing to take back yet.'); return; }
  for (let i = 0; i < n; i++) g.chess.undo();
  g.ver++;
  L.countAid(g.counters, 'takeback');
  Object.assign(g, { selected: null, aidOut: null, quizQ: null, voiceMove: null });
  feedback('Move taken back. Your move.');
  persist();
  renderGame();
}

function repeatLast() {
  const g = game;
  if (!speech.canSpeak()) { feedback('Speech is not available here.'); return; }
  if (!form.voice) { feedback('Voice is off. Tick “Speak moves” to hear the moves.'); return; }
  const hist = histOf(g);
  let ply = hist.length - 1; // the computer's last move
  while (ply >= 0 && hist[ply].color === g.color) ply--;
  if (ply >= 0) say(announcement(g, ply));
  else if (g.kind === 'endgame') say(startWords(g));
  else if (g.quizQ) say(`Board check. ${g.quizQ.text}`);
  else feedback('The computer has not moved yet.');
}

function announceStart() {
  const g = game;
  if (g.kind === 'endgame') say(`${startWords(g)} ${L.goalText(g.ending, g.limit)}`);
}

// ---------------------------------------------------------------- board-check quiz

// Opens a board check when one is due; true if it did.
function maybeQuiz() {
  const g = game;
  if (!g.quiz || g.kind !== 'game' || g.blind < 2 || g.over || g.quizQ) return false;
  const pm = playerMovesOf(g);
  if (!L.quizDue(pm, g.lastQuizAt, QUIZ_EVERY)) return false;
  g.lastQuizAt = pm;
  const avoid = histOf(g).slice(-2).map(m => m.to);
  g.quizQ = L.quizQuestion(g.chess.fen(), g.color, { avoid });
  if (!g.quizQ) return false;
  // The answer has to come from memory: close a piece list opened while the computer thought,
  // and cut short a peek that is still showing the board.
  g.aidOut = moved = null;
  if (g.peeking) { g.peeking = false; board?.el.classList.remove('peeking'); } // renderGame restores the view
  return true;
}

function answerQuiz(text) {
  const g = game;
  if (/^(skip|pass|i don.?t know|don.?t know)$/i.test(text)) { gradeQuiz(false); return; }
  const cmd = L.parseCommand(text);
  if (cmd) { els.input.value = ''; runCommand(cmd); return; }
  const r = L.checkQuizAnswer(g.quizQ, text);
  if (!r.square) { feedback('Type a square, for example d1.', text ? 'bad' : ''); els.input.select(); return; }
  gradeQuiz(r.correct);
}

function gradeQuiz(correct) {
  const g = game, q = g.quizQ;
  if (!q) return;
  if (correct) g.counters.quizRight++; else g.counters.quizWrong++;
  g.quizQ = null;
  els.input.value = '';
  const text = `${correct ? 'Right.' : 'Not quite.'} ${q.answer}`;
  const back = wayBack();
  moved = null;
  persist();
  renderGame();
  if (back !== null) window.scrollTo({ top: back });
  feedback(text, correct ? 'good' : 'bad');   // after the way back: two lines can end below a low screen
  if (L.viewFor(g.blind).clickable) board.flash(q.squares, correct ? 'good' : 'bad', 1600);
  say(text);
  focusInput();
}

// ---------------------------------------------------------------- voice

// Nothing is spoken while another view is on screen: a reply that arrives after the learner left
// would talk over that view (speaking cancels what is playing). The move stays on screen and
// Say it again repeats it.
let saidCount = 0; // calls of say(), so submitSpoken can tell whether a reply spoke for itself
function say(text) {
  saidCount++;
  if (visible && text && form.voice && speech.canSpeak()) speech.speak(text);
}

function toggleListening() {
  if (speech.listening) { speech.stopListening(); setMic(false); return; }
  const from = window.scrollY;
  // Must stay synchronous: speech.listen needs the click's user gesture.
  const ok = speech.listen({
    onPartial: t => showHeard(t, false),
    onFinal: (t, alts) => { showHeard(t, true); setMic(false); submitSpoken(t, alts); },
    onState: (state, reason) => {
      setMic(state === 'listening');
      if (state !== 'listening' && reason === 'no-speech') feedback('Nothing heard. Press Speak and say a move.', '', null, from);
      else if (state !== 'listening' && reason && !/^(stopped|ended|end|done|aborted)$/.test(reason)) feedback('Voice input stopped.', '', null, from);
    },
  });
  if (ok) setMic(true);
  else feedback('Voice input could not start here.', 'bad');
}

function setMic(on) {
  els.mic.setAttribute('aria-pressed', String(!!on));
  els.mic.textContent = on ? 'Listening' : 'Speak';
}

function showHeard(text, final) {
  els.heard.hidden = !text;
  els.heard.textContent = final ? `Heard: “${text}”` : `Hearing: ${text}`;
}

function stopVoiceInput() {
  if (speech.listening) speech.stopListening();
  if (els) { setMic(false); els.heard.hidden = true; }
}

// ---------------------------------------------------------------- clock, saving, copying

function elapsedOf(g) { return g.elapsed + (g.since ? (performance.now() - g.since) / 1000 : 0); }

function startClock() {
  const g = game;
  if (!g || g.over) return;
  if (!g.since) g.since = performance.now();
  clearInterval(clockIv);
  clockIv = setInterval(updateClock, 1000);
  updateClock();
}

function stopClock() {
  const g = game;
  if (g?.since) { g.elapsed = elapsedOf(g); g.since = null; }
  clearInterval(clockIv);
  clockIv = null;
}

function updateClock() {
  if (game) els.clock.textContent = fmtClock(Math.floor(elapsedOf(game)));
}

// The unfinished game is stored once for all tabs, and it is the game of the tab that saved it last. A game that ends
// is stored as null. undefined: nothing can be stored here, or the site's data were cleared, and the page keeps its game.
const savedNow = () => JSON.stringify(store.savedPref('play.current'));
function save(g) { store.setPref('play.current', g); seen = savedNow(); }
function persist() { if (game && !game.over && store) save(snapshotOf(game)); }

// On leaving the page: for the time played. Never over what another tab has saved since.
function leave() { if (store && savedNow() === seen) persist(); }

// Another tab has gone on with the game, ended it or started a new one: this page lets go of its own
// copy, which would undo that at the next move, and offers what is stored now.
function catchUp() {
  const now = savedNow();
  if (now === undefined || now === seen) return;
  seen = now;
  const s = L.cleanSaved(store.savedPref('play.current'));
  pendingResume = s && !s.over ? s : null;
  if (game && !game.over) { stopEngine(); game = null; }
  if (!visible) { if (!game) screen = 'setup'; return; }
  if (screen === 'setup') renderResume();
  else if (!game) { speech.stopSpeaking(); showSetup(false); }
}

async function copyMoves() {
  const g = game;
  if (!g) return;
  const you = 'You', cpu = g.kind === 'endgame' ? 'Computer' : `Computer, level ${g.level}`;
  const text = L.pgnOf({
    startFen: g.startFen, sans: histOf(g).map(m => m.san),
    white: g.color === 'w' ? you : cpu, black: g.color === 'b' ? you : cpu,
    result: L.pgnResult(g.over, g.color, g.chess),
    event: g.kind === 'endgame' ? `${ENDGAMES[g.ending].name} drill` : `Blindfold game: ${GAME_SETUPS[g.setup]?.name || 'game'}`,
  });
  try {
    await navigator.clipboard.writeText(text);
    toast('Moves copied as PGN.', { kind: 'good' });
  } catch {
    await modal({ title: 'Copy the moves', html: `<p>Select the text and copy it.</p><textarea class="input" rows="7" readonly>${esc(text)}</textarea>` });
  }
}
