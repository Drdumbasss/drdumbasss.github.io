// Line of sight: a small legal position (3–6 pieces) is described in words; answer a yes/no
// question about attacks, checks, legal moves or pins. Ground truth from chess.js (gen.js).
// Optionally the board is shown after each answer as a teaching aid. 12 questions.
import { lineOfSightQ } from './gen.js';

let api, wrapEl, whiteEl, blackEl, moveEl, questionEl, liveEl, choices, board, boardWrap, q = null, recentTypes = [];

function ask() {
  // Avoid three questions of the same kind in a row.
  let next;
  for (let i = 0; i < 6; i++) {
    next = lineOfSightQ(Math.random);
    if (!(recentTypes.length >= 2 && recentTypes.slice(-2).every(t => t === next.type))) break;
  }
  q = next;
  recentTypes = [...recentTypes, q.type].slice(-2);
  choices.clear();
  whiteEl.textContent = q.words.white;
  blackEl.textContent = q.words.black;
  moveEl.textContent = q.words.toMove;
  questionEl.textContent = q.text;
  liveEl.textContent = `${q.words.text} ${q.text}`;   // in one piece: lines that change together are read in any order
  api.feedback('');
  hideBoard();
  api.say(`${q.words.text} ${q.text}`);
}

// The board is only shown after an answer. On wide screens its place stays visible,
// covered by the veil (CSS decides; see .dr-los[data-board=on] in drills.css).
function hideBoard() {
  wrapEl.dataset.board = api.opt('board') ? 'on' : 'off';
  boardWrap.classList.remove('shown');
  board.clearMarks();
  board.setArrows([]);
  board.setPosition({});
  board.setVeil('Answer first');
}

function showBoard(cur) {
  board.clearMarks();
  board.setVeil(null);
  board.setPosition(cur.fen);
  board.setOrientation('white');
  for (const [sq, cls] of cur.show.marks) board.mark(sq, cls);
  board.setArrows(cur.show.arrows);
  boardWrap.classList.add('shown');
}

async function answer(value) {
  if (!q) return;
  const cur = q, ok = value === cur.answer;
  choices.mark(value, ok ? 'good' : 'bad', 0);
  const withBoard = !!api.opt('board');
  if (withBoard) showBoard(cur);
  const go = await api.answer(ok, {
    q: cur.text, expected: cur.answer ? 'yes' : 'no', given: value ? 'yes' : 'no',
    explain: cur.explain, wait: withBoard ? 'continue' : undefined, show: withBoard ? boardWrap : null,
  });
  if (!go) return;
  if (api.answered >= api.meta.questions) api.end();
  else ask();
}

export default {
  id: 'line-of-sight',
  how: 'Read the position, picture it, then press <kbd>Y</kbd> for yes or <kbd>N</kbd> for no (or <kbd>←</kbd> and <kbd>→</kbd>).',
  tap: 'Read the position, picture it, then tap Yes or No.',
  tip: 'Walk each line square by square from the piece and stop at the first piece in the way.',
  options: [
    { key: 'board', label: 'Show the board after each answer', type: 'check', default: true },
    { key: 'speak', label: 'Read each position aloud', type: 'check', default: false, speech: true },
  ],
  mount(el, a) {
    api = a;
    el.innerHTML = `<div class="dr-q dr-los">
      <div class="dr-los-pos">
        <p id="dr-los-white"></p>
        <p id="dr-los-black"></p>
        <p class="dr-los-move" id="dr-los-move"></p>
      </div>
      <p class="dr-los-q" id="dr-los-q"></p>
      <p class="visually-hidden" id="dr-los-live" aria-live="polite"></p>
      <div class="dr-los-answers"></div>
      <div class="dr-dockspot"></div>
      <div class="dr-los-board" id="dr-los-board" data-fit></div>
    </div>`;
    wrapEl = el.querySelector('.dr-los');
    whiteEl = el.querySelector('#dr-los-white');
    blackEl = el.querySelector('#dr-los-black');
    moveEl = el.querySelector('#dr-los-move');
    questionEl = el.querySelector('#dr-los-q');
    liveEl = el.querySelector('#dr-los-live');
    choices = api.choices(el.querySelector('.dr-los-answers'), [
      { value: true, label: 'Yes', hint: 'Y', keys: ['y', 'ArrowLeft'] },
      { value: false, label: 'No', hint: 'N', keys: ['n', 'ArrowRight'] },
    ], answer);
    api.dock(el.querySelector('.dr-dockspot'));
    boardWrap = el.querySelector('#dr-los-board');
    board = api.board(boardWrap, { mode: 'pieces', coords: true, label: 'The position, shown after your answer' });
  },
  idle() { hideBoard(); },
  option() { hideBoard(); },
  start() { q = null; recentTypes = []; ask(); },
  stop() { q = null; choices.clear(); hideBoard(); },
};
