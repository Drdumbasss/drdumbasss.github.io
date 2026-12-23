// Drills view: a picker (drills grouped by stage, with progress) and a runner that hosts
// one drill module at a time (start screen → run → results). In the app both are on the page. On
// the website the picker is the page /drills/ and each drill a page of its own with a runner:
// either element may be missing, and what is not on the page is a link or ctx.go() away.
//
// ---------------------------------------------------------------------------------------
// DRILL MODULE CONTRACT (src/drills/<id>.js), as in ARCHITECTURE.md, plus optional extras:
//
//   export default {
//     id: 'square-color',
//     mount(el, api) {},   // build the play area once in el (empty element)
//     start(api) {},       // begin a run: show the first question, bind keys
//     stop() {},           // stop the run's own timers/listeners/speech (called on end AND abort)
//     // optional:
//     options: [ { key, label, type: 'seg', choices: [[value, label], …], default },
//                { key, label, type: 'check', default: false, speech: true } ],
//                // shown beside the drill; saved in store prefs as 'drills.<id>.<key>';
//                // speech: true hides the option when speech.canSpeak() is false
//     how: 'trusted HTML',  // the "how to answer" line (use <kbd>)
//     tap: 'trusted HTML',  // the same for touch screens (shown instead of how there): tap
//                           // wording, no keys
//     tip: 'plain text',    // one-sentence technique tip
//     wide: true,           // the play area holds a big board: up to 1179px it has the whole width during a run
//     disabled: 'text',     // drill not ready: show this text instead of the Start button
//     idle(api) {},         // the runner opened or returned to its start screen
//     option(key, value, api) {},  // an option changed (only possible while not running)
//   }
//
// API — one object per drill, made when its runner first opens:
//   api.id, api.meta (DRILLS[id]), api.store, api.speech, api.toast
//   api.running   true from start until the run ends or is stopped
//   api.busy      true while an answer's feedback pause or a Continue button is pending;
//                 ignore input then (api.choices / api.squareEntry already do)
//   api.score     correct answers so far (timed/count drills); level passed (level drills)
//   api.answered, api.correct
//   api.touch     true on touch screens (no hover, coarse pointer): word in-drill texts for
//                 tapping there ("Tap Resume" rather than "Press Space")
//   api.answer(correct, { q, expected, given, explain, review, wait, show }) → Promise<boolean>
//       Counts the answer and shows the feedback line ("Correct." / "Wrong." + explain;
//       timed drills show explain only for wrong answers). The line stays until the drill
//       clears it: call api.feedback('') when the next question appears. A timed drill's
//       "Correct." outlasts that call by CORRECT_MS (its next question comes at once), so it
//       can be seen and read out. q (the question in words; leave it out when the review
//       text repeats it) and review (default: explain)
//       make up the mistake review on the results screen; give a separate review text when
//       explain points at something on screen ("the green square") or to add the learner's
//       answer. Resolves true when the drill should show its next question, false when the run
//       ended or was stopped meanwhile (always `if (!(await api.answer(…))) return;`).
//       Default pause: timed → next at once after a right answer, 1300 ms with input
//       locked after a wrong one; count/level → 900 ms after a right answer, a Continue
//       button (Enter) after a wrong one. wait: <ms> | 'continue' overrides this.
//       show: an element shown with this answer (an explanation board). A data-fit board
//       is sized to the room left on the screen (see Scrolling); with a Continue button the
//       page scrolls, if it must, to bring the feedback, the button and it on screen.
//   api.end(score?)  finish the run. Timed drills end by themselves when the clock runs
//       out; count drills call api.end() after their last answer (score: the number of
//       correct answers); level drills call api.end(levelPassed) (0 = none).
//       Every finished run is recorded once with store.recordDrill(id, score) (a timed run
//       with no answers at all is not). A count run is recorded as soon as its last question
//       is answered, so leaving at its last pause (Stop, All drills, Esc, another view) keeps
//       it; other stopped runs are never recorded.
//   api.pause(label = 'Continue', { show }) → Promise<boolean>   Continue button (Enter); not
//       counted. show: as for api.answer (e.g. the verdict above the button).
//   api.wait(ms) → Promise<boolean>   sleep inside the run (false if the run stopped)
//   api.later(fn, ms)                 setTimeout that is cleared when the run stops
//   api.feedback(text, kind?)         message in the feedback line, not counted ('good'|'bad'|'')
//   api.keepFocus()                   call it when the drill has hidden or disabled a button of its own that
//                                     was pressed: the card takes the focus, if nothing else has it
//   api.setStatus(text)               small status line under the drill ("Level 3 · 8 moves")
//   api.board(el, opts) → Board       new Board(el, opts) from src/lib/board.js
//   api.onKeys(map, opts) → unbind    ui.onKeys, unbound automatically when the run stops
//   api.keys(map, opts)               like onKeys but kept: bound at the start of every run
//                                     (call it once in mount)
//   api.opt(key)                      current value of one of the drill's options
//   api.say(text) → Promise           speak when the drill's 'speak' option is on, even if the
//                                     app's voice switch is off (the option is an explicit opt-in)
//   api.choices(el, defs, onPick) → { el, button(value), mark(value, 'good'|'bad', ms), clear() }
//       big answer buttons. defs: [{ value, label | html (trusted), hint: 'Y', keys: ['y','ArrowLeft'], cls }]
//       Clicks and keys call onPick(value, button) only while running and not busy.
//       mark(…, 0) keeps the colour until clear() (call clear() when the next question appears).
//   api.squareEntry(el, { onSquare, label }) → { reset(), show(text, kind, ms) }
//       square input: keys a–h and 1–8 (either order; Backspace deletes) plus an on-screen
//       keypad (files on one row, ranks on the next); calls onSquare('e4') as soon as a
//       square is complete. Call reset() for the next question (input stays locked after a
//       submit until reset()). show(text, kind, ms): an answer in the slots ('good'|'bad');
//       with ms it stays that long even after reset(), until the next key (a right-answer cue).
//   api.dock(el)   move the framework's feedback line, status line and Continue button into
//                  el (somewhere inside your own layout); default is below the play area.
//
// Scrolling: a run starts with the card at the top of the screen, under the sticky site
// header (wide screens) or its own sticky score bar (phones). Nothing scrolls during a run
// except to show a Continue button (with its feedback and `show`) and, once it is pressed,
// to put the card back at the top for what comes next. So a timed drill's question, answer
// controls and feedback must fit on one screen together.
// Boards that must fit: give the board's box the data-fit attribute and a CSS width of
// min(<its own limits>, max(<least size>, 100svh - var(--dr-other, <guess>))). The framework
// measures --dr-other: everything else that must be on the screen with it (the bars, the
// card above the box and what is stacked below it, with the card at the top). Visible
// data-fit boxes are measured when a run starts and when the window is resized; a hidden
// one (an explanation board) when it is passed as `show`. Reserve the feedback lines a
// wrong answer needs (min-height), so that showing them does not push anything off screen.
// A phone held sideways has room for little else than the board: a drill can mark the part that
// matters with data-top (one per drill), and a run then starts with it at the top, not the card.
//
// Keys: during a run Escape does what Stop does (back to the drill's start screen); on the
// start and end screens it goes back to all drills (not on the website, where that would leave
// the page); in a text field it is left to the field.
// A drill's text box sends its answer from its own Enter keydown and its button's click, not
// from the form's 'submit' (a frame sandboxed without allow-forms never fires it), and calls
// preventDefault() on that keydown: the runner ignores an Enter whose default was prevented, so
// the same key never also presses the Continue button the answer brings up.
// ---------------------------------------------------------------------------------------
import { DRILLS, STAGES, PUZZLE_SETS } from '../lib/curriculum.js';
import { Board } from '../lib/board.js';
import { $, $$, esc, h, Timer, onKeys, fmtClock, reducedMotion, toast, anew } from '../lib/ui.js';
import { goTag, linkAttrs, onSite } from '../lib/links.js';

