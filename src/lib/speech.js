// Speech in and out.
//  - Output: the claude.ai `tts` capability when offered (a Claude voice), otherwise the
//    browser's speechSynthesis, otherwise nothing (callers always show the text too).
//  - Input: the claude.ai `dictation` capability when offered; outside claude.ai (the
//    standalone file) the browser's SpeechRecognition when it exists.
//
//   await speech.ready;                       // capability checks finished (never rejects)
//   speech.canSpeak() / speech.canListen()
//   speech.speak('Knight to f3')              // -> Promise, never rejects; no-op when voice is off
//   speech.stopSpeaking()
//   speech.listen({ onPartial, onFinal, onState })  // call straight from a click/keypress handler
//   speech.stopListening()
//   speech.onAvailability(fn)                 // re-render mic/speaker controls when things resolve
//   speech.enabled = true|false               // master switch for output (persisted by callers)
//
// One voice, newest text only: once the Claude voice is offered, nothing is ever read by the browser
// voice (a refusal, a rate limit or any other error just skips that text, which is on screen anyway).
// A text replaced by a newer speak() or cut by stopSpeaking() is never spoken later, and its promise
// resolves at once. If the viewer turns the Claude voice off (not_granted), canSpeak() becomes false
// and onAvailability listeners are told, so speaker controls hide. The same happens when a text shows
// that the browser has no voice installed, until one is there.

const listeners = new Set();
let tts = null, dict = null, recog = null, listening = false, recogCbs = null;
let refused = false, initDone = false;
let seq = 0, wake = null;  // seq counts speak() and stopSpeaking() calls; wake ends the newest speak() early

const synth = typeof speechSynthesis !== 'undefined' ? speechSynthesis : null;
const Recognition = typeof window !== 'undefined' ? (window.SpeechRecognition || window.webkitSpeechRecognition) : null;
const inClaude = () => typeof globalThis.claude?.use === 'function';

// Two kinds of silence, which would hold up every caller that waits for a text to end:
//  - A browser can offer speech without a single voice (Firefox on Linux without a speech service). It
//    says so with an error at first, and later with nothing at all.
let voiceless = false;
const noVoices = () => synth?.getVoices?.().length === 0;
const SILENT_MS = 1500;   // still nothing: see whether there is a voice at all
//  - There are voices, and none says a word (a speech service without sound). Such a text is not waited
//    for any longer; after two in a row each text is still tried, but not waited for until one begins.
let mute = 0;             // texts in a row that never began
const LATE_MS = 3000;     // a slow voice has begun by then
try { synth?.addEventListener?.('voiceschanged', () => { if (voiceless && !noVoices()) { voiceless = false; notify(); } }); } catch { /* ignore */ }

function notify() { for (const fn of listeners) { try { fn(); } catch (e) { console.error(e); } } }
function cut() { seq++; const w = wake; wake = null; w?.(); }

async function init() {
  if (!inClaude()) { initDone = true; return; }
  try {
    const [t, d] = await Promise.all([
      globalThis.claude.use('tts').catch(() => null),
      globalThis.claude.use('dictation').catch(() => null),
    ]);
    tts = t; dict = d;
    if (dict) {
      dict.onPartial?.(({ text }) => recogCbs?.onPartial?.(text));
      dict.onFinal?.(({ text }) => recogCbs?.onFinal?.(text));
      dict.onState?.(({ state, reason }) => {
        listening = state === 'listening';
        recogCbs?.onState?.(state, reason);
      });
    }
  } catch { /* capabilities unavailable */ }
  initDone = true;
  notify();
}
const ready = init();

