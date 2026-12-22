#!/usr/bin/env node
// Generates src/data/endgames.json: start positions for the endgame drills, White to move.
//
//   node tools/gen-endgames.mjs [--out file.json] [--seed 7]
//
//   kqk, krk  { fen, moves }  moves = White moves to mate with best play by both sides
//   kpk       { fen, moves }  moves = White moves until a promotion to a queen that Black cannot
//                             take at once and that does not stalemate (the drill's goal); the
//                             promoting move counts
//
// Retrograde analysis: start from the goal positions (mates, safe promotions) and work backwards
// through un-moves, one level at a time. A Black-to-move position is lost once every one of its
// moves leads to a won White-to-move position (a counter per position). Captures of the white
// piece, stalemates and promotions that can be taken never resolve, so those lines are draws.
// tools/verify-data.mjs recomputes the tables by a different method (forward sweeps) and replays
// an optimal line of every entry with chess.js.
//
// Selection: kqk and krk spread over every distance from 2 (no mate in one) up to the longest
// that exists; kpk only positions that need technique: no pawn move wins, at most two king moves
// win, the black king stands in front of the pawn, and no rook pawns (those are often draws).
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Chess } from 'chess.js';

const args = process.argv.slice(2);
const arg = (name, def) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : def; };

// Squares 0..63 = a1..h8. Index = (wk * 64 + x) * 64 + bk, x = queen, rook or pawn square.
const F = s => s & 7, R = s => s >> 3;
const N = 64 * 64 * 64;
const idx = (wk, x, bk) => (wk * 64 + x) * 64 + bk;
const near = (a, b) => Math.max(Math.abs(F(a) - F(b)), Math.abs(R(a) - R(b))) <= 1;
const KSTEPS = Array.from({ length: 64 }, (_, s) => {
  const out = [];
  for (let df = -1; df <= 1; df++) for (let dr = -1; dr <= 1; dr++) {
    const f = F(s) + df, r = R(s) + dr;
    if ((df || dr) && f >= 0 && f < 8 && r >= 0 && r < 8) out.push(r * 8 + f);
  }
  return out;
});
const ROOK = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const QUEEN = [...ROOK, [1, 1], [1, -1], [-1, 1], [-1, -1]];

// Does a slider on `from` attack `to`, with `block` as the only possible blocker?
function rays(from, dirs, fn) {
  for (const [df, dr] of dirs) {
    let f = F(from) + df, r = R(from) + dr;
    while (f >= 0 && f < 8 && r >= 0 && r < 8) {
      if (fn(r * 8 + f) === false) break;
      f += df; r += dr;
    }
  }
}
function sliderHits(from, to, dirs, block) {
  let hit = false;
  rays(from, dirs, s => { if (s === to) { hit = true; return false; } if (s === block) return false; return true; });
  return hit;
}
const pawnHits = (p, t) => R(t) === R(p) + 1 && Math.abs(F(t) - F(p)) === 1;