// The drill modules this page can run, by id: all of them in the app (main.js, from
// src/drills/index.js), only its own on a drill page of the website (site/boot/drill.js).
export const MODULES = {};

const PAUSE_WRONG_TIMED = 1300;
const PAUSE_RIGHT = 900;
const CORRECT_MS = 800;        // a timed drill's "Correct." stays this long under the next question
const END_GUARD_MS = 700;      // ignore Enter/Space right after a run ends (no accidental restarts)

let ctx, store, speech;
let E = {};                    // elements
let visible = false;
let current = null;            // id of the open runner, null = picker
let pendingOpen = null;        // from restore()
let lastOpened = null;
const D = {};                  // id -> { id, mod, api, el, mounted, failed, keymaps, dockTarget }
let run = null;                // the current or last run
let keysBound = false;
let fitQueued = false;
const nextFrame = fn => (typeof requestAnimationFrame === 'function' ? requestAnimationFrame(fn) : setTimeout(fn, 16));

// ----------------------------------------------------------------------------- lifecycle
export function init(c) {
  ctx = c; store = c.store; speech = c.speech;
  E = {
    picker: $('#dr-picker'), runner: $('#dr-runner'), stages: $('#dr-stages'), overall: $('#dr-overall'),
    back: $('#dr-back'), stage: $('#dr-stage'), name: $('#dr-name'), blurb: $('#dr-blurb'), how: $('#dr-how'),
    tip: $('#dr-tip'), options: $('#dr-options'), best: $('#dr-best'), card: $('#dr-card'),
    top: $('#dr-card .dr-top'), hud: $('#dr-hud'), hudScore: $('#dr-hud-score'), score: $('#dr-score'), progress: $('#dr-progress'),
    time: $('#dr-time'), stop: $('#dr-stop'), bar: $('#dr-bar'), barFill: $('#dr-bar-fill'),
    start: $('#dr-start'), startWhat: $('#dr-start-what'), startSub: $('#dr-start-sub'), startNote: $('#dr-start-note'),
    go: $('#dr-go'), play: $('#dr-play'), mounts: $('#dr-mounts'), dock: $('#dr-dock'),
    feedback: $('#dr-feedback'), status: $('#dr-status'), contRow: $('#dr-continue-row'), cont: $('#dr-continue'),
    end: $('#dr-end'), live: $('#dr-live'),
  };
  if (E.picker) E.stages.addEventListener('click', e => {
    const b = e.target.closest('[data-drill]');
    if (b) openRunner(b.dataset.drill);
  });
  if (E.runner) bindRunner();
  store.onChange(() => {
    if (!visible) return;
    if (!current) { if (E.picker) renderPicker(); }
    else if (!isRunning()) renderBest();
  });
}

function bindRunner() {
  E.back?.addEventListener('click', () => showPicker());
  E.go.addEventListener('click', () => startRun());
  E.stop.addEventListener('click', () => abortRun());
  E.cont.addEventListener('click', () => run?.cont?.());
  E.end.addEventListener('click', e => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    if (b.dataset.act === 'again') startRun();
    else if (b.dataset.act === 'next') openRunner(b.dataset.id);
    else showPicker();
  });
  E.options.addEventListener('click', e => {
    const b = e.target.closest('button[data-opt]');
    if (b && !isRunning()) setOption(b.dataset.opt, b.dataset.val);
  });
  E.options.addEventListener('change', e => {
    const i = e.target.closest('input[data-opt]');
    if (i && !isRunning()) setOption(i.dataset.opt, i.checked);
  });
  // The "Drills" nav link does nothing while the hash is already #drills: take it to the picker.
  document.addEventListener('click', e => {
    const a = e.target.closest?.('a[href="#drills"]');
    if (a && visible && current && location.hash === '#drills') { e.preventDefault(); showPicker(); }
  });
  // a resized window (a turned phone, a site header that wraps) leaves other room for boards
  let wide = window.innerWidth, turned = false;
  window.addEventListener?.('resize', () => {
    if (window.innerWidth !== wide) { wide = window.innerWidth; turned = true; }
    if (!visible || !isRunning()) { turned = false; return; }
    if (fitQueued) return;
    fitQueued = true;
    nextFrame(() => {
      fitQueued = false;
      fitRun();
      if (turned && isRunning()) {   // a turned phone: the task is at the top of the screen again, or the explanation with its button and board
        if (E.contRow.hidden) alignCard(); else run.explain?.();
      }
      turned = false;
    });
  });
  speech.onAvailability?.(() => { if (visible && current && !isRunning()) renderOptions(); });
  speech.ready?.then?.(() => { if (visible && current && !isRunning()) renderOptions(); });
}

// params: { id } opens that drill. still: the page has just loaded (website): nothing scrolls or
// takes the focus.
export function show(params = {}) {
  visible = true;
  if (!keysBound) { document.addEventListener('keydown', onKey); keysBound = true; }
  const still = !!params?.still;
  let id = params && DRILLS[params.id] && MODULES[params.id] ? params.id : null;
  // the drill that was open before a republish (restore): reopened without taking the focus
  const restored = !id && !!pendingOpen;
  if (restored) id = pendingOpen;
  pendingOpen = null;
  if (id) openRunner(id, { focus: !restored && !still, scroll: !still }); else showPicker({ scroll: !still });
}

