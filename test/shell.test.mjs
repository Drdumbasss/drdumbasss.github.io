// Tests for the shared shell: speech output (src/lib/speech.js), dialogs and toasts (src/lib/ui.js),
// board accessibility (src/lib/board.js) and the colour and focus rules of src/css/base.css.
//
// Run: node --test test/shell.test.mjs
// speech.js runs against a fake Claude voice and a fake browser voice; ui.js and board.js run in a
// small fake DOM (below) that also plays the browser's part for Tab, Enter and Space.
// The last test drives the built app in Chromium; it is opt-in:
//   node build.mjs --out /tmp/bct-shell && SHELL_BROWSER=/tmp/bct-shell node --test test/shell.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const gate = () => { let open; const until = new Promise(r => { open = r; }); return { until, open }; };
const flush = async (n = 6) => { for (let i = 0; i < n; i++) await new Promise(r => setImmediate(r)); };

// ------------------------------------------------------------------------------ speech output

// The claude.ai `tts` capability: speak() settles when the host says so (the test decides).
function fakeTts() {
  const t = {
    calls: [], stops: 0,
    speak(text, opts) {
      let res, rej;
      const p = new Promise((a, b) => { res = a; rej = b; });
      t.calls.push({ text, opts, res, rej });
      return p;
    },
    stop() { t.stops++; return Promise.resolve(); },
  };
  return t;
}
// until: a promise the check waits for, so that a test decides when it ends.
const fakeClaude = ({ tts = null, until = null } = {}) => ({
  async use(cap) {
    await until;
    if (cap === 'tts' && tts) return tts;
    throw Object.assign(new Error(`${cap} is not offered`), { code: 'unavailable' });
  },
});
// The browser voice: an utterance runs until end() or cancel() (cancel reports an error, as Chrome does).
function fakeSynth() {
  let current = null;
  const s = {
    said: [],
    speak(u) { s.said.push(u.text); current = u; },
    cancel() { const c = current; current = null; c?.onerror?.({ error: 'interrupted' }); },
    end() { const c = current; current = null; c?.onend?.(); },
  };
  return s;
}
class FakeUtterance { constructor(text) { this.text = text; } }

// A fresh speech.js for each case: it reads its environment when it loads.
let speechCase = 0;
async function loadSpeech({ claude = null, synth = null } = {}) {
  if (claude) globalThis.claude = claude; else delete globalThis.claude;
  if (synth) { globalThis.speechSynthesis = synth; globalThis.SpeechSynthesisUtterance = FakeUtterance; }
  else { delete globalThis.speechSynthesis; delete globalThis.SpeechSynthesisUtterance; }
  const { speech } = await import(`../src/lib/speech.js?case=${++speechCase}`);
  return speech;
}
function cleanSpeech() { delete globalThis.claude; delete globalThis.speechSynthesis; delete globalThis.SpeechSynthesisUtterance; }

test('speech: when the viewer refuses the Claude voice, nothing is read by the browser voice and speaker controls are told', async () => {
  try {
    const tts = fakeTts(), synth = fakeSynth();
    const speech = await loadSpeech({ claude: fakeClaude({ tts }), synth });
    await speech.ready;
    assert.equal(speech.canSpeak(), true);
    let told = 0;
    speech.onAvailability(() => told++);
    const p = speech.speak('Knight to f6');
    await flush();
    assert.deepEqual(tts.calls.map(c => c.text), ['Knight to f6']);
    tts.calls[0].rej(Object.assign(new Error('off'), { code: 'not_granted' }));
    await p;
    await flush();
    assert.deepEqual(synth.said, [], 'the refused text is not read by the browser voice');
    assert.equal(speech.canSpeak(), false, 'canSpeak() is false once the viewer refused');
    assert.ok(told >= 1, 'onAvailability listeners are told');
    await speech.speak('Knight takes e4');
    assert.deepEqual(synth.said, [], 'later texts are not read by the browser voice either');
    assert.equal(tts.calls.length, 1);
  } finally { cleanSpeech(); }
});

test('speech: other Claude voice errors skip that text only, never handing it to the browser voice', async () => {
  try {
    const tts = fakeTts(), synth = fakeSynth();
    const speech = await loadSpeech({ claude: fakeClaude({ tts }), synth });
    await speech.ready;
    for (const err of [{ code: 'rate_limited' }, { code: 'busy' }, { code: 'unknown' }, { code: 'viewer_stopped' }, new Error('network')]) {
      const p = speech.speak('e5');
      await flush();
      tts.calls.at(-1).rej(err);
      await p;
      await flush();
    }
    assert.equal(tts.calls.length, 5);
    assert.deepEqual(synth.said, []);
    assert.equal(speech.canSpeak(), true, 'the Claude voice stays offered');
    tts.speak = () => { throw new Error('broken'); };   // even a speak() that throws at once
    await speech.speak('d4');
    assert.deepEqual(synth.said, []);
  } finally { cleanSpeech(); }
});

test('speech: a replaced text resolves at once and is never read later, by either voice', async () => {
  try {
    const tts = fakeTts(), synth = fakeSynth();
    const speech = await loadSpeech({ claude: fakeClaude({ tts }), synth });
    await speech.ready;
    let firstDone = false;
    const p1 = speech.speak('c5').then(() => { firstDone = true; });
    await flush();
    const p2 = speech.speak('e6', { rate: 3 });
    await flush();
    assert.equal(firstDone, true, 'the replaced call resolves without waiting for the host');
    tts.calls[0].rej({ code: 'unknown' });   // how the host may settle a replaced call
    await p1;
    await flush();
    assert.deepEqual(tts.calls.map(c => c.text), ['c5', 'e6']);
    assert.equal(tts.calls[1].opts.rate, 1.5, 'the rate is kept within 0.7-1.5');
    assert.deepEqual(synth.said, [], 'the browser voice never reads the old move');
    tts.calls[1].res();
    await p2;
  } finally { cleanSpeech(); }
});

test('speech: a browser without any voice holds nothing up, and its controls are told', async () => {
  // How such a browser behaves: Firefox reports an error for the first text and nothing for later ones, Chromium an error each time.
  for (const [name, reports] of [['an error', () => true], ['nothing', () => false]]) {
    try {
      const synth = fakeSynth(), on = {};
      let voices = [];
      synth.getVoices = () => voices;
      synth.addEventListener = (type, fn) => { on[type] = fn; };
      synth.cancel = () => {};
      synth.speak = u => { synth.said.push(u.text); if (reports()) u.onerror({}); };
      const speech = await loadSpeech({ synth });
      let told = 0;
      speech.onAvailability(() => told++);
      assert.equal(speech.canSpeak(), true, 'nothing is known before the first text');
      const t0 = performance.now();
      await speech.speak('e4');
      const first = performance.now() - t0;
      assert.ok(first < 2500, `${name}: the first text held up its caller for ${Math.round(first)} ms`);
      assert.equal(speech.canSpeak(), false, name);
      assert.equal(told, 1);
      await speech.speak('e5');
      assert.ok(performance.now() - t0 - first < 100, 'later texts do not wait');
      assert.deepEqual(synth.said, ['e4']);
      voices = [{ name: 'English', lang: 'en-GB' }];   // one is installed
      on.voiceschanged();
      assert.equal(speech.canSpeak(), true);
      assert.equal(told, 2);
    } finally { cleanSpeech(); }
  }
});

test('speech: a cancelled, refused or slow text does not count as a missing voice', async () => {
  try {
    const synth = fakeSynth();
    synth.getVoices = () => [];   // Chrome fills the list a moment after the page has loaded
    const speech = await loadSpeech({ synth });
    const p = speech.speak('Nf3');
    await flush();
    const p2 = speech.speak('Nc6');   // cancels the first
    await p;
    await flush();
    assert.equal(speech.canSpeak(), true, 'interrupted');
    synth.end();
    await p2;
    synth.speak = u => u.onerror({ error: 'not-allowed' });   // no tap on the page yet
    await speech.speak('d4');
    assert.equal(speech.canSpeak(), true, 'not allowed yet');
    synth.speak = u => { u.onstart(); setTimeout(() => u.onend(), 1700); };   // a long text
    await speech.speak('White: king g1, queen d1. Black: king g8.');
    assert.equal(speech.canSpeak(), true, 'it was heard');
  } finally { cleanSpeech(); }
});

test('speech: a voice that never says anything is tried again, but not waited for', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const synth = fakeSynth();
    let last;
    synth.getVoices = () => [{ name: 'English', lang: 'en-GB' }];
    synth.cancel = () => {};
    synth.speak = u => { synth.said.push(u.text); last = u; };
    const speech = await loadSpeech({ synth });
    const waits = async text => { let done = false; speech.speak(text).then(() => { done = true; }); await flush(); return () => done; };
    for (const text of ['e4', 'e5']) {
      const done = await waits(text);
      t.mock.timers.tick(2900); await flush();
      assert.equal(done(), false, `${text}: a slow voice may still begin`);
      t.mock.timers.tick(200); await flush();
      assert.equal(done(), true, `${text}: not waited for any longer`);
    }
    assert.equal((await waits('Nf3'))(), true, 'the third text holds nothing up');
    assert.deepEqual(synth.said, ['e4', 'e5', 'Nf3'], 'and is still tried');
    assert.equal(speech.canSpeak(), true, 'the speaker controls stay');
    last.onstart();   // the service is back
    const done = await waits('Nc6');
    assert.equal(done(), false, 'texts are waited for again');
    last.onstart(); t.mock.timers.tick(4000); await flush();
    assert.equal(done(), false, 'a long text is heard to its end');
    last.onend(); await flush();
    assert.equal(done(), true);
  } finally { cleanSpeech(); }
});

test('speech: stopSpeaking() ends the current text, stops the Claude voice and nothing is read afterwards', async () => {
  try {
    const tts = fakeTts(), synth = fakeSynth();
    const speech = await loadSpeech({ claude: fakeClaude({ tts }), synth });
    await speech.ready;
    let done = false;
    const p = speech.speak('Knight takes e4').then(() => { done = true; });
    await flush();
    speech.stopSpeaking();
    await flush();
    assert.equal(done, true);
    assert.equal(tts.stops, 1);
    tts.calls[0].rej({ code: 'unknown' });
    await p;
    await flush();
    assert.deepEqual(synth.said, []);
  } finally { cleanSpeech(); }
});

