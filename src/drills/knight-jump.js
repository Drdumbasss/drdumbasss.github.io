// Knight jump? Can a knight get from one square to the other in one move? About half are
// yes; no-cases are near misses (two squares diagonally, adjacent, same colour, 3-and-1…).
import { knightJumpQ } from './gen.js';

const PAUSE = 2000;
let api, promptEl, choices, mini, miniWrap, q = null, locked = false;

function ask() {
  q = knightJumpQ(Math.random, q);
  promptEl.textContent = `${q.a} → ${q.b}`;
  api.feedback('');
  miniWrap.hidden = true;
  locked = false;
  api.say(`${q.a} to ${q.b}`);
}

async function answer(value) {
  if (!q || locked) return;
  locked = true;
  const cur = q, ok = value === cur.answer;
  choices.mark(value, ok ? 'good' : 'bad', ok ? 250 : PAUSE);
  let spoken = null;
  if (!ok) {
    mini.clearMarks();
    mini.mark(cur.a, 'sel');
    mini.mark(cur.b, 'hint');
    mini.setArrows(cur.answer ? [[cur.a, cur.b, 'good']] : []);
    miniWrap.hidden = false;
    spoken = api.say(cur.explain.replace(/→/g, ' to '));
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
  id: 'knight-jump',
  how: 'Press <kbd>Y</kbd> for yes or <kbd>N</kbd> for no, or use <kbd>←</kbd> and <kbd>→</kbd>.',
  tap: 'Tap Yes or No.',
  tip: 'A knight jump is always 2 squares one way and 1 the other, and it always lands on the other colour.',
  options: [
    { key: 'speak', label: 'Say each pair aloud', type: 'check', default: false, speech: true },
  ],
  mount(el, a) {
    api = a;
    el.innerHTML = `<div class="dr-q dr-q-plain">
      <p class="dr-ask">One knight move?</p>
      <p class="prompt dr-prompt" id="dr-kj-prompt" aria-live="polite"></p>
      <div class="dr-kj-answers"></div>
      <div class="dr-dockspot"></div>
      <div class="dr-mini" id="dr-kj-mini" data-fit hidden></div>
    </div>`;
    promptEl = el.querySelector('#dr-kj-prompt');
    choices = api.choices(el.querySelector('.dr-kj-answers'), [
      { value: true, label: 'Yes', hint: 'Y', keys: ['y', 'ArrowLeft'] },
      { value: false, label: 'No', hint: 'N', keys: ['n', 'ArrowRight'] },
    ], answer);
    api.dock(el.querySelector('.dr-dockspot'));
    miniWrap = el.querySelector('#dr-kj-mini');
    mini = api.board(miniWrap, { mode: 'blank', coords: true, label: 'The two squares on a board' });
  },
  start() { q = null; ask(); },
  stop() { q = null; locked = false; choices.clear(); miniWrap.hidden = true; },
};