export function hide() {
  visible = false;
  abortRun(true);
  // Coming back from another view starts at the top of the list, like every other view
  // (focusing the last drill's row would scroll the page away from the top).
  current = null;
  if (keysBound) { document.removeEventListener('keydown', onKey); keysBound = false; }
  speech?.stopSpeaking();
}

// After a republish the open drill comes back on its start screen (a run is not kept). `open` is
// only set while the view is shown, and main.js puts the view back in the hash before restore()
// runs when the host dropped it (if the address cannot change, the hash stays empty and main.js
// opens the view anyway). The drill reopens on that first route only.
export function snapshot() { return { open: current }; }
export function restore(state) {
  if (!state || !DRILLS[state.open] || !MODULES[state.open]) return;
  if (location.hash && location.hash !== '#drills') return;
  pendingOpen = state.open;
  setTimeout(() => { pendingOpen = null; }, 0);   // main.js routes at once, in the same task
}

// ----------------------------------------------------------------------------- picker
const isMastered = id => (store.drill(id).best || 0) >= DRILLS[id].target;
const drillIdsOf = st => st.items.filter(([k, id]) => k === 'drill' && DRILLS[id]).map(([, id]) => id);
const ORDER = STAGES.flatMap(drillIdsOf);

function lengthLabel(m) {
  return m.kind === 'timed' ? `${m.seconds} s` : m.kind === 'count' ? `${m.questions} questions` : `${m.levels} levels`;
}
function scoreLabel(id) {
  const m = DRILLS[id], d = store.drill(id);
  if (!d.runs) return 'Not tried yet';
  return m.kind === 'level' ? `Best level ${d.best || 0} · target ${m.target}` : `Best ${d.best || 0} · target ${m.target}`;
}
const pct = (a, b) => `${Math.max(0, Math.min(100, Math.round((a / b) * 100)))}%`;

function showPicker({ scroll = true } = {}) {
  abortRun(true);
  if (!E.picker) { ctx.go('drills'); return; }
  const from = current;
  current = null;
  if (E.runner) E.runner.hidden = true;
  E.picker.hidden = false;
  renderPicker();
  if (scroll) window.scrollTo({ top: 0 });
  const item = from && E.stages.querySelector(`[data-drill="${from}"]`);
  if (item) item.focus({ preventScroll: false });
}

function renderPicker() {
  const ids = ORDER;
  const done = ids.filter(isMastered).length;
  const next = ids.find(id => !isMastered(id));
  E.overall.innerHTML = `
    <p class="dr-overall-num"><b>${done}</b> of ${ids.length} drills mastered</p>
    <div class="meter good" role="img" aria-label="${done} of ${ids.length} drills mastered"><i style="width:${pct(done, ids.length)}"></i></div>`;

  const parts = [];
  for (const st of STAGES) {
    const list = drillIdsOf(st);
    if (!list.length) continue;
    const m = list.filter(isMastered).length;
    const puzzles = st.items.filter(([k, id]) => k === 'puzzles' && PUZZLE_SETS[id]).map(([, id]) => PUZZLE_SETS[id].name);
    parts.push(`
    <section class="dr-stage${m === list.length ? ' is-done' : ''}" aria-labelledby="dr-st-${st.id}">
      <div class="dr-stage-head">
        <p class="dr-kicker">Stage ${st.id}</p>
        <h2 id="dr-st-${st.id}">${esc(st.name)}</h2>
        <p class="dr-stage-goal">${esc(st.goal)}</p>
        <div class="dr-stage-prog">
          <span>${m} of ${list.length} mastered</span>
          <div class="meter${m === list.length ? ' good' : ''}" aria-hidden="true"><i style="width:${pct(m, list.length)}"></i></div>
        </div>
      </div>
      <div class="dr-stage-body">
        <ul class="dr-list">${list.map(id => itemHtml(id, id === next)).join('')}</ul>
        ${puzzles.length ? `<p class="dr-stage-more">This stage also has puzzle sets: ${esc(puzzles.join(', '))}. <a ${linkAttrs({ view: 'puzzles' })}>Open puzzles</a></p>` : ''}
      </div>
    </section>`);
  }
  const last = STAGES.filter(st => !drillIdsOf(st).length).pop();
  if (last) parts.push(`
    <section class="dr-stage dr-stage-after" aria-labelledby="dr-st-${last.id}">
      <div class="dr-stage-head">
        <p class="dr-kicker">Stage ${last.id}</p>
        <h2 id="dr-st-${last.id}">${esc(last.name)}</h2>
        <p class="dr-stage-goal">${esc(last.goal)}</p>
      </div>
      <div class="dr-stage-body dr-stage-cta">
        <p>The last stage has no drills: you play endgames and games against the computer with the board hidden.</p>
        <a class="btn" ${linkAttrs({ view: 'play', mode: 'game' })}>Go to Play blind</a>
      </div>
    </section>`);
  E.stages.innerHTML = parts.join('');
}

function itemHtml(id, isNext) {
  const m = DRILLS[id], d = store.drill(id), mastered = isMastered(id);
  const state = mastered ? '<span class="chip ok">Mastered</span>' : isNext ? '<span class="chip on">Next up</span>' : '';
  return `<li>${goTag({ view: 'drills', id }, `
    <span class="dr-item-main">
      <span class="dr-item-name"><span>${esc(m.name)}</span> <span class="dr-item-len">${esc(lengthLabel(m))}</span></span>
      <span class="dr-item-blurb">${esc(m.blurb)}</span>
    </span>
    <span class="dr-item-side">
      <span class="dr-item-score">${esc(scoreLabel(id))}</span>
      <span class="meter${mastered ? ' good' : ''}" aria-hidden="true"><i style="width:${pct(d.best || 0, m.target)}"></i></span>
    </span>
    <span class="dr-item-state">${state}</span>
    <span class="dr-item-go" aria-hidden="true">→</span>
  `, { cls: `dr-item${mastered ? ' is-mastered' : ''}`, attrs: `id="dr-item-${esc(id)}"`, app: `data-drill="${esc(id)}"` })}</li>`;
}

// ----------------------------------------------------------------------------- runner
function drill(id) {
  if (D[id]) return D[id];
  const d = D[id] = { id, mod: MODULES[id], el: null, mounted: false, failed: false, keymaps: [], dockTarget: null };
  d.api = makeApi(d);
  return d;
}

