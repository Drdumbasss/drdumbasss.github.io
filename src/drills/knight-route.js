// Knight route: type a shortest knight path between two squares, square by square.
// Start square optional; separators: space, comma or dash. 8 questions.
import { knightRouteQ, checkKnightRoute, pathText } from './gen.js';

let api, promptEl, input, form, mini, miniWrap, q = null;
let sentAt = -Infinity;   // when Enter or Check last sent the answer box

function showPath(path) {
  mini.clearMarks();
  mini.mark(path[0], 'sel');
  mini.mark(path[path.length - 1], 'hint');
  mini.setLabels(Object.fromEntries(path.slice(1).map((s, i) => [s, String(i + 1)])));
  mini.setArrows(path.slice(1).map((s, i) => [path[i], s, 'good']));
  miniWrap.hidden = false;
}

function setEnabled(on) {
  input.disabled = !on;
  for (const b of form.querySelectorAll('button')) b.disabled = !on;
}

function ask() {
  q = knightRouteQ(Math.random, q);
  promptEl.textContent = `Knight from ${q.a} to ${q.b} in ${q.n} moves`;
  api.feedback('');
  miniWrap.hidden = true;
  input.value = '';
  input.classList.remove('good', 'bad');
  setEnabled(true);
  if (matchMedia('(hover: hover) and (pointer: fine)').matches) input.focus({ preventScroll: true });
  else api.keepFocus();   // Check has been disabled since the last answer
  api.say(`Knight from ${q.a} to ${q.b} in ${q.n} moves.`);
}

function send() {
  sentAt = performance.now();
  submit();
}

async function submit() {
  if (!q || !api.running || api.busy || input.disabled) return;
  const cur = q, res = checkKnightRoute(cur.a, cur.b, cur.n, input.value);
  if (res.format) { api.feedback(res.message, 'bad'); return; }
  setEnabled(false);
  const typed = pathText([cur.a, ...res.squares]);
  if (!res.ok) showPath(cur.path);
  const go = await api.answer(res.ok, {
    q: `${cur.a} to ${cur.b} in ${cur.n} moves:`, expected: pathText(cur.path), given: typed,
    explain: res.ok ? `${typed}.` : `${res.reason} One shortest route: ${pathText(cur.path)}.`,
    show: res.ok ? null : miniWrap,
  });
  if (!go) return;
  if (api.answered >= api.meta.questions) api.end();
  else ask();
}

// On-screen keys append to the text box, adding a space between squares.
function key(k) {
  if (input.disabled || !api.running || api.busy) return;
  let v = input.value;
  if (k === 'del') v = v.replace(/\s+$/, '').slice(0, -1);
  else if (k === 'clear') v = '';
  else if (/[a-h]/.test(k)) v = (/[a-h][1-8]$/i.test(v) ? v + ' ' : /\S$/.test(v) && !/[\s,-]$/.test(v) ? v + ' ' : v) + k;
  else v += k;
  input.value = v;
  input.classList.remove('bad');
}

export default {
  id: 'knight-route',
  how: 'Type the squares the knight lands on, for example <code>c3 d5 e3</code>, then press <kbd>Enter</kbd>. The start square is optional.',
  tap: 'With the keypad, tap the squares the knight lands on, for example <code>c3 d5 e3</code>, then tap Check. The start square is optional.',
  tip: 'Work backwards as well: list the squares a knight could reach the target from, then find one you can get to.',
  options: [
    { key: 'speak', label: 'Say each question aloud', type: 'check', default: false, speech: true },
  ],
  mount(el, a) {
    api = a;
    el.innerHTML = `<div class="dr-q dr-q-plain">
      <p class="dr-ask">Type a shortest route</p>
      <p class="prompt md dr-prompt" id="dr-kr-prompt" aria-live="polite"></p>
      <form class="dr-route" id="dr-kr-form" autocomplete="off">
        <div class="dr-route-row">
          <input class="input big" id="dr-kr-input" name="route" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" enterkeyhint="done" aria-label="Squares the knight lands on" placeholder="c3 d5 e3">
          <button type="submit" class="btn primary big" id="dr-kr-check">Check</button>
        </div>
        <div class="dr-keypad dr-keypad-route" role="group" aria-label="Keypad">
          <div class="dr-keyrow">${[...'abcdefgh'].map(c => `<button type="button" class="dr-key" data-k="${c}">${c}</button>`).join('')}</div>
          <div class="dr-keyrow">${[...'12345678'].map(c => `<button type="button" class="dr-key" data-k="${c}">${c}</button>`).join('')}</div>
        </div>
        <div class="dr-route-tools">
          <button type="button" class="btn ghost" data-k="del">Delete</button>
          <button type="button" class="btn ghost" data-k="clear">Clear</button>
        </div>
      </form>
      <div class="dr-dockspot"></div>
      <div class="dr-mini" id="dr-kr-mini" data-fit hidden></div>
    </div>`;
    promptEl = el.querySelector('#dr-kr-prompt');
    form = el.querySelector('#dr-kr-form');
    input = el.querySelector('#dr-kr-input');
    // The answer box is a form, but a frame that blocks form submission (sandboxed without
    // allow-forms) never fires 'submit': Enter and Check send the route themselves and cancel
    // the browser's submission. 'submit' then only comes from other ways of sending a form
    // (some on-screen keyboards), and is ignored right after a send, so nothing runs twice.
    input.addEventListener('keydown', e => {
      if (e.key !== 'Enter' || e.isComposing) return;
      e.preventDefault();
      if (!e.repeat) send();   // a held Enter sends once
    });
    el.querySelector('#dr-kr-check').addEventListener('click', e => { e.preventDefault(); send(); });
    form.addEventListener('submit', e => {
      e.preventDefault();
      if (performance.now() - sentAt > 500) send();
    });
    form.addEventListener('click', e => { const b = e.target.closest('[data-k]'); if (b) key(b.dataset.k); });
    api.dock(el.querySelector('.dr-dockspot'));
    miniWrap = el.querySelector('#dr-kr-mini');
    mini = api.board(miniWrap, { mode: 'blank', coords: true, label: 'A shortest knight route' });
  },
  start() { q = null; ask(); },
  stop() { q = null; setEnabled(false); input.blur(); miniWrap.hidden = true; mini.setLabels({}); mini.setArrows([]); },
  idle() { setEnabled(false); },
};
