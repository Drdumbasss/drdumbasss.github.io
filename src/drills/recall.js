// Position recall (recall): a level drill.
//
// Study a position for a few seconds (a countdown; "I'm ready" ends it early), then the board
// is cleared (coordinates stay) and you rebuild it:
//   - touch/mouse: pick a piece in the palette (it stays selected for repeated placement), then
//     tap squares; tapping a square that holds the selected piece, or any piece while nothing
//     or the eraser is selected, removes it; another piece replaces it.
//   - keyboard: type placements such as "Ke1" (upper case = white) or "ke8" (lower case =
//     black), several at once ("Ke1 Qd1 ke8"); a square alone ("e1") clears it. Enter places;
//     Enter on an empty box checks (asks once more when the piece count is off).
// "Check" scores the board: right squares green, wrong piece or extra piece red, missing
// pieces ringed, and the original position appears beside your board.
//
// Levels 1–6: 3, 5, 7, 9, 12, 16 pieces (both kings included), studied for 10, 12, 15, 18, 22,
// 30 seconds. Positions come from real chess: puzzle FENs (src/data/puzzles.json) or opening
// lines (src/data/openings.js) played on for a few plies; both kings and a sensible subset of the
// other pieces are kept (colours balanced, pieces near the kings and the centre preferred). Every
// position is legal and quiet: no pawn on the first or last rank, kings apart, neither king in
// check.
//
// SCORING RULE (api.end), the same as Follow the moves: one run plays one level (Level option,
// "Next" = one above store.drill('recall').best, at most 6). An exactly right board passes:
// "See results" ends the run with api.end(level). A miss offers another position at the same
// level in the same run. A run stopped before a pass records nothing; store.recordDrill keeps the
// maximum, so best is the highest level ever passed. A pass whose review is still open when the
// run is stopped is recorded directly with store.recordDrill, once.
import { Chess } from 'chess.js';
import PUZZLES from '../data/puzzles.json' with { type: 'json' };
import { OPENINGS, bookReady } from '../data/openings.js';
import { fenToMap, mapToPlacement } from '../lib/board.js';
import { fileIdx, rankIdx } from '../lib/squares.js';
import { Timer } from '../lib/ui.js';
import { wpick, rint, andList } from './gen.js';
import { legalLines, sensibleMove, pieceName, fillLegend, LEVEL_CHOICES, afterPass } from './move-memory.js';

export const COUNTS = [3, 5, 7, 9, 12, 16];
export const STUDY = [10, 12, 15, 18, 22, 30];

const R = Math.random;
const cap1 = s => s.charAt(0).toUpperCase() + s.slice(1);
const cheb = (a, b) => Math.max(Math.abs(fileIdx(a) - fileIdx(b)), Math.abs(rankIdx(a) - rankIdx(b)));
const countPieces = fen => Object.keys(fenToMap(fen)).length;

// ------------------------------------------------------------------------------- positions
const srcCache = new Map();
// Every position a level can start from: puzzle positions, and opening lines (played on later).
export function sources(puzzles = PUZZLES, openings = OPENINGS) {
  const key = puzzles;
  const hit = srcCache.get(key);
  if (hit && hit.openings === openings) return hit.list;
  const list = [];
  for (const set of Object.values(puzzles?.sets || {})) {
    for (const p of Array.isArray(set) ? set : []) {
      if (typeof p?.fen !== 'string') continue;
      let fen;
      try { fen = new Chess(p.fen).fen(); } catch { continue; }
      // Non-king pieces per colour, so a level can skip positions where one side has too few.
      const codes = Object.values(fenToMap(fen));
      const side = c => codes.filter(x => x[0] === c && x[1] !== 'K').length;
      list.push({ kind: 'puzzle', id: String(p.id || ''), fen, count: codes.length, w: side('w'), b: side('b') });
    }
  }
  for (const l of legalLines(openings)) list.push({ kind: 'line', id: String(l.id || ''), moves: l.moves, count: countPieces(l.fen) });
  srcCache.set(key, { openings, list });
  return list;
}