function ensureMounted(d) {
  if (d.mounted) return;
  d.mounted = true;
  d.el = document.createElement('div');
  d.el.className = 'dr-drill';
  d.el.id = 'dr-drill-' + d.id;
  d.el.dataset.drill = d.id;
  E.mounts.append(d.el);
  try { d.mod.mount(d.el, d.api); }
  catch (e) {
    console.error('drill mount failed:', d.id, e);
    d.failed = true;
    d.el.textContent = 'This drill could not be loaded.';
  }
}

// focus: false when the page is being restored (nothing takes the focus then); scroll: false when
// it has just loaded
function openRunner(id, { focus = true, scroll = true } = {}) {
  if (!DRILLS[id] || !MODULES[id]) return showPicker();
  if (!E.runner) { ctx.go('drills', { id }); return; }
  abortRun(true);
  current = lastOpened = id;
  const d = drill(id), meta = DRILLS[id];
  if (E.picker) E.picker.hidden = true;
  E.runner.hidden = false;
  const st = STAGES.find(s => s.id === meta.stage);
  E.stage.textContent = st ? `Stage ${st.id} · ${st.name}` : '';
  if (!onSite()) E.name.textContent = meta.name;   // a drill page has its own heading
  E.blurb.textContent = meta.blurb;
  // touch screens get the tap wording instead of the keys (CSS picks one: .dr-how-keys/-tap)
  E.how.innerHTML = d.mod.tap
    ? `<span class="dr-how-keys">${d.mod.how || ''}</span><span class="dr-how-tap">${d.mod.tap}</span>`
    : d.mod.how || '';
  E.how.hidden = !d.mod.how && !d.mod.tap;
  E.tip.textContent = d.mod.tip ? 'Tip: ' + d.mod.tip : '';
  E.tip.hidden = !d.mod.tip;
  E.runner.classList.toggle('is-wide', !!d.mod.wide);
  ensureMounted(d);
  for (const el of E.mounts.children) el.hidden = el !== d.el;
  (d.dockTarget || E.play).append(E.dock);
  renderOptions();
  renderBest();
  setState('idle');
  try { d.mod.idle?.(d.api); } catch (e) { console.error(e); }
  if (scroll) window.scrollTo({ top: 0 });
  if (focus && !E.go.hidden) E.go.focus({ preventScroll: true });
}

function setState(state) {
  E.runner.dataset.state = state;
  const meta = current && DRILLS[current];
  E.start.hidden = state !== 'idle';
  E.play.hidden = state !== 'running';
  E.end.hidden = state !== 'ended';
  E.hud.hidden = state !== 'running';
  E.bar.hidden = state !== 'running' || !meta || meta.kind === 'level';
  for (const c of $$('button, input', E.options)) c.disabled = state === 'running';
  if (state === 'idle') renderStartScreen();
}

function renderStartScreen() {
  const d = D[current], m = DRILLS[current], best = store.drill(current);
  E.startWhat.textContent = m.kind === 'timed' ? `${m.seconds} seconds` : m.kind === 'count' ? `${m.questions} questions` : `${m.levels} levels`;
  E.startSub.textContent = (m.kind === 'timed' ? 'Answer as many as you can before time runs out.'
    : m.kind === 'count' ? 'No clock: take your time and get them right.'
      : 'Each level is harder than the last. Pass one to go on to the next.')
    + ` Target ${m.kind === 'level' ? 'level ' : ''}${m.target}` + (best.runs ? `, your best ${best.best || 0}.` : '.');
  const blocked = d.failed ? 'This drill could not be loaded.' : d.mod.disabled || '';
  E.startNote.textContent = blocked;
  E.startNote.hidden = !blocked;
  E.go.hidden = !!blocked;
  E.go.textContent = best.runs ? 'Start again' : 'Start';
  E.start.querySelector('.dr-keys').hidden = !!blocked;
}

function renderOptions() {
  const d = D[current];
  if (!d) return;
  const opts = (d.mod.options || []).filter(o => !o.speech || speech.canSpeak());
  const parts = [];
  for (const o of opts) {
    const v = d.api.opt(o.key);
    if (o.type === 'check') {
      parts.push(`<label class="check dr-opt dr-opt-check"><input type="checkbox" data-opt="${esc(o.key)}"${v ? ' checked' : ''}><span>${esc(o.label)}</span></label>`);
    } else {
      const gid = `dr-opt-${esc(current)}-${esc(o.key)}`;
      parts.push(`<div class="dr-opt"><span class="dr-opt-label" id="${gid}">${esc(o.label)}</span>
        <div class="seg" role="group" aria-labelledby="${gid}">${o.choices.map(([val, label]) =>
          `<button type="button" data-opt="${esc(o.key)}" data-val="${esc(val)}" aria-pressed="${val === v}">${esc(label)}</button>`).join('')}</div></div>`);
    }
  }
  E.options.innerHTML = parts.join('');
  E.options.hidden = !parts.length;
  for (const c of $$('button, input', E.options)) c.disabled = isRunning();
}

function setOption(key, value) {
  const d = D[current];
  const o = (d?.mod.options || []).find(x => x.key === key);
  if (!o) return;
  if (o.type === 'seg' && !o.choices.some(([v]) => v === value)) return;
  store.setPref(`drills.${current}.${key}`, o.type === 'check' ? !!value : value);
  for (const b of $$(`button[data-opt="${key}"]`, E.options)) b.setAttribute('aria-pressed', String(b.dataset.val === value));
  try { d.mod.option?.(key, d.api.opt(key), d.api); } catch (e) { console.error(e); }
}

function renderBest() {
  if (!current) return;
  const m = DRILLS[current], s = store.drill(current), best = s.best || 0, mastered = best >= m.target;
  const unit = m.kind === 'level' ? 'level ' : '';
  const last = (s.last || []).slice(-5).map(x => x.s);
  E.best.innerHTML = `
    <div class="dr-best-row">
      <span>${s.runs ? `Your best <b>${esc(unit + best)}</b>` : 'No runs yet'} · target ${esc(unit + m.target)}</span>
      ${mastered ? '<span class="chip ok">Mastered</span>' : ''}
    </div>
    <div class="meter${mastered ? ' good' : ''}" aria-hidden="true"><i style="width:${pct(best, m.target)}"></i></div>
    ${last.length ? `<p class="dr-best-last">Last ${last.length === 1 ? 'run' : `${last.length} runs`}: ${esc(last.join(', '))}</p>` : ''}`;
}

// ----------------------------------------------------------------------------- runs
const isRunning = () => !!run && run.state === 'running';
const runningFor = id => isRunning() && run.id === id;