test('speech: text asked for before the voice check finishes waits for it; replaced or stopped text is dropped', async () => {
  try {
    const tts = fakeTts(), synth = fakeSynth(), check = gate();
    let speech = await loadSpeech({ claude: fakeClaude({ tts, until: check.until }), synth });
    const p = speech.speak('d4');
    await flush();
    assert.equal(tts.calls.length, 0, 'still checking');
    check.open();
    await speech.ready;
    await flush();
    assert.deepEqual(tts.calls.map(c => c.text), ['d4'], 'the Claude voice says it once offered');
    assert.deepEqual(synth.said, [], 'the browser voice is not used meanwhile');
    tts.calls[0].res();
    await p;

    const tts2 = fakeTts(), synth2 = fakeSynth(), check2 = gate();
    speech = await loadSpeech({ claude: fakeClaude({ tts: tts2, until: check2.until }), synth: synth2 });
    const a = speech.speak('a6');
    const b = speech.speak('b5');
    await a;                                  // replaced: resolves before the check ends
    const c = speech.speak('c4');
    speech.stopSpeaking();
    await Promise.all([b, c]);
    check2.open();
    await speech.ready;
    await flush();
    assert.deepEqual(tts2.calls, [], 'nothing replaced or stopped is said late');
    assert.deepEqual(synth2.said, []);
  } finally { cleanSpeech(); }
});

test('speech: speech.enabled is read when speak() is called, so callers may switch it on just around the call', async () => {
  try {
    const tts = fakeTts();
    let speech = await loadSpeech({ claude: fakeClaude({ tts }), synth: fakeSynth() });
    await speech.ready;
    speech.enabled = false;
    await speech.speak('x');
    assert.equal(tts.calls.length, 0);
    const was = speech.enabled;
    speech.enabled = true;
    const p = speech.speak('Again');
    speech.enabled = was;
    await flush();
    assert.deepEqual(tts.calls.map(c => c.text), ['Again']);
    tts.calls[0].res();
    await p;

    const tts2 = fakeTts(), check = gate();
    speech = await loadSpeech({ claude: fakeClaude({ tts: tts2, until: check.until }), synth: fakeSynth() });
    speech.enabled = false;
    speech.enabled = true;
    const q = speech.speak('Ready');          // before the voice check ends
    speech.enabled = false;
    check.open();
    await speech.ready;
    await flush();
    assert.deepEqual(tts2.calls.map(c => c.text), ['Ready']);
    tts2.calls[0].res();
    await q;
  } finally { cleanSpeech(); }
});

test('speech: without the Claude voice the browser voice speaks, newest text only', async () => {
  try {
    let synth = fakeSynth();
    let speech = await loadSpeech({ synth });          // the standalone file
    await speech.ready;
    assert.equal(speech.canSpeak(), true);
    let firstDone = false;
    const p1 = speech.speak('e4').then(() => { firstDone = true; });
    assert.deepEqual(synth.said, ['e4']);
    const p2 = speech.speak('e5');
    await flush();
    assert.equal(firstDone, true);
    assert.deepEqual(synth.said, ['e4', 'e5']);
    synth.end();
    await Promise.all([p1, p2]);
    const p3 = speech.speak('Nf3');
    speech.stopSpeaking();
    await p3;
    await flush();
    assert.deepEqual(synth.said, ['e4', 'e5', 'Nf3']);

    synth = fakeSynth();                                // claude.ai without the tts capability
    speech = await loadSpeech({ claude: fakeClaude(), synth });
    const p4 = speech.speak('Nc6');
    await speech.ready;
    await flush();
    assert.deepEqual(synth.said, ['Nc6']);
    synth.end();
    await p4;

    speech = await loadSpeech({});                      // no voice at all
    assert.equal(speech.canSpeak(), false);
    await speech.speak('d4');
  } finally { cleanSpeech(); }
});

// ------------------------------------------------------------------------------ a small fake DOM
// Enough of the DOM for ui.js and board.js: elements, text, templates, a selector engine (tag, #id,
// .class, [attr], [attr=value], :not(), descendant and child combinators, lists), capture and
// bubble events, focus that honours inert and hidden, and the browser's Tab, Enter and Space.

const VOID_TAGS = new Set(['br', 'hr', 'img', 'input', 'meta', 'link', 'source', 'wbr']);
const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]):not([type=hidden]),select:not([disabled]),textarea:not([disabled]),[tabindex]';

class FakeTarget {
  constructor() { this.listeners = []; }
  addEventListener(type, fn, opts) {
    const capture = typeof opts === 'boolean' ? opts : !!opts?.capture;
    if (!this.listeners.some(l => l.type === type && l.fn === fn && l.capture === capture)) this.listeners.push({ type, fn, capture, once: !!opts?.once });
  }
  removeEventListener(type, fn, opts) {
    const capture = typeof opts === 'boolean' ? opts : !!opts?.capture;
    this.listeners = this.listeners.filter(l => !(l.type === type && l.fn === fn && l.capture === capture));
  }
}
class FakeNode extends FakeTarget {
  constructor(doc) { super(); this.ownerDocument = doc; this.parentNode = null; this.childNodes = []; }
  get parentElement() { return this.parentNode?.nodeType === 1 ? this.parentNode : null; }
  get children() { return this.childNodes.filter(n => n.nodeType === 1); }
  get firstElementChild() { return this.children[0] || null; }
  get childElementCount() { return this.children.length; }
  get textContent() { return this.childNodes.map(n => n.textContent).join(''); }
  set textContent(v) { this.replaceChildren(...(v == null || v === '' ? [] : [new FakeText(this.ownerDocument, String(v))])); }
  get isConnected() { let n = this; while (n.parentNode) n = n.parentNode; return n.nodeType === 9; }
  contains(n) { for (; n; n = n.parentNode) if (n === this) return true; return false; }
  appendChild(n) {
    if (n.nodeType === 11) { for (const c of [...n.childNodes]) this.appendChild(c); return n; }
    n.remove();
    n.parentNode = this;
    this.childNodes.push(n);
    return n;
  }
  append(...ns) { for (const n of ns) this.appendChild(typeof n === 'string' ? new FakeText(this.ownerDocument, n) : n); }
  replaceChildren(...ns) { for (const c of [...this.childNodes]) c.remove(); this.append(...ns); }
  remove() { const p = this.parentNode; if (p) { p.childNodes.splice(p.childNodes.indexOf(this), 1); this.parentNode = null; } }
  querySelectorAll(sel) {
    const out = [];
    const visit = n => { for (const c of n.children) { if (matches(c, sel)) out.push(c); visit(c); } };
    visit(this);
    return out;
  }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
}
class FakeText extends FakeNode {
  constructor(doc, data) { super(doc); this.nodeType = 3; this.data = data; }
  get textContent() { return this.data; }
  set textContent(v) { this.data = String(v); }
}
class FakeFragment extends FakeNode {
  constructor(doc) { super(doc); this.nodeType = 11; }
}
class FakeElement extends FakeNode {
  constructor(doc, tag) {
    super(doc);
    this.nodeType = 1; this.localName = tag.toLowerCase(); this.tagName = tag.toUpperCase(); this.attrs = new Map();
    if (this.localName === 'template') this.content = new FakeFragment(doc);
  }
  getAttribute(n) { return this.attrs.has(n) ? this.attrs.get(n) : null; }
  setAttribute(n, v) { this.attrs.set(n, String(v)); }
  hasAttribute(n) { return this.attrs.has(n); }
  removeAttribute(n) { this.attrs.delete(n); }
  get id() { return this.getAttribute('id') || ''; }
  set id(v) { this.setAttribute('id', v); }
  get className() { return this.getAttribute('class') || ''; }
  set className(v) { this.setAttribute('class', v); }
  get classList() {
    const el = this, list = () => el.className.split(/\s+/).filter(Boolean), set = l => { el.className = l.join(' '); };
    return {
      contains: c => list().includes(c),
      add: (...cs) => set([...new Set([...list(), ...cs])]),
      remove: (...cs) => set(list().filter(c => !cs.includes(c))),
      toggle(c, force) { const on = force === undefined ? !list().includes(c) : !!force; if (on) this.add(c); else this.remove(c); return on; },
    };
  }
  get dataset() {
    const el = this, attr = k => 'data-' + k.replace(/[A-Z]/g, c => '-' + c.toLowerCase());
    return new Proxy({}, {
      get: (_, k) => (typeof k === 'string' ? el.getAttribute(attr(k)) ?? undefined : undefined),
      set: (_, k, v) => { el.setAttribute(attr(k), v); return true; },
      has: (_, k) => el.hasAttribute(attr(k)),
      deleteProperty: (_, k) => { el.removeAttribute(attr(k)); return true; },
    });
  }
  get hidden() { return this.hasAttribute('hidden'); }
  set hidden(v) { if (v) this.setAttribute('hidden', ''); else this.removeAttribute('hidden'); }
  get innerHTML() { return this.childNodes.map(serialize).join(''); }
  set innerHTML(html) { (this.content || this).replaceChildren(...parseFragment(this.ownerDocument, String(html))); }
  matches(sel) { return matches(this, sel); }
  closest(sel) { for (let n = this; n?.nodeType === 1; n = n.parentNode) if (matches(n, sel)) return n; return null; }
  getClientRects() {
    if (!this.isConnected) return [];
    for (let n = this; n?.nodeType === 1; n = n.parentNode) if (n.hidden) return [];
    return [{}];
  }
  focus() { if (this.matches(FOCUSABLE) && !isInert(this) && this.getClientRects().length) this.ownerDocument.focused = this; }
  click() { dispatch(this, new FakeEvent('click')); }
}
class FakeDocument extends FakeNode {
  constructor() {
    super(null);
    this.ownerDocument = this; this.nodeType = 9; this.focused = null;
    this.documentElement = this.appendChild(new FakeElement(this, 'html'));
    this.body = this.documentElement.appendChild(new FakeElement(this, 'body'));
  }
  get activeElement() { return this.focused?.isConnected ? this.focused : this.body; }
  createElement(tag) { return new FakeElement(this, tag); }
  createElementNS(_, tag) { return new FakeElement(this, tag); }
  createTextNode(t) { return new FakeText(this, t); }
}
class FakeEvent {
  constructor(type, init = {}) {
    Object.assign(this, { bubbles: true, key: undefined, shiftKey: false, repeat: false }, init);
    this.type = type; this.defaultPrevented = false; this.stopped = false;
  }
  preventDefault() { this.defaultPrevented = true; }
  stopPropagation() { this.stopped = true; }
}