// Play a line, then a few plausible plies more (no game-ending moves).
function playOn(moves, extra, rng) {
  const c = new Chess();
  for (const san of moves) c.move(san);
  for (let i = 0; i < extra && !c.isGameOver(); i++) {
    const san = sensibleMove(c, rng);
    if (!san) break;
    c.move(san);
    if (c.isGameOver()) { c.undo(); break; }
  }
  return c.fen();
}

// Kings plus a sensible subset of the other pieces: colours balanced and material mirrored where
// possible (a rook for White, then a rook for Black), pieces close to their own king (the
// shelter, the castled rook) or in the centre preferred; small levels lean towards queens,
// rooks and pawns.
export function pickSubset(map, n, rng = R) {
  const wk = Object.keys(map).find(s => map[s] === 'wK');
  const bk = Object.keys(map).find(s => map[s] === 'bK');
  if (!wk || !bk || n < 2) return null;
  const others = Object.entries(map).filter(([, c]) => c[1] !== 'K');
  if (others.length < n - 2) return null;
  const base = n <= 5 ? { Q: 5, R: 5, P: 4, B: 3, N: 3 } : { Q: 4, R: 3.6, B: 3.4, N: 3.4, P: 3.2 };
  const central = sq => fileIdx(sq) >= 2 && fileIdx(sq) <= 5 && rankIdx(sq) >= 2 && rankIdx(sq) <= 5;
  const pools = { w: [], b: [] };
  for (const [sq, code] of others) {
    const s = base[code[1]] + rng() * 3 + (cheb(sq, code[0] === 'w' ? wk : bk) <= 2 ? 2 : 0) + (central(sq) ? 0.6 : 0);
    pools[code[0]].push({ sq, code, s });
  }
  const out = { [wk]: 'wK', [bk]: 'bK' };
  const first = rng() < 0.5 ? 'w' : 'b';
  const cnt = { w: 0, b: 0 };
  let lastType = null;
  for (let k = 0; k < n - 2; k++) {
    let side = cnt.w === cnt.b ? first : cnt.w < cnt.b ? 'w' : 'b';
    if (!pools[side].length) side = side === 'w' ? 'b' : 'w';
    // the answer to the other side's last pick: the same kind of piece when there is one
    const mirror = cnt[side] < cnt[side === 'w' ? 'b' : 'w'] ? lastType : null;
    const score = x => x.s + (mirror && x.code[1] === mirror ? 2.5 : 0);
    let bi = 0;
    pools[side].forEach((x, i) => { if (score(x) > score(pools[side][bi])) bi = i; });
    const [p] = pools[side].splice(bi, 1);
    out[p.sq] = p.code;
    cnt[side]++;
    lastType = p.code[1];
  }
  return out;
}

// Legal and quiet: one king each, kings apart, no pawn on rank 1 or 8, neither king in check.
export function isQuietLegal(map) {
  const sqs = Object.keys(map);
  const wk = sqs.filter(s => map[s] === 'wK'), bk = sqs.filter(s => map[s] === 'bK');
  if (wk.length !== 1 || bk.length !== 1) return false;
  if (cheb(wk[0], bk[0]) < 2) return false;
  if (sqs.some(s => map[s][1] === 'P' && /[18]$/.test(s))) return false;
  let c;
  try { c = new Chess(`${mapToPlacement(map)} w - - 0 1`); } catch { return false; }
  return !c.isAttacked(wk[0], 'b') && !c.isAttacked(bk[0], 'w');
}