function startRun() {
  if (!current || isRunning()) return;
  const id = current, d = D[id], meta = DRILLS[id];
  if (d.failed || d.mod.disabled) return;
  run = {
    id, state: 'running', answered: 0, correct: 0, score: 0, mistakes: [], busy: 0,
    unbinds: [], timeouts: new Set(), resolvers: new Set(), cont: null, timer: null, endedAt: 0,
    saved: null,   // { score, rec } once a count run is recorded at its last answer
    held: null,    // the "Correct." of a timed drill while it outlasts api.feedback('')
  };
  setState('running');
  showFeedback('', '', '');
  E.status.textContent = '';
  E.contRow.hidden = true;
  E.hudScore.hidden = meta.kind === 'level';
  E.time.hidden = meta.kind !== 'timed';
  for (const [map, opts] of d.keymaps) run.unbinds.push(onKeys(map, opts));
  updateHud();
  if (meta.kind === 'timed') {
    E.time.textContent = fmtClock(meta.seconds);
    E.barFill.style.width = '100%';
    run.timer = new Timer(meta.seconds, { onTick: tick, onEnd: () => endRun() });
  }
  const r = run;
  try { d.mod.start(d.api); }
  catch (e) {
    console.error('drill start failed:', id, e);
    abortRun();
    toast('This drill hit a problem and stopped.', { kind: 'bad' });
    return;
  }
  if (run !== r || !isRunning()) return;   // the drill ended the run inside start()
  run.timer?.start();
  keepFocus();
  fitRun();
  alignCard();
}

// The button that was pressed is gone (Start, Continue, one of the drill's own). Unless the drill has put
// the focus somewhere, the card takes it: a screen reader goes on from there, and Tab leads to the answers.
function keepFocus() {
  const at = document.activeElement;
  if (!at || at === document.body || !at.getClientRects().length || at.closest('.dr-info, .dr-startscreen, .dr-endscreen')) E.card.focus({ preventScroll: true });
}

function tick(left) {
  if (!isRunning()) return;
  const total = DRILLS[run.id].seconds;
  E.time.textContent = fmtClock(left);
  E.time.classList.toggle('low', left <= 5);
  E.barFill.style.width = pct(left, total);
}

function updateHud() {
  if (!run) return;
  const meta = DRILLS[run.id];
  E.score.textContent = String(run.correct);
  if (meta.kind === 'count') {
    const n = Math.min(run.answered + (run.busy ? 0 : 1), meta.questions);
    E.progress.textContent = `Question ${n} of ${meta.questions}`;
    E.barFill.style.width = pct(run.answered, meta.questions);
  } else E.progress.textContent = '';
}

// Stop everything that belongs to the run. state: 'ended' | 'aborted'
function stopRun(state) {
  const r = run;
  r.state = state;
  r.timer?.stop();
  for (const u of r.unbinds) { try { u(); } catch { /* ignore */ } }
  r.unbinds = [];
  for (const t of r.timeouts) clearTimeout(t);
  r.timeouts.clear();
  for (const res of [...r.resolvers]) res(false);
  r.resolvers.clear();
  r.cont = null;
  r.busy = 0;
  E.contRow.hidden = true;
  E.live.textContent = '';   // the line it repeats goes off the screen
  E.time.classList.remove('low');
  try { D[r.id].mod.stop(); } catch (e) { console.error(e); }
  speech.stopSpeaking();
}

function endRun(score) {
  if (!isRunning()) return;
  const meta = DRILLS[run.id], saved = run.saved;
  const final = saved ? saved.score : meta.kind === 'level'
    ? Math.max(0, Math.min(meta.levels, Math.round(Number(score) || 0)))
    : Math.max(0, Math.round(Number(score ?? run.correct) || 0));
  stopRun('ended');
  run.score = final;
  run.endedAt = performance.now();
  const rec = saved ? saved.rec : meta.kind === 'level' || run.answered > 0 ? store.recordDrill(run.id, final) : null;
  showEnd(rec);
}

// A count run whose last question is answered is already recorded (api.answer), so it is kept.
function abortRun(silent) {
  if (!isRunning()) return;
  stopRun('aborted');
  if (!silent) {
    setState('idle');
    if (run.saved) renderBest();
    E.go.focus({ preventScroll: true });
    reveal([E.go]);   // on a phone held sideways it can lie below the screen
  }
}

function showEnd(rec) {
  const id = run.id, m = DRILLS[id], s = store.drill(id), best = s.best || 0, score = run.score;
  const reached = score >= m.target, masteredBefore = !reached && best >= m.target;
  const title = m.kind === 'timed' ? 'Time’s up' : m.kind === 'count' ? 'Run complete'
    : score > 0 ? `Level ${score} passed` : 'No level passed yet';
  const unit = m.kind === 'timed' ? `correct in ${m.seconds} seconds` : m.kind === 'count' ? `correct out of ${m.questions}`
    : `of ${m.levels} levels`;
  const gap = m.target - score;
  let verdict;
  if (!rec) verdict = 'No answers this time, so the run was not saved.';
  else if (reached) verdict = best > score ? `Target reached. Your best is ${best}.` : 'Target reached: this drill is mastered.';
  else if (masteredBefore) verdict = `${gap} short of the target this time. You mastered it before with ${best}.`;
  else verdict = m.kind === 'level' ? `Pass level ${m.target} to reach the target.`
    : `${gap} more correct ${gap === 1 ? 'answer' : 'answers'} to reach the target of ${m.target}.`;
  const chips = [
    rec?.isBest && score > 0 ? '<span class="chip on">New best</span>' : '',
    best >= m.target ? '<span class="chip ok">Mastered</span>' : '',
  ].join('');
  const acc = run.answered ? `${Math.round((run.correct / run.answered) * 100)}%` : '';
  const stats = [
    ['Best', (m.kind === 'level' ? 'level ' : '') + best],
    ['Target', (m.kind === 'level' ? 'level ' : '') + m.target],
    acc ? ['Accuracy', `${acc} (${run.correct} of ${run.answered})`] : null,
  ].filter(Boolean);
  const mistakes = run.mistakes.slice(0, 8).map(x => {
    const q = x.q != null ? `<b>${esc(x.q)}</b> ` : '';
    const body = x.review || x.explain || (x.expected != null ? `Answer: ${x.expected}${x.given != null ? ` (you answered ${x.given})` : ''}.` : '');
    return `<li>${q}${esc(body)}</li>`;
  });
  const nextId = ORDER[ORDER.indexOf(id) + 1];
  // Level drills: say which level "Again" plays (with Level = Next it moves on after a pass).
  let againLabel = 'Again';
  if (m.kind === 'level' && D[id]?.api) {
    const lv = D[id].api.opt('level');
    const n = lv && lv !== 'next' ? Math.min(m.levels, Math.max(1, Math.round(+lv) || 1)) : Math.min(m.levels, best + 1);
    againLabel = n === score ? `Play level ${n} again` : `Play level ${n}`;
  }
  E.end.innerHTML = `
    <p class="dr-end-title">${esc(title)}</p>
    <p class="dr-end-score"><b>${score}</b> <span>${esc(unit)}</span></p>
    ${chips ? `<p class="dr-end-chips">${chips}</p>` : ''}
    <p class="dr-end-verdict">${esc(verdict)}</p>
    <dl class="dr-stats">${stats.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>
    ${mistakes.length ? `<div class="dr-review"><h2>Review your mistakes</h2><ul>${mistakes.join('')}</ul>${run.mistakes.length > 8 ? `<p class="dr-review-more">and ${run.mistakes.length - 8} more</p>` : ''}</div>` : ''}
    <div class="dr-end-actions">
      <button type="button" class="btn primary big" data-act="again" id="dr-again">${esc(againLabel)} <kbd>Enter</kbd></button>
      ${nextId ? goTag({ view: 'drills', id: nextId }, `Next: ${esc(DRILLS[nextId].name)}`,
    { cls: 'btn', attrs: 'id="dr-next"', app: `data-act="next" data-id="${esc(nextId)}"` }) : ''}
      ${goTag({ view: 'drills' }, 'All drills', { cls: 'btn ghost', attrs: 'id="dr-all"', app: 'data-act="all"' })}
    </div>`;
  setState('ended');
  renderBest();
  E.end.focus({ preventScroll: true });
  reveal([E.card]);
}

