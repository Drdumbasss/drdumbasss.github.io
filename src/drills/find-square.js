// Find the square: a square is named; click it on a board without pieces.
// Coordinates are hidden by default; the board can be seen from White's or Black's side,
// or a random side for every question. Keyboard: arrow keys move a cursor (as seen on the
// screen), Enter or Space picks the square under it.
import { newSquare } from './gen.js';
import { sqName, fileIdx, rankIdx } from '../lib/squares.js';

const PAUSE = 1300;
let api, board, promptEl, sideEl, target = null, recent = [], lastSide = null, cursor = null;

const sideText = o => (o === 'white' ? 'Seen from White' : 'Seen from Black');

// Screen position (col, row from the top-left) <-> square, for the current orientation.
function toScreen(sq) {
  const w = board.orientation === 'white';
  return [w ? fileIdx(sq) : 7 - fileIdx(sq), w ? 7 - rankIdx(sq) : rankIdx(sq)];
}
function fromScreen(c, r) {
  const w = board.orientation === 'white';
  return sqName(w ? c : 7 - c, w ? 7 - r : r);
}

function setCursor(sq) {
  if (cursor) board.unmark(cursor, 'hint');
  cursor = sq;
  if (cursor) board.mark(cursor, 'hint');
}

function moveCursor(dc, dr) {
  if (!api.running || api.busy || !target) return;
  if (!cursor) { setCursor(fromScreen(3, 4)); return; }   // first key press shows the cursor mid-board
  const [c, r] = toScreen(cursor);
  setCursor(fromScreen(Math.max(0, Math.min(7, c + dc)), Math.max(0, Math.min(7, r + dr))));
}

function ask() {
  const pref = api.opt('side');
  const side = pref === 'random' ? (Math.random() < 0.5 ? 'white' : 'black') : pref;
  board.setLabels({});
  if (side !== board.orientation) {
    // keep the keyboard cursor at the same place on the screen
    const at = cursor ? toScreen(cursor) : null;
    board.clearMarks();
    board.setOrientation(side);
    cursor = null;
    if (at) setCursor(fromScreen(at[0], at[1]));
  }
  board.setCoords(api.opt('coords') === 'on');
  sideEl.textContent = sideText(side);
  sideEl.classList.remove('flip');
  void sideEl.offsetWidth;   // restart the cue animation
  if (pref === 'random' && lastSide !== null && side !== lastSide) sideEl.classList.add('flip');
  lastSide = side;
  target = newSquare(Math.random, recent);
  recent = [...recent, target].slice(-6);
  promptEl.textContent = target;
  api.feedback('');
}

async function pick(sq) {
  if (!api.running || api.busy || !target) return;
  const t = target, ok = sq === t;
  if (ok) board.flash(sq, 'good', 260);
  else {
    board.flash(sq, 'bad', PAUSE);
    board.flash(t, 'good', PAUSE);
    board.setLabels({ [sq]: sq, [t]: t });
  }
  const go = await api.answer(ok, {
    q: `Find ${t}`, expected: t, given: sq,
    explain: ok ? '' : `You picked ${sq}. The square was ${t}.`, review: `You picked ${sq}.`,
    wait: ok ? 0 : PAUSE,
  });
  if (go) ask();
}

export default {
  id: 'find-square',
  wide: true,
  how: 'Click the named square. With a keyboard, the arrow keys move a cursor and <kbd>Enter</kbd> picks.',
  tap: 'Tap the named square.',
  tip: 'From Black’s side everything turns around: a1 is top right and the files run h to a from left to right.',
  options: [
    { key: 'side', label: 'Board seen from', type: 'seg', default: 'white', choices: [['white', 'White'], ['black', 'Black'], ['random', 'Random']] },
    { key: 'coords', label: 'Coordinates', type: 'seg', default: 'off', choices: [['off', 'Hidden'], ['on', 'Shown']] },
  ],
  mount(el, a) {
    api = a;
    // the board, the question and the feedback fit on one screen (drills.css: .dr-fs)
    el.innerHTML = `<div class="dr-q dr-q-board dr-fs">
      <div class="dr-qhead">
        <p class="dr-ask">Find</p>
        <p class="prompt dr-prompt" id="dr-fs-prompt" aria-live="polite"></p>
        <span class="chip dr-side" id="dr-fs-side"></span>
      </div>
      <div class="dr-boardbox" id="dr-fs-board" data-fit></div>
      <div class="dr-dockspot"></div>
    </div>`;
    promptEl = el.querySelector('#dr-fs-prompt');
    sideEl = el.querySelector('#dr-fs-side');
    board = api.board(el.querySelector('#dr-fs-board'), {
      mode: 'blank', coords: false, onSquare: pick, label: 'Board without pieces. Click the named square.',
    });
    api.keys({
      ArrowUp: () => moveCursor(0, -1), ArrowDown: () => moveCursor(0, 1),
      ArrowLeft: () => moveCursor(-1, 0), ArrowRight: () => moveCursor(1, 0),
      Enter: e => { if (cursor && !e.repeat) pick(cursor); }, ' ': e => { if (cursor && !e.repeat) pick(cursor); },
    });
    api.dock(el.querySelector('.dr-dockspot'));
  },
  start() { recent = []; lastSide = null; cursor = null; board.clearMarks(); ask(); },
  stop() { target = null; cursor = null; board.clearMarks(); board.setLabels({}); },
};
