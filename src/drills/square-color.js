// Square colour: no board. A square is named; answer light or dark. After a wrong answer a
// small board shows where the square is. Optional speech for eyes-closed practice.
import { squareColorQ } from './gen.js';
import { colorName } from '../lib/squares.js';

const PAUSE = 1600;
let api, promptEl, choices, mini, miniWrap, q = null, recent = [], locked = false;

function ask() {
  q = squareColorQ(Math.random, recent);
  recent = [...recent, q.sq].slice(-6);
  promptEl.textContent = q.sq;
  api.feedback('');
  miniWrap.hidden = true;
  mini.clearMarks();
  locked = false;
  api.say(q.sq);
}

async function answer(value) {
  if (!q || locked) return;
  locked = true;
  const cur = q, ok = value === cur.answer;
  choices.mark(value, ok ? 'good' : 'bad', ok ? 250 : PAUSE);
  let spoken = null;
  if (!ok) {
    mini.clearMarks();
    mini.mark(cur.sq, 'hint');
    miniWrap.hidden = false;
    spoken = api.say(`No. ${cur.sq} is ${colorName(cur.sq)}.`);
  }
  const go = await api.answer(ok, {
    expected: cur.answer, given: value, explain: cur.explain, review: `${cur.explain} You answered ${value}.`,
    wait: ok ? 0 : PAUSE, show: ok ? null : miniWrap,
  });
  if (!go) return;
  if (spoken) { await Promise.race([spoken, new Promise(r => setTimeout(r, 4000))]); if (!api.running || q !== cur) return; }
  ask();
}

export default {
  id: 'square-color',
  how: 'Press <kbd>L</kbd> for light or <kbd>D</kbd> for dark, or use <kbd>←</kbd> and <kbd>→</kbd>.',
  tap: 'Tap Light or Dark.',
  tip: 'Number the files a = 1 to h = 8 and add the rank: an even total is a dark square, an odd total is light.',
  options: [
    { key: 'speak', label: 'Say each square aloud (practise with your eyes closed)', type: 'check', default: false, speech: true },
  ],
  mount(el, a) {
    api = a;
    el.innerHTML = `<div class="dr-q dr-q-plain">
      <p class="dr-ask">Light or dark?</p>
      <p class="prompt dr-prompt" id="dr-sc-prompt" aria-live="polite"></p>
      <div class="dr-sc-answers"></div>
      <div class="dr-dockspot"></div>
      <div class="dr-mini" id="dr-sc-mini" data-fit hidden></div>
    </div>`;
    promptEl = el.querySelector('#dr-sc-prompt');
    choices = api.choices(el.querySelector('.dr-sc-answers'), [
      { value: 'light', html: '<span class="dr-swatch l" aria-hidden="true"></span><span>Light</span>', hint: 'L', keys: ['l', 'ArrowLeft'] },
      { value: 'dark', html: '<span class="dr-swatch d" aria-hidden="true"></span><span>Dark</span>', hint: 'D', keys: ['d', 'ArrowRight'] },
    ], answer);
    api.dock(el.querySelector('.dr-dockspot'));
    miniWrap = el.querySelector('#dr-sc-mini');
    mini = api.board(miniWrap, { mode: 'blank', coords: true, label: 'Where the square is' });
  },
  start() { recent = []; ask(); },
  stop() { q = null; locked = false; choices.clear(); miniWrap.hidden = true; },
};
