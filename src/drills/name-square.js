// Name the square: one square lights up on a board without coordinates; type its name or
// tap it on the keypad (checked as soon as a file and a rank are entered).
import { newSquare } from './gen.js';

const PAUSE = 1300;
const CUE = 300;   // a right answer stays green in the slots this long (or until the next key)
let api, board, entry, sideEl, target = null, recent = [], lastSide = null;

function ask() {
  const pref = api.opt('side');
  const side = pref === 'random' ? (Math.random() < 0.5 ? 'white' : 'black') : pref;
  board.clearMarks();
  board.setLabels({});
  if (side !== board.orientation) board.setOrientation(side);
  sideEl.textContent = side === 'white' ? 'Seen from White' : 'Seen from Black';
  sideEl.classList.remove('flip');
  void sideEl.offsetWidth;   // restart the cue animation
  if (pref === 'random' && lastSide !== null && side !== lastSide) sideEl.classList.add('flip');
  lastSide = side;
  target = newSquare(Math.random, recent);
  recent = [...recent, target].slice(-6);
  board.mark(target, 'focus');
  entry.reset();
  api.feedback('');
}

async function submit(sq) {
  if (!target) return;
  const t = target, ok = sq === t;
  entry.show(sq, ok ? 'good' : 'bad', ok ? CUE : 0);   // the next question comes at once after a right answer
  if (!ok) {
    board.unmark(t, 'focus');
    board.mark(t, 'good');
    board.mark(sq, 'bad');
    board.setLabels({ [t]: t, [sq]: sq });
  }
  const go = await api.answer(ok, {
    q: `The marked square was ${t}.`, expected: t, given: sq,
    explain: ok ? '' : `The square was ${t} (green). ${sq} is the red one.`, review: `You answered ${sq}.`,
    wait: ok ? 0 : PAUSE,
  });
  if (go) ask();
}

export default {
  id: 'name-square',
  wide: true,
  how: 'Type the square, for example <kbd>e</kbd> <kbd>4</kbd>, or use the keypad. It is checked as soon as it is complete; <kbd>Backspace</kbd> corrects.',
  tap: 'Tap the square’s file and rank on the keypad, for example e and 4. It is checked as soon as both are in.',
  tip: 'Count from the nearest edge or from the middle. Seen from White, the second file from the right is g, and the second rank above the middle is 6.',
  options: [
    { key: 'side', label: 'Board seen from', type: 'seg', default: 'white', choices: [['white', 'White'], ['black', 'Black'], ['random', 'Random']] },
  ],
  mount(el, a) {
    api = a;
    // the board, the answer and the feedback fit on one screen (drills.css: .dr-ns)
    el.innerHTML = `<div class="dr-q dr-q-board dr-ns">
      <div class="dr-qhead"><p class="dr-ask">Name the red square</p><span class="chip dr-side" id="dr-ns-side"></span></div>
      <div class="dr-boardbox" id="dr-ns-board" data-fit></div>
      <div class="dr-ns-entry" id="dr-ns-entry"></div>
      <div class="dr-dockspot"></div>
    </div>`;
    sideEl = el.querySelector('#dr-ns-side');
    board = api.board(el.querySelector('#dr-ns-board'), { mode: 'blank', coords: false, label: 'Board without coordinates. One square is marked red.' });
    entry = api.squareEntry(el.querySelector('#dr-ns-entry'), { onSquare: submit, label: 'Your answer' });
    api.dock(el.querySelector('.dr-dockspot'));
  },
  start() { recent = []; lastSide = null; ask(); },
  stop() { target = null; board.clearMarks(); board.setLabels({}); entry.reset(); },
};
