// Guide view (#learn): the written course. The text lives in src/content/learn.html; this module
//  - fills the knight-distance illustrations (data-knight-from="d4") and renders the static boards,
//  - rewrites every target (data-target="square-color") from curriculum.js so the guide can never
//    show a stale number,
//  - scrolls to a section for deep links (#squares, #knights, …; see hasAnchor) and from the
//    section-link row, marks the section in view in that row while the page scrolls, mirrors it in
//    the address, and returns to the reading position on Back and Forward.
// Pure helpers (SECTIONS, targetText, knightLabels) are exported for test/guide-claims.test.mjs.
import { DRILLS, PUZZLE_SETS, ENDGAMES, BLIND_LEVELS } from '../lib/curriculum.js';
import { SQUARES, isSquare, knightDistance } from '../lib/squares.js';
import { renderStaticBoards } from '../lib/static-boards.js';
import { reducedMotion } from '../lib/ui.js';

// Section ids, in page order. They are permanent: other views and shared links use them.
export const SECTIONS = [
  'how-it-works', 'roadmap', 'notation', 'squares', 'lines', 'knights', 'following-moves',
  'in-game', 'patterns', 'mistakes', 'plan', 'history', 'further',
];

// The target of a roadmap item in words, from curriculum.js. id: a drill, puzzle set or endgame
// id, or 'blind-game' (win a game with no board). '' for an unknown id.
export function targetText(id) {
  const d = DRILLS[id];
  if (d) {
    if (d.kind === 'timed') return `${d.target} correct in ${d.seconds} s`;
    if (d.kind === 'count') return `${d.target} of ${d.questions} correct`;
    if (d.kind === 'level') return `level ${d.target} of ${d.levels}`;
  }
  if (PUZZLE_SETS[id]) return `${PUZZLE_SETS[id].target} solved`;
  const e = ENDGAMES[id];
  if (e) return `${id === 'kpk' ? 'promote' : 'mate'} within ${e.moveLimit} moves`;
  if (id === 'blind-game') return `win at “${BLIND_LEVELS[3].name}” or harder`;
  return '';
}

// { square: knight moves from `from` } for every other square.
export function knightLabels(from) {
  const out = {};
  for (const sq of SQUARES) if (sq !== from) out[sq] = knightDistance(from, sq);
  return out;
}

export const hasAnchor = id => SECTIONS.includes(id);

// Complete a text of the guide (or of a website page): knight distances on the boards that ask for
// them, the targets from curriculum.js, and the boards themselves.
export function fillText(el) {
  for (const b of el.querySelectorAll('[data-knight-from]')) {
    const from = b.dataset.knightFrom;
    if (!isSquare(from)) continue;
    b.dataset.labels = Object.entries(knightLabels(from)).map(([sq, n]) => `${sq}:${n}`).join(',');
    if (b.dataset.ready) { b.replaceChildren(); delete b.dataset.ready; } // rendered before the labels were set
  }
  for (const t of el.querySelectorAll('[data-target]')) {
    const text = targetText(t.dataset.target);
    if (text) t.textContent = text;
  }
  renderStaticBoards(el);
}

let root = null, toc = null, links = {}, heads = {};
let visible = false, active = null, raf = 0, pending = null;
let chosen = null; // { id, y, d, until }: the section a link or the address scrolled to (see track)
let hold = null;   // a deep link's section, landed on again while the page loads (see settle)
let spot = null;   // { id, top }: the current section and its heading's top in the window, while reading
let left = null;   // the spot when the guide was hidden: Back returns to it (see show)