// -> { map, placement, fen, count, source }
export function makePosition(level, { rng = R, puzzles = PUZZLES, openings = OPENINGS, avoid = [] } = {}) {
  const n = COUNTS[Math.min(6, Math.max(1, level)) - 1];
  const avoidSet = new Set(avoid);
  // Enough pieces, and (for puzzle positions) enough on each side for a balanced subset.
  const half = Math.floor((n - 2) / 2);
  const src = sources(puzzles, openings).filter(s => s.count >= n && (s.kind !== 'puzzle' || Math.min(s.w, s.b) >= half));
  let spare = null;
  for (let attempt = 0; attempt < 120; attempt++) {
    const s = src.length ? wpick(rng, src.map(x => [x, Math.exp(-(x.count - n) / 6) + 0.05])) : null;
    const fen = !s ? playOn([], rint(rng, 4, 10), rng) : s.kind === 'puzzle' ? s.fen : playOn(s.moves, rint(rng, 0, 4), rng);
    const map = pickSubset(fenToMap(fen), n, rng);
    if (!map || Object.keys(map).length !== n || !isQuietLegal(map)) continue;
    const placement = mapToPlacement(map);
    const pos = { map, placement, fen: `${placement} w - - 0 1`, count: n, source: s ? `${s.kind}:${s.id}` : 'start' };
    if (!avoidSet.has(placement)) return pos;
    spare ||= pos;
  }
  if (spare) return spare;
  // Never reached with real data; a quiet position from the start position keeps the drill alive.
  for (;;) {
    const map = pickSubset(fenToMap(playOn([], rint(rng, 2, 8), rng)), n, rng);
    if (map && Object.keys(map).length === n && isQuietLegal(map)) {
      const placement = mapToPlacement(map);
      return { map, placement, fen: `${placement} w - - 0 1`, count: n, source: 'start' };
    }
  }
}

// ------------------------------------------------------------------------------- input
// "Ke1 Qd1 ke8", "K e1", "e1" (clears) -> { ok:true, ops:[{ sq, code|null }] } | { ok:false, message }
export function parsePlacements(text) {
  const raw = String(text ?? '').trim();
  if (!raw) return { ok: false, empty: true, message: '' };
  const norm = raw.replace(/(^|[\s,;])([KQRBNPkqrbnp])[\s-]+(?=[a-hA-H][1-8](?![0-9]))/g, '$1$2');
  const ops = [];
  for (const t0 of norm.split(/[\s,;]+/).filter(Boolean)) {
    const t = t0.replace(/[.!?]+$/, '');
    const m = /^([KQRBNPkqrbnp])?([a-hA-H])([1-8])$/.exec(t);
    if (!m) {
      return { ok: false, message: `“${t0}” is not a placement. Type a piece letter and a square, like Ke1 for a white king or ke8 for a black one; a square alone, like e1, clears it.` };
    }
    const sq = m[2].toLowerCase() + m[3];
    if (!m[1]) { ops.push({ sq, code: null }); continue; }
    const code = (m[1] === m[1].toUpperCase() ? 'w' : 'b') + m[1].toUpperCase();
    if (code[1] === 'P' && /[18]$/.test(sq)) return { ok: false, message: `A pawn cannot stand on ${sq}: pawns never stand on the first or last rank.` };
    ops.push({ sq, code });
  }
  return { ok: true, ops };
}

// ------------------------------------------------------------------------------- scoring
// -> { exact, correct, wrong, extra, missing (square lists), right, total }
export function scoreRecall(target, given) {
  const correct = [], wrong = [], extra = [], missing = [];
  for (const sq of new Set([...Object.keys(target), ...Object.keys(given)])) {
    const t = target[sq], g = given[sq];
    if (t && g) (t === g ? correct : wrong).push(sq);
    else if (g) extra.push(sq);
    else if (t) missing.push(sq);
  }
  const by = (a, b) => fileIdx(a) - fileIdx(b) || rankIdx(a) - rankIdx(b);
  for (const l of [correct, wrong, extra, missing]) l.sort(by);
  return {
    exact: !wrong.length && !extra.length && !missing.length,
    correct, wrong, extra, missing,
    right: correct.length, total: Object.keys(target).length,
  };
}

// One line per square that is not right: [square, what it should be, what you put].
export function issues(target, given, res) {
  return [
    ...res.wrong.map(sq => ({ sq, kind: 'wrong', text: `${pieceName(target[sq])}, not a ${pieceName(given[sq])}` })),
    ...res.missing.map(sq => ({ sq, kind: 'missing', text: `${pieceName(target[sq])}, left empty` })),
    ...res.extra.map(sq => ({ sq, kind: 'extra', text: `empty, you put a ${pieceName(given[sq])}` })),
  ];
}

// "1 wrong piece, 2 missing and 1 extra" ('' when exact)
export function breakdown(res) {
  const parts = [];
  if (res.wrong.length) parts.push(`${res.wrong.length} wrong ${res.wrong.length === 1 ? 'piece' : 'pieces'}`);
  if (res.missing.length) parts.push(`${res.missing.length} missing`);
  if (res.extra.length) parts.push(`${res.extra.length} extra`);
  return andList(parts);
}