// Promise helpers bound to the run: resolve(false) if the run stops first.
function runPromise(setup, { busy = true } = {}) {
  if (!isRunning()) return Promise.resolve(false);
  const r = run;
  return new Promise(resolve => {
    let settled = false;
    const done = go => {
      if (settled) return;
      settled = true;
      r.resolvers.delete(done);
      if (busy && r.state === 'running') { r.busy = Math.max(0, r.busy - 1); updateHud(); }
      resolve(go);
    };
    if (busy) r.busy++;
    r.resolvers.add(done);
    setup(done, r);
  });
}
function sleepRun(ms, opts) {
  return runPromise((done, r) => {
    const t = setTimeout(() => { r.timeouts.delete(t); done(true); }, Math.max(0, ms));
    r.timeouts.add(t);
  }, opts);
}
// show: an element to bring on screen with the feedback and the button (see api.answer).
// explains: it belongs to an answer, so a turned phone shows it again (in a review the reader may be anywhere).
function waitContinue(label = 'Continue', show = null, explains = false) {
  return runPromise((done, r) => {
    const place = () => {
      fitBox(show, true);   // with the button in place
      reveal([E.feedback, E.contRow, show], { keep: E.contRow });
    };
    r.explain = explains ? place : null;
    r.cont = () => {
      r.cont = r.explain = null;
      E.contRow.hidden = true;
      keepFocus();
      alignCard();   // the next question appears where the last one did, not under the bars
      done(true);
    };
    E.cont.textContent = label;
    E.contRow.hidden = false;
    E.cont.focus({ preventScroll: true });
    place();
  });
}

// The line under the drill. Screen readers get it from #dr-live, in one piece: its first word is bold, and the parts of
// a line are read in any order.
function showFeedback(kind, lead, text) {
  E.feedback.className = 'feedback dr-feedback' + (kind ? ' ' + kind : '');
  E.feedback.replaceChildren();
  if (lead) { const b = document.createElement('strong'); b.textContent = lead; E.feedback.append(b); }
  if (text) E.feedback.append((lead ? ' ' : '') + text);
  E.live.textContent = anew(E.live, [lead, text].filter(Boolean).join(' '));
}

function speakNow(text) {
  if (!text || !speech.canSpeak()) return Promise.resolve();
  const was = speech.enabled;
  speech.enabled = true;            // speak() checks the switch synchronously
  const p = speech.speak(text, { rate: store.prefs.voiceRate || 1 });
  speech.enabled = was;
  return p;
}

const isSticky = el => !!el && !el.hidden && getComputedStyle(el).position === 'sticky';

// Height covered at the top of the window by what stays there: the site header on wide
// screens, the drill's score bar on phones during a run.
function stuckHeight() {
  let y = 0;
  for (const el of [document.querySelector('header.top'), E.top]) {
    if (isSticky(el)) y = Math.max(y, (parseFloat(getComputedStyle(el).top) || 0) + el.getBoundingClientRect().height);
  }
  return y;
}

// Where alignCard puts the card's top: phones: at the top (its score bar sticks there);
// wider screens: under the site header.
const cardTop = () => (isSticky(E.top) ? 0 : stuckHeight() + 8);

// How far the page is from where a run wants it: the card at its place, or, on a phone held
// sideways, the part a drill marks with data-top right under the sticky bars.
const SIDEWAYS = '(min-width: 560px) and (max-height: 479px)';
function toTop() {
  const part = matchMedia(SIDEWAYS).matches && D[run.id].el?.querySelector('[data-top]');
  return part ? part.getBoundingClientRect().top - stuckHeight() - 8 : E.card.getBoundingClientRect().top - cardTop();
}

// The card's top at the top of the screen, as far as the page scrolls: all the room for the
// run. Continue may come while a reveal's smooth scroll is still running: an instant scroll
// stops it, but a frame already on its way can still move the page, so the next two frames
// check again (an absolute target: the card's place in the page does not move).
function alignCard() {
  const r = run;
  const go = () => {
    const max = Math.max(0, (document.documentElement?.scrollHeight || 0) - innerHeight);
    const y = Math.max(0, Math.min(max, scrollY + toTop()));
    if (Math.abs(y - scrollY) >= 1) scrollTo({ top: y, behavior: 'auto' });
  };
  go();
  let n = 2;
  const again = () => { if (run !== r || !isRunning()) return; go(); if (--n > 0) nextFrame(again); };
  nextFrame(again);
}

