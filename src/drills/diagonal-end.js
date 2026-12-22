// Diagonal ends: from a square, follow a diagonal (directions as seen from White's side) to
// the edge of the board and name the last square. 10 questions.
import { diagonalEndQ, explainDiagonalEnd, pathText } from './gen.js';

let api, promptEl, entry, mini, miniWrap, q = null;

function ask() {
  q = diagonalEndQ(Math.random, q);
  promptEl.textContent = `From ${q.from}, go ${q.words}`;
  api.feedback('');
  miniWrap.hidden = true;
  entry.reset();
  api.say(`From ${q.from}, go ${q.words}.`);
}

async function submit(sq) {
  if (!q) return;
  const cur = q, ok = sq === cur.answer;
  entry.show(sq, ok ? 'good' : 'bad');
  if (!ok) {
    mini.clearMarks();
    mini.setLabels({});
    mini.mark(cur.from, 'sel');
    mini.mark(cur.path.slice(0, -1), 'path');
    mini.mark(cur.answer, 'good');
    if (sq !== cur.from) mini.mark(sq, 'bad');
    mini.setArrows([[cur.from, cur.answer, 'good']]);
    miniWrap.hidden = false;
  }
  const go = await api.answer(ok, {
    q: `From ${cur.from}, ${cur.words}:`, expected: cur.answer, given: sq,
    explain: ok ? pathText([cur.from, ...cur.path]) + '.' : `${explainDiagonalEnd(cur)} You answered ${sq}.`,
    show: ok ? null : miniWrap,
  });
  if (!go) return;
  if (api.answered >= api.meta.questions) api.end();
  else ask();
}

export default {
  id: 'diagonal-end',
  how: 'Type the last square before the edge, for example <kbd>h</kbd> <kbd>6</kbd>, or use the keypad. Up means towards rank 8 and right towards the h-file (White’s view).',
  tap: 'Tap the last square before the edge on the keypad, for example h and 6. Up means towards rank 8 and right towards the h-file (White’s view).',
  tip: 'Count the steps to both edges in that direction; the diagonal stops at the nearer one.',
  options: [
    { key: 'speak', label: 'Say each question aloud', type: 'check', default: false, speech: true },
  ],
  mount(el, a) {
    api = a;
    el.innerHTML = `<div class="dr-q dr-q-plain">
      <p class="dr-ask">Where does the diagonal end?</p>
      <p class="prompt md dr-prompt" id="dr-de-prompt" aria-live="polite"></p>
      <div class="dr-de-entry"></div>
      <div class="dr-dockspot"></div>
      <div class="dr-mini" id="dr-de-mini" data-fit hidden></div>
    </div>`;
    promptEl = el.querySelector('#dr-de-prompt');
    entry = api.squareEntry(el.querySelector('.dr-de-entry'), { onSquare: submit, label: 'Last square' });
    api.dock(el.querySelector('.dr-dockspot'));
    miniWrap = el.querySelector('#dr-de-mini');
    mini = api.board(miniWrap, { mode: 'blank', coords: true, label: 'The diagonal on a board' });
  },
  start() { q = null; ask(); },
  stop() { q = null; entry.reset(); miniWrap.hidden = true; },
};