// ------------------------------------------------------------------------------------------------
// King + queen / rook against king
// ------------------------------------------------------------------------------------------------
function solveMajor(kind) {
  const dirs = kind === 'q' ? QUEEN : ROOK;
  const W = new Int8Array(N).fill(-1), B = new Int8Array(N).fill(-1);
  const cnt = new Uint8Array(N);
  const legalW = (wk, x, bk) => wk !== x && wk !== bk && x !== bk && !near(wk, bk) && !sliderHits(x, bk, dirs, wk);
  const legalB = (wk, x, bk) => wk !== x && wk !== bk && x !== bk && !near(wk, bk);
  let frontier = [];
  for (let wk = 0; wk < 64; wk++) for (let x = 0; x < 64; x++) for (let bk = 0; bk < 64; bk++) {
    if (!legalB(wk, x, bk)) continue;
    let n = 0;
    for (const t of KSTEPS[bk]) {
      if (near(t, wk)) continue;
      if (t === x) { if (!near(x, wk)) n++; continue; }      // takes the unprotected piece: a draw
      if (!sliderHits(x, t, dirs, wk)) n++;
    }
    const i = idx(wk, x, bk);
    cnt[i] = n;
    if (n === 0 && sliderHits(x, bk, dirs, wk)) { B[i] = 0; frontier.push(i); }
  }
  const moves0 = cnt.slice();                                   // Black's move counts before solving
  for (let level = 1; frontier.length; level++) {
    // White moves that reach the positions just solved.
    const newW = [];
    for (const i of frontier) {
      const wk = i >> 12, x = (i >> 6) & 63, bk = i & 63;
      const add = (k, y) => { const j = idx(k, y, bk); if (W[j] < 0 && legalW(k, y, bk)) { W[j] = level; newW.push(j); } };
      for (const k of KSTEPS[wk]) if (k !== x && k !== bk) add(k, x);
      rays(x, dirs, s => { if (s === wk || s === bk) return false; add(wk, s); return true; });
    }
    // Black moves that lead to them; a Black position is lost when none of its moves is left.
    frontier = [];
    for (const j of newW) {
      const wk = j >> 12, x = (j >> 6) & 63, bk = j & 63;
      for (const b of KSTEPS[bk]) {
        if (b === wk || b === x || !legalB(wk, x, b)) continue;
        const i = idx(wk, x, b);
        if (B[i] >= 0) continue;
        if (--cnt[i] === 0) { B[i] = level; frontier.push(i); }
      }
    }
  }
  return { W, B, moves0, legalW, kind };
}

// ------------------------------------------------------------------------------------------------
// King + pawn against king
// ------------------------------------------------------------------------------------------------
function solveKpk() {
  const W = new Int8Array(N).fill(-1), B = new Int8Array(N).fill(-1);
  const cnt = new Uint8Array(N);
  const pawnOk = p => R(p) >= 1 && R(p) <= 6;
  const legalW = (wk, p, bk) => pawnOk(p) && wk !== p && wk !== bk && p !== bk && !near(wk, bk) && !pawnHits(p, bk);
  const legalB = (wk, p, bk) => pawnOk(p) && wk !== p && wk !== bk && p !== bk && !near(wk, bk);
  // A new queen on q (the pawn has left the board) that Black cannot take and that leaves Black a move or gives check.
  const safeQueen = (wk, q, bk) => {
    if (near(bk, q) && !near(wk, q)) return false;
    if (sliderHits(q, bk, QUEEN, wk)) return true;
    return KSTEPS[bk].some(t => t !== q && !near(t, wk) && !sliderHits(q, t, QUEEN, wk));
  };
  let newW = [];
  for (let wk = 0; wk < 64; wk++) for (let p = 8; p < 56; p++) for (let bk = 0; bk < 64; bk++) {
    if (legalB(wk, p, bk)) {
      let n = 0;
      for (const t of KSTEPS[bk]) if (!near(t, wk) && !pawnHits(p, t)) n++;   // includes taking an unprotected pawn
      cnt[idx(wk, p, bk)] = n;
    }
    if (legalW(wk, p, bk) && R(p) === 6 && p + 8 !== wk && p + 8 !== bk && safeQueen(wk, p + 8, bk)) {
      const i = idx(wk, p, bk);
      W[i] = 1; newW.push(i);
    }
  }
  const moves0 = cnt.slice();
  for (let level = 1; newW.length; level++) {
    const solvedB = [];
    for (const j of newW) {
      const wk = j >> 12, p = (j >> 6) & 63, bk = j & 63;
      for (const b of KSTEPS[bk]) {
        if (b === wk || b === p || !legalB(wk, p, b)) continue;
        const i = idx(wk, p, b);
        if (B[i] >= 0) continue;
        if (--cnt[i] === 0) { B[i] = level; solvedB.push(i); }
      }
    }
    newW = [];
    for (const i of solvedB) {
      const wk = i >> 12, p = (i >> 6) & 63, bk = i & 63;
      const add = (k, q) => { const j = idx(k, q, bk); if (W[j] < 0 && legalW(k, q, bk)) { W[j] = level + 1; newW.push(j); } };
      for (const k of KSTEPS[wk]) if (k !== p && k !== bk) add(k, p);
      const from = p - 8;
      if (R(from) >= 1 && from !== wk && from !== bk) add(wk, from);
      if (R(p) === 3 && from !== wk && from !== bk && p - 16 !== wk && p - 16 !== bk) add(wk, p - 16);
    }
  }
  return { W, B, moves0, legalW };
}

