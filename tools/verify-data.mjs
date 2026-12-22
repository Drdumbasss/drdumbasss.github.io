#!/usr/bin/env node
// Independent verification of the trainer's data files.
//
//   node tools/verify-data.mjs [--quick] [--no-engine]
//   (PUZZLES_JSON=file ENDGAMES_JSON=file check other files than src/data/)
//
// Mate puzzles are judged by chess.js alone: a brute-force search (written here, using only the
// public chess.js API) finds every move that forces mate in at most N moves, and each solver
// node of a puzzle's tree must list exactly those moves. The engine (src/lib/engine.js) is used
// only to judge "win" puzzles. Endgame tables are recomputed by a solver in this file (forward
// sweeps over all positions, a different method from tools/gen-endgames.mjs), and an optimal line
// of every endgame entry is replayed with chess.js.
//
// The functions are exported for tools/gen-puzzles.mjs and test/data.test.mjs.
import { Chess } from 'chess.js';
import fs from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const STANDARD = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
export const ROOT = fileURLToPath(new URL('..', import.meta.url));
export const SET_IDS = ['patterns', 'mate1', 'mate2', 'traps', 'games'];
const TITLED = ['patterns', 'traps', 'games'];
const GOALS = ['mate1', 'mate2', 'mate3', 'win'];