export function summary(target, given, res) {
  if (res.exact) return `All ${res.total} pieces in the right places.`;
  return `${res.right} of ${res.total} right: ${breakdown(res)}.`;
}

// ===================================================================================== UI
const PAL = ['K', 'Q', 'R', 'B', 'N', 'P'];
let api, E = {}, board, board2, S = null, token = 0, keyFn = null, timer = null, pendingPass = 0;
let recent = [];
let sentAt = -Infinity;   // when Enter or Place last sent the placement box

function levelToPlay() {
  const v = api.opt('level');
  if (v && v !== 'next') return Math.min(6, Math.max(1, Math.round(+v) || 1));
  return Math.min(6, Math.max(1, (api.store.drill('recall').best || 0) + 1));
}

function bindKeys(map) {
  unbindKeys();
  keyFn = e => {
    if (!api.running || e.metaKey || e.ctrlKey || e.altKey) return;
    if (document.querySelector('.modal-back')) return;
    const t = e.target;
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(t?.tagName) || t?.isContentEditable) return;
    if ((e.key === ' ' || e.key === 'Enter') && t?.closest?.('button, a[href], summary, [role=button]')) return;
    const fn = map[e.key] || (e.key.length === 1 && map.typing);
    if (!fn) return;
    if (fn !== map.typing) e.preventDefault();
    if (e.repeat) return;
    fn(e);
  };
  document.addEventListener('keydown', keyFn);
}
function unbindKeys() {
  if (keyFn) document.removeEventListener('keydown', keyFn);
  keyFn = null;
}

const fine = () => matchMedia('(hover: hover) and (pointer: fine)').matches;

function setPhase(p) {
  E.root.dataset.phase = p;
  E.study.hidden = p !== 'study';
  E.build.hidden = p !== 'build';
  E.result.hidden = p !== 'result';
  E.fig2.hidden = p !== 'result';
}

function setTop(right, frac) {
  E.level.textContent = `Level ${S.level} · ${S.pos.count} pieces`;
  E.count.textContent = right;
  E.meter.style.width = `${Math.round(Math.max(0, Math.min(1, frac)) * 100)}%`;
}

function newAttempt() {
  token++;
  unbindKeys();
  timer?.stop();
  const level = S?.level || levelToPlay();
  const pos = makePosition(level, { avoid: recent });
  recent = [...recent, pos.placement].slice(-20);
  S = { level, pos, user: {}, sel: null, locked: false, confirm: false };
  const orient = api.opt('orientation') === 'black' ? 'black' : 'white';
  for (const b of [board, board2]) { b.setOrientation(orient); b.clearMarks(); }
  board.setPosition(pos.map);
  board2.setPosition({});
  board.el.setAttribute('aria-label', 'The position to study');
  E.capUser.textContent = 'Study the position';
  setPhase('study');
  api.feedback('');
  api.setStatus('');
  const secs = STUDY[level - 1];
  E.secs.textContent = String(secs);
  setTop('Study', 1);
  timer = new Timer(secs, {
    onTick: left => {
      E.secs.textContent = String(Math.ceil(left));
      E.clock.classList.toggle('low', left <= 3.05);
      E.meter.style.width = `${Math.round((left / secs) * 100)}%`;
    },
    onEnd: () => toBuild(),
  }).start();
  bindKeys({ Enter: toBuild, ' ': toBuild });
  if (fine()) E.ready.focus({ preventScroll: true });
}

function toBuild() {
  if (!S || E.root.dataset.phase !== 'study' || !api.running) return;
  timer?.stop();
  E.clock.classList.remove('low');
  S.user = {};
  board.setPosition({});
  board.el.setAttribute('aria-label', 'Your board');
  E.capUser.textContent = 'Your board';
  setPhase('build');
  setTop('Rebuild', 0);
  select(S.sel);
  renderPlaced();
  api.feedback('');
  E.input.value = '';
  E.input.disabled = false;
  // Typing anywhere goes into the placement box (not on touch screens: no keyboard pop-up).
  bindKeys({ typing: e => { if (/^[a-hA-H1-8KQRBNPkqrbnp]$/.test(e.key) && E.root.dataset.phase === 'build') E.input.focus({ preventScroll: true }); } });
  if (fine()) E.input.focus({ preventScroll: true }); else api.keepFocus();
}