// ------------------------------------------------------------------------------------------------
// Positions
// ------------------------------------------------------------------------------------------------
const NAMES = 'abcdefgh';
const sqName = s => NAMES[F(s)] + (R(s) + 1);
function fenOf(wk, x, bk, piece) {
  const board = Array.from({ length: 8 }, () => Array(8).fill(''));
  board[7 - R(wk)][F(wk)] = 'K';
  board[7 - R(x)][F(x)] = piece;
  board[7 - R(bk)][F(bk)] = 'k';
  const rows = board.map(row => {
    let out = '', e = 0;
    for (const c of row) { if (!c) { e++; continue; } if (e) { out += e; e = 0; } out += c; }
    return out + (e || '');
  });
  return new Chess(`${rows.join('/')} w - - 0 1`).fen();
}

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function shuffle(list, rng) {
  for (let i = list.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [list[i], list[j]] = [list[j], list[i]]; }
  return list;
}

// White's moves from a White-to-move position with the value of the resulting Black-to-move
// position (-1 = not a win).
function whiteOptions(t, wk, x, bk, kind) {
  const out = [];
  const valB = (k, y) => t.B[idx(k, y, bk)];
  for (const k of KSTEPS[wk]) if (k !== x && !near(k, bk)) out.push({ king: true, v: valB(k, x) });
  if (kind === 'p') {
    const one = x + 8;
    if (one !== wk && one !== bk) {
      if (R(one) === 7) out.push({ pawn: true, v: t.W[idx(wk, x, bk)] === 1 ? 0 : -1 });
      else {
        out.push({ pawn: true, v: valB(wk, one) });
        if (R(x) === 1 && x + 16 !== wk && x + 16 !== bk) out.push({ pawn: true, v: valB(wk, x + 16) });
      }
    }
  } else {
    rays(x, kind === 'q' ? QUEEN : ROOK, s => { if (s === wk || s === bk) return false; out.push({ piece: true, v: valB(wk, s) }); return true; });
  }
  return out;
}

function pickMajor(t, kind, plan, rng) {
  const piece = kind === 'q' ? 'Q' : 'R';
  const buckets = {};
  for (let i = 0; i < N; i++) {
    const v = t.W[i];
    if (!(v >= 2) || !plan[v]) continue;
    const wk = i >> 12, x = (i >> 6) & 63, bk = i & 63;
    // Natural start: Black would not be stalemated if it were to move, and the white piece is not
    // standing next to the black king unprotected.
    if (t.moves0[i] === 0) continue;
    if (near(x, bk) && !near(x, wk)) continue;
    (buckets[v] || (buckets[v] = [])).push(i);
  }
  // Rarest distances first; each black king square at most twice, preferring unused squares.
  const out = [];
  const usedBk = {};
  for (const [v, k] of Object.entries(plan).sort((a, b) => b[0] - a[0])) {
    const pool = shuffle(buckets[v] || [], rng);
    let got = 0;
    for (const limit of [1, 2, Infinity]) {
      for (const i of pool) {
        if (got >= k) break;
        const wk = i >> 12, x = (i >> 6) & 63, bk = i & 63;
        if ((usedBk[bk] || 0) >= limit) continue;
        const fen = fenOf(wk, x, bk, piece);
        if (out.some(e => e.fen === fen)) continue;
        usedBk[bk] = (usedBk[bk] || 0) + 1;
        out.push({ fen, moves: +v });
        got++;
      }
    }
  }
  out.sort((a, b) => a.moves - b.moves);
  return out;
}