export function init() {
  root = document.getElementById('v-learn');
  if (!root) return;
  fillText(root);

  toc = root.querySelector('#ln-toc');
  for (const a of toc ? toc.querySelectorAll('a[href^="#"]') : []) links[a.getAttribute('href').slice(1)] = a;
  // A link reached with Tab is scrolled fully into the row. Chromium does not scroll a focused
  // element that already shows 32px or more, which left the focus ring cut off at the row's edge.
  toc?.addEventListener('focusin', e => { if (e.target.matches?.('a[href^="#"]')) reveal(e.target); });
  for (const id of SECTIONS) {
    const s = document.getElementById(id);
    heads[id] = s?.querySelector('h2') || s;
  }

  // Links to a section (the row at the top, and cross-references in the text) scroll smoothly
  // without a hashchange; modified clicks (new tab) keep the browser's behaviour.
  root.addEventListener('click', e => {
    const a = e.target.closest?.('a[href^="#"]');
    if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const id = a.getAttribute('href').slice(1);
    if (!hasAnchor(id)) return;
    e.preventDefault();
    goTo(id, true);
    heads[id]?.focus?.({ preventScroll: true });
  });

  // A wheel, touch, pointer press or key means the reader has taken over: stop holding a section.
  const release = () => { chosen = null; hold = null; };
  for (const type of ['wheel', 'touchstart', 'pointerdown', 'keydown']) {
    addEventListener(type, release, { capture: true, passive: true });
  }
  addEventListener('scroll', onScroll, { passive: true });
  addEventListener('resize', () => { if (visible) { measure(); onScroll(); } });
  document.fonts?.ready?.then(() => { if (visible) { measure(); onScroll(); } });
}

export function show(params = {}) {
  const was = visible;
  visible = true;
  measure();
  const id = hasAnchor(params.anchor) ? params.anchor : pending;
  pending = null;
  chosen = null;
  hold = null;
  // Back or Forward to an address the guide set (the entry's state says so; see mirror) returns to
  // the reading position, not the section's start. Within the guide the browser has restored it
  // already; coming from another view, use the spot the guide was left at if it is in the section.
  const sec = id && history.state?.ln === id ? document.getElementById(id) : null;
  if (sec && was && onScreen(sec)) {
    // keep the position the browser restored
  } else if (sec && left?.id === id && left.top <= innerHeight && left.top >= -sec.offsetHeight) {
    scrollTo({ top: Math.max(0, Math.round(pageTop(heads[id]) - left.top)) });
  } else if (id) {
    goTo(id, false);
    settle(id);
  } else {
    scrollTo({ top: 0 });
  }
  left = null;
  track();
}

export function hide() {
  // The spot from the last frame on the guide's own address: by now the browser may already have
  // scrolled to where the next history entry was.
  left = visible ? spot : null;
  visible = false;
  chosen = null;
  hold = null;
  cancelAnimationFrame(raf);
  raf = 0;
}

// Keep the section in view across a republish (main.js restores before it routes).
export function snapshot() { return visible && active ? { section: active } : null; }
export function restore(state) {
  if (!state || !hasAnchor(state.section)) return;
  pending = state.section;
  setTimeout(() => { pending = null; }, 0); // only for the route that follows straight away
}

// ----------------------------------------------------------------------------- internals

// Height of the sticky bars above the content: the app header (sticky from 760 px) and the
// section-link row (sticky from 900 px). Both are measured, not assumed.
function stickyHeight() {
  let h = 0;
  const head = document.querySelector('header.top');
  if (head && getComputedStyle(head).position === 'sticky') h += head.getBoundingClientRect().height;
  if (toc && getComputedStyle(toc).position === 'sticky') h += toc.getBoundingClientRect().height;
  return h;
}

// An element's top in the page. Views fade in with a small slide (base.css), which
// getBoundingClientRect includes: take it off, or landings during the fade end a few pixels out.
function pageTop(el) {
  const t = root ? getComputedStyle(root).transform : 'none';
  const slide = t && t !== 'none' && typeof DOMMatrixReadOnly === 'function' ? new DOMMatrixReadOnly(t).m42 : 0;
  return el.getBoundingClientRect().top + scrollY - slide;
}

// True if part of the element is on screen below the sticky bars.
function onScreen(el) {
  const r = el.getBoundingClientRect();
  return r.top < innerHeight && r.bottom > stickyHeight();
}

function measure() {
  const head = document.querySelector('header.top');
  const sticky = head && getComputedStyle(head).position === 'sticky';
  root?.style.setProperty('--ln-top', `${sticky ? Math.round(head.getBoundingClientRect().height) : 0}px`);
}