function renderPlaced() {
  const n = Object.keys(S.user).length;
  E.placed.textContent = `Placed ${n} of ${S.pos.count}`;
  setTop('Rebuild', n / S.pos.count);
}

function select(code) {
  S.sel = code || null;
  for (const b of E.pal.querySelectorAll('[data-code]')) b.setAttribute('aria-pressed', String(b.dataset.code === S.sel));
}

function put(sq, code) {
  if (code) S.user[sq] = code; else delete S.user[sq];
  board.put(sq, code || null);
  S.confirm = false;
  renderPlaced();
}

function canEdit() { return S && api.running && !api.busy && !S.locked && E.root.dataset.phase === 'build'; }

function onSquare(sq) {
  if (!canEdit()) return;
  const cur = S.user[sq] || null, sel = S.sel;
  if (sel === 'erase' || (!sel && cur) || (sel && cur === sel)) { if (cur) put(sq, null); return; }
  if (!sel) { api.feedback('Pick a piece first, then tap the squares.'); return; }
  if (sel[1] === 'P' && /[18]$/.test(sq)) { api.feedback('Pawns never stand on the first or last rank.', 'bad'); return; }
  put(sq, sel);
  api.feedback('');
}

function send() {
  sentAt = performance.now();
  typed();
}

function typed() {
  if (!canEdit()) return;
  const res = parsePlacements(E.input.value);
  if (res.empty) { requestCheck(); return; }
  if (!res.ok) { api.feedback(res.message, 'bad'); return; }
  const done = [];
  for (const { sq, code } of res.ops) {
    put(sq, code);
    done.push(code ? `${pieceName(code)} on ${sq}` : `cleared ${sq}`);
  }
  E.input.value = '';
  api.feedback(`${cap1(done.join(', '))}.`);
}

function requestCheck() {
  const n = Object.keys(S.user).length;
  if (n === S.pos.count || S.confirm) { check(); return; }
  S.confirm = true;
  api.feedback(`You have placed ${n} of ${S.pos.count} pieces. ${api.touch ? 'Tap Check' : 'Press Enter again'} to check anyway.`);
}

function markBoth(res) {
  for (const b of [board, board2]) {
    b.clearMarks();
    b.mark(res.correct, 'good');
    b.mark([...res.wrong, ...res.extra], 'bad');
    b.mark(res.missing, 'hint');
  }
  fillLegend(E.legend, [
    res.correct.length && ['good', 'right'],
    (res.wrong.length || res.extra.length) && ['bad', res.extra.length && !res.wrong.length ? 'extra' : res.extra.length ? 'wrong or extra' : 'wrong'],
    res.missing.length && ['hint', 'missing'],
  ].filter(Boolean));
}

async function check() {
  if (!canEdit()) return;
  S.locked = true;
  const my = token;
  unbindKeys();
  E.input.blur();
  E.input.disabled = true;
  const res = scoreRecall(S.pos.map, S.user);
  board2.setPosition(S.pos.map);
  markBoth(res);
  setPhase('result');
  setTop('', res.right / res.total);
  E.verdict.textContent = res.exact ? `Level ${S.level} passed` : `${res.right} of ${res.total} right`;
  E.verdictSub.textContent = res.exact
    ? afterPass(S.level, api.opt('level'), `${COUNTS[S.level]} pieces in ${STUDY[S.level]} seconds`)
    : `A level needs every piece right. Try another position at level ${S.level}.`;
  E.root.classList.toggle('is-passed', res.exact);
  const list = issues(S.pos.map, S.user, res);
  E.list.replaceChildren(...list.map(x => {
    const li = document.createElement('li');
    li.className = 'dr-rc-' + x.kind;
    const b = document.createElement('b');
    b.textContent = x.sq;
    li.append(b, ' ', x.text);
    return li;
  }));
  E.list.hidden = !list.length;
  const text = summary(S.pos.map, S.user, res);
  const go = await api.answer(res.exact, {
    q: `Level ${S.level}, ${S.pos.count} pieces:`, expected: S.pos.placement, given: mapToPlacement(S.user),
    explain: res.exact ? text : `${cap1(breakdown(res))}.`,
    review: res.exact ? text : `${text} ${list.slice(0, 4).map(x => `${x.sq}: ${x.text}`).join('; ')}${list.length > 4 ? '; …' : ''}.`,
    wait: 0,
  });
  if (!go || my !== token) return;
  if (res.exact) {
    pendingPass = S.level;
    const ok = await api.pause('See results', { show: E.result });
    if (!ok || my !== token) return;
    pendingPass = 0;
    api.end(S.level);
  } else {
    const ok = await api.pause('Try another position', { show: E.result });
    if (!ok || my !== token) return;
    newAttempt();
  }
}