function pickKpk(t, want, rng) {
  const cands = [];
  for (let i = 0; i < N; i++) {
    const v = t.W[i];
    if (!(v >= 4)) continue;
    const wk = i >> 12, p = (i >> 6) & 63, bk = i & 63;
    if (F(p) === 0 || F(p) === 7) continue;                     // no rook pawns
    if (R(p) > 5) continue;                                     // pawn not already on the seventh rank
    if (R(bk) <= R(p) || Math.abs(F(bk) - F(p)) > 2) continue;   // black king in front of the pawn
    if (Math.max(Math.abs(F(wk) - F(p)), Math.abs(R(wk) - R(p))) > 3) continue; // white king near its pawn
    if (t.moves0[i] === 0) continue;
    const opts = whiteOptions(t, wk, p, bk, 'p');
    const winning = opts.filter(o => o.v >= 0);
    if (winning.some(o => o.pawn)) continue;                    // a pawn push wins: too easy
    if (winning.length > 2) continue;                           // needs precision
    cands.push({ i, v, wk, p, bk, only: winning.length === 1 });
  }
  // Spread over distances; prefer positions with a single winning move; vary pawn files and ranks.
  shuffle(cands, rng);
  cands.sort((a, b) => (b.only - a.only));
  const byV = {};
  for (const c of cands) (byV[c.v] || (byV[c.v] = [])).push(c);
  const values = Object.keys(byV).map(Number).sort((a, b) => a - b);
  const out = [], seen = new Set(), perSquare = {};
  for (let round = 0; out.length < want && round < 50; round++) {
    for (const v of values) {
      if (out.length >= want) break;
      const pool = byV[v];
      const c = pool.find(c => !seen.has(c.i) && (perSquare[c.p] || 0) <= round / 2);
      if (!c) continue;
      seen.add(c.i);
      perSquare[c.p] = (perSquare[c.p] || 0) + 1;
      out.push({ fen: fenOf(c.wk, c.p, c.bk, 'P'), moves: c.v, only: c.only });
    }
  }
  return out.sort((a, b) => a.moves - b.moves);
}

function tableMax(t) { let m = 0; for (let i = 0; i < N; i++) if (t.W[i] > m) m = t.W[i]; return m; }

export { solveMajor, solveKpk, idx, sqName };

async function main() {
  const out = arg('--out', fileURLToPath(new URL('../src/data/endgames.json', import.meta.url)));
  const rng = mulberry32(+arg('--seed', 7));
  const t0 = Date.now();
  const q = solveMajor('q'), r = solveMajor('r'), p = solveKpk();
  console.log(`tables solved in ${((Date.now() - t0) / 1000).toFixed(1)} s; longest: KQK ${tableMax(q)}, KRK ${tableMax(r)}, KPK ${tableMax(p)} moves`);
  const kqk = pickMajor(q, 'q', { 2: 3, 3: 4, 4: 4, 5: 5, 6: 5, 7: 5, 8: 5, 9: 5, 10: 4 }, rng);
  const krk = pickMajor(r, 'r', { 2: 2, 3: 2, 4: 2, 5: 2, 6: 2, 7: 2, 8: 3, 9: 3, 10: 3, 11: 3, 12: 3, 13: 3, 14: 3, 15: 3, 16: 4 }, rng);
  const kpk = pickKpk(p, 40, rng);
  const data = { kqk, krk, kpk: kpk.map(({ fen, moves }) => ({ fen, moves })) };
  const body = Object.entries(data).map(([k, list]) => `${JSON.stringify(k)}:[\n${list.map(e => JSON.stringify(e)).join(',\n')}\n]`).join(',\n');
  fs.writeFileSync(out, `{\n${body}\n}\n`);
  const hist = list => { const h = {}; for (const e of list) h[e.moves] = (h[e.moves] || 0) + 1; return JSON.stringify(h); };
  console.log(`wrote ${out}`);
  console.log(`  kqk ${kqk.length} ${hist(kqk)}`);
  console.log(`  krk ${krk.length} ${hist(krk)}`);
  console.log(`  kpk ${kpk.length} ${hist(kpk)}, single winning move in ${kpk.filter(e => e.only).length}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await main();
