// Knight distance: how many moves does a knight need between two squares? Answers 1–6,
// corner cases included (a1 to b2 takes four). 10 questions.
import { knightDistanceQ, explainKnightDistance } from './gen.js';

let api, promptEl, choices, mini, miniWrap, q = null;

function showPath(path) {
  mini.clearMarks();
  mini.mark(path[0], 'sel');
  mini.mark(path[path.length - 1], 'hint');
  mini.setLabels(Object.fromEntries(path.slice(1).map((s, i) => [s, String(i + 1)])));
  mini.setArrows(path.slice(1).map((s, i) => [path[i], s, 'good']));
  miniWrap.hidden = false;
}

function ask() {
  q = knightDistanceQ(Math.random, q);
  choices.clear();
  promptEl.textContent = `${q.a} → ${q.b}`;
  api.feedback('');
  miniWrap.hidden = true;
  api.say(`${q.a} to ${q.b}`);
}

async function answer(n) {
  if (!q) return;
  const cur = q, ok = n === cur.answer;
  choices.mark(n, ok ? 'good' : 'bad', 0);
  if (!ok) { choices.mark(cur.answer, 'good', 0); showPath(cur.path); }
  const go = await api.answer(ok, {
    expected: cur.answer, given: n,
    explain: explainKnightDistance(cur) + (ok ? '' : ` You answered ${n}.`),
    show: ok ? null : miniWrap,
  });
  if (!go) return;
  if (api.answered >= api.meta.questions) api.end();
  else ask();
}

export default {
  id: 'knight-distance',
  how: 'Press <kbd>1</kbd> to <kbd>6</kbd> for the number of moves, or click a button.',
  tap: 'Tap the number of moves.',
  tip: 'A knight changes colour on every move, so between squares of the same colour the answer is even, and between different colours it is odd.',
  options: [
    { key: 'speak', label: 'Say each pair aloud', type: 'check', default: false, speech: true },
  ],
  mount(el, a) {
    api = a;
    el.innerHTML = `<div class="dr-q dr-q-plain">
      <p class="dr-ask">How many knight moves?</p>
      <p class="prompt dr-prompt" id="dr-kd-prompt" aria-live="polite"></p>
      <div class="dr-kd-answers"></div>
      <div class="dr-dockspot"></div>
      <div class="dr-mini" id="dr-kd-mini" data-fit hidden></div>
    </div>`;
    promptEl = el.querySelector('#dr-kd-prompt');
    choices = api.choices(el.querySelector('.dr-kd-answers'),
      [1, 2, 3, 4, 5, 6].map(n => ({ value: n, label: String(n), keys: [String(n)], cls: 'dr-num' })), answer);
    api.dock(el.querySelector('.dr-dockspot'));
    miniWrap = el.querySelector('#dr-kd-mini');
    mini = api.board(miniWrap, { mode: 'blank', coords: true, label: 'A shortest knight path' });
  },
  start() { q = null; ask(); },
  stop() { q = null; choices.clear(); miniWrap.hidden = true; mini.setLabels({}); mini.setArrows([]); },
};
