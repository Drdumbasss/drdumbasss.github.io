// Small DOM helpers shared by all views. Templates passed to h()/html must be trusted
// (written in this code base); anything user- or data-derived goes through esc().

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ESC[c]);

// Create a single element (or fragment if several roots) from a trusted HTML string.
export function h(html) {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content.childElementCount === 1 ? t.content.firstElementChild : t.content;
}

// The text for a live region whose words may be the same as before, such as a second refused move. A browser
// reports only what has changed, so they get a space at the end that nobody sees or hears.
export const anew = (el, text) => (text && el.textContent === text ? `${text}\u00a0` : text);

// Unavailable, but it keeps the focus, which a disabled button loses: for a button that can go off by its own press
// (Peek, Take back, the second hint, Next at the end of a review). Its click handler has to ask isOff(), or to answer
// such a press itself.
export const setOff = (b, off) => b.setAttribute('aria-disabled', String(!!off));
export const isOff = b => b.getAttribute('aria-disabled') === 'true';

// A press can move its own button (a list opens, the page goes to a hint), and then another button of the group is under
// the finger. The second half of a double tap is not meant for that one. -> press(button, run) for a group of buttons
const DOUBLE_TAP_MS = 600;
export function steadyPress() {
  let last = null, until = 0;
  return (button, run) => {
    if (button !== last && performance.now() < until) return;
    const top = button.getBoundingClientRect().top;
    run();
    const now = button.getClientRects()[0];   // none: the whole group has gone
    if (now && Math.abs(now.top - top) > 1) { last = button; until = performance.now() + DOUBLE_TAP_MS; }
  };
}

// A held Enter presses a button once: its repeats would also press whatever gets the focus next (Stop, then at once
// Start again). Only in [data-held] do they count: Back and Next in the review of a game.
if (typeof document !== 'undefined') document.addEventListener?.('keydown', e => {
  if (e.repeat && e.key === 'Enter' && e.target.closest?.('button') && !e.target.closest('[data-held]')) e.preventDefault();
}, true);

// Calls fn when the learner first presses a key, touches the page or presses a button on it, before any other handler.
export function atFirstTouch(fn) {
  const types = ['pointerdown', 'keydown', 'click'];   // a screen reader's press is a click alone in Firefox and Safari
  const first = e => {
    if (!e.isTrusted) return;   // a click made by the page itself
    for (const type of types) removeEventListener(type, first, true);
    fn();
  };
  for (const type of types) addEventListener(type, first, true);
}

export const pick = arr => arr[Math.floor(Math.random() * arr.length)];
export const randInt = (lo, hi) => lo + Math.floor(Math.random() * (hi - lo + 1)); // inclusive
export function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
export const sleep = ms => new Promise(r => setTimeout(r, ms));