const pc = code => `<svg class="dr-rc-pc" viewBox="0 0 800 800" aria-hidden="true"><use href="#pc-${code}"/></svg>`;

export default {
  id: 'recall',
  wide: true,
  how: 'Study the board, then rebuild it. Pick a piece and click its squares, or type placements and press <kbd>Enter</kbd>: <kbd>Ke1</kbd> is a white king, <kbd>ke8</kbd> a black one, and <kbd>e1</kbd> alone clears a square. When the box is empty, <kbd>Enter</kbd> checks your board.',
  tap: 'Study the board, then rebuild it: pick a piece and tap its squares, then tap Check. You can also type placements and tap Place: <code>Ke1</code> is a white king, <code>ke8</code> a black one, and <code>e1</code> alone clears a square.',
  tip: 'Remember the position in groups, not piece by piece: each king with the pieces around it first, then the pieces that attack or defend something.',
  options: [
    { key: 'level', label: 'Level', type: 'seg', default: 'next', choices: LEVEL_CHOICES },
    { key: 'orientation', label: 'Board seen from', type: 'seg', default: 'white', choices: [['white', 'White'], ['black', 'Black']] },
  ],
  mount(el, a) {
    api = a;
    const row = c => PAL.map(t => `<button type="button" class="dr-rc-pbtn" data-code="${c}${t}" aria-pressed="false" aria-label="${cap1(pieceName(c + t))}">${pc(c + t)}</button>`).join('');
    el.innerHTML = `<div class="dr-rc" data-phase="study">
      <div class="dr-rc-top">
        <p class="dr-rc-lv" id="dr-rc-level"></p>
        <p class="dr-rc-ct" id="dr-rc-count"></p>
      </div>
      <div class="meter dr-rc-meter" aria-hidden="true"><i id="dr-rc-meter"></i></div>
      <div class="dr-rc-main" data-top>
        <div class="dr-rc-boards">
          <figure class="dr-rc-fig">
            <figcaption id="dr-rc-cap-user">Study the position</figcaption>
            <div class="dr-rc-board" id="dr-rc-board"></div>
          </figure>
          <figure class="dr-rc-fig" id="dr-rc-fig-orig" hidden>
            <figcaption>The position</figcaption>
            <div class="dr-rc-board" id="dr-rc-board2"></div>
          </figure>
        </div>
        <div class="dr-rc-side">
          <div class="dr-rc-study" id="dr-rc-study">
            <p class="dr-rc-clock" id="dr-rc-clock"><b id="dr-rc-secs">10</b><span>seconds to study</span></p>
            <button type="button" class="btn primary big" id="dr-rc-ready">I’m ready <kbd>Enter</kbd></button>
          </div>
          <div class="dr-rc-build" id="dr-rc-build" hidden>
            <div class="dr-rc-pal" id="dr-rc-pal" role="group" aria-label="Pieces to place">
              ${row('w')}${row('b')}
              <button type="button" class="dr-rc-pbtn dr-rc-tool" data-code="erase" aria-pressed="false">Eraser</button>
              <button type="button" class="dr-rc-pbtn dr-rc-tool" data-act="clear">Clear board</button>
            </div>
            <form class="dr-rc-type" id="dr-rc-form" autocomplete="off">
              <label class="visually-hidden" for="dr-rc-input">Type placements, for example Ke1 or ke8</label>
              <input class="input" id="dr-rc-input" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" enterkeyhint="done" placeholder="Ke1 ke8 e1">
              <button type="submit" class="btn" id="dr-rc-place">Place</button>
            </form>
            <p class="dr-rc-placed" id="dr-rc-placed" aria-live="polite"></p>
            <button type="button" class="btn primary big wide" id="dr-rc-check">Check</button>
          </div>
          <div class="dr-rc-result" id="dr-rc-result" hidden>
            <p class="dr-rc-verdict" id="dr-rc-verdict"></p>
            <p class="dr-rc-vsub" id="dr-rc-vsub"></p>
            <ul class="dr-rc-list" id="dr-rc-list"></ul>
            <p class="dr-mm-legend" id="dr-rc-legend"></p>
          </div>
          <div class="dr-rc-dock" id="dr-rc-dock"></div>
        </div>
      </div>
    </div>`;
    const $ = s => el.querySelector(s);
    E = {
      root: $('.dr-rc'), level: $('#dr-rc-level'), count: $('#dr-rc-count'), meter: $('#dr-rc-meter'),
      capUser: $('#dr-rc-cap-user'), fig2: $('#dr-rc-fig-orig'),
      study: $('#dr-rc-study'), clock: $('#dr-rc-clock'), secs: $('#dr-rc-secs'), ready: $('#dr-rc-ready'),
      build: $('#dr-rc-build'), pal: $('#dr-rc-pal'), form: $('#dr-rc-form'), input: $('#dr-rc-input'), place: $('#dr-rc-place'), placed: $('#dr-rc-placed'), check: $('#dr-rc-check'),
      result: $('#dr-rc-result'), verdict: $('#dr-rc-verdict'), verdictSub: $('#dr-rc-vsub'), list: $('#dr-rc-list'), legend: $('#dr-rc-legend'),
    };
    board = api.board($('#dr-rc-board'), { mode: 'pieces', coords: true, onSquare, label: 'Your board' });
    board2 = api.board($('#dr-rc-board2'), { mode: 'pieces', coords: true, label: 'The position to remember' });
    E.ready.addEventListener('click', toBuild);
    E.pal.addEventListener('click', e => {
      const b = e.target.closest('button');
      if (!b || !canEdit()) return;
      if (b.dataset.act === 'clear') {
        for (const sq of Object.keys(S.user)) put(sq, null);
        api.feedback('Board cleared.');
        return;
      }
      select(S.sel === b.dataset.code ? null : b.dataset.code);
    });
    // The placement box is a form, but a frame that blocks form submission (sandboxed without
    // allow-forms) never fires 'submit': Enter and Place send the box themselves and cancel the
    // browser's submission. 'submit' then only comes from other ways of sending a form (some
    // on-screen keyboards), and is ignored right after a send, so nothing runs twice.
    E.input.addEventListener('keydown', e => {
      if (e.key !== 'Enter' || e.isComposing) return;
      e.preventDefault();
      if (!e.repeat) send();   // a held Enter places (or checks) once
    });
    E.place.addEventListener('click', e => { e.preventDefault(); send(); });
    E.form.addEventListener('submit', e => {
      e.preventDefault();
      if (performance.now() - sentAt > 500) send();
    });
    E.input.addEventListener('input', () => { if (S) S.confirm = false; });
    E.check.addEventListener('click', check);
    api.dock($('#dr-rc-dock'));
  },
  start() {
    pendingPass = 0;
    S = null;
    // The positions draw on the opening book, replayed in idle moments since the drill opened
    // (idle()). A quick Start waits for the rest of it rather than freezing the page.
    const my = token;
    board.setPosition({});
    E.capUser.textContent = 'Preparing the position…';
    setPhase('prep');   // the clock and “I’m ready” wait for the position
    bookReady().then(() => { if (my === token && api.running) newAttempt(); });
  },
  stop() {
    token++;
    unbindKeys();
    timer?.stop();
    if (pendingPass) {
      // Stopped while the "passed" review was open: keep the pass (see SCORING RULE above).
      api.store.recordDrill(api.id, pendingPass);
      pendingPass = 0;
    }
    if (S) S.locked = true;
    E.input && (E.input.disabled = true);
    E.root?.classList.remove('is-passed');
  },
  idle() {
    unbindKeys();
    timer?.stop();
    bookReady();   // replay the opening book in idle moments now, not when a position is needed
  },
};
