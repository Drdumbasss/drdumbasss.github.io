// Same diagonal? Two squares are named; do they share a diagonal? About half are yes; the
// no-cases are mostly near misses on the same colour (two files or ranks off a diagonal),
// so the colour of the squares alone does not give the answer away.
import { sameDiagonalQ } from './gen.js';
import { between } from '../lib/squares.js';

const PAUSE = 2000;
let api, promptEl, choices, mini, miniWrap, q = null, locked = false;

function ask() {
  q = sameDiagonalQ(Math.random, q);
  promptEl.textContent = `${q.a} and ${q.b}`;
  api.feedback('');
  miniWrap.hidden = true;
  locked = false;
  api.say(`${q.a} and ${q.b}`);
}

async function answer(value) {
  if (!q || locked) return;
  locked = true;
  const cur = q, ok = value === cur.answer;
  choices.mark(value, ok ? 'good' : 'bad', ok ? 250 : PAUSE);
  let spoken = null;
  if (!ok) {
    mini.clearMarks();
    mini.setArrows([]);
    mini.mark([cur.a, cur.b], 'hint');
    if (cur.answer) mini.mark(between(cur.a, cur.b), 'path');
    miniWrap.hidden = false;
    spoken = api.say(cur.explain);
  }
  const go = await api.answer(ok, {
    expected: cur.answer ? 'yes' : 'no', given: value ? 'yes' : 'no',
    explain: cur.explain, review: `${cur.explain} You answered ${value ? 'yes' : 'no'}.`, wait: ok ? 0 : PAUSE,
    show: ok ? null : miniWrap,
  });
  if (!go) return;
  if (spoken) { await Promise.race([spoken, new Promise(r => setTimeout(r, 5000))]); if (!api.running || q !== cur) return; }
  ask();
}

export default {
  id: 'same-diagonal',
  how: 'Press <kbd>Y</kbd> for yes or <kbd>N</kbd> for no, or use <kbd>←</kbd> and <kbd>→</kbd>.',
  tap: 'Tap Yes or No.',
  tip: 'Two squares share a diagonal when they are as many files apart as ranks apart.',
  options: [
    { key: 'speak', label: 'Say each pair aloud', type: 'check', default: false, speech: true },
  ],
  mount(el, a) {
    api = a;
    el.innerHTML = `<div class="dr-q dr-q-plain">
      <p class="dr-ask">On the same diagonal?</p>
      <p class="prompt dr-prompt" id="dr-sd-prompt" aria-live="polite"></p>
      <div class="dr-sd-answers"></div>
      <div class="dr-dockspot"></div>
      <div class="dr-mini" id="dr-sd-mini" data-fit hidden></div>
    </div>`;
    promptEl = el.querySelector('#dr-sd-prompt');
    choices = api.choices(el.querySelector('.dr-sd-answers'), [
      { value: true, label: 'Yes', hint: 'Y', keys: ['y', 'ArrowLeft'] },
      { value: false, label: 'No', hint: 'N', keys: ['n', 'ArrowRight'] },
    ], answer);
    api.dock(el.querySelector('.dr-dockspot'));
    miniWrap = el.querySelector('#dr-sd-mini');
    mini = api.board(miniWrap, { mode: 'blank', coords: true, label: 'The two squares on a board' });
  },
  start() { q = null; ask(); },
  stop() { q = null; locked = false; choices.clear(); miniWrap.hidden = true; },
};