function goTo(id, smooth) {
  const target = heads[id];
  if (!target) return;
  const y = Math.max(0, Math.round(pageTop(target) - stickyHeight() - 16));
  const end = Math.max(0, Math.min(y, document.documentElement.scrollHeight - innerHeight));
  scrollTo({ top: y, behavior: smooth && !reducedMotion() ? 'smooth' : 'auto' });
  chosen = { id, y: end, d: Math.abs(scrollY - end), until: performance.now() + 3000 };
  setActive(id);
}

// While the page loads, the browser jumps by itself to the element whose id is in the address (the
// section, not its heading, and regardless of the sticky bars), and web fonts arriving late reflow
// the text. Land on the heading again then, unless the reader has scrolled, clicked or typed
// meanwhile (release) or, once loaded, the page has moved off it. A reload or a return from another
// site keeps the position the browser restores.
function settle(id) {
  hold = id;
  const again = force => {
    if (visible && hold === id && (force || document.readyState !== 'complete' || chosen?.id === id)) goTo(id, false);
  };
  if (document.readyState !== 'complete') {
    const type = performance.getEntriesByType?.('navigation')?.[0]?.type;
    if (type === 'reload' || type === 'back_forward') { hold = null; return; }
    addEventListener('load', () => { again(true); requestAnimationFrame(() => again(true)); }, { once: true });
  }
  document.fonts?.ready?.then(() => again(false));
}

function onScroll() {
  if (!visible || raf) return;
  raf = requestAnimationFrame(() => { raf = 0; track(); });
}

// The current section: one chosen by a link stays current while the page scrolls to it and after,
// until the page moves away from it (the reader scrolling) or does not get there in time; otherwise
// the section in view (inView).
function track() {
  if (!visible) return;
  if (chosen) {
    const d = Math.abs(scrollY - chosen.y);
    if (d <= chosen.d + 1 && (d <= 1 || performance.now() < chosen.until)) chosen.d = d;
    else chosen = null;
  }
  setActive(chosen ? chosen.id : inView());
  if (ownAddress()) spot = active && heads[active] ? { id: active, top: pageTop(heads[active]) - scrollY } : null;
}

// The last section whose top has passed a line a little below the sticky bars. At the very bottom
// of the page the last section counts as current even if it is short.
function inView() {
  const line = stickyHeight() + Math.min(140, innerHeight * 0.25);
  let cur = null;
  for (const id of SECTIONS) {
    const s = document.getElementById(id);
    if (s && s.getBoundingClientRect().top <= line) cur = id;
  }
  const doc = document.documentElement;
  if (cur && scrollY > 0 && innerHeight + scrollY >= doc.scrollHeight - 2) cur = SECTIONS[SECTIONS.length - 1];
  return cur;
}

// True while the address is the guide's (#learn or a section), false once a navigation to another
// view has changed it (the view switches a moment later, on hashchange).
function ownAddress() {
  const now = location.hash.slice(1);
  return now === 'learn' || hasAnchor(now);
}

function setActive(id) {
  if (id !== active) {
    active = id;
    for (const [k, a] of Object.entries(links)) {
      if (k === id) a.setAttribute('aria-current', 'true'); else a.removeAttribute('aria-current');
    }
    if (id) reveal(links[id]);
  }
  mirror(id);
}

// Mirror the current section in the address (no history entry, no hashchange) so reload and copied
// links return to it; #learn above the first section. The entry's state marks the address as the
// guide's own, for Back (see show).
function mirror(id) {
  if (!visible || !ownAddress()) return;
  const want = id || 'learn';
  const state = history.state && typeof history.state === 'object' ? history.state : {};
  if (location.hash === '#' + want && state.ln === want) return;
  try { history.replaceState({ ...state, ln: want }, '', '#' + want); } catch { /* sandboxed frame */ }
}

// Scroll the link row sideways (never the page) so the current link is in view.
function reveal(a) {
  const row = a?.parentElement;
  if (!row || row.scrollWidth <= row.clientWidth + 1) return;
  const x0 = a.getBoundingClientRect().left - row.getBoundingClientRect().left + row.scrollLeft;
  const x1 = x0 + a.offsetWidth;
  if (x0 >= row.scrollLeft + 8 && x1 <= row.scrollLeft + row.clientWidth - 8) return;
  row.scrollTo({ left: Math.max(0, x0 - 24), behavior: reducedMotion() ? 'auto' : 'smooth' });
}