export const speech = {
  enabled: true,
  rate: 1,
  ready,

  onAvailability(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  canSpeak() { return !refused && !!(tts || (synth && !voiceless)); },
  canListen() { return !!(dict || (!inClaude() && Recognition)); },
  get listening() { return listening; },

  async speak(text, { rate } = {}) {
    if (!this.enabled || !text) return;   // checked at the call only: callers may set `enabled` just around it
    cut();                                // a newer text replaces the one being said
    const my = seq;
    const gone = new Promise(res => { wake = res; });
    const r = Math.min(1.5, Math.max(0.7, rate || this.rate || 1));
    // In claude.ai, know whether the Claude voice is offered before choosing a voice.
    if (!initDone) {
      let timer;
      await Promise.race([ready, gone, new Promise(res => { timer = setTimeout(res, 3000); })]);
      clearTimeout(timer);
    }
    if (my !== seq) return;               // replaced or stopped meanwhile: never say it late
    if (tts) {
      const t = tts;
      try { synth?.cancel(); } catch { /* ignore */ }
      let p;
      try { p = Promise.resolve(t.speak(String(text).slice(0, 2000), { rate: r })); } catch (e) { p = Promise.reject(e); }
      p.catch(e => {
        if (e?.code === 'not_granted' && tts === t) { refused = true; tts = null; notify(); }   // the viewer turned it off
      });
      await Promise.race([p.catch(() => {}), gone]);
      return;                             // never fall back to the browser voice once Claude's is offered
    }
    if (refused || !synth || voiceless) return;
    await new Promise(res => {
      let started = false;
      const end = () => { clearTimeout(timer); clearTimeout(silent); clearTimeout(late); res(); };
      const timer = setTimeout(end, 8000); // never hang a caller
      const check = () => { if (!started && my === seq && noVoices()) { voiceless = true; end(); notify(); } };
      const silent = setTimeout(check, SILENT_MS);
      const late = setTimeout(() => { if (!started) { mute++; end(); } }, LATE_MS);
      gone.then(end);
      try {
        synth.cancel();
        const u = new SpeechSynthesisUtterance(String(text));
        u.rate = r; u.lang = 'en-US';
        u.onstart = () => { started = true; mute = 0; };
        u.onend = () => { mute = 0; end(); };
        u.onerror = e => { if (!/^(interrupted|canceled|not-allowed)$/.test(e?.error || '')) check(); end(); };
        synth.speak(u);
        if (mute > 1) end();
      } catch { end(); }
    });
  },

  stopSpeaking() {
    cut();
    try { Promise.resolve(tts?.stop?.()).catch(() => {}); } catch { /* ignore */ }
    try { synth?.cancel(); } catch { /* ignore */ }
  },

  // Must be called synchronously from a user gesture. Returns true if listening started.
  listen(cbs = {}) {
    recogCbs = cbs;
    if (dict) {
      try {
        const p = dict.start();
        listening = true; cbs.onState?.('listening');
        Promise.resolve(p).catch(e => {
          listening = false;
          cbs.onState?.('idle', e?.code || e?.message || 'error');
          if (e?.code === 'not_granted') { dict = null; notify(); }
        });
        return true;
      } catch { return false; }
    }
    if (!inClaude() && Recognition) {
      try {
        recog = new Recognition();
        recog.lang = 'en-US'; recog.interimResults = true; recog.maxAlternatives = 3; recog.continuous = false;
        recog.onresult = e => {
          const res = e.results[e.results.length - 1];
          const text = res[0].transcript;
          if (res.isFinal) cbs.onFinal?.(text, [...res].map(a => a.transcript)); else cbs.onPartial?.(text);
        };
        recog.onend = () => { listening = false; cbs.onState?.('idle', 'stopped'); };
        recog.onerror = ev => { listening = false; cbs.onState?.('idle', ev.error || 'error'); };
        recog.start();
        listening = true; cbs.onState?.('listening');
        return true;
      } catch { return false; }
    }
    return false;
  },

  async stopListening() {
    try { if (dict) await dict.stop(); } catch { /* ignore */ }
    try { recog?.stop(); } catch { /* ignore */ }
    listening = false;
  },
};
