// Web Worker entry for the chess engine. build.mjs bundles this file into a string
// (`virtual:engine-worker-src`) that engine-client.js starts from a Blob URL.
//
//   in:  { id, cmd: 'bestMove' | 'mateMoves' | 'ping', fen, opts, n }
//   out: { id, result }  or  { id, error }      ('ping' answers 'pong'; the client uses it to
//                                                 check that the worker started)
import { bestMove, mateMoves } from './engine.js';

self.onmessage = ({ data }) => {
  const { id, cmd } = data || {};
  try {
    let result;
    if (cmd === 'bestMove') result = bestMove(data.fen, data.opts || {});
    else if (cmd === 'mateMoves') result = mateMoves(data.fen, data.n);
    else if (cmd === 'ping') result = 'pong';
    else throw new Error('Unknown engine command: ' + cmd);
    self.postMessage({ id, result });
  } catch (e) {
    self.postMessage({ id, error: String((e && e.message) || e) });
  }
};
