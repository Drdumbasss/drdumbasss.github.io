// Promise API over the engine Web Worker, with a main-thread fallback.
//
//   const engine = createEngine();
//   const r = await engine.bestMove(fen, { level, history });   // same result object as engine.js
//   const ucis = await engine.mateMoves(fen, 2);
//   engine.stop();       // cancel everything pending (promises reject with Error('stopped')) and
//                        // restart the worker so the next request is not stuck behind old work
//   engine.terminate();  // like stop, and release the worker (a later request starts a new one)
//
// Requests carry ids, so several can be pending at once; the worker answers them in order.
// The worker runs from a Blob of WORKER_SRC. When that is impossible (no Worker, blocked by the
// page's security policy) or the worker never answers its start-up ping, requests run on the main
// thread after a setTimeout yield, with thinking time capped so the page stays responsive.
import WORKER_SRC from 'virtual:engine-worker-src';
import { bestMove, mateMoves, LEVELS } from './engine.js';

export { LEVELS };

const START_TIMEOUT_MS = 5000;   // a worker that has not answered the ping by then counts as broken
const FALLBACK_MAX_MS = 1200;    // longest main-thread search

let blobUrl = null;
let workersBroken = false;       // shared by all engines: once Workers fail, use the fallback

function runDirect(msg) {
  if (msg.cmd === 'mateMoves') return mateMoves(msg.fen, msg.n);
  if (msg.cmd === 'bestMove') return bestMove(msg.fen, { ...(msg.opts || {}), maxMs: FALLBACK_MAX_MS });
  throw new Error('Unknown engine command: ' + msg.cmd);
}

export function createEngine() {
  let worker = null;
  let alive = false;             // the current worker has answered at least once
  let startTimer = 0;
  let nextId = 1;
  const pending = new Map();     // id -> { msg, resolve, reject, timer }

  function spawn() {
    if (worker || workersBroken) return;
    try {
      if (typeof Worker === 'undefined' || typeof Blob === 'undefined' || typeof URL === 'undefined' || !WORKER_SRC) {
        throw new Error('Workers unavailable');
      }
      if (!blobUrl) blobUrl = URL.createObjectURL(new Blob([WORKER_SRC], { type: 'text/javascript' }));
      const w = new Worker(blobUrl);
      worker = w;
      alive = false;
      w.onmessage = e => receive(w, e.data);
      w.onerror = e => { if (e && e.preventDefault) e.preventDefault(); fail(w); };
      w.onmessageerror = () => fail(w);
      w.postMessage({ id: 0, cmd: 'ping' });
      startTimer = setTimeout(() => { if (worker === w && !alive) fail(w); }, START_TIMEOUT_MS);
    } catch {
      workersBroken = true;
      worker = null;
    }
  }

  function receive(w, data) {
    if (w !== worker || !data) return;
    if (!alive) { alive = true; clearTimeout(startTimer); }
    const p = pending.get(data.id);
    if (!p) return;
    pending.delete(data.id);
    if (data.error !== undefined) p.reject(new Error(data.error));
    else p.resolve(data.result);
  }

  // The worker could not start or died: finish what it owed on the main thread.
  function fail(w) {
    if (w !== worker) return;
    clearTimeout(startTimer);
    try { w.terminate(); } catch { /* already gone */ }
    worker = null;
    if (!alive) workersBroken = true;   // never worked here: do not try again
    for (const [id, p] of pending) runLater(id, p);
  }

  function runLater(id, p) {
    clearTimeout(p.timer);
    p.timer = setTimeout(() => {
      if (pending.get(id) !== p) return;   // stopped meanwhile
      pending.delete(id);
      try { p.resolve(runDirect(p.msg)); } catch (e) { p.reject(e instanceof Error ? e : new Error(String(e))); }
    }, 0);
  }

  function request(msg) {
    return new Promise((resolve, reject) => {
      const id = nextId++;
      const p = { msg: { ...msg, id }, resolve, reject, timer: 0 };
      pending.set(id, p);
      spawn();
      if (!worker) { runLater(id, p); return; }
      try { worker.postMessage(p.msg); } catch (e) { pending.delete(id); reject(e); }   // e.g. opts that cannot be cloned
    });
  }

  function cancelAll() {
    const all = [...pending.values()];
    pending.clear();
    for (const p of all) { clearTimeout(p.timer); p.reject(new Error('stopped')); }
  }

  function kill() {
    clearTimeout(startTimer);
    if (worker) { try { worker.terminate(); } catch { /* already gone */ } worker = null; }
  }

  return {
    bestMove: (fen, opts = {}) => request({ cmd: 'bestMove', fen, opts }),
    mateMoves: (fen, n = 1) => request({ cmd: 'mateMoves', fen, n }),
    stop() { const had = !!worker; kill(); cancelAll(); if (had) spawn(); },
    terminate() { kill(); cancelAll(); },
  };
}