export const fenKey = fen => String(fen).trim().split(/\s+/).slice(0, 4).join(' ');
export const stripSan = s => String(s).replace(/[+#!?]+$/, '');
export const mateIn = goal => { const m = /^mate([1-9])$/.exec(goal || ''); return m ? +m[1] : null; };
export const pieceCount = fen => fen.split(' ')[0].replace(/[^a-zA-Z]/g, '').length;

// Keys of the positions that are the same exercise as fen for someone who only hears the piece
// list: the board mirrored left to right, the colours swapped (on the same squares, which keeps
// every answer, or with the board turned round), and without pawns any turn or diagonal flip.
// The first key is fen's own. With castling rights or an en passant square no mirror is the same,
// so there is only that one.
export function exerciseKeys(fen) {
  const [placement, turn, castling = '-', ep = '-'] = String(fen).trim().split(/\s+/);
  const own = `${placement} ${turn}`;
  if (castling !== '-' || ep !== '-') return [`${own} ${castling} ${ep}`];
  const g = placement.split('/').map(r => [...r.replace(/\d/g, d => '.'.repeat(+d))]);   // g[row][file], row 0 = rank 8
  const swap = ch => (ch === '.' ? ch : ch === ch.toUpperCase() ? ch.toLowerCase() : ch.toUpperCase());
  const other = turn === 'w' ? 'b' : 'w';
  const pack = h => h.map(r => r.join('').replace(/\.+/g, m => m.length)).join('/');
  // [square map, colours swapped]. With pawns, a turned board must also swap the colours.
  const maps = [[(r, f) => [r, f], false], [(r, f) => [r, 7 - f], false], [(r, f) => [r, f], true], [(r, f) => [r, 7 - f], true],
    [(r, f) => [7 - r, f], true], [(r, f) => [7 - r, 7 - f], true]];
  if (!/p/i.test(placement)) {
    for (const m of [(r, f) => [7 - r, f], (r, f) => [7 - r, 7 - f], (r, f) => [f, r], (r, f) => [f, 7 - r], (r, f) => [7 - f, r], (r, f) => [7 - f, 7 - r]]) {
      maps.push([m, false], [m, true]);
    }
  }
  const keys = maps.map(([map, sw]) => {
    const h = Array.from({ length: 8 }, () => Array(8).fill('.'));
    for (let r = 0; r < 8; r++) for (let f = 0; f < 8; f++) { const [a, b] = map(r, f); h[a][b] = sw ? swap(g[r][f]) : g[r][f]; }
    return `${pack(h)} ${sw ? other : turn}`;
  });
  return [...new Set([own, ...keys])].map(k => `${k} - -`);
}

// ------------------------------------------------------------------------------------------------
// Brute-force mate search with chess.js. chess.js marks mating moves with '#' in SAN, so a mate in
// one is found with a single moves() call.
// ------------------------------------------------------------------------------------------------

// Side to move can force mate in at most n moves.
export function attackerMates(c, n) {
  const sans = c.moves();
  if (sans.some(s => s.endsWith('#'))) return true;
  if (n <= 1) return false;
  // Checks first, then captures: forced mates usually start with one of them.
  const order = [...sans.filter(s => s.includes('+')), ...sans.filter(s => !s.includes('+') && s.includes('x')),
    ...sans.filter(s => !s.includes('+') && !s.includes('x'))];
  for (const s of order) {
    c.move(s);
    const ok = defenderLost(c, n - 1);
    c.undo();
    if (ok) return true;
  }
  return false;
}

// Side to move (the defender) cannot avoid being mated within n more attacker moves.
export function defenderLost(c, n) {
  const sans = c.moves();
  if (!sans.length) return c.isCheckmate();
  for (const s of sans) {
    c.move(s);
    const ok = attackerMates(c, n);
    c.undo();
    if (!ok) return false;
  }
  return true;
}

// Exact set of first moves (SAN as chess.js writes it) that force mate in at most n moves.
export function mateSet(fenOrChess, n) {
  const c = typeof fenOrChess === 'string' ? new Chess(fenOrChess) : new Chess(fenOrChess.fen());
  const out = [];
  for (const s of c.moves()) {
    if (s.endsWith('#')) { out.push(s); continue; }
    if (n <= 1) continue;
    c.move(s);
    if (defenderLost(c, n - 1)) out.push(s);
    c.undo();
  }
  return out;
}

// Length of the shortest forced mate for the side to move, up to max (null if none).
export function shortestMate(fen, max) {
  const c = new Chess(fen);
  for (let n = 1; n <= max; n++) if (attackerMates(c, n)) return n;
  return null;
}

// Mating moves for the side to move (mate in one).
export const mates1 = c => c.moves().filter(s => s.endsWith('#'));

// ------------------------------------------------------------------------------------------------
// Position sanity: legal-looking and reachable-looking.
// ------------------------------------------------------------------------------------------------

function boardOf(fen) {
  const rows = fen.split(' ')[0].split('/');
  const b = {};
  rows.forEach((row, i) => {
    let f = 0;
    for (const ch of row) {
      if (/\d/.test(ch)) { f += +ch; continue; }
      b['abcdefgh'[f] + (8 - i)] = ch;
      f++;
    }
  });
  return b;
}

// Minimum number of captures a side's pawns must have made: pawns matched to distinct start
// files at minimum total file distance (each file step needs one capture).
function minPawnCaptures(files) {
  const n = files.length;
  if (!n) return 0;
  let best = Infinity;
  const used = new Array(8).fill(false);
  const rec = (i, cost) => {
    if (cost >= best) return;
    if (i === n) { best = cost; return; }
    for (let f = 0; f < 8; f++) if (!used[f]) { used[f] = true; rec(i + 1, cost + Math.abs(files[i] - f)); used[f] = false; }
  };
  rec(0, 0);
  return best;
}

// Problems that make a position impossible or implausible ([] = fine).
export function positionProblems(fen) {
  const errs = [];
  let c;
  try { c = new Chess(fen); } catch (e) { return [`bad fen: ${e.message}`]; }
  const parts = fen.trim().split(/\s+/);
  const b = boardOf(fen);
  const count = ch => Object.values(b).filter(x => x === ch).length;
  // Side not to move in check.
  const flipped = [parts[0], parts[1] === 'w' ? 'b' : 'w', '-', '-', '0', '1'].join(' ');
  try { if (new Chess(flipped).inCheck()) errs.push('the side not to move is in check'); } catch (e) { errs.push(`flip: ${e.message}`); }
  // Material that needs promotions, and pawn structures that need captures.
  for (const side of ['w', 'b']) {
    const up = s => (side === 'w' ? s.toUpperCase() : s);
    const pawns = count(up('p'));
    if (pawns > 8) errs.push(`${side}: ${pawns} pawns`);
    let extra = Math.max(0, count(up('q')) - 1) + Math.max(0, count(up('r')) - 2) + Math.max(0, count(up('n')) - 2);
    const bishops = Object.entries(b).filter(([, x]) => x === up('b')).map(([sq]) => (sq.charCodeAt(0) + +sq[1]) % 2);
    const light = bishops.filter(x => x === 1).length, dark = bishops.length - light;
    extra += Math.max(0, light - 1) + Math.max(0, dark - 1);
    if (extra > 8 - pawns) errs.push(`${side}: ${extra} promoted pieces with ${pawns} pawns left`);
    const files = Object.entries(b).filter(([, x]) => x === up('p')).map(([sq]) => sq.charCodeAt(0) - 97);
    const caps = minPawnCaptures(files);
    const theirs = Object.values(b).filter(x => (side === 'w' ? x === x.toLowerCase() : x === x.toUpperCase())).length;
    if (caps > 16 - theirs) errs.push(`${side}: pawn structure needs ${caps} captures, only ${16 - theirs} enemy men are missing`);
  }
  // Castling rights must match king and rook placement.
  const rights = parts[2] || '-';
  const need = { K: ['e1', 'K', 'h1', 'R'], Q: ['e1', 'K', 'a1', 'R'], k: ['e8', 'k', 'h8', 'r'], q: ['e8', 'k', 'a8', 'r'] };
  for (const r of rights.replace('-', '')) {
    const [ks, k, rs, rk] = need[r] || [];
    if (!ks || b[ks] !== k || b[rs] !== rk) errs.push(`castling right ${r} without king and rook at home`);
  }
  // Side to move in check: at most two checkers, and never two of the same kind.
  if (c.inCheck()) {
    const turn = c.turn();
    const king = Object.entries(b).find(([, x]) => x === (turn === 'w' ? 'K' : 'k'))[0];
    const by = c.attackers(king, turn === 'w' ? 'b' : 'w');
    if (by.length > 2) errs.push('checked by more than two pieces');
    if (by.length === 2) {
      const t = by.map(sq => b[sq].toLowerCase()).sort().join('');
      if (['bb', 'nn', 'pp', 'np', 'bp'].includes(t)) errs.push(`impossible double check (${t})`);
    }
  }
  return errs;
}

export function materialCounts(fen) {
  const b = boardOf(fen);
  const out = { w: {}, b: {} };
  for (const x of Object.values(b)) {
    const side = x === x.toUpperCase() ? 'w' : 'b';
    out[side][x.toLowerCase()] = (out[side][x.toLowerCase()] || 0) + 1;
  }
  return out;
}

// ------------------------------------------------------------------------------------------------
// Puzzles
// ------------------------------------------------------------------------------------------------

// Replays SANs (chess.js); -> { ok, fen, error }
export function replay(start, sans) {
  const c = new Chess(start);
  for (let i = 0; i < sans.length; i++) {
    let m = null;
    try { m = c.move(sans[i]); } catch { m = null; }
    if (!m) return { ok: false, error: `move ${i + 1} (${sans[i]}) is illegal`, fen: c.fen() };
    if (m.san !== sans[i]) return { ok: false, error: `move ${i + 1} written ${sans[i]}, chess.js writes ${m.san}`, fen: c.fen() };
  }
  return { ok: true, fen: c.fen() };
}

const sameKeySet = (a, b) => a.length === b.length && a.map(stripSan).sort().join(' ') === b.map(stripSan).sort().join(' ');

// Walks a mate tree. At every solver node with r moves left the keys must be exactly the moves
// that force mate in <= r; terminal solver moves must mate; replies must be legal.
export function checkMateTree(fen, tree, n, where = '') {
  const errs = [];
  const c = new Chess(fen);
  const keys = Object.keys(tree || {});
  if (!keys.length) return [`${where || 'root'}: empty tree`];
  const exact = mateSet(c, n);
  if (!sameKeySet(keys, exact)) errs.push(`${where || 'root'}: tree keys [${keys.join(' ')}] but moves forcing mate in <= ${n} are [${exact.join(' ')}]`);
  for (const k of keys) {
    const at = `${where}${where ? ' ' : ''}${k}`;
    let m = null;
    try { m = c.move(k); } catch { m = null; }
    if (!m) { errs.push(`${at}: illegal`); continue; }
    if (m.san !== k) errs.push(`${at}: chess.js writes ${m.san}`);
    const node = tree[k] || {};
    if (c.isCheckmate()) {
      if (node.reply || node.next) errs.push(`${at}: reply after mate`);
    } else if (!node.reply) {
      errs.push(`${at}: not mate and no reply`);
    } else if (n <= 1) {
      errs.push(`${at}: reply given but no moves left`);
    } else {
      let r = null;
      try { r = c.move(node.reply); } catch { r = null; }
      if (!r) errs.push(`${at}: illegal reply ${node.reply}`);
      else {
        if (r.san !== node.reply) errs.push(`${at}: reply written ${node.reply}, chess.js writes ${r.san}`);
        errs.push(...checkMateTree(c.fen(), node.next, n - 1, `${at} ${node.reply}`));
        c.undo();
      }
    }
    c.undo();
  }
  return errs;
}

// The main line must walk the tree to a leaf.
export function checkLine(p) {
  const errs = [];
  const c = new Chess(p.fen);
  let tree = p.tree;
  const line = p.line || [];
  if (!line.length) return ['empty line'];
  for (let i = 0; i < line.length; i += 2) {
    const node = tree?.[line[i]];
    if (!node) { errs.push(`line move ${line[i]} is not in the tree`); return errs; }
    c.move(line[i]);
    if (!node.reply) { if (i + 1 !== line.length) errs.push('line goes on after a leaf'); return errs; }
    if (line[i + 1] !== node.reply) { errs.push(`line reply ${line[i + 1]} differs from tree reply ${node.reply}`); return errs; }
    c.move(node.reply);
    tree = node.next;
  }
  errs.push('line stops before a leaf');
  return errs;
}

// Engine judgement for "win" puzzles: every root move scored at depth `depth` (after the move).
export async function scoreMoves(fen, depth = 8) {
  const { bestMove } = await import('../src/lib/engine.js');
  const c = new Chess(fen);
  const out = [];
  for (const m of c.moves({ verbose: true })) {
    c.move(m.san);
    let s;
    if (c.isCheckmate()) s = 100000;
    else if (c.isDraw()) s = 0;
    else {
      const r = bestMove(c.fen(), { depth });
      s = r.mate !== null && r.mate !== undefined ? (r.mate > 0 ? -(100000 - r.mate) : 100000 + r.mate) : -r.score;
    }
    c.undo();
    out.push({ san: m.san, score: s });
  }
  return out.sort((a, b) => b.score - a.score);
}

export async function checkWin(p, depth = 8) {
  const errs = [];
  const scores = await scoreMoves(p.fen, depth);
  const best = scores[0].score;
  const accepted = scores.filter(s => s.score >= best - 100).map(s => s.san);
  const rest = scores.filter(s => s.score < best - 100);
  const keys = Object.keys(p.tree || {});
  if (!sameKeySet(keys, accepted)) errs.push(`win tree [${keys.join(' ')}] but moves within 100 cp of the best are [${accepted.join(' ')}] (${scores.slice(0, 4).map(s => `${s.san} ${s.score}`).join(', ')})`);
  // The goal says "play and win", and the Puzzles view answers any other move with "there is a
  // much stronger move": the best move must win, and by far.
  if (best < 200) errs.push(`best ${scores[0].san} (${best}) does not win`);
  if (rest.length && best - rest[0].score < 250) errs.push(`best ${scores[0].san} (${best}) beats the next class (${rest[0].san} ${rest[0].score}) by less than 250`);
  for (const k of keys) if (p.tree[k]?.reply || p.tree[k]?.next) errs.push(`win tree node ${k} has a reply`);
  return { errs, scores };
}

// Everything about one puzzle except the "win" engine check. -> [problem strings]
export function checkPuzzle(p, setId) {
  const errs = [];
  if (!p || typeof p !== 'object') return ['not an object'];
  if (typeof p.id !== 'string' || !/^[a-z0-9-]+$/.test(p.id)) errs.push(`bad id ${p.id}`);
  if (!GOALS.includes(p.goal)) errs.push(`bad goal ${p.goal}`);
  if (![1, 2, 3].includes(p.level)) errs.push(`bad level ${p.level}`);
  if (TITLED.includes(setId) && !(typeof p.title === 'string' && p.title.trim())) errs.push('missing title');
  for (const k of ['title', 'intro', 'note']) if (p[k] !== undefined && (typeof p[k] !== 'string' || !p[k].trim())) errs.push(`${k} is not text`);
  let c;
  try { c = new Chess(p.fen); } catch (e) { return [...errs, `bad fen ${e.message}`]; }
  if (c.fen() !== p.fen) errs.push(`fen is not in chess.js normal form (${c.fen()})`);
  if (c.isGameOver()) errs.push('position is already over');
  errs.push(...positionProblems(p.fen));
  if (p.moves !== undefined || p.start !== undefined) {
    if (!Array.isArray(p.moves) || !p.moves.length) errs.push('start without moves');
    else {
      const r = replay(p.start || STANDARD, p.moves);
      if (!r.ok) errs.push(r.error);
      else if (r.fen !== p.fen) errs.push(`moves end in ${r.fen}, not ${p.fen}`);
    }
  }
  const n = mateIn(p.goal);
  if (n) {
    errs.push(...checkMateTree(p.fen, p.tree, n));
    if (n > 1 && attackerMates(new Chess(p.fen), n - 1)) errs.push(`a mate in ${n - 1} exists`);
  }
  errs.push(...checkLine(p));
  if (n) {
    const c2 = new Chess(p.fen);
    for (const s of p.line || []) { try { c2.move(s); } catch { break; } }
    if (!c2.isCheckmate()) errs.push('line does not end in mate');
    if ((p.line || []).length !== 2 * n - 1) errs.push(`line has ${(p.line || []).length} plies for ${p.goal}`);
  }
  return errs;
}

// Set-level rules from the data brief.
export function checkSetRules(setId, list) {
  const errs = [];
  const levelOf = fen => { const k = pieceCount(fen); return k <= 6 ? 1 : k <= 10 ? 2 : k <= 18 ? 3 : 0; };
  for (const p of list) {
    const keys = Object.keys(p.tree || {});
    if (setId === 'mate1') {
      if (p.goal !== 'mate1') errs.push(`${p.id}: goal ${p.goal}`);
      if (keys.length > 2) errs.push(`${p.id}: ${keys.length} mating moves`);
    }
    if (setId === 'mate2') {
      if (p.goal !== 'mate2') errs.push(`${p.id}: goal ${p.goal}`);
      if (keys.length !== 1) errs.push(`${p.id}: ${keys.length} key moves`);
    }
    if (setId === 'mate1' || setId === 'mate2') {
      if (levelOf(p.fen) !== p.level) errs.push(`${p.id}: level ${p.level} but ${pieceCount(p.fen)} pieces`);
      const m = materialCounts(p.fen);
      for (const s of ['w', 'b']) if ((m[s].q || 0) > 1) errs.push(`${p.id}: two queens`);
    }
    if (setId === 'patterns' || setId === 'games') {
      if (keys.length !== 1) errs.push(`${p.id}: ${keys.length} key moves`);
    }
    if (setId === 'games') {
      if (!['mate1', 'mate2'].includes(p.goal)) errs.push(`${p.id}: goal ${p.goal}`);
      const plies = (p.moves || []).length;
      if (plies < 14 || plies > 50) errs.push(`${p.id}: ${plies} plies`);
      const lv = plies <= 25 ? 1 : plies <= 37 ? 2 : 3;
      if (lv !== p.level) errs.push(`${p.id}: level ${p.level} for ${plies} plies`);
    }
    if (setId === 'traps' && (p.start || STANDARD) !== STANDARD) errs.push(`${p.id}: trap does not start from the initial position`);
  }
  // No position twice, mirrored or with the colours swapped (exerciseKeys).
  const seen = new Map();
  for (const p of list) {
    if (typeof p.fen !== 'string') continue;
    const keys = exerciseKeys(p.fen);
    const twin = keys.map(k => seen.get(k)).find(Boolean);
    if (twin) errs.push(`${p.id}: the same exercise as ${twin}`);
    if (!seen.has(keys[0])) seen.set(keys[0], p.id);
  }
  // Easy first: the levels never go down within a set.
  for (let i = 1; i < list.length; i++) {
    if (list[i].level < list[i - 1].level) { errs.push(`${list[i].id}: level ${list[i].level} after level ${list[i - 1].level}`); break; }
  }
  return errs;
}

// ------------------------------------------------------------------------------------------------
// Endgames: an independent solver by forward sweeps.
//   KQK / KRK: dtm[w-to-move index] = White moves to mate (0 = not a win).
//   KPK: White moves to a promotion to a queen that Black cannot take at once and that is not
//   stalemate (the play view's goal).
// Squares 0..63 = a1..h8. Index = (wk * 64 + x) * 64 + bk.
// ------------------------------------------------------------------------------------------------
const F = s => s & 7, R = s => s >> 3;
const sqName = s => 'abcdefgh'[F(s)] + (R(s) + 1);
const near = (a, b) => Math.max(Math.abs(F(a) - F(b)), Math.abs(R(a) - R(b))) <= 1;
const KING_STEPS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
const steps = s => KING_STEPS.map(([df, dr]) => [F(s) + df, R(s) + dr]).filter(([f, r]) => f >= 0 && f < 8 && r >= 0 && r < 8).map(([f, r]) => r * 8 + f);
const KSTEPS = Array.from({ length: 64 }, (_, s) => steps(s));

// Squares a slider on `from` attacks, rays stopped by `block` squares (inclusive of the blocker).
function sliderAttacks(from, dirs, blocks) {
  const out = [];
  for (const [df, dr] of dirs) {
    let f = F(from) + df, r = R(from) + dr;
    while (f >= 0 && f < 8 && r >= 0 && r < 8) {
      const s = r * 8 + f;
      out.push(s);
      if (blocks.includes(s)) break;
      f += df; r += dr;
    }
  }
  return out;
}
const ROOK_DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const QUEEN_DIRS = [...ROOK_DIRS, [1, 1], [1, -1], [-1, 1], [-1, -1]];

export function solveMajor(kind) {
  const dirs = kind === 'q' ? QUEEN_DIRS : ROOK_DIRS;
  const N = 64 * 64 * 64;
  const idx = (wk, x, bk) => (wk * 64 + x) * 64 + bk;
  // White-to-move positions are legal when the black king is not attacked; Black-to-move when
  // the white king is not adjacent (the black king may be in check). x = 64 marks a captured piece.
  const attacked = (wk, x, bk) => near(wk, bk) || sliderAttacks(x, dirs, [wk, bk]).includes(bk);
  const W = new Int16Array(N).fill(-1);   // White to move: moves to mate, -1 unknown
  const B = new Int16Array(N).fill(-1);   // Black to move: White moves to mate after this, -1 unknown
  const legalW = (wk, x, bk) => wk !== x && wk !== bk && x !== bk && !attacked(wk, x, bk);
  const legalB = (wk, x, bk) => wk !== x && wk !== bk && x !== bk && !near(wk, bk);
  const blackMoves = (wk, x, bk) => {
    const out = [];
    for (const t of KSTEPS[bk]) {
      if (t === wk || near(t, wk)) continue;
      if (t === x) { if (!near(x, wk)) out.push({ capture: true }); continue; }
      if (sliderAttacks(x, dirs, [wk, t]).includes(t)) continue;
      out.push({ bk: t });
    }
    return out;
  };
  const whiteMoves = (wk, x, bk) => {
    const out = [];
    for (const t of KSTEPS[wk]) if (t !== x && !near(t, bk)) out.push([t, x]);
    for (const t of sliderAttacks(x, dirs, [wk, bk])) if (t !== wk && t !== bk) out.push([wk, t]);
    return out;
  };
  const bMoves = new Array(N), wMoves = new Array(N);
  for (let wk = 0; wk < 64; wk++) for (let x = 0; x < 64; x++) for (let bk = 0; bk < 64; bk++) {
    const i = idx(wk, x, bk);
    if (legalB(wk, x, bk)) {
      const ms = blackMoves(wk, x, bk);
      bMoves[i] = ms;
      if (!ms.length && attacked(wk, x, bk)) B[i] = 0;   // checkmated
    }
    if (legalW(wk, x, bk)) wMoves[i] = whiteMoves(wk, x, bk);
  }
  for (let n = 1; n < 40; n++) {
    let changed = false;
    for (let i = 0; i < N; i++) {
      if (!wMoves[i] || W[i] >= 0) continue;
      const bk = i & 63;
      if (wMoves[i].some(([wk, x]) => { const v = B[idx(wk, x, bk)]; return v >= 0 && v <= n - 1; })) { W[i] = n; changed = true; }
    }
    for (let i = 0; i < N; i++) {
      if (!bMoves[i] || B[i] >= 0 || !bMoves[i].length) continue;
      const wk = i >> 12, x = (i >> 6) & 63;
      let worst = 0, ok = true;
      for (const m of bMoves[i]) {
        if (m.capture) { ok = false; break; }
        const v = W[idx(wk, x, m.bk)];
        if (v < 0) { ok = false; break; }
        worst = Math.max(worst, v);
      }
      if (ok) { B[i] = worst; changed = true; }
    }
    if (!changed) break;
  }
  return { W, B, idx, dirs };
}

export function solveKpk() {
  // x = pawn square (rank 2..7). Goal: White plays a promotion to a queen that Black cannot take
  // at once and that does not stalemate Black.
  const N = 64 * 64 * 64;
  const idx = (wk, p, bk) => (wk * 64 + p) * 64 + bk;
  const pawnHits = p => [F(p) > 0 ? p + 7 : -1, F(p) < 7 ? p + 9 : -1].filter(s => s >= 0 && s < 64);
  const W = new Int16Array(N).fill(-1), B = new Int16Array(N).fill(-1);
  const legalW = (wk, p, bk) => R(p) >= 1 && R(p) <= 6 && wk !== p && bk !== p && wk !== bk && !near(wk, bk) && !pawnHits(p).includes(bk);
  const legalB = (wk, p, bk) => R(p) >= 1 && R(p) <= 6 && wk !== p && bk !== p && wk !== bk && !near(wk, bk);
  const safeQueen = (wk, q, bk) => {
    if (near(bk, q) && !near(wk, q)) return false;               // the king takes the queen
    const att = sliderAttacks(q, QUEEN_DIRS, [wk, bk]);
    if (att.includes(bk)) return true;                           // check: never stalemate
    return KSTEPS[bk].some(t => t !== wk && t !== q && !near(t, wk) && !sliderAttacks(q, QUEEN_DIRS, [wk, t]).includes(t));
  };
  const wMoves = new Array(N), bMoves = new Array(N);
  for (let wk = 0; wk < 64; wk++) for (let p = 8; p < 56; p++) for (let bk = 0; bk < 64; bk++) {
    const i = idx(wk, p, bk);
    if (legalW(wk, p, bk)) {
      const out = [];
      for (const t of KSTEPS[wk]) if (t !== p && !near(t, bk)) out.push({ to: [t, p] });
      const one = p + 8;
      if (one !== wk && one !== bk) {
        if (R(one) === 7) out.push({ win: safeQueen(wk, one, bk) });
        else {
          out.push({ to: [wk, one] });
          if (R(p) === 1 && p + 16 !== wk && p + 16 !== bk) out.push({ to: [wk, p + 16] });
        }
      }
      wMoves[i] = out;
    }
    if (legalB(wk, p, bk)) {
      const out = [];
      for (const t of KSTEPS[bk]) {
        if (t === wk || near(t, wk) || pawnHits(p).includes(t)) continue;
        if (t === p) { out.push({ capture: true }); continue; }   // the pawn is not next to the white king here
        out.push({ bk: t });
      }
      bMoves[i] = out;
    }
  }
  for (let n = 1; n < 60; n++) {
    let changed = false;
    for (let i = 0; i < N; i++) {
      if (!wMoves[i] || W[i] >= 0) continue;
      const bk = i & 63;
      if (wMoves[i].some(m => (m.win !== undefined ? m.win && n === 1 : (() => { const v = B[idx(m.to[0], m.to[1], bk)]; return v >= 1 && v <= n - 1; })()))) { W[i] = n; changed = true; }
    }
    for (let i = 0; i < N; i++) {
      if (!bMoves[i] || B[i] >= 0) continue;
      const ms = bMoves[i];
      if (!ms.length) continue;                                   // stalemate: never a win
      const wk = i >> 12, p = (i >> 6) & 63;
      let worst = 0, ok = true;
      for (const m of ms) {
        if (m.capture) { ok = false; break; }
        const v = W[idx(wk, p, m.bk)];
        if (v < 0) { ok = false; break; }
        worst = Math.max(worst, v);
      }
      if (ok) { B[i] = worst; changed = true; }
    }
    if (!changed) break;
  }
  return { W, B, idx };
}

const sqIndex = sq => (+sq[1] - 1) * 8 + (sq.charCodeAt(0) - 97);
function endgameSquares(fen, kind) {
  const b = boardOf(fen);
  const find = ch => Object.entries(b).filter(([, x]) => x === ch).map(([s]) => sqIndex(s));
  const wk = find('K'), bk = find('k'), x = find({ kqk: 'Q', krk: 'R', kpk: 'P' }[kind]);
  const total = Object.keys(b).length;
  if (wk.length !== 1 || bk.length !== 1 || x.length !== 1 || total !== 3) return null;
  return { wk: wk[0], x: x[0], bk: bk[0] };
}

// Replays an optimal line with chess.js: White plays a table-optimal move, Black the reply that
// delays the goal longest. Returns the number of White moves until mate / safe promotion.
function playOptimal(fen, kind, table) {
  const c = new Chess(fen);
  let wMovesPlayed = 0;
  for (let guard = 0; guard < 120; guard++) {
    const sq = endgameSquares(c.fen(), kind);
    if (!sq) return { error: `material changed at ${c.fen()}` };
    const here = table.W[table.idx(sq.wk, sq.x, sq.bk)];
    // White: any move whose resulting value is here-1.
    let chosen = null;
    for (const m of c.moves({ verbose: true })) {
      if (m.piece === 'p' && m.promotion && m.promotion !== 'q') continue;
      c.move(m.san);
      let val;
      if (c.isCheckmate()) val = 0;
      else if (m.promotion) val = (c.moves({ verbose: true }).some(r => r.to === m.to) || c.isStalemate()) ? -1 : 0;
      else { const s2 = endgameSquares(c.fen(), kind); val = s2 ? table.B[table.idx(s2.wk, s2.x, s2.bk)] : -1; }
      c.undo();
      if (val >= 0 && val === here - 1) { chosen = m.san; break; }
    }
    if (!chosen) return { error: `no move reaching value ${here - 1} at ${c.fen()}` };
    c.move(chosen);
    wMovesPlayed++;
    if (c.isCheckmate()) return { moves: wMovesPlayed, end: 'mate' };
    if (kind === 'kpk' && /=Q/.test(chosen)) {
      if (c.isStalemate()) return { error: 'promotion stalemates' };
      const to = chosen.match(/([a-h][1-8])=Q/)[1];
      if (c.moves({ verbose: true }).some(r => r.to === to)) return { error: 'queen can be taken' };
      return { moves: wMovesPlayed, end: 'queen' };
    }
    // Black: the reply that keeps the largest value.
    let worst = null, worstVal = -1;
    for (const r of c.moves({ verbose: true })) {
      c.move(r.san);
      const s2 = endgameSquares(c.fen(), kind);
      const v = s2 ? table.W[table.idx(s2.wk, s2.x, s2.bk)] : -1;
      c.undo();
      if (v < 0) return { error: `black escapes with ${r.san} at ${c.fen()}` };
      if (v > worstVal) { worstVal = v; worst = r.san; }
    }
    if (!worst) return { error: `black has no move at ${c.fen()}` };
    c.move(worst);
  }
  return { error: 'line too long' };
}

export function checkEndgames(data, { sample = Infinity, tables = {} } = {}) {
  const errs = [];
  const stats = {};
  for (const kind of ['kqk', 'krk', 'kpk']) {
    const list = Array.isArray(data?.[kind]) ? data[kind] : [];
    if (!list.length) { errs.push(`${kind}: empty`); continue; }
    const table = tables[kind] || (tables[kind] = kind === 'kpk' ? solveKpk() : solveMajor(kind[1]));
    const seen = new Set();
    let max = 0;
    list.forEach((e, i) => {
      const where = `${kind}[${i}] ${e?.fen}`;
      if (seen.has(e.fen)) errs.push(`${where}: duplicate`);
      seen.add(e.fen);
      let c;
      try { c = new Chess(e.fen); } catch (err) { errs.push(`${where}: ${err.message}`); return; }
      if (c.fen() !== e.fen) errs.push(`${where}: not in chess.js normal form`);
      if (c.turn() !== 'w') errs.push(`${where}: Black to move`);
      errs.push(...positionProblems(e.fen).map(s => `${where}: ${s}`));
      const sq = endgameSquares(e.fen, kind);
      if (!sq) { errs.push(`${where}: wrong material`); return; }
      if (near(sq.wk, sq.bk)) errs.push(`${where}: kings touch`);
      if (kind === 'kpk' && (F(sq.x) === 0 || F(sq.x) === 7)) errs.push(`${where}: rook pawn`);
      const v = table.W[table.idx(sq.wk, sq.x, sq.bk)];
      if (!(v > 0)) errs.push(`${where}: not a win (table ${v})`);
      else if (v !== e.moves) errs.push(`${where}: moves ${e.moves}, table says ${v}`);
      if (kind !== 'kpk' && v === 1) errs.push(`${where}: mate in one`);
      max = Math.max(max, v);
      if (i < sample) {
        const r = playOptimal(e.fen, kind, table);
        if (r.error) errs.push(`${where}: ${r.error}`);
        else if (r.moves !== e.moves) errs.push(`${where}: optimal line took ${r.moves} moves`);
      }
    });
    let tableMax = 0;
    for (let i = 0; i < table.W.length; i++) if (table.W[i] > tableMax) tableMax = table.W[i];
    stats[kind] = { count: list.length, maxInData: max, maxInTable: tableMax };
  }
  return { errs, stats };
}

// ------------------------------------------------------------------------------------------------
// Openings
// ------------------------------------------------------------------------------------------------
export async function checkOpenings() {
  const errs = [];
  const { OPENINGS, bookMoves } = await import('../src/data/openings.js');
  const ids = new Set(), seqs = new Set();
  for (const o of OPENINGS) {
    if (ids.has(o.id)) errs.push(`duplicate opening id ${o.id}`);
    ids.add(o.id);
    if (!o.name || typeof o.name !== 'string') errs.push(`${o.id}: no name`);
    if (o.moves.length < 8 || o.moves.length > 20) errs.push(`${o.id}: ${o.moves.length} plies`);
    const k = o.moves.join(' ');
    if (seqs.has(k)) errs.push(`${o.id}: duplicate line`);
    seqs.add(k);
    const r = replay(STANDARD, o.moves);
    if (!r.ok) errs.push(`${o.id}: ${r.error}`);
    // Every move of the line is offered by bookMoves at its position.
    const c = new Chess();
    for (const san of o.moves) {
      const book = bookMoves(c.fen());
      if (!book.includes(san)) { errs.push(`${o.id}: bookMoves misses ${san}`); break; }
      c.move(san);
    }
  }
  return { errs, count: OPENINGS.length };
}

// ------------------------------------------------------------------------------------------------
// CLI
// ------------------------------------------------------------------------------------------------
// PUZZLES_JSON / ENDGAMES_JSON may name other files (for checking generator output).
export function loadData() {
  const read = (env, f) => JSON.parse(fs.readFileSync(process.env[env] || new URL(`../src/data/${f}`, import.meta.url), 'utf8'));
  return { puzzles: read('PUZZLES_JSON', 'puzzles.json'), endgames: read('ENDGAMES_JSON', 'endgames.json') };
}

async function main() {
  const args = process.argv.slice(2);
  const quick = args.includes('--quick'), noEngine = args.includes('--no-engine');
  const { puzzles, endgames } = loadData();
  let bad = 0;
  const report = (title, errs) => {
    console.log(`${errs.length ? 'FAIL' : 'ok  '} ${title}${errs.length ? ` (${errs.length})` : ''}`);
    for (const e of errs.slice(0, 40)) console.log(`       ${e}`);
    bad += errs.length;
  };
  const op = await checkOpenings();
  report(`openings: ${op.count} lines replay, bookMoves covers them`, op.errs);

  if (puzzles.version !== 1) report('puzzles.json version', ['version is not 1']);
  const ids = new Set();
  const dup = [];
  for (const set of SET_IDS) for (const p of puzzles.sets?.[set] || []) { if (ids.has(p.id)) dup.push(p.id); ids.add(p.id); }
  report('puzzle ids are unique', dup.map(d => `duplicate ${d}`));
  for (const set of SET_IDS) {
    const list = puzzles.sets?.[set] || [];
    const errs = [];
    const t0 = Date.now();
    for (const p of list) {
      for (const e of checkPuzzle(p, set)) errs.push(`${p.id}: ${e}`);
      if (p.goal === 'win' && !noEngine) {
        const r = await checkWin(p, quick ? 7 : 9);
        for (const e of r.errs) errs.push(`${p.id}: ${e}`);
      }
    }
    errs.push(...checkSetRules(set, list));
    const levels = {};
    for (const p of list) levels[p.level] = (levels[p.level] || 0) + 1;
    const sides = { w: 0, b: 0 };
    for (const p of list) sides[p.fen.split(' ')[1]]++;
    report(`${set}: ${list.length} puzzles, levels ${JSON.stringify(levels)}, White/Black to move ${sides.w}/${sides.b} (${((Date.now() - t0) / 1000).toFixed(1)} s)`, errs);
  }
  const eg = checkEndgames(endgames, { sample: quick ? 10 : Infinity });
  report(`endgames: ${Object.entries(eg.stats).map(([k, s]) => `${k} ${s.count} (max ${s.maxInData}, table max ${s.maxInTable})`).join(', ')}`, eg.errs);
  console.log(bad ? `\n${bad} problem(s)` : '\nall checks passed');
  process.exitCode = bad ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