// Boards that must fit on the screen with the rest of the run (see "Boards that must fit" in
// the header): --dr-other is everything else on the screen with the box: what is above it
// and what is stacked below it. Above it: at the start of a run, the bars and the card above
// the box with the card at its place at the top (alignCard, which comes next); for a board
// shown during the run (onScreen), the screen above it as it is now, since nothing scrolls
// until a Continue button (on wide screens a short page may not let the card reach the top).
function fitBox(box, onScreen = false) {
  if (!box || box.hidden || !box.hasAttribute?.('data-fit') || !box.getClientRects().length) return;
  const r = box.getBoundingClientRect();
  let below = 0;
  for (const el of [...(box.parentElement?.children || []), E.dock]) {
    if (el === box || el.contains(box)) continue;
    const b = el.getBoundingClientRect();
    if (b.height > 0 && b.top >= r.bottom - 1) below = Math.max(below, b.bottom - r.bottom);
  }
  const above = onScreen ? Math.max(r.top, stuckHeight()) : cardTop() + r.top - E.card.getBoundingClientRect().top;
  box.style.setProperty('--dr-other', `${Math.ceil(above + below + 8)}px`);
}
function fitRun() {
  if (!isRunning()) return;
  for (const box of D[run.id].el?.querySelectorAll('[data-fit]') || []) fitBox(box);
}

// Scroll as little as needed to bring els (from the top of the highest to the bottom of the
// lowest) on screen below the sticky bars. When they do not fit, show their top, but never
// push `keep` (the Continue row) off the bottom.
function reveal(els, { keep = null } = {}) {
  const box = el => (el && !el.hidden && el.getClientRects().length ? el.getBoundingClientRect() : null);
  const rs = els.map(box).filter(Boolean);
  if (!rs.length) return;
  const top = Math.min(...rs.map(r => r.top)), bottom = Math.max(...rs.map(r => r.bottom));
  const lo = stuckHeight() + 8, hi = innerHeight - 8;
  let dy = 0;
  if (top < lo || bottom - top > hi - lo) {
    dy = top - lo;
    const k = box(keep);
    if (k && k.bottom - dy > hi) dy = k.bottom - hi;
  } else if (bottom > hi) dy = bottom - hi;
  if (Math.abs(dy) >= 1) scrollBy({ top: dy, behavior: reducedMotion() ? 'auto' : 'smooth' });
}

function makeApi(d) {
  const id = d.id, meta = DRILLS[id];
  const api = {
    id, meta, store, speech, toast,
    get running() { return runningFor(id); },
    get busy() { return runningFor(id) && run.busy > 0; },
    get score() { return run && run.id === id ? (meta.kind === 'level' ? run.score : run.correct) : 0; },
    get answered() { return run && run.id === id ? run.answered : 0; },
    get correct() { return run && run.id === id ? run.correct : 0; },
    get touch() { return typeof matchMedia === 'function' && matchMedia('(hover: none) and (pointer: coarse)').matches; },

    answer(correct, info = {}) {
      if (!runningFor(id)) return Promise.resolve(false);
      const ok = !!correct;
      run.answered++;
      if (ok) run.correct++;
      else run.mistakes.push(info);
      // The last answer of a count run completes it: record it now, so that leaving at the
      // pause that follows (Stop, All drills, Esc, another view) does not lose it.
      if (meta.kind === 'count' && run.answered >= meta.questions && !run.saved) {
        run.saved = { score: run.correct, rec: store.recordDrill(id, run.correct) };
      }
      const showExplain = !(ok && meta.kind === 'timed');
      let text = showExplain ? info.explain || '' : '';
      if (!ok && !text && info.expected != null) text = `The answer is ${info.expected}.`;
      showFeedback(ok ? 'good' : 'bad', ok ? 'Correct.' : 'Wrong.', text);
      // a timed drill asks the next question at once after a right answer: its "Correct."
      // stays a moment under it (the drill's api.feedback('') leaves it), to be seen and read out
      run.held = null;
      if (ok && meta.kind === 'timed') {
        const r = run, held = r.held = {};
        api.later(() => { if (r.held === held) { r.held = null; showFeedback('', '', ''); } }, CORRECT_MS);
      }
      let wait = info.wait;
      if (wait == null) wait = meta.kind === 'timed' ? (ok ? 0 : PAUSE_WRONG_TIMED) : (ok ? PAUSE_RIGHT : 'continue');
      if (wait !== 'continue') fitBox(info.show, true);
      const p = wait === 'continue'
        ? waitContinue(meta.kind === 'count' && run.answered >= meta.questions ? 'See results' : meta.kind === 'count' ? 'Next question' : 'Continue', info.show, true)
        : sleepRun(+wait || 0);
      updateHud();
      return p;
    },
    end(score) { if (runningFor(id)) endRun(score); },
    pause(label, { show } = {}) { return runningFor(id) ? waitContinue(label || 'Continue', show) : Promise.resolve(false); },
    wait(ms) { return runningFor(id) ? sleepRun(ms, { busy: false }) : Promise.resolve(false); },
    later(fn, ms) {
      if (!runningFor(id)) return null;
      const r = run;
      const t = setTimeout(() => { r.timeouts.delete(t); if (r.state === 'running') fn(); }, ms);
      r.timeouts.add(t);
      return t;
    },
    feedback(text, kind = '') {
      if (current !== id) return;
      if (runningFor(id)) {
        if (!text && run.held) return;   // the held "Correct." clears itself (api.answer)
        run.held = null;
      }
      showFeedback(kind, '', text);
    },
    keepFocus() { if (runningFor(id)) keepFocus(); },
    setStatus(text) { if (current === id) E.status.textContent = text || ''; },
    board(el, opts) { return new Board(el, opts); },
    onKeys(map, opts) {
      const un = onKeys(map, opts);
      if (runningFor(id)) run.unbinds.push(un);
      return un;
    },
    keys(map, opts) {
      d.keymaps.push([map, opts]);
      if (runningFor(id)) run.unbinds.push(onKeys(map, opts));
    },
    opt(key) {
      const o = (d.mod.options || []).find(x => x.key === key);
      const v = store.prefs[`drills.${id}.${key}`];
      if (!o) return v;
      if (v === undefined || v === null) return o.default;
      if (o.type === 'seg' && !o.choices.some(([c]) => c === v)) return o.default;
      if (o.speech && !speech.canSpeak()) return false;
      return v;
    },
    say(text) { return api.opt('speak') ? speakNow(text) : Promise.resolve(); },
    choices(el, defs, onPick) { return makeChoices(d, el, defs, onPick); },
    squareEntry(el, opts) { return makeSquareEntry(d, el, opts); },
    dock(el) {
      d.dockTarget = el;
      if (current === id) el.append(E.dock);
    },
  };
  return api;
}

