// App entry: router, shared context, hot-reload state, static boards.
import { store } from './lib/store.js';
import { speech } from './lib/speech.js';
import { renderStaticBoards } from './lib/static-boards.js';
import { labelStackedTables } from './lib/stack-tables.js';
import { footerNote } from './lib/store-note.js';
import { $, $$ } from './lib/ui.js';
import * as home from './views/home.js';
import * as learn from './views/learn.js';
import * as drills from './views/drills.js';
import * as puzzles from './views/puzzles.js';
import * as play from './views/play.js';
import * as progress from './views/progress.js';
import drillModules from './drills/index.js';

const VIEWS = { home, learn, drills, puzzles, play, progress };
Object.assign(drills.MODULES, drillModules);
// A view's name: only the views' own names count, never a member every object has ('constructor', '__proto__').
const isView = name => typeof name === 'string' && Object.hasOwn(VIEWS, name);
let current = null;
let routed = false; // the first route (page load, or a republish's restore) has run: later routes are the learner's

// Shared context handed to every view's init().
export const ctx = {
  store, speech,
  // Navigate to a view; params are passed to its show(). e.g. ctx.go('drills', { id: 'square-color' })
  go(view, params = {}) {
    if (!isView(view)) view = 'home';
    const hash = '#' + view;
    if (location.hash !== hash) { pendingParams = params; location.hash = hash; return; }
    activate(view, params);
  },
  get view() { return current; },
  renderStaticBoards,
};
let pendingParams = null;

function activate(view, params = {}) {
  if (current && current !== view) { try { VIEWS[current].hide?.(); } catch (e) { console.error(e); } }
  for (const s of $$('main > .view')) s.hidden = s.dataset.view !== view;
  for (const a of $$('[data-nav]')) {
    if (a.dataset.nav === view) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  }
  const changed = current !== null && current !== view;
  current = view;
  if (changed && !params.anchor) window.scrollTo({ top: 0 });
  try { VIEWS[view].show?.(params); } catch (e) { console.error(e); }
  if (routed) focusView(view, params);
}

// After the learner navigates (never on the first load or a restore), focus moves to the new view's heading, so a
// screen reader reads where they are: the guide section's heading for a section link, otherwise the view's visible
// h1, unless the view's show() has put focus inside the view itself. The page never scrolls for it, and the heading
// shows no focus ring (index.html): it is not a control.
function focusView(view, params) {
  const sec = $(`main > .view[data-view="${view}"]`);
  if (!sec) return;
  const section = view === 'learn' && typeof params.anchor === 'string' && VIEWS.learn.hasAnchor?.(params.anchor)
    ? document.getElementById(params.anchor) : null;
  let head = section ? section.querySelector('h2') || section : null;
  if (!head) {
    const a = document.activeElement;
    if (a && a !== sec && sec.contains(a)) return;
    head = $$('h1', sec).find(h => h.getClientRects().length);
  }
  if (!head) return;
  if (!head.hasAttribute('tabindex')) head.setAttribute('tabindex', '-1');
  head.focus({ preventScroll: true });
}

// fallback: the view to open when the address names none (a republish that lost the hash; see start).
function route(fallback = '') {
  const name = location.hash.replace(/^#/, '') || fallback;
  const params = pendingParams || {};
  pendingParams = null;
  if (isView(name)) activate(name, params);
  else if (!name) activate('home', params);
  else if (VIEWS.learn.hasAnchor?.(name)) { activate('learn', { anchor: name }); } // guide section links
  else activate('home', params);
  routed = true;
}

// Any element with data-go navigates: <button data-go="drills" data-id="square-color">
document.addEventListener('click', e => {
  const t = e.target.closest('[data-go]');
  if (!t) return;
  e.preventDefault();
  ctx.go(t.dataset.go, { ...t.dataset });
});

new MutationObserver(() => labelStackedTables()).observe(document.documentElement, { childList: true, subtree: true });

function start(data = {}) {
  try { store.load(); } catch (e) { console.error('Saved progress could not be loaded:', e); } // the app still runs, from empty progress
  speech.enabled = store.prefs.voice !== false;
  speech.rate = store.prefs.voiceRate || 1;
  for (const [name, v] of Object.entries(VIEWS)) {
    try { v.init?.(ctx); } catch (e) { console.error('init failed:', name, e); }
  }
  // After a republish (claude.hot), the view the learner was on comes back, also where the host did not keep the
  // address: it goes back in the hash first (the guide's at its section), because drills' restore()
  // reads the hash. Then the views' states are restored. Nothing takes focus on this first route.
  const snap = data && typeof data === 'object' ? data : {};
  const views = snap.views && typeof snap.views === 'object' ? snap.views : {};
  let back = '';
  if (!location.hash && isView(snap.view)) {
    const section = snap.view === 'learn' ? views.learn?.section : null;
    back = VIEWS.learn.hasAnchor?.(section) ? section : snap.view;
    try { history.replaceState(null, '', '#' + back); } catch { /* the address cannot change here: route() opens it anyway */ }
  }
  for (const [name, state] of Object.entries(views)) {
    if (!isView(name)) continue;
    try { VIEWS[name].restore?.(state); } catch (e) { console.error(e); }
  }
  window.claude?.hot?.snapshot?.(() => {
    const views = {};
    for (const [name, v] of Object.entries(VIEWS)) {
      try { const s = v.snapshot?.(); if (s != null) views[name] = s; } catch { /* ignore */ }
    }
    return JSON.parse(JSON.stringify({ view: current, views }));
  });
  addEventListener('hashchange', () => route());
  renderStaticBoards();
  route(back);
  const note = $('#sync-note');
  const showSync = () => { footerNote(store); if (note) note.textContent = store.syncState === 'synced' ? ' and synced to your Claude account' : ''; };
  store.onChange(showSync); showSync();
}

if (window.claude?.hot?.ready) window.claude.hot.ready(start);
else start(window.claude?.hot?.data ?? {});