const isInert = el => { for (let n = el; n; n = n.parentNode) if (n.nodeType === 1 && n.hasAttribute('inert')) return true; return false; };

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' };
const unesc = s => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) =>
  e[0] === '#' ? String.fromCodePoint(/^#x/i.test(e) ? parseInt(e.slice(2), 16) : +e.slice(1)) : (ENT[e.toLowerCase()] ?? m));
function parseFragment(doc, html) {
  const root = new FakeFragment(doc);
  let cur = root, m;
  const re = /<!--[\s\S]*?-->|<\/([\w-]+)\s*>|<([\w-]+)((?:\s+[^\s"'>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*)\s*(\/?)>|([^<]+)/g;
  while ((m = re.exec(html))) {
    if (m[5] !== undefined) cur.appendChild(new FakeText(doc, unesc(m[5])));
    else if (m[1]) {
      for (let n = cur; n !== root; n = n.parentNode) if (n.localName === m[1].toLowerCase()) { cur = n.parentNode; break; }
    } else if (m[2]) {
      const el = new FakeElement(doc, m[2]);
      for (const a of m[3].matchAll(/([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g)) el.setAttribute(a[1].toLowerCase(), unesc(a[2] ?? a[3] ?? a[4] ?? ''));
      cur.appendChild(el);
      if (!m[4] && !VOID_TAGS.has(el.localName)) cur = el;
    }
  }
  return [...root.childNodes];
}
function serialize(n) {
  if (n.nodeType === 3) return n.data.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
  const attrs = [...n.attrs].map(([k, v]) => ` ${k}="${v.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}"`).join('');
  return VOID_TAGS.has(n.localName) ? `<${n.localName}${attrs}>` : `<${n.localName}${attrs}>${n.childNodes.map(serialize).join('')}</${n.localName}>`;
}

// Selectors: split a list or a complex selector at the top level (outside (), [] and quotes).
function splitTop(s, sep) {
  const out = [];
  let depth = 0, q = null, start = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { if (c === q) q = null; continue; }
    if (c === '"' || c === "'") q = c;
    else if (c === '(' || c === '[') depth++;
    else if (c === ')' || c === ']') depth--;
    else if (!depth && sep.test(c)) { out.push(s.slice(start, i)); start = i + 1; }
  }
  out.push(s.slice(start));
  return out;
}
function parseCompound(s) {
  const parts = [];
  let rest = s, m;
  if ((m = /^(\*|[a-z][\w-]*)/i.exec(rest))) { parts.push({ tag: m[1].toLowerCase() }); rest = rest.slice(m[0].length); }
  while (rest) {
    if ((m = /^#([\w-]+)/.exec(rest))) parts.push({ id: m[1] });
    else if ((m = /^\.([\w-]+)/.exec(rest))) parts.push({ cls: m[1] });
    else if ((m = /^\[([\w-]+)(?:=(?:"([^"]*)"|'([^']*)'|([^\]]*)))?\]/.exec(rest))) parts.push({ attr: m[1], val: m[2] ?? m[3] ?? m[4] });
    else if ((m = /^:not\(((?:[^()]|\([^()]*\))*)\)/.exec(rest))) parts.push({ not: m[1] });
    else throw new Error(`fake DOM: unsupported selector "${s}"`);
    rest = rest.slice(m[0].length);
  }
  return parts;
}
const selCache = new Map();
function parseSelector(sel) {
  if (!selCache.has(sel)) {
    selCache.set(sel, splitTop(sel, /,/).map(cx => {
      const steps = [];
      let comb = ' ';
      for (const tok of splitTop(cx.trim().replace(/\s*>\s*/g, ' > '), /\s/).filter(Boolean)) {
        if (tok === '>') { comb = '>'; continue; }
        steps.push({ comb, parts: parseCompound(tok) });
        comb = ' ';
      }
      return steps;
    }));
  }
  return selCache.get(sel);
}
const matchCompound = (el, parts) => parts.every(p =>
  p.tag ? p.tag === '*' || el.localName === p.tag
  : p.id ? el.id === p.id
  : p.cls ? el.classList.contains(p.cls)
  : p.attr ? el.hasAttribute(p.attr) && (p.val === undefined || el.getAttribute(p.attr) === p.val)
  : !matches(el, p.not));
function matchSteps(el, steps, i) {
  if (!el || el.nodeType !== 1 || !matchCompound(el, steps[i].parts)) return false;
  if (i === 0) return true;
  if (steps[i].comb === '>') return matchSteps(el.parentElement, steps, i - 1);
  for (let p = el.parentElement; p; p = p.parentElement) if (matchSteps(p, steps, i - 1)) return true;
  return false;
}
function matches(el, sel) { return parseSelector(sel).some(steps => matchSteps(el, steps, steps.length - 1)); }

// Events: capture from the window down, the target (capture listeners first), then bubbling up.
let fakeWindow = null;
function dispatch(target, ev) {
  const path = [];
  for (let n = target; n; n = n.parentNode) path.push(n);
  if (path.at(-1)?.nodeType === 9 && fakeWindow) path.push(fakeWindow);
  ev.target = target;
  const fire = (node, capture) => {
    for (const l of [...node.listeners]) {
      if (l.type !== ev.type || l.capture !== capture || !node.listeners.includes(l)) continue;
      if (l.once) node.removeEventListener(l.type, l.fn, l.capture);
      ev.currentTarget = node;
      l.fn.call(node, ev);
    }
  };
  for (let i = path.length - 1; i > 0 && !ev.stopped; i--) fire(path[i], true);
  if (!ev.stopped) fire(target, true);
  if (!ev.stopped) fire(target, false);
  if (ev.bubbles) for (let i = 1; i < path.length && !ev.stopped; i++) fire(path[i], false);
  return ev;
}

let fake = null;
// Install the fake page once (before ui.js loads: it makes the toast region at start-up).
async function page() {
  if (fake) return fake;
  const doc = new FakeDocument();
  fakeWindow = new FakeTarget();
  doc.body.innerHTML = `<header class="top"><a href="#home" id="nav-home">Home</a><a href="#learn" id="nav-learn">Guide</a></header>
    <aside id="already-inert" inert><button id="never">Hidden</button></aside>
    <main id="app"><button id="opener">Reset all progress</button><input id="field"><div id="host"></div></main>
    <footer class="foot"><a href="#licence" id="licence">Licence</a></footer><script></script>`;
  globalThis.document = doc;
  globalThis.addEventListener = fakeWindow.addEventListener.bind(fakeWindow);
  globalThis.removeEventListener = fakeWindow.removeEventListener.bind(fakeWindow);
  const ui = await import('../src/lib/ui.js');
  const board = await import('../src/lib/board.js');
  const $ = sel => doc.querySelector(sel);
  // The browser's default actions for keys: Tab moves focus in document order (skipping inert and
  // hidden controls, leaving the page after the last one), Enter clicks a button or link, Space a button.
  const press = (key, { shiftKey = false, repeat = false } = {}) => {
    const t = doc.activeElement;
    const down = dispatch(t, new FakeEvent('keydown', { key, shiftKey, repeat }));
    if (down.defaultPrevented) return;
    if (key === 'Tab') {
      const all = [];
      const visit = n => { for (const c of n.children) { all.push(c); visit(c); } };
      visit(doc);
      const ok = all.filter(e => e.matches(FOCUSABLE) && e.getAttribute('tabindex') !== '-1' && !isInert(e) && e.getClientRects().length);
      const i = all.indexOf(t);
      doc.focused = (shiftKey ? ok.filter(e => all.indexOf(e) < i).at(-1) : ok.find(e => all.indexOf(e) > i)) || null;
      return;
    }
    if (key !== 'Enter' && key !== ' ') return;
    if (dispatch(t, new FakeEvent('keypress', { key, repeat })).defaultPrevented) return;
    if (key === 'Enter' ? t.matches('button,a[href]') : t.matches('button')) t.click();
  };
  let now = 10_000;
  const clock = { get now() { return now; }, advance(ms) { now += ms; } };
  fake = { doc, ui, board, $, press, clock, dispatch, FakeEvent };
  return fake;
}
// Run fn with performance.now() under the test's control (the dialog's key guard reads it).
async function withClock(fn) {
  const f = await page();
  performance.now = () => f.clock.now;
  try { return await fn(f); } finally {
    delete performance.now;
    for (const b of f.doc.querySelectorAll('.modal-back')) b.remove();   // after a failure, the next test starts clean
    for (const el of f.doc.querySelectorAll('header,main,footer')) el.removeAttribute('inert');
  }
}
const RESET = {
  title: 'Reset all progress?',
  html: '<p>This clears every drill score, solved puzzle and game record. Copy your progress first.</p>',
  actions: [{ label: 'Keep my progress', value: false }, { label: 'Reset everything', danger: true, value: true }],
};
const settled = p => { let s = false; p.then(() => { s = true; }); return () => s; };
// A dialog's answer, or a failure when none comes (rather than a test that never ends).
async function answer(p, ms = 1000) {
  let t;
  try { return await Promise.race([p, new Promise((_, rej) => { t = setTimeout(() => rej(new Error('the dialog never answered')), ms); })]); }
  finally { clearTimeout(t); }
}

// ------------------------------------------------------------------------------ dialogs

test('dialog: opens on the first safe action, named by its title and described by its text', () => withClock(async ({ doc, ui, $, press }) => {
  $('#opener').focus();
  const p = ui.modal(RESET);
  const box = $('.modal');
  assert.equal(box.getAttribute('role'), 'dialog');
  assert.equal(box.getAttribute('aria-modal'), 'true');
  assert.equal($('#' + box.getAttribute('aria-labelledby')).textContent, 'Reset all progress?');
  const desc = box.getAttribute('aria-describedby').split(' ').map(id => $('#' + id).textContent).join(' ');
  assert.match(desc, /^This clears every drill score/);
  assert.equal(doc.activeElement.textContent, 'Keep my progress', 'focus starts on the safe action');
  const [, danger] = box.querySelectorAll('.modal-actions button');
  assert.ok(danger.classList.contains('primary'), 'a danger action looks like the main one');
  press('Escape');
  assert.equal(await answer(p), null);
  assert.equal($('.modal-back'), null);
  assert.equal(doc.activeElement, $('#opener'), 'focus returns to where it was');

  // The safe action is the first one that is not `danger`, whichever one is styled primary.
  const q = ui.modal({ title: 'Start a new game?', html: '<p>Your unfinished game will be recorded as abandoned.</p>',
    actions: [{ label: 'Keep it', value: false }, { label: 'Start a new game', primary: true, value: true }] });
  assert.equal(doc.activeElement.textContent, 'Keep it');
  press('Escape');
  assert.equal(await answer(q), null);
  // Only dangerous actions: focus goes to the dialog itself.
  const r = ui.modal({ title: 'Erase?', html: '<p>Gone for good.</p>', actions: [{ label: 'Erase', danger: true, value: 1 }] });
  assert.equal(doc.activeElement, $('.modal'));
  press('Escape');
  assert.equal(await answer(r), null);
  // A control in the body (a backup to copy) is not read out as the description.
  const s = ui.modal({ title: 'Copy your progress', html: '<p>Select all of the text below and copy it.</p><textarea readonly>{"v":1}</textarea>' });
  const copyBox = $('.modal');
  const ids = copyBox.getAttribute('aria-describedby').split(' ');
  assert.deepEqual(ids.map(id => $('#' + id).textContent), ['Select all of the text below and copy it.']);
  assert.equal(doc.activeElement.textContent, 'Close', 'the default action');
  assert.equal(new Set(doc.querySelectorAll('[id]').map(e => e.id)).size, doc.querySelectorAll('[id]').length, 'ids stay unique');
  press('Escape');
  assert.equal(await answer(s), null);
}));

test('dialog: a held Enter, or one pressed right after opening, cannot choose an action', () => withClock(async ({ doc, ui, $, press, clock }) => {
  $('#opener').focus();
  const p = ui.modal(RESET);
  const done = settled(p);
  press('Tab');
  assert.equal(doc.activeElement.textContent, 'Reset everything', 'Tab still works at once');
  clock.advance(60);
  press('Enter');                               // a second press right after the one that opened it
  press(' ');
  clock.advance(2000);
  press('Enter', { repeat: true });             // auto-repeat of a held key, however late
  press(' ', { repeat: true });
  await flush();
  assert.equal(done(), false, 'nothing was chosen');
  assert.ok($('.modal'));
  press('Enter');                               // a deliberate press is fine
  assert.equal(await answer(p), true);
}));

test('dialog: Tab and Shift+Tab stay inside, and the page behind is inert until it closes', () => withClock(async ({ doc, ui, $, press }) => {
  $('#opener').focus();
  const p = ui.modal(RESET);
  const inside = () => $('.modal').contains(doc.activeElement);
  for (const sel of ['header', 'main', 'footer']) assert.ok($(sel).hasAttribute('inert'), `${sel} is inert`);
  assert.equal($('.toasts').hasAttribute('inert'), false, 'the toast region stays live');
  assert.equal($('script').hasAttribute('inert'), false);
  const seen = [];
  for (let i = 0; i < 5; i++) { press('Tab'); assert.ok(inside()); seen.push(doc.activeElement.textContent); }
  assert.deepEqual(seen, ['Reset everything', 'Keep my progress', 'Reset everything', 'Keep my progress', 'Reset everything']);
  press('Tab', { shiftKey: true });
  assert.equal(doc.activeElement.textContent, 'Keep my progress');
  press('Tab', { shiftKey: true });
  assert.equal(doc.activeElement.textContent, 'Reset everything', 'Shift+Tab wraps to the last action');
  doc.focused = null;                           // focus lost to the page (a click on the backdrop text)
  press('Tab');
  assert.equal(doc.activeElement.textContent, 'Keep my progress');
  $('#nav-learn').focus();
  assert.ok(inside(), 'controls behind the dialog cannot take focus');
  press('Escape');
  assert.equal(await answer(p), null);
  for (const sel of ['header', 'main', 'footer']) assert.equal($(sel).hasAttribute('inert'), false, `${sel} is live again`);
  assert.ok($('#already-inert').hasAttribute('inert'), 'what was inert before stays inert');
}));

test('dialog: keys never reach the view behind it', () => withClock(async ({ doc, ui, $, press, clock }) => {
  const seen = [];
  const spy = e => seen.push(e.key);
  doc.addEventListener('keydown', spy);           // how views bind their shortcuts (onKeys)
  try {
    $('#opener').focus();
    const p = ui.modal(RESET);
    clock.advance(1000);
    press('l');
    press('ArrowLeft');
    doc.focused = null;
    press('n');                                   // even with focus outside the dialog
    press('Escape');
    assert.equal(await answer(p), null);
    assert.deepEqual(seen, []);
    press('l');
    assert.deepEqual(seen, ['l'], 'shortcuts work again once it is closed');
  } finally { doc.removeEventListener('keydown', spy); }
}));

test('dialog: buttons, the backdrop and a change of view resolve it', () => withClock(async ({ doc, ui, $, dispatch, FakeEvent }) => {
  const keys = () => doc.listeners.filter(l => /^key/.test(l.type)).length, before = keys();
  let p = ui.modal(RESET);
  $('.modal-actions button[data-i="1"]').click();
  assert.equal(await answer(p), true);
  p = ui.modal({ title: 'Promote the pawn', html: '<p>Choose the new piece.</p>', actions: [{ label: 'Queen', primary: true }, { label: 'Knight' }] });
  $('.modal-actions button[data-i="1"]').click();
  assert.equal(await answer(p), 'Knight', 'an action without a value resolves with its label');
  p = ui.modal(RESET);
  $('.modal-back').click();
  assert.equal(await answer(p), null, 'a click on the backdrop closes it');
  p = ui.modal(RESET);
  $('.modal-body p').click();
  assert.ok($('.modal'), 'a click inside does not');
  dispatch(fakeWindow, new FakeEvent('hashchange', { bubbles: false }));
  assert.equal(await answer(p), null, 'a change of view closes it');
  assert.equal(doc.querySelectorAll('.modal-back').length, 0);
  assert.equal(fakeWindow.listeners.filter(l => l.type === 'hashchange').length, 0, 'no listeners left behind');
  assert.equal(keys(), before);
}));

test('dialog: a dialog opened from another one closes on its own, and the first one works again', () => withClock(async ({ doc, ui, $, press, clock }) => {
  $('#opener').focus();
  const outer = ui.modal(RESET);
  const outerBack = $('.modal-back');
  const inner = ui.modal({ title: 'Copy the moves', html: '<p>Select the text and copy it.</p>' });
  const [, innerBack] = doc.querySelectorAll('.modal-back');
  assert.ok(outerBack.hasAttribute('inert'), 'the first dialog waits behind the second');
  clock.advance(1000);
  press('Escape');
  assert.equal(await answer(inner), null);
  assert.equal(innerBack.isConnected, false);
  assert.equal(outerBack.isConnected, true);
  assert.equal(outerBack.hasAttribute('inert'), false);
  assert.ok($('main').hasAttribute('inert'), 'the page stays inert under the first dialog');
  assert.equal(doc.activeElement.textContent, 'Keep my progress', 'focus returns into the first dialog');
  press('Tab');
  press('Enter');
  assert.equal(await answer(outer), true);
  assert.equal($('main').hasAttribute('inert'), false);
}));

// ------------------------------------------------------------------------------ toasts

// setTimeout under the test's control (toasts read the global at call time).
function fakeTimers() {
  const real = globalThis.setTimeout;
  let now = 0;
  const queue = [];
  globalThis.setTimeout = (fn, ms = 0) => { queue.push({ at: now + ms, fn }); return queue.length; };
  return {
    tick(ms) {
      const end = now + ms;
      for (;;) {
        queue.sort((a, b) => a.at - b.at);
        if (!queue.length || queue[0].at > end) break;
        const t = queue.shift();
        now = t.at;
        t.fn();
      }
      now = end;
    },
    restore() { globalThis.setTimeout = real; },
  };
}

test('toasts: the live region exists before the first message; errors stay 8 s, others 2.6 s', async () => {
  const { doc, ui, $ } = await page();
  const region = $('.toasts');
  assert.ok(region, 'made when ui.js starts');
  assert.equal(region.getAttribute('role'), 'status');
  assert.equal(region.getAttribute('aria-live'), 'polite');
  assert.equal(region.children.length, 0);
  const clock = fakeTimers();
  try {
    ui.toast('That is not a progress backup.', { kind: 'bad' });
    const bad = region.querySelector('.toast.bad');
    assert.equal(bad?.textContent, 'That is not a progress backup.', 'shown at once in the existing region');
    clock.tick(7999);
    assert.equal(bad.classList.contains('out'), false);
    clock.tick(1);
    assert.equal(bad.classList.contains('out'), true, 'an error fades after 8 s');
    clock.tick(300);
    assert.equal(bad.isConnected, false);

    ui.toast('Progress copied.', { kind: 'good' });
    ui.toast('<b>not markup</b>');
    const [good, info] = region.children;
    assert.equal(info.textContent, '<b>not markup</b>');
    clock.tick(2599);
    assert.equal(good.classList.contains('out'), false);
    clock.tick(1);
    assert.ok(good.classList.contains('out') && info.classList.contains('out'), 'other messages fade after 2.6 s');
    clock.tick(300);
    ui.toast('Saved.', { kind: 'bad', ms: 500 });
    clock.tick(500);
    assert.ok(region.querySelector('.toast').classList.contains('out'), 'ms still sets the time');
    clock.tick(300);

    // A region that was removed is made again, and the message waits a moment for it.
    region.remove();
    ui.toast('Backup merged into your progress.');
    const again = $('.toasts');
    assert.ok(again && again !== region && again.getAttribute('role') === 'status');
    assert.equal(again.children.length, 0);
    clock.tick(100);
    assert.equal(again.textContent, 'Backup merged into your progress.');
    clock.tick(3000);
  } finally { clock.restore(); }
  assert.equal(doc.querySelectorAll('.toasts').length, 1);
});

test('toasts: a page whose body is not there yet gets its region when the document is ready', async () => {
  const { doc } = await page();
  const body = doc.body;
  for (const r of doc.querySelectorAll('.toasts')) r.remove();
  doc.body = null;
  try {
    await import('../src/lib/ui.js?late-body');
  } finally { doc.body = body; }
  assert.equal(doc.querySelectorAll('.toasts').length, 0);
  dispatch(doc, new FakeEvent('DOMContentLoaded'));
  assert.equal(doc.querySelectorAll('.toasts[role=status]').length, 1);
});

test('live regions: words written a second time are changed, so that the browser reports them again', async () => {
  const { anew } = (await page()).ui, el = { textContent: '' };
  const write = text => (el.textContent = anew(el, text));
  assert.deepEqual(['Not legal.', 'Not legal.', 'Not legal.', 'Wait.', '', ''].map(write), ['Not legal.', 'Not legal.\u00a0', 'Not legal.', 'Wait.', '', '']);
});

test('the learner’s first key, touch or press is noticed once, before any other handler; a click by the page itself is not', () => withClock(async ({ ui, $, dispatch, FakeEvent }) => {
  const own = fakeWindow.listeners.length, opener = $('#opener');
  for (const type of ['pointerdown', 'keydown', 'click']) {   // a screen reader's press is a click alone in some browsers
    const order = [], after = () => order.push('button');
    ui.atFirstTouch(() => order.push('first'));
    opener.addEventListener(type, after);
    dispatch(opener, new FakeEvent('click', { isTrusted: false }));
    dispatch(opener, new FakeEvent(type, { isTrusted: true }));
    dispatch(opener, new FakeEvent(type, { isTrusted: true }));
    opener.removeEventListener(type, after);
    assert.deepEqual(order, [...(type === 'click' ? ['button'] : []), 'first', 'button', 'button'], type);
    assert.equal(fakeWindow.listeners.length, own, 'no listeners left behind');
  }
}));

test('buttons: one that is off keeps the focus, and a held Enter presses only one', () => withClock(async ({ doc, ui, $, press }) => {
  $('#host').innerHTML = '<button id="stop">Stop</button><button id="start">Start</button><div data-held><button id="next">Next</button></div>';
  const pressed = [];
  for (const b of $('#host').querySelectorAll('button')) b.addEventListener('click', () => { if (!ui.isOff(b)) pressed.push(b.id); });
  $('#stop').addEventListener('click', () => $('#start').focus());
  const hold = id => { $(id).focus(); press('Enter'); for (let i = 0; i < 3; i++) press('Enter', { repeat: true }); return pressed.splice(0); };
  assert.deepEqual(hold('#stop'), ['stop'], 'not Start as well, which has the focus now');
  assert.deepEqual(hold('#start'), ['start']);
  assert.deepEqual(hold('#next'), ['next', 'next', 'next', 'next'], 'a button that is meant to be held');
  ui.setOff($('#next'), 1);
  assert.deepEqual([hold('#next'), doc.activeElement.id, $('#next').hasAttribute('disabled')], [[], 'next', false]);
  ui.setOff($('#next'), undefined);
  assert.equal(hold('#next').length, 4);
  $('#host').replaceChildren();
}));

// ------------------------------------------------------------------------------ board accessibility

const START_E4 = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';
const START_E4_WORDS = 'White: king e1, queen d1, rooks a1 and h1, bishops c1 and f1, knights b1 and g1, pawns a2, b2, c2, d2, e4, f2, g2 and h2. '
  + 'Black: king e8, queen d8, rooks a8 and h8, bishops c8 and f8, knights b8 and g8, pawns a7, b7, c7, d7, e7, f7, g7 and h7.';

test('board: describePosition() uses the words of positionToText(), leaves out empty sides and never throws', async () => {
  const { describePosition, fenToMap } = await import('../src/lib/board.js');
  const { positionToText } = await import('../src/lib/movetext.js');
  assert.equal(describePosition(fenToMap(START_E4)), START_E4_WORDS);
  for (const fen of [START_E4, '3rkb1r/p2nqppp/5n2/1B2p1B1/4P3/1Q6/PPP2PPP/2KR3R w k - 3 13', '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1']) {
    assert.equal(`${describePosition(fenToMap(fen))} ${positionToText(fen).toMove} to move.`, positionToText(fen).words, fen);
  }
  assert.equal(describePosition({ c1: 'wB' }), 'White: bishop c1.');
  assert.equal(describePosition({ e4: 'wP', e2: 'wP', h8: 'bK' }), 'White: pawns e2 and e4. Black: king h8.');
  assert.equal(describePosition({}), '');
  assert.equal(describePosition(null), '');
});

test('board: one image named by its label and described by the pieces it shows; blind modes reveal nothing', async () => {
  const { doc, board: { Board, PIECE_NAMES }, $ } = await page();
  assert.equal(PIECE_NAMES.n, 'knight', 'still exported');
  // The browser tells a board when a view edits its squares (MutationObserver); here the test does.
  const watchers = new Set();
  globalThis.MutationObserver = class {
    constructor(cb) { this.cb = cb; }
    observe(target, opts) { this.target = target; this.opts = opts; watchers.add(this); }
    disconnect() { watchers.delete(this); }
  };
  try {
    const host = $('#host');
    const label = 'Diagram: the starting position';
    const b = new Board(host, { label });
    const description = () => (b.el.getAttribute('aria-describedby') || '').split(' ').filter(Boolean)
      .map(id => doc.querySelector('#' + id)?.textContent ?? `(missing #${id})`).join(' ');
    // Everything assistive technology could read: the board's name and description, plus any element
    // that is not hidden or inside an aria-hidden subtree.
    const exposed = () => {
      const out = [['role', b.el.getAttribute('role')], ['aria-label', b.el.getAttribute('aria-label')], ['description', description()]];
      const visit = n => {
        for (const c of n.children) {
          if (c.getAttribute('aria-hidden') === 'true' || c.hasAttribute('hidden')) continue;
          out.push(['element', c.localName + '.' + c.className], ...[...c.attrs].filter(([k]) => /^(aria-|role$|title$|alt$)/.test(k)));
          visit(c);
        }
      };
      visit(b.el);
      return out;
    };
    const shows = text => [['role', 'img'], ['aria-label', label], ['description', text]];
    assert.deepEqual(exposed(), shows(''), 'an empty board has no description');
    assert.equal(b.el.hasAttribute('aria-describedby'), false);
    assert.equal(b.el.querySelectorAll('.sq').length, 64);
    for (const sq of b.el.querySelectorAll('.sq')) {
      assert.ok(/^[a-h][1-8]$/.test(sq.dataset.sq), 'data-sq stays on every square');
      assert.equal(sq.getAttribute('aria-label'), null);
    }
    assert.equal(doc.querySelectorAll('[role=grid],[role=row],[role=gridcell]').length, 0);

    b.setPosition(START_E4);
    assert.deepEqual(exposed(), shows(START_E4_WORDS), 'shown pieces are described, in words');
    b.mark(['e2', 'e4'], 'last');
    b.setArrows([['g8', 'f6']]);
    b.setLabels({ d5: '1' });
    assert.deepEqual(exposed(), shows(START_E4_WORDS), 'marks, arrows and labels change nothing');
    assert.ok(b.el.classList.contains('arrowed'), 'a board with arrows says so (labels get a badge)');
    // an arrow starts at the edge of what stands on its first square, or in the middle of an empty one
    const fromCentre = () => { const [x, y] = b._center('g8'), l = b.el.querySelector('line.arrow'); return Math.hypot(l.getAttribute('x1') - x, l.getAttribute('y1') - y); };
    assert.ok(fromCentre() > 0.3, 'the arrow does not cover the knight');
    for (const mode of ['dots', 'ghost', 'blank']) {
      b.setMode(mode);
      assert.deepEqual(exposed(), shows(''), `${mode}: nothing about the pieces`);
      assert.ok(mode === 'blank' ? fromCentre() < 0.01 : fromCentre() > 0.2, `${mode}: the arrow begins ${fromCentre()} from the middle`);
    }
    b.setMode('pieces');
    b.setVeil('Answer first');
    assert.deepEqual(exposed(), shows('Answer first'), 'veiled: only the text on the veil');
    const peek = b.peek(5);
    assert.deepEqual(exposed(), shows(START_E4_WORDS), 'a peek shows the pieces, so it describes them');
    await peek;
    assert.ok(b.veiled);
    assert.deepEqual(exposed(), shows('Answer first'), 'and the veil is back');
    b.flip();
    b.put('e4', null);
    assert.deepEqual(exposed(), shows('Answer first'));
    b.setVeil(false);
    assert.match(description(), /pawns a2, b2, c2, d2, f2, g2 and h2\./, 'put() is described');
    b.setMode('blank');
    b.setVeil(true);
    assert.deepEqual(exposed(), shows('Board hidden'));
    b.setArrows([]);
    assert.equal(b.el.classList.contains('arrowed'), false);
    assert.match(b.sqEls.e4.parentElement.getAttribute('aria-hidden') ?? '', /true/);

    // A view may name the board itself; the board never rewrites that name.
    b.setVeil(false);
    b.setMode('pieces');
    b.el.setAttribute('aria-label', 'The position to study');
    b.setPosition({ g1: 'wK', g8: 'bK' });
    assert.equal(b.el.getAttribute('aria-label'), 'The position to study');
    assert.equal(description(), 'White: king g1. Black: king g8.');

    // A view that changes what a square shows (home's hero board turns pieces into dots): the
    // description follows what is drawn, never the position behind it.
    b.setPosition('3rkb1r/p2nqppp/5n2/1B2p1B1/4P3/1Q6/PPP2PPP/2KR3R w k - 3 13');
    for (const [sq, el] of Object.entries(b.sqEls)) {
      if (!b.map[sq] || 'abc'.includes(sq[0])) continue;
      el.querySelector('.pc')?.remove();
      if ('de'.includes(sq[0])) el.append(Object.assign(doc.createElement('span'), { className: `dot ${b.map[sq][0]}` }));
    }
    const watcher = [...watchers].find(w => w.target === b.grid);
    assert.ok(watcher?.opts.subtree && watcher.opts.childList, 'the board watches its squares');
    watcher.cb([]);
    assert.equal(description(), 'White: king c1, queen b3, bishop b5, pawns a2, b2 and c2. Black: pawn a7.');
    b.destroy();
    assert.equal(watchers.has(watcher), false, 'destroy() stops watching');

    const quiet = new Board(host, { label: 'Puzzle board', describe: false });
    quiet.setPosition(START_E4);
    quiet.setVeil('Board hidden');
    quiet.setVeil(false);
    assert.equal(quiet.el.hasAttribute('aria-describedby'), false, 'describe: false leaves the description out');
    quiet.destroy();
    const plain = new Board(null);
    assert.equal(plain.el.getAttribute('aria-label'), 'Chessboard', 'a default name');
    assert.equal(plain.el.getAttribute('role'), 'img');
    const other = new Board(null);
    assert.notEqual(plain.desc.id, other.desc.id, 'each board has its own description id');
  } finally { delete globalThis.MutationObserver; }
});

// ------------------------------------------------------------------------------ base.css

const CSS = readFileSync(new URL('../src/css/base.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const reEsc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function rule(sel, css = CSS) {
  const m = new RegExp(`(?:^|[}\\n])\\s*${reEsc(sel)}\\{([^}]*)\\}`).exec(css);
  assert.ok(m, `base.css has a rule for ${sel}`);
  return m[1];
}
function block(at) {
  const i = CSS.indexOf(at + '{');
  assert.ok(i >= 0, `base.css has ${at}`);
  for (let j = i + at.length, depth = 0; j < CSS.length; j++) {
    if (CSS[j] === '{') depth++;
    else if (CSS[j] === '}' && --depth === 0) return CSS.slice(i + at.length + 1, j);
  }
  throw new Error(`${at} is not closed`);
}
const TOKENS = {};
for (const m of CSS.matchAll(/--([\w-]+):light-dark\((#[0-9a-f]{6}),(#[0-9a-f]{6})\)/gi)) TOKENS[m[1]] = { light: m[2], dark: m[3] };
const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
const lum = c => { const l = v => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * l(c[0]) + 0.7152 * l(c[1]) + 0.0722 * l(c[2]); };
const contrast = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };

test('base.css: text and control colours meet contrast in both themes', () => {
  const TEXT = [   // 4.5:1
    ['ink', 'bg'], ['ink', 'panel'], ['ink', 'panel-2'], ['bg', 'ink'],
    ['ink-2', 'bg'], ['ink-2', 'panel'], ['ink-2', 'panel-2'],
    ['accent-text', 'bg'], ['accent-text', 'panel'], ['accent-text', 'panel-2'], ['accent-text', 'accent-soft'],
    ['accent-ink', 'accent'], ['good-ink', 'good'],
    ['good', 'bg'], ['good', 'panel'], ['good', 'good-soft'],
    ['co-l', 'sq-l'], ['co-d', 'sq-d'],
  ];
  const PARTS = [  // 3:1: input borders, the focus ring, the ring of a selected segment
    ['line-2', 'bg'], ['line-2', 'panel'], ['line-2', 'panel-2'],
    ['accent', 'bg'], ['accent', 'panel'], ['accent', 'panel-2'],
    ['ink', 'panel-2'], ['ink', 'bg'],
  ];
  const low = [];
  for (const theme of ['light', 'dark']) {
    for (const [list, min] of [[TEXT, 4.5], [PARTS, 3]]) {
      for (const [fg, bg] of list) {
        assert.ok(TOKENS[fg] && TOKENS[bg], `tokens --${fg} and --${bg}`);
        const r = contrast(rgb(TOKENS[fg][theme]), rgb(TOKENS[bg][theme]));
        if (r < min) low.push(`${theme}: --${fg} on --${bg} ${r.toFixed(2)}`);
      }
    }
    // Hovering a primary button dims it; its text must stay readable.
    const k = +(/brightness\(([\d.]+)\)/.exec(rule('.btn.primary:hover'))?.[1] ?? 1);
    assert.ok(k <= 1, 'hover darkens');
    const dim = h => rgb(h).map(v => Math.round(v * k));
    const r = contrast(dim(TOKENS['accent-ink'][theme]), dim(TOKENS.accent[theme]));
    if (r < 4.5) low.push(`${theme}: hovered primary button ${r.toFixed(2)}`);
  }
  assert.deepEqual(low, []);
});

test('base.css: each surface uses the ink made for it', () => {
  const uses = (sel, token) => assert.match(rule(sel), new RegExp(`(^|;)color:var\\(--${token}\\)`), `${sel} uses --${token}`);
  for (const sel of ['.btn.primary', '.btn.primary:hover', '.chip.on', '.board-veil .band span', '.btn.bad', '.toast.bad']) uses(sel, 'accent-ink');
  for (const sel of ['.btn.good', '.toast.good']) uses(sel, 'good-ink');
  for (const sel of ['.feedback.bad', '.accent', 'a:hover']) uses(sel, 'accent-text');
  uses('.sq.l .co', 'co-l');
  uses('.sq.d .co', 'co-d');
  uses('.sq.l .lbl', 'co-l');
  uses('.sq.d .lbl', 'co-d');
  assert.match(rule('.seg button[aria-pressed=true]'), /box-shadow:inset 0 0 0 2px var\(--ink\)/, 'the selected segment has a ring');
  assert.match(rule('.input,select.input,textarea.input'), /border:[\d.]+px solid var\(--line-2\)/);
  assert.doesNotMatch(CSS, /(^|[{;\s])color:\s*var\(--accent\)\s*[;}]/m, 'red text uses --accent-text (--accent is for fills and rings)');
});

test('base.css: board coordinates scale with the board and are never faded', () => {
  const co = rule('.co');
  assert.doesNotMatch(co, /opacity/);
  const m = /clamp\(([\d.]+)PX,([\d.]+)PX \+ ([\d.]+)cqw,([\d.]+)PX\)/.exec(co);   // PX: not turned into rem (textInRem)
  assert.ok(m, `.co sets its size with clamp(min, a + b*cqw, max): ${co}`);
  const [min, a, k, max] = m.slice(1).map(Number);
  // .sq is the size container, so 1cqw is 1% of a square.
  const size = sq => Math.min(max, Math.max(min, a + (k * sq) / 100));
  assert.ok(min >= 10, 'never below 10px');
  assert.ok(size(41) >= 10.5, `a 330px board (41px squares): ${size(41)}px`);
  assert.ok(size(72) >= 13, `a 580px board (72px squares): ${size(72)}px`);
  assert.ok(size(72) > size(41), 'grows with the board');
  assert.match(rule('.sq'), /container-type:size/);
});

test('base.css: text on the board keeps its contrast on every mark (coordinates on their square colour, labels on a badge)', () => {
  // Marks tint the square through .sq.m-x::after; a fill (a background) changes what is behind the text.
  const marks = [...CSS.matchAll(/\.sq\.m-([\w-]+)::after\{([^}]*)\}/g)].map(m => ({ name: m[1], fills: /background:/.test(m[2]), body: m[2] }));
  const fills = marks.filter(m => m.fills).map(m => m.name);
  assert.deepEqual(marks.map(m => m.name).sort(), ['bad', 'check', 'focus', 'good', 'hint', 'last', 'path', 'sel', 'target'], 'the marks of board.js');
  assert.deepEqual(marks.filter(m => !m.fills).map(m => m.name), ['hint'], 'only the hint ring leaves the middle of the square alone');
  // how far the rings reach into a square: an inset shadow by its spread, an inward outline by its offset
  const reach = b => Math.max(0, ...[...b.matchAll(/inset 0 0 0 ([\d.]+)px/g)].map(m => +m[1]), ...[...b.matchAll(/outline-offset:-([\d.]+)px/g)].map(m => +m[1]));
  const ring = Math.max(...marks.map(m => reach(m.body)));
  assert.ok(ring > 0, 'some marks have rings');

  // Coordinates: a patch of their own square's colour (the same as the square when nothing is marked),
  // placed inside the ring of a hint mark.
  assert.match(rule('.sq.l .co'), /color:var\(--co-l\);background:var\(--sq-l\)/);
  assert.match(rule('.sq.d .co'), /color:var\(--co-d\);background:var\(--sq-d\)/);
  for (const [sel, sides] of [['.co.rk', ['top', 'left']], ['.co.fl', ['bottom', 'right']]]) {
    for (const side of sides) {
      const m = new RegExp(`(?:^|;)${side}:max\\([\\d.]+%,(\\d+)px\\)`).exec(rule(sel));
      assert.ok(m && +m[1] >= ring, `${sel} ${side} keeps the patch inside the ${ring}px rings of the marks: ${rule(sel)}`);
    }
  }
  // Labels: text in the square's coordinate colour, with a badge in the page colour on every filled mark
  // and on a board with arrows.
  const badge = /(?<=^|\})([^{}]*\.lbl[^{}]*)\{([^}]*)\}/g;
  const withBadge = [...CSS.matchAll(badge)].find(m => /background:var\(--bg\)/.test(m[2]));
  assert.ok(withBadge, 'a rule gives labels a badge');
  assert.match(withBadge[2], /color:var\(--ink\)/);
  const sel = withBadge[1].trim();
  for (const f of fills) assert.match(sel, new RegExp(`\\.m-${f}\\b`), `a label on .m-${f} gets the badge`);
  assert.doesNotMatch(sel, /\.m-hint\b/, 'not on a ring (the middle of the square stays as it is)');
  assert.match(sel, /\.board\.arrowed \.lbl/, 'nor under arrows');
  // Labels are drawn above the arrows (so an arrow never crosses their text) and below the veil.
  const z = s => +/z-index:(\d+)/.exec(rule(s))[1];
  assert.ok(z('.lbl') > z('.board-arrows') && z('.lbl') < z('.board-veil'), `z-index: arrows ${z('.board-arrows')}, labels ${z('.lbl')}, veil ${z('.board-veil')}`);
  for (const s of ['.co', '.lbl', '.sq.l .lbl', '.sq.d .lbl']) assert.doesNotMatch(rule(s), /opacity|text-shadow/, `${s} is not faded or haloed`);
  // What the text sits on in each case, in both themes.
  for (const theme of ['light', 'dark']) {
    const c = (fg, bg) => contrast(rgb(TOKENS[fg][theme]), rgb(TOKENS[bg][theme]));
    for (const [fg, bg] of [['co-l', 'sq-l'], ['co-d', 'sq-d'], ['ink', 'bg']]) assert.ok(c(fg, bg) >= 4.5, `${theme}: --${fg} on --${bg} ${c(fg, bg).toFixed(2)}`);
  }
});

// A mark that alone shows a square (the square to name, the selected piece, the cursor, the right
// answer) is told apart from both square colours by an --ink ring, not by hue; a wrong answer's ring
// is dashed, so right and wrong differ without colour too.
test('base.css: marks that show a square have an --ink ring that stands out from both square colours', () => {
  const body = name => new RegExp(`\\.sq\\.m-${name}::after\\{([^}]*)\\}`).exec(CSS)?.[1] ?? '';
  for (const name of ['focus', 'sel', 'hint', 'good']) {
    assert.match(body(name), /box-shadow:inset 0 0 0 ([\d.]+px|clamp\([^()]+\)) var\(--ink\)/, `.m-${name} has an --ink ring`);
  }
  // the hint's ring is two-tone: --ink at the edge (listed first, so drawn on top), then the accent
  assert.match(body('hint'), /box-shadow:inset 0 0 0 (\d+)px var\(--ink\),inset 0 0 0 (\d+)px var\(--accent\)/);
  const [, inkW, accW] = /inset 0 0 0 (\d+)px var\(--ink\),inset 0 0 0 (\d+)px var\(--accent\)/.exec(body('hint')).map(Number);
  assert.ok(accW > inkW, 'the accent shows inside the ink');
  assert.match(body('bad'), /outline:clamp\([^()]+\) dashed var\(--ink\);outline-offset:clamp\(-[^()]+\)/, '.m-bad has a dashed --ink ring');
  assert.doesNotMatch(body('good'), /dashed/, 'the right answer has a solid ring');
  for (const name of ['focus', 'sel', 'hint', 'good', 'bad']) {
    assert.doesNotMatch(body(name), /(^|;)opacity:/, `.m-${name} is not faded (its ring would fade with it)`);
  }
  for (const theme of ['light', 'dark']) {
    for (const sq of ['sq-l', 'sq-d']) {
      const r = contrast(rgb(TOKENS.ink[theme]), rgb(TOKENS[sq][theme]));
      assert.ok(r >= 3, `${theme}: --ink on --${sq} ${r.toFixed(2)}`);
    }
  }
});

// Disabled, or aria-disabled where a button keeps the focus: a quiet look, never opacity, which
// would fade the focus ring to about 2:1.
test('base.css: an unavailable button looks unavailable without being faded', () => {
  assert.doesNotMatch(CSS, /\.btn[^{}]*(\[disabled\]|aria-disabled)[^{}]*\{[^}]*opacity/, 'no opacity on an unavailable .btn');
  const sel = '.btn:is([disabled],[aria-disabled=true]):not([aria-pressed=true])';
  const look = rule(sel);
  assert.match(look, /(^|;)color:var\(--ink-2\)/);
  assert.match(look, /border-color:var\(--line\)/);
  assert.match(look, /background:transparent/, 'no hover background');
  assert.match(look, /filter:none/, 'no hover dimming');
  assert.match(rule('.btn:is(.primary,.dark,.good,.bad):is([disabled],[aria-disabled=true]):not([aria-pressed=true])'), /background:var\(--panel-2\);border-color:var\(--panel-2\)/);
  assert.match(rule('.btn:is([disabled],[aria-disabled=true])'), /cursor:not-allowed/);
  // after every .btn rule that sets a background, so a hovered unavailable button stays as it is
  const at = CSS.indexOf(sel + '{');
  for (const m of CSS.matchAll(/(?:^|[}\n])\s*(\.btn[^{,]*:hover)\{/g)) assert.ok(m.index < at, `${m[1]} comes before the unavailable look`);
  const fc = block('@media (forced-colors:active)');
  const gray = rule(sel, fc);
  assert.match(gray, /(^|;)color:GrayText/);
  assert.match(gray, /border-color:GrayText/);
});

// The header is sticky from 760px, and there it keeps to one row, so its height is known.
test('base.css: the sticky header keeps to one row, and scrolling leaves room for it', () => {
  const wide = block('@media(min-width:760px)');
  assert.match(rule('.top', wide), /position:sticky;top:0/);
  assert.match(rule('.top-in', wide), /flex-wrap:nowrap/);
  const h = +/--head-h:(\d+)px/.exec(rule(':root', wide))[1];
  const pad = +/padding:(\d+)px /.exec(rule('.top-in'))[1];
  const border = +/border-bottom:(\d+)px/.exec(rule('.top'))[1];
  for (const s of ['.brand', '.nav a']) assert.match(rule(s), /min-height:44px/, `${s}: a 44px row`);
  assert.equal(h, 2 * pad + 44 + border, '--head-h is the one-row header: padding, the 44px row, the border');
  assert.match(rule('html', wide), /scroll-padding-top:calc\(var\(--head-h\) \+ \d+px\)/);
  const col = /@media\(min-width:(\d+)px\)\{\.board-col\{([^}]*)\}\}/.exec(CSS);
  assert.ok(col && +col[1] >= 760, 'the board column is sticky only where the header is');
  assert.match(col[2], /position:sticky;top:calc\(var\(--head-h\) \+ \d+px\)/);
  // the links take a row of their own only where the header scrolls away
  const own = /@media\(max-width:(\d+)px\)\{\.top-in\{padding-block:4px\}\.nav\{order:3;flex-basis:100%/.exec(CSS);
  assert.ok(own && +own[1] < 760, 'the links wrap to a row of their own only below 760px');
  // where the links need its room, the brand shows only its mark (the link keeps its name in index.html)
  assert.match(block('@media(min-width:760px) and (max-width:1023px)'), /\.brand span\{display:none\}/);
  assert.match(readFileSync(new URL('../src/index.html', import.meta.url), 'utf8'), /<a class="brand"[^>]*aria-label="[^"]+"/);
});

test('base.css: on a low screen the header scrolls away, and large text finds room', () => {
  const low = block('@media(min-width:760px) and (max-height:479px)');
  assert.match(rule('.top', low), /position:static/);
  assert.match(rule(':root', low), /--head-h:0px/);
  assert.ok(CSS.indexOf('@media(min-width:760px) and (max-height:479px)') > CSS.indexOf('@media(min-width:760px){'), 'after the rule it changes');
  // the name in the header is one line that cannot shrink: on phones it may wrap
  assert.match(CSS, /@media\(max-width:759px\)\{\.brand\{white-space:normal;/);
  // in em, the size set in the browser: 16 px text on 320 px is as tight as 24 px text on 480 px
  const tight = /@media\(max-width:([\d.]+)em\)\{th,td\{padding-inline:4px\}\}/.exec(CSS), last = /@media\(max-width:([\d.]+)em\)\{th,td\{overflow-wrap:anywhere\}\}/.exec(CSS);
  assert.ok(+tight[1] * 16 > 344 && +tight[1] * 16 < 360, `narrow cells up to ${+tight[1] * 16}px`);
  assert.ok(+last[1] * 16 < 320, 'words break only where the text is larger than usual');
});

test('base.css: focus rings inside scroll boxes are drawn inward, and forced colours keep boards and states', () => {
  assert.match(rule(':focus-visible'), /outline:3px solid var\(--accent\)/);
  assert.match(rule('.scroll :focus-visible'), /outline-offset:-\d+px/);
  const fc = block('@media (forced-colors:active)');
  assert.match(rule('.board', fc), /forced-color-adjust:none/, 'squares, marks, dots and arrows keep their colours');
  const sel = rule('.seg button[aria-pressed=true],.btn[aria-pressed=true],.chip.on,.nav a[aria-current=page]', fc);
  assert.match(sel, /background:Highlight/);
  assert.match(sel, /color:HighlightText/);
  assert.match(rule('.chip', fc), /border:1px solid CanvasText/);
  assert.match(rule('.toast,.modal', fc), /border:2px solid CanvasText/);
  assert.match(rule('.meter>i', fc), /background:CanvasText/);
});

// ------------------------------------------------------------------------------ in a real browser
// Opt-in: needs Playwright's Chromium and a build of the app.
//   node build.mjs --out /tmp/bct-shell && SHELL_BROWSER=/tmp/bct-shell node --test test/shell.test.mjs
const BUILD = process.env.SHELL_BROWSER;

test('in Chromium: dialogs, toasts, boards and their descriptions, board text, forced colours and focus rings', {
  skip: !BUILD && 'set SHELL_BROWSER=<build dir> to run this in Chromium', timeout: 300000,
}, async () => {
  const { createRequire } = await import('node:module');
  const http = await import('node:http');
  const path = await import('node:path');
  const { chromium } = createRequire(import.meta.url)('playwright');
  const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml' };
  const server = http.createServer((req, res) => {
    const p = path.join(BUILD, decodeURIComponent(req.url.split('?')[0]).replace(/\/$/, '/index.html'));
    try { const buf = readFileSync(p); res.writeHead(200, { 'content-type': TYPES[path.extname(p)] || 'application/octet-stream' }); res.end(buf); }
    catch { res.writeHead(404); res.end(); }
  });
  await new Promise(r => server.listen(0, r));
  const base = `http://localhost:${server.address().port}/index.html`;
  const browser = await chromium.launch();
  const fails = [];
  const check = (cond, msg) => { if (!cond) fails.push(msg); };
  const now = Date.now();
  const SEED = { v: 1, drills: { 'find-square': { best: 12, runs: 2, last: [{ s: 10, t: now - 864e5 }, { s: 12, t: now }], at: now } }, puzzles: {}, games: [], days: {} };
  const parse = c => (c.match(/[\d.]+/g) || []).slice(0, 3).map(Number);
  async function open(hash, { width = 1280, height = 900, dark = false, theme = null, forced = false, seed = false } = {}) {
    const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, colorScheme: dark ? 'dark' : 'light', forcedColors: forced ? 'active' : 'none' });
    await ctx.addInitScript(({ seed, theme }) => {
      if (seed) localStorage.setItem('bct.progress.v1', JSON.stringify(seed));
      window.__toasts = [];
      new MutationObserver(ms => {
        for (const m of ms) for (const n of m.addedNodes) if (n.classList?.contains('toast')) window.__toasts.push(n.textContent);
        if (theme && document.documentElement && document.documentElement.dataset.theme !== theme) document.documentElement.dataset.theme = theme;
      }).observe(document, { childList: true, subtree: true });
    }, { seed: seed ? SEED : null, theme });
    const page = await ctx.newPage();
    page.errors = [];
    page.on('pageerror', e => page.errors.push(e.message));
    await page.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());   // offline: no web fonts
    await page.goto(`${base}#${hash}`);
    await page.waitForTimeout(600);
    return page;
  }
  // Each part reports its own failures, and the next part runs anyway.
  const section = async (name, fn) => {
    const pages = [];
    const openPage = async (...a) => { const pg = await open(...a); pg.setDefaultTimeout(5000); pages.push(pg); return pg; };
    try { await fn(openPage); } catch (e) { fails.push(`${name}: ${e.message.split('\n')[0]}`); }
    for (const pg of pages) { check(!pg.errors.length, `${name}: page errors ${pg.errors}`); await pg.context().close().catch(() => {}); }
  };
  try {
    await section('reset dialog', async openPage => {
      const page = await openPage('progress', { seed: true });
      const js = (fn, arg) => page.evaluate(fn, arg);
      const records = () => js(() => { try { return Object.keys(JSON.parse(localStorage.getItem('bct.progress.v1') || '{}')?.drills || {}).length; } catch { return -1; } });
      const state = () => js(() => {
        const box = document.querySelector('.modal'), a = document.activeElement;
        return {
          open: !!box, focus: a?.textContent.trim() || a?.tagName, inside: !!box?.contains(a),
          desc: box ? (box.getAttribute('aria-describedby') || '').split(' ').map(id => document.getElementById(id)?.textContent || '').join(' ') : null,
          inert: ['header.top', 'main', 'footer'].map(s => !!document.querySelector(s)?.hasAttribute('inert')),
        };
      });
      const kept = await records();
      check(kept > 0, `the seeded progress is there (${kept})`);
      check(await js(() => { const r = document.querySelector('.toasts'); return !!r && r.getAttribute('role') === 'status' && r.getAttribute('aria-live') === 'polite' && !r.children.length; }),
        'the toast region exists before the first message');

      await page.focus('#pg-reset');
      await page.keyboard.down('Enter');                  // opens the dialog (and the key is held)
      let s = await state();
      check(s.open && s.focus === 'Keep my progress', `the dialog opens on "Keep my progress" (${JSON.stringify(s)})`);
      check(/clears every drill score/.test(s.desc || ''), `the warning is the description (${s.desc})`);
      check(s.inert.every(Boolean), `header, main and footer are inert (${s.inert})`);
      await page.keyboard.press('Tab');                   // to "Reset everything" while Enter is still held
      for (let i = 0; i < 4; i++) { await page.keyboard.down('Enter'); await page.waitForTimeout(35); }   // auto-repeat
      await page.keyboard.up('Enter');
      s = await state();
      check(s.open && s.focus === 'Reset everything' && await records() === kept, `a held Enter chooses nothing (${JSON.stringify(s)})`);
      if (!s.open) await page.keyboard.press('Enter');    // (a broken build closed it: open it again)
      const ring = [];
      for (let i = 0; i < 4; i++) { await page.keyboard.press('Tab'); s = await state(); ring.push(s.inside ? s.focus : `outside: ${s.focus}`); }
      await page.keyboard.press('Shift+Tab'); s = await state(); ring.push(s.inside ? s.focus : `outside: ${s.focus}`);
      check(ring.join() === 'Keep my progress,Reset everything,Keep my progress,Reset everything,Keep my progress', `Tab stays inside (${ring})`);
      await page.keyboard.press('Escape');
      s = await state();
      check(!s.open && s.focus === 'Reset all progress' && s.inert.every(i => !i), `Escape closes it and returns focus (${JSON.stringify(s)})`);

      const before = await records();
      await page.focus('#pg-reset');
      await page.keyboard.press('Enter');                 // open again, then a quick second Enter on the danger button
      await page.keyboard.press('Shift+Tab');
      await page.keyboard.press('Enter');
      s = await state();
      check(s.open && await records() === before && !(await js(() => window.__toasts)).includes('Progress reset.'),
        `a second Enter right after opening chooses nothing (${JSON.stringify(s)})`);
      if (s.open) {
        await page.waitForTimeout(350);
        await page.keyboard.press('Enter');               // a deliberate press does reset (so the checks above can see one)
        await page.waitForTimeout(300);
        check((await js(() => window.__toasts)).includes('Progress reset.') && await records() === 0, 'a deliberate choice resets');
      }
    });

    await section('error toast', async openPage => {
      const page = await openPage('progress');
      if (!(await page.evaluate(() => !!document.getElementById('pg-import-open')))) return;
      await page.click('#pg-import-open');
      await page.fill('#pg-import-text', 'x');
      await page.click('#pg-import-go');
      await page.waitForTimeout(6000);
      check(await page.evaluate(() => !!document.querySelector('.toast.bad')), 'an error is still shown after 6 s');
      await page.waitForTimeout(3000);
      check(await page.evaluate(() => !document.querySelector('.toast.bad')), 'and gone after 9 s');
    });

    // Boards and coordinates in both themes, also when the host sets the theme.
    const COMBOS = [
      { width: 1280, height: 900 }, { width: 390, height: 844, dark: true },
      { width: 390, height: 844, theme: 'dark' }, { width: 1280, height: 900, dark: true, theme: 'light' },
    ];
    for (const combo of COMBOS) {
      const tag = `${combo.width} ${combo.theme ? 'host ' + combo.theme : combo.dark ? 'dark' : 'light'}`;
      for (const view of ['home', 'learn', 'play']) {
        await section(`${tag} #${view}`, async openPage => {
          const page = await openPage(view, combo);
          const boards = await page.evaluate(() => [...document.querySelectorAll(`#v-${location.hash.slice(1)} .board`)].map(b => ({
            role: b.getAttribute('role'), label: b.getAttribute('aria-label') || '',
            hidden: b.querySelector('.board-grid')?.getAttribute('aria-hidden'),
            named: b.querySelectorAll('.sq[aria-label],.sq[role]').length,
          })));
          check(boards.length > 0, `${tag} #${view}: has boards`);
          for (const b of boards) check(b.role === 'img' && b.label && b.hidden === 'true' && !b.named, `${tag} #${view}: board ARIA ${JSON.stringify(b)}`);
          check(await page.evaluate(() => !document.querySelector('[role=grid]')), `${tag} #${view}: no grid role`);
          const describedAs = sel => page.evaluate(sel => {
            const b = document.querySelector(sel);
            return b && (b.getAttribute('aria-describedby') || '').split(' ').filter(Boolean).map(id => document.getElementById(id)?.textContent ?? `(missing #${id})`).join(' ');
          }, sel);
          if (view === 'home') {
            // The hero keeps pieces on files a-c only (dots on d-e, empty f-h): it describes just those.
            const d = await describedAs('#v-home .board');
            check(/^White: king c1, queen b3, bishop b5, pawns a2, b2 and c2\. Black: pawn a7\.$/.test(d), `${tag}: the hero board describes only the pieces it draws (${d})`);
          }
          if (view === 'play') {
            // The preview at every blind level: pieces in words only when they are shown. (On a first visit Kings and pawns is chosen.)
            await page.click('#play-setups [data-setup="full"]');
            const seen = [];
            for (const lvl of [1, 2, 3, 4, 0]) {
              await page.click(`#play-blinds [data-blind="${lvl}"]`);
              seen[lvl] = await describedAs('#play-preview .board');
            }
            check(/^White: king e1, queen d1, rooks a1 and h1, .*pawns a2, b2, c2, d2, e2, f2, g2 and h2\. Black: king e8, .*pawns a7, b7, c7, d7, e7, f7, g7 and h7\.$/.test(seen[0]),
              `${tag}: the full board describes its pieces (${seen[0]})`);
            check(seen[1] === '' && seen[2] === '', `${tag}: dots and the empty board say nothing about the pieces (${JSON.stringify(seen.slice(1, 3))})`);
            check(seen[3] === 'Board hidden' && seen[4] === 'Fully blind', `${tag}: a veiled board says only what its veil says (${JSON.stringify(seen.slice(3))})`);
            const cdp = await page.context().newCDPSession(page);
            const { nodes } = await cdp.send('Accessibility.getFullAXTree');
            const img = nodes.find(n => !n.ignored && n.role?.value === 'image' && n.name?.value === 'Preview of the board you will see');
            check(img?.description?.value === seen[0], `${tag}: Chromium reads the description (${JSON.stringify(img?.description)})`);
            check(!nodes.some(n => !n.ignored && /^White: /.test(n.name?.value || '')), `${tag}: the description is not also a node of its own`);
            // Text on the board on every mark, with and without arrows: on its own opaque backing, or on a plain square.
            const low = await page.evaluate(() => {
              const parse = c => (c.match(/[\d.]+/g) || []).map(Number);
              const lum = ([r, g, b]) => { const f = v => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
              const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
              const b = document.querySelector('#play-preview .board');
              const out = [];
              for (const arrowed of [false, true]) {
                b.classList.toggle('arrowed', arrowed);
                for (const mark of ['', 'm-last', 'm-sel', 'm-hint', 'm-target', 'm-focus', 'm-good', 'm-bad', 'm-check', 'm-path']) {
                  for (const s of ['a4', 'a5']) {
                    const sq = b.querySelector(`.sq[data-sq="${s}"]`), keep = sq.className, html = sq.innerHTML;
                    if (mark) sq.classList.add(mark);
                    sq.insertAdjacentHTML('beforeend', '<span class="lbl">e4</span>');
                    const after = getComputedStyle(sq, '::after');
                    const filled = after.backgroundImage !== 'none' || (parse(after.backgroundColor)[3] ?? 1) > 0;
                    for (const el of sq.querySelectorAll('.lbl,.co')) {
                      const cs = getComputedStyle(el), own = parse(cs.backgroundColor);
                      const backing = (own[3] ?? 1) === 1 ? own : filled || (arrowed && el.matches('.lbl')) ? null : parse(getComputedStyle(sq).backgroundColor);
                      const k = backing ? ratio(parse(cs.color), backing) : 0;
                      if (k < 4.5) out.push(`${el.className} on ${mark || 'a plain square'} (${s})${arrowed ? ' under arrows' : ''}: ${backing ? k.toFixed(2) : 'no backing'}`);
                    }
                    sq.className = keep; sq.innerHTML = html;
                  }
                }
              }
              b.classList.remove('arrowed');
              return out;
            });
            check(!low.length, `${tag}: board text below 4.5:1 on marks: ${low.slice(0, 4).join('; ')}`);
          }
          if (view !== 'learn') return;
          const co = await page.evaluate(() => [...document.querySelectorAll('#v-learn .board .co')].slice(0, 48).map(c => {
            const sq = c.closest('.sq'), cs = getComputedStyle(c);
            return { size: parseFloat(cs.fontSize), color: cs.color, opacity: cs.opacity, bg: getComputedStyle(sq).backgroundColor, sq: sq.getBoundingClientRect().width };
          }));
          check(co.length > 0, `${tag}: guide boards show coordinates`);
          const low = co.filter(c => c.size < 10 || contrast(parse(c.color), parse(c.bg)) < 4.5 || c.opacity !== '1');
          check(!low.length, `${tag}: ${low.length} of ${co.length} coordinates too small, faint or faded, e.g. ${JSON.stringify(low[0])}`);
        });
      }
    }

    await section('labels above arrows', async openPage => {
      const page = await openPage('play');
      const pt = await page.evaluate(() => {
        const b = document.querySelector('#play-preview .board');
        b.scrollIntoView({ block: 'center' });
        b.classList.add('arrowed');
        const sq = b.querySelector('.sq[data-sq="e4"]');
        sq.insertAdjacentHTML('beforeend', '<span class="lbl">8</span>');
        b.querySelector('.board-arrows').insertAdjacentHTML('beforeend', '<line class="arrow good" x1="0" y1="4.5" x2="8" y2="4.5" style="stroke-width:.7"/>');
        const r = sq.querySelector('.lbl').getBoundingClientRect();
        return { x: Math.round(r.left + 2), y: Math.round(r.top + r.height / 2), badge: getComputedStyle(sq.querySelector('.lbl')).backgroundColor };
      });
      const png = (await page.screenshot({ clip: { x: pt.x, y: pt.y, width: 1, height: 1 } })).toString('base64');
      const px = await page.evaluate(async b64 => {
        const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
        const c = new OffscreenCanvas(1, 1).getContext('2d');
        c.drawImage(bmp, 0, 0);
        return [...c.getImageData(0, 0, 1, 1).data].slice(0, 3);
      }, png);
      const want = parse(pt.badge);
      check(px.every((v, i) => Math.abs(v - want[i]) <= 8), `a label's badge is drawn over an arrow (pixel ${px}, badge ${want})`);
    });

    await section('forced colours', async openPage => {
      const page = await openPage('play', { forced: true });
      const r = await page.evaluate(() => {
        const bg = el => el && getComputedStyle(el).backgroundColor;
        const seg = document.querySelector('#v-play .seg button[aria-pressed=true]');
        return {
          adjust: getComputedStyle(document.querySelector('#v-play .board')).forcedColorAdjust,
          light: bg(document.querySelector('#v-play .board .sq.l')), dark: bg(document.querySelector('#v-play .board .sq.d')),
          on: bg(seg), off: bg(seg?.parentElement.querySelector('button:not([aria-pressed=true])')), page: bg(document.body),
        };
      });
      const seen = c => (/^rgba\(.*,\s*0\)$/.test(c) ? r.page : c);   // a transparent button shows the page
      check(r.adjust === 'none' && r.light !== r.dark, `forced colours keep the squares (${JSON.stringify(r)})`);
      check(r.on && seen(r.on) !== seen(r.off) && seen(r.on) !== r.page, `forced colours show the selected option (${JSON.stringify(r)})`);
    });

    await section('header', async openPage => {
      for (const width of [760, 820, 900, 959, 960, 1023, 1024, 1280]) {
        const page = await openPage('drills', { width, height: 600 });
        const r = await page.evaluate(() => {
          for (const t of ['claude-share', 'claude-comment', 'claude-people']) {   // the platform's buttons, as on claude.ai
            const el = document.querySelector(t);
            if (el) el.style.cssText = 'display:inline-block;width:36px;height:36px;border-radius:8px;background:#ccc';
          }
          const top = document.querySelector('header.top'), nav = document.querySelector('.nav');
          const tops = ['.brand', '.nav', '.platform'].map(s => Math.round(document.querySelector(s).getBoundingClientRect().top + document.querySelector(s).getBoundingClientRect().height / 2));
          return {
            sticky: getComputedStyle(top).position === 'sticky', h: top.getBoundingClientRect().height,
            headH: parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--head-h')),
            pad: parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop),
            row: Math.max(...tops) - Math.min(...tops), fits: nav.scrollWidth <= nav.clientWidth + 1,
          };
        });
        check(r.sticky && r.row <= 2 && r.fits && Math.abs(r.h - r.headH) < 0.5 && r.pad > r.h,
          `${width}px: the sticky header is one row of --head-h with every link in view, under the scroll padding ${JSON.stringify(r)}`);
      }
    });

    await section('nav focus', async openPage => {
      const page = await openPage('home');
      let f = null;
      for (let i = 0; i < 8 && !f?.inNav; i++) {
        await page.keyboard.press('Tab');
        f = await page.evaluate(() => { const a = document.activeElement, cs = getComputedStyle(a); return { inNav: !!a.closest('.nav'), offset: cs.outlineOffset, style: cs.outlineStyle }; });
      }
      check(f?.inNav && f.offset === '-3px' && f.style === 'solid', `the header links' focus ring is drawn inside their scroll box ${JSON.stringify(f)}`);
    });
  } finally {
    await browser.close();
    server.close();
  }
  assert.deepEqual(fails, []);
});