// ----------------------------------------------------------------------------- widgets
function makeChoices(d, el, defs, onPick) {
  el.classList.add('dr-answers-host');
  const wrap = document.createElement('div');
  wrap.className = 'dr-answers';
  wrap.dataset.n = String(defs.length);
  const buttons = new Map();
  const timers = new Map();
  const fire = value => {
    if (!runningFor(d.id) || run.busy) return;
    onPick(value, buttons.get(value));
  };
  for (const def of defs) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'btn big dr-ans' + (def.cls ? ' ' + def.cls : '');
    b.dataset.value = String(def.value);
    if (def.html) b.innerHTML = def.html;
    else { const s = document.createElement('span'); s.textContent = def.label; b.append(s); }
    if (def.hint) { const k = document.createElement('kbd'); k.textContent = def.hint; b.append(k); }
    b.addEventListener('click', () => fire(def.value));
    buttons.set(def.value, b);
    wrap.append(b);
  }
  el.append(wrap);
  const map = {};
  for (const def of defs) for (const key of def.keys || []) map[key] = e => { if (!e.repeat) fire(def.value); };   // a held key answers one question
  d.keymaps.push([map, {}]);
  return {
    el: wrap,
    button: v => buttons.get(v),
    mark(v, kind, ms = 700) {
      const b = buttons.get(v);
      if (!b) return;
      clearTimeout(timers.get(b));
      b.classList.remove('good', 'bad');
      b.classList.add(kind);
      if (ms > 0) timers.set(b, setTimeout(() => b.classList.remove(kind), ms));
    },
    clear() { for (const b of buttons.values()) { clearTimeout(timers.get(b)); b.classList.remove('good', 'bad'); } },
  };
}

function makeSquareEntry(d, el, { onSquare, label = 'Your answer' } = {}) {
  el.classList.add('dr-entry-host');
  const box = h(`<div class="dr-entry">
    <div class="dr-entry-top">
      <div class="dr-entry-show" role="status" aria-label="${esc(label)}"><span class="dr-slot" data-slot="f"></span><span class="dr-slot" data-slot="r"></span></div>
      <button type="button" class="btn ghost dr-clear" data-k="clear">Clear</button>
    </div>
    <div class="dr-keypad" role="group" aria-label="Keypad">
      <div class="dr-keyrow">${[...'abcdefgh'].map(c => `<button type="button" class="dr-key" data-k="${c}">${c}</button>`).join('')}</div>
      <div class="dr-keyrow">${[...'12345678'].map(c => `<button type="button" class="dr-key" data-k="${c}">${c}</button>`).join('')}</div>
    </div>
  </div>`);
  el.append(box);
  const show = box.querySelector('.dr-entry-show');
  const slots = { f: box.querySelector('[data-slot=f]'), r: box.querySelector('[data-slot=r]') };
  let f = '', r = '', order = [], locked = false, hold = 0;
  const render = (kind = '') => {
    clearTimeout(hold);
    hold = 0;
    slots.f.textContent = f || '';
    slots.r.textContent = r || '';
    slots.f.classList.toggle('empty', !f);
    slots.r.classList.toggle('empty', !r);
    show.className = 'dr-entry-show' + (kind ? ' ' + kind : '');
  };
  const canType = () => runningFor(d.id) && !run.busy && !locked;
  const press = ch => {
    if (!canType()) return;
    ch = String(ch).toLowerCase();
    if (/^[a-h]$/.test(ch)) { f = ch; order = order.filter(x => x !== 'f').concat('f'); }
    else if (/^[1-8]$/.test(ch)) { r = ch; order = order.filter(x => x !== 'r').concat('r'); }
    else return;
    render();
    if (f && r) { locked = true; onSquare(f + r); }
  };
  const back = () => {
    if (!canType()) return;
    const last = order.pop();
    if (last === 'f') f = ''; else if (last === 'r') r = '';
    render();
  };
  const clear = () => { if (!canType()) return; f = r = ''; order = []; render(); };
  box.addEventListener('click', e => {
    const b = e.target.closest('[data-k]');
    if (!b) return;
    if (b.dataset.k === 'clear') clear(); else press(b.dataset.k);
  });
  const map = { Backspace: back, Delete: clear };
  for (const c of 'abcdefgh12345678') map[c] = e => { if (!e.repeat) press(c); };
  d.keymaps.push([map, {}]);
  render();
  return {
    // a held answer (show(…, ms)) stays in the slots until its time is up or a key is pressed
    reset() { f = r = ''; order = []; locked = false; if (!hold) render(); },
    show(text, kind = '', ms = 0) {
      const t = String(text || '');
      f = t[0] || ''; r = t[1] || '';
      render(kind);
      if (ms > 0) hold = setTimeout(() => { hold = 0; render(); }, ms);
    },
  };
}

// ----------------------------------------------------------------------------- keys
// A text field: Escape there belongs to the field (a drill's answer box), not to the runner.
const NOT_TEXT = /^(checkbox|radio|button|submit|reset|image|range|color|file)$/;
const isTextField = t => t?.tagName === 'TEXTAREA' || t?.tagName === 'SELECT' || !!t?.isContentEditable
  || (t?.tagName === 'INPUT' && !NOT_TEXT.test(t.type || ''));

function onKey(e) {
  if (!visible || !current) return;
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (document.querySelector('.modal-back')) return;
  const k = e.key, t = e.target;
  // Escape: during a run exactly what Stop does (back to the drill's start screen); on the start
  // and end screens back to all drills, if they are on this page. A held Escape does it once.
  if (k === 'Escape') {
    if (isTextField(t) || (!isRunning() && !E.picker)) return;
    e.preventDefault();
    if (e.repeat) return;
    if (isRunning()) abortRun(); else showPicker();
    return;
  }
  if (k !== 'Enter' && k !== ' ') return;
  // handled already by a drill's answer box: its Enter sent the answer, and must not also press
  // the Continue button that a wrong answer brings up
  if (e.defaultPrevented) return;
  const inField = /^(INPUT|TEXTAREA|SELECT)$/.test(t?.tagName) || t?.isContentEditable;
  const onControl = !!t?.closest?.('button, a[href], summary, [role=button]');
  if (isRunning()) {
    if (k === 'Enter' && run.cont && !(onControl && t !== E.cont && t.closest('.dr-info, .dr-hud'))) {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (!e.repeat) run.cont();
    } else if (k === ' ' && !inField && !onControl) e.preventDefault();
    return;
  }
  // Enter on an option it would not change (the chosen one of a group, a checkbox) starts the
  // run too: picking an option with the mouse leaves the focus on it.
  const onOption = k === 'Enter' && !!t?.closest?.('#dr-options') && (t.getAttribute?.('aria-pressed') === 'true' || t.type === 'checkbox');
  if (((inField || onControl) && !onOption) || e.repeat) return;
  if (run && run.state === 'ended' && performance.now() - run.endedAt < END_GUARD_MS) { e.preventDefault(); return; }
  if (!E.go.hidden || E.runner.dataset.state === 'ended') { e.preventDefault(); startRun(); }
}