// Local calendar day key, e.g. '2026-12-17' (never toISOString, which is UTC).
export function todayKey(d = new Date()) {
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
export function fmtClock(sec) {
  sec = Math.max(0, Math.ceil(sec));
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
}

// Countdown timer: onTick(remainingSeconds) ~10x/s, onEnd() once.
export class Timer {
  constructor(seconds, { onTick, onEnd } = {}) {
    this.total = seconds; this.onTick = onTick; this.onEnd = onEnd; this.id = null; this.endAt = 0; this.left = seconds;
  }
  start() {
    this.stop();
    this.endAt = performance.now() + this.left * 1000;
    const step = () => {
      this.left = Math.max(0, (this.endAt - performance.now()) / 1000);
      this.onTick?.(this.left);
      if (this.left <= 0) { this.stop(); this.onEnd?.(); }
    };
    step();
    this.id = setInterval(step, 100);
    return this;
  }
  stop() { if (this.id) clearInterval(this.id); this.id = null; }
  get running() { return this.id !== null; }
}

// Toast messages at the bottom of the screen. kind: 'info' | 'good' | 'bad'.
// Errors ('bad') stay 8 s, others 2.6 s, unless ms is given. The live region is made when the page
// starts: screen readers often skip a message that arrives together with its region.
let toastBox;
function toastRegion() {
  if (!toastBox?.isConnected) {
    toastBox = h('<div class="toasts" role="status" aria-live="polite"></div>');
    document.body.appendChild(toastBox);
  }
  return toastBox;
}
if (typeof document !== 'undefined') {
  const early = () => { try { toastRegion(); } catch { /* no usable document */ } };
  if (document.body) early(); else document.addEventListener?.('DOMContentLoaded', early, { once: true });
}
export function toast(msg, { kind = 'info', ms = kind === 'bad' ? 8000 : 2600 } = {}) {
  const fresh = !toastBox?.isConnected;
  const box = toastRegion();
  const t = h(`<div class="toast ${esc(kind)}"></div>`);
  t.textContent = msg;
  const show = () => {
    box.appendChild(t);
    setTimeout(() => { t.classList.add('out'); setTimeout(() => t.remove(), 300); }, ms);
  };
  if (fresh) setTimeout(show, 100); else show();   // a region made just now: let it be noticed first
}

// Modal dialog built into the page (alert/confirm are blocked in the artifact frame).
// actions: [{ label, primary?, danger?, value }]. Resolves with the chosen action's value (or null on close).
// Focus starts on the first action that is not `danger` (styled like primary): list the safe choice
// first. While the dialog is open the rest of the page is inert, Tab stays inside the dialog, a held
// Enter or Space (or one pressed within GUARD_MS of opening) does nothing, and the body text is the
// dialog's description. Escape, a click on the backdrop and a change of view close it with null.
const dialogs = [];                // open dialogs, innermost last
let dialogCount = 0;
const GUARD_MS = 300;
const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]):not([type=hidden]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';
const CONTROLS = 'input,select,textarea,button';
export function modal({ title = '', html = '', actions = [{ label: 'Close', primary: true, value: true }] } = {}) {
  return new Promise(resolve => {
    const prevFocus = document.activeElement;
    const id = `modal-${++dialogCount}`;
    const el = h(`<div class="modal-back" role="presentation">
      <div class="modal" role="dialog" aria-modal="true" aria-labelledby="${id}-title" tabindex="-1">
        <h2 id="${id}-title">${esc(title)}</h2>
        <div class="modal-body" id="${id}-body">${html}</div>
        <div class="modal-actions">${actions.map((a, i) =>
          `<button type="button" class="btn ${a.primary || a.danger ? 'primary' : ''}" data-i="${i}">${esc(a.label)}</button>`).join('')}</div>
      </div></div>`);
    const box = el.querySelector('.modal'), body = el.querySelector('.modal-body');
    // Description: the body text, but not the value of a control in it (a long backup to copy).
    const parts = body.querySelector(CONTROLS)
      ? [...body.children].filter(c => !c.matches(CONTROLS) && !c.querySelector(CONTROLS) && c.textContent.trim())
      : body.textContent.trim() ? [body] : [];
    parts.forEach((c, i) => { if (!c.id) c.id = `${id}-d${i}`; });
    if (parts.length) box.setAttribute('aria-describedby', parts.map(c => c.id).join(' '));

    const openedAt = performance.now();
    const isTop = () => dialogs[dialogs.length - 1] === el;
    const focusables = () => [...box.querySelectorAll(FOCUSABLE)].filter(e => e.getClientRects().length);
    const blocked = e => (e.key === 'Enter' || e.key === ' ') && (e.repeat || performance.now() - openedAt < GUARD_MS);
    const onKey = e => {
      if (!isTop()) return;
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(null); return; }
      if (blocked(e)) { e.preventDefault(); e.stopPropagation(); return; }   // a held key cannot choose
      if (e.key === 'Tab') {
        const f = focusables(), i = f.indexOf(document.activeElement);
        if (!f.length) e.preventDefault();
        else if (e.shiftKey ? i <= 0 : i < 0 || i === f.length - 1) { e.preventDefault(); f[e.shiftKey ? f.length - 1 : 0].focus(); }
      }
      if (!box.contains(e.target)) e.stopPropagation();   // keys never reach the page behind
    };
    const onPress = e => { if (isTop() && blocked(e)) { e.preventDefault(); e.stopPropagation(); } };
    const onHash = () => close(null);
    // Everything else on the page is inert (the toast region stays live).
    const inert = [...document.body.children].filter(c => !c.hasAttribute('inert') && !c.matches('.toasts,script,style,template'));
    let done = false;
    const close = v => {
      if (done) return;
      done = true;
      dialogs.splice(dialogs.indexOf(el), 1);
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('keypress', onPress, true);
      removeEventListener('hashchange', onHash);
      for (const c of inert) c.removeAttribute('inert');
      el.remove();
      prevFocus?.focus?.();
      resolve(v);
    };
    el.addEventListener('click', e => {
      if (e.target === el) return close(null);
      const b = e.target.closest('button[data-i]');
      if (b) close(actions[+b.dataset.i].value ?? actions[+b.dataset.i].label);
    });
    el.addEventListener('keydown', e => e.stopPropagation());   // shortcuts of the view stay off
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('keypress', onPress, true);
    addEventListener('hashchange', onHash);
    for (const c of inert) c.setAttribute('inert', '');
    dialogs.push(el);
    document.body.appendChild(el);
    const start = actions.length ? el.querySelectorAll('.modal-actions button')[actions.findIndex(a => !a.danger)] : focusables()[0];
    (start || box).focus();
  });
}

// Keyboard shortcuts while a view is active. map: { 'l': fn, 'ArrowLeft': fn, ... }.
// Ignored while typing in inputs unless the key is listed in `inInputs`. Returns an unbind function.
export function onKeys(map, { inInputs = [] } = {}) {
  const fn = e => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target?.tagName) || e.target?.isContentEditable;
    if (typing && !inInputs.includes(e.key)) return;
    const handler = map[e.key] ?? map[e.key.toLowerCase()];
    if (handler) { e.preventDefault(); handler(e); }
  };
  document.addEventListener('keydown', fn);
  return () => document.removeEventListener('keydown', fn);
}

// Respect reduced-motion preferences in JS-driven animation timings.
export const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
