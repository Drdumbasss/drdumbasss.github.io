// Pure question generators and answer checkers for the drills (no DOM).
// Every generator takes an rng (() => number in [0, 1)), Math.random by default, so tests can
// seed it with mulberry32(). Squares are strings 'a1'..'h8'; piece maps use Board codes
// ({ e4: 'wP', g8: 'bK' }).
import { Chess } from 'chess.js';
import {
  SQUARES, fileIdx, rankIdx, sqName, isSquare, isLight, colorName, sameDiagonal,
  DIRS, DIAGONAL_DIRS, ray, between, knightMoves, kingMoves, isKnightJump, knightPath,
  emptyBoardReach,
} from '../lib/squares.js';

const R = Math.random;

// ---------- small random helpers ----------
export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export const rint = (rng, lo, hi) => lo + Math.floor(rng() * (hi - lo + 1));
export const rpick = (rng, arr) => arr[Math.floor(rng() * arr.length)];
// Weighted pick from [[value, weight], ...]
export function wpick(rng, pairs) {
  const total = pairs.reduce((s, p) => s + p[1], 0);
  let x = rng() * total;
  for (const [v, w] of pairs) { x -= w; if (x < 0) return v; }
  return pairs[pairs.length - 1][0];
}
export const rsquare = (rng = R) => SQUARES[Math.floor(rng() * 64)];
// A random square that is not in `avoid`.
export function newSquare(rng = R, avoid = []) {
  let s;
  do s = rsquare(rng); while (avoid.includes(s));
  return s;
}

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
export function andList(items) {
  if (items.length <= 1) return items.join('');
  return items.slice(0, -1).join(', ') + ' and ' + items[items.length - 1];
}
export const pathText = path => path.join(' → ');
const absDelta = (a, b) => [Math.abs(fileIdx(a) - fileIdx(b)), Math.abs(rankIdx(a) - rankIdx(b))];

// ---------- square colour ----------
export function explainColor(sq) {
  const f = fileIdx(sq) + 1, r = rankIdx(sq) + 1, s = f + r, light = s % 2 === 1;
  return `${sq} is ${light ? 'light' : 'dark'}: ${sq[0]} is file ${f}, and ${f} + ${r} = ${s} is ${light ? 'odd' : 'even'}.`;
}
export function squareColorQ(rng = R, avoid = []) {
  const sq = newSquare(rng, avoid);
  return { sq, answer: colorName(sq), explain: explainColor(sq) };
}

// ---------- same diagonal ----------
// kind: 'yes' | 'near' (two files or ranks off a diagonal, same colour: b2 and g5)
//     | 'near-1' (one file or rank off: different colours) | 'colour' (same colour) | 'random'
// Squares on one diagonal always share a colour, so most no-cases are same-colour squares
// too: the colour alone must not give the answer away.
export function sameDiagonalQ(rng = R, prev = null) {
  const want = rng() < 0.5;
  for (let i = 0; i < 1000; i++) {
    const a = rsquare(rng);
    let b, kind;
    if (want) {
      const r = ray(a, rpick(rng, DIAGONAL_DIRS));
      if (!r.length) continue;
      b = rpick(rng, r); kind = 'yes';
    } else {
      kind = wpick(rng, [['near', 55], ['near-1', 20], ['colour', 15], ['random', 10]]);
      if (kind === 'near' || kind === 'near-1') {
        const r = ray(a, rpick(rng, DIAGONAL_DIRS));
        if (!r.length) continue;
        const c = rpick(rng, r), k = kind === 'near' ? 2 : 1;
        const [df, dr] = rpick(rng, [[k, 0], [-k, 0], [0, k], [0, -k]]);
        b = sqName(fileIdx(c) + df, rankIdx(c) + dr);
        if (b && Math.max(...absDelta(a, b)) < 2) continue; // keep near misses a real test
      } else if (kind === 'colour') {
        b = rsquare(rng);
        if (isLight(a) !== isLight(b)) continue;
      } else b = rsquare(rng);
      if (!b || b === a || sameDiagonal(a, b)) continue;
    }
    if (prev && prev.a === a && prev.b === b) continue;
    return { a, b, answer: want, kind, explain: explainDiagonal(a, b) };
  }
  return { a: 'b2', b: 'g7', answer: true, kind: 'yes', explain: explainDiagonal('b2', 'g7') };
}
export function explainDiagonal(a, b) {
  const [df, dr] = absDelta(a, b);
  if (df === 0) return `${a} and ${b} are on the same file, so no.`;
  if (dr === 0) return `${a} and ${b} are on the same rank, so no.`;
  return `${a} to ${b} is ${plural(df, 'file')} and ${plural(dr, 'rank')}, so ${df === dr ? 'yes' : 'no'}.`;
}

// ---------- diagonal end ----------
export const DIR_WORDS = {
  'up-right': 'up and to the right', 'up-left': 'up and to the left',
  'down-right': 'down and to the right', 'down-left': 'down and to the left',
};
export function diagonalEndQ(rng = R, prev = null) {
  for (let i = 0; i < 1000; i++) {
    const from = rsquare(rng), dir = rpick(rng, DIAGONAL_DIRS);
    const path = ray(from, dir);
    if (!path.length) continue;                       // start already on that edge
    if (path.length === 1 && rng() < 0.6) continue;   // one-step answers: fewer of them
    if (prev && prev.from === from && prev.dir === dir) continue;
    return { from, dir, words: DIR_WORDS[dir], answer: path[path.length - 1], path };
  }
  return { from: 'c1', dir: 'up-right', words: DIR_WORDS['up-right'], answer: 'h6', path: ray('c1', 'up-right') };
}
export function explainDiagonalEnd(q) {
  return `${pathText([q.from, ...q.path])}. The diagonal stops at ${q.answer}.`;
}

// ---------- knight jump ----------
// No-cases are near misses: two squares diagonally, adjacent squares, same-colour squares and
// other short distances that are not an L. A knight always changes colour, so half of the
// no-cases are on different colours: the colour rule helps but does not answer everything.
const KNIGHT_NEAR = [
  // same colour: 14
  [[2, 2], 5], [[1, 1], 3], [[2, 0], 2], [[0, 2], 2], [[3, 1], 1], [[1, 3], 1],
  // different colours: 14
  [[1, 0], 3], [[0, 1], 3], [[3, 0], 2], [[0, 3], 2], [[3, 2], 2], [[2, 3], 2],
];
export function knightJumpKind(a, b) {
  const [df, dr] = absDelta(a, b);
  if ((df === 1 && dr === 2) || (df === 2 && dr === 1)) return 'yes';
  if (df === 2 && dr === 2) return 'diagonal-2';
  if (df <= 1 && dr <= 1) return 'adjacent';
  if ((df + dr) % 2 === 0) return 'same-colour';
  return 'other';
}
export function knightJumpQ(rng = R, prev = null) {
  const want = rng() < 0.5;
  for (let i = 0; i < 1000; i++) {
    const a = rsquare(rng);
    let b;
    if (want) b = rpick(rng, knightMoves(a));
    else {
      const [dx, dy] = wpick(rng, KNIGHT_NEAR);
      b = sqName(fileIdx(a) + dx * (rng() < 0.5 ? -1 : 1), rankIdx(a) + dy * (rng() < 0.5 ? -1 : 1));
      if (!b || b === a || isKnightJump(a, b)) continue;
    }
    if (prev && prev.a === a && prev.b === b) continue;
    return { a, b, answer: want, kind: knightJumpKind(a, b), explain: explainKnightJump(a, b) };
  }
  return { a: 'e4', b: 'f6', answer: true, kind: 'yes', explain: explainKnightJump('e4', 'f6') };
}
export function explainKnightJump(a, b) {
  const [df, dr] = absDelta(a, b);
  if (isKnightJump(a, b)) return `${a} to ${b} is ${plural(df, 'file')} and ${plural(dr, 'rank')}: an L, so yes.`;
  const tail = isLight(a) === isLight(b) ? ' Both squares are the same colour, and a knight always changes colour.' : '';
  // up = towards rank 8, as everywhere in the drills (White's view)
  if (df === 0) return `${a} to ${b} is ${plural(dr, 'rank')} straight ${rankIdx(b) > rankIdx(a) ? 'up' : 'down'} the file, not 2 and 1, so no.${tail}`;
  if (dr === 0) return `${a} to ${b} is ${plural(df, 'file')} along the rank, not 2 and 1, so no.${tail}`;
  return `${a} to ${b} is ${plural(df, 'file')} and ${plural(dr, 'rank')}, not 2 and 1, so no.${tail}`;
}

// ---------- knight distance ----------
const distCache = new Map();
// Knight distances from `a` to every square (BFS), cached.
export function knightDistances(a) {
  let d = distCache.get(a);
  if (d) return d;
  d = { [a]: 0 };
  const q = [a];
  for (let i = 0; i < q.length; i++) for (const n of knightMoves(q[i])) if (d[n] === undefined) { d[n] = d[q[i]] + 1; q.push(n); }
  distCache.set(a, d);
  return d;
}
const CORNERS = ['a1', 'h1', 'a8', 'h8'];
function cornerPair(rng) {
  const c = rpick(rng, CORNERS);
  const fx = c[0] === 'a' ? 1 : -1, fy = c[1] === '1' ? 1 : -1;
  const kind = wpick(rng, [['diag', 4], ['near', 4], ['far', 2]]);
  let b;
  if (kind === 'diag') b = sqName(fileIdx(c) + fx, rankIdx(c) + fy);
  else if (kind === 'near') b = sqName(fileIdx(c) + fx * rint(rng, 0, 2), rankIdx(c) + fy * rint(rng, 0, 2));
  else b = rpick(rng, CORNERS.filter(x => x !== c));
  if (!b || b === c) return null;
  return rng() < 0.5 ? [c, b] : [b, c];
}
// Mixes corner cases (a1 → b2 takes four moves) with pairs drawn by distance, so that every
// answer from 1 to 6 comes up and guessing "3" does not pay.
export function knightDistanceQ(rng = R, prev = null) {
  for (let i = 0; i < 1000; i++) {
    let a, b, kind;
    if (rng() < 0.28) {
      const p = cornerPair(rng);
      if (!p) continue;
      [a, b] = p; kind = 'corner';
    } else {
      const want = wpick(rng, [[1, 10], [2, 22], [3, 26], [4, 24], [5, 12], [6, 6]]);
      a = rsquare(rng);
      const d = knightDistances(a);
      const bs = SQUARES.filter(s => d[s] === want);
      if (!bs.length) continue;
      b = rpick(rng, bs); kind = 'random';
    }
    if (prev && prev.a === a && prev.b === b) continue;
    const answer = knightDistances(a)[b];
    return { a, b, answer, path: knightPath(a, b), kind };
  }
  return { a: 'a1', b: 'b2', answer: 4, path: knightPath('a1', 'b2'), kind: 'corner' };
}
export function explainKnightDistance(q) {
  return `${q.a} to ${q.b} takes ${plural(q.answer, 'move')}, for example ${pathText(q.path)}.`;
}

// ---------- knight route ----------
export function knightRouteQ(rng = R, prev = null) {
  for (let i = 0; i < 1000; i++) {
    const n = wpick(rng, [[2, 30], [3, 45], [4, 25]]);
    const a = rsquare(rng);
    const d = knightDistances(a);
    const bs = SQUARES.filter(s => d[s] === n);
    if (!bs.length) continue;
    const b = rpick(rng, bs);
    if (prev && prev.a === a && prev.b === b) continue;
    return { a, b, n, path: knightPath(a, b) };
  }
  return { a: 'b1', b: 'e4', n: 3, path: knightPath('b1', 'e4') };
}

// Read a typed route: squares separated by spaces, commas or dashes ("c3 d5 e3", "b1-c3-d5"),
// also "c3d5e3" and "Nc3 Nd5". → { ok:true, squares } | { ok:false, message }
export function parseRoute(text) {
  const raw = String(text || '').toLowerCase().trim();
  if (!raw) return { ok: false, message: 'Type the squares the knight lands on, for example c3 d5 e3.' };
  const tokens = raw.split(/[\s,;:./\-–—>→]+/).filter(Boolean);
  const squares = [];
  for (const t0 of tokens) {
    const t = t0.replace(/^n(?=[a-h][1-8])/, '');
    if (!/^([a-h][1-8])+$/.test(t)) return { ok: false, message: `“${t0}” is not a square. Use squares like c3 or e4.` };
    squares.push(...t.match(/[a-h][1-8]/g));
  }
  return { ok: true, squares };
}

// Check a typed route from a to b that must take exactly n (the minimum) knight moves.
// → { format:true, message }  input could not be read (not counted as an answer)
// | { ok:true, squares }       squares = the hops after the start square
// | { ok:false, reason, squares }
export function checkKnightRoute(a, b, n, text) {
  const p = parseRoute(text);
  if (!p.ok) return { format: true, message: p.message };
  let hops = p.squares;
  if (hops[0] === a) hops = hops.slice(1);                     // start square is optional
  if (!hops.length) return { format: true, message: `Type the squares after ${a}, ending on ${b}.` };
  let cur = a;
  for (const s of hops) {
    if (s === cur) return { ok: false, squares: hops, reason: `${s} is listed twice in a row; every square should be a new jump.` };
    if (!isKnightJump(cur, s)) return { ok: false, squares: hops, reason: `${cur} to ${s} is not a knight move.` };
    cur = s;
  }
  if (cur !== b) return { ok: false, squares: hops, reason: `Your route ends on ${cur}, not ${b}.` };
  if (hops.length !== n) return { ok: false, squares: hops, reason: `That route takes ${plural(hops.length, 'move')}; the shortest takes ${n}.` };
  return { ok: true, squares: hops };
}

// =====================================================================================
// Line of sight: small legal positions described in words, with yes/no questions.
// Answers come from chess.js; explanations from the board geometry below. A question is
// only used when both agree (`losStats.mismatch` counts disagreements; tests expect 0).
// =====================================================================================
export const WORD = { k: 'king', q: 'queen', r: 'rook', b: 'bishop', n: 'knight', p: 'pawn' };
const PLURAL = { k: 'kings', q: 'queens', r: 'rooks', b: 'bishops', n: 'knights', p: 'pawns' };
const COLOUR = { w: 'white', b: 'black' };
const SIDE = { w: 'White', b: 'Black' };
const ORD = ['1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th'];
const ORTHO = ['up', 'down', 'left', 'right'];
const SLIDES = { r: ORTHO, b: DIAGONAL_DIRS, q: Object.keys(DIRS) };
export const other = c => (c === 'w' ? 'b' : 'w');
const typeOf = code => code[1].toLowerCase();
const pn = (map, sq) => `${COLOUR[map[sq][0]]} ${WORD[typeOf(map[sq])]}`;   // 'white rook'
const bySquare = (a, b) => fileIdx(a) - fileIdx(b) || rankIdx(a) - rankIdx(b);

export function placement(map) {
  const rows = [];
  for (let r = 7; r >= 0; r--) {
    let row = '', empty = 0;
    for (let f = 0; f < 8; f++) {
      const p = map[sqName(f, r)];
      if (!p) { empty++; continue; }
      if (empty) { row += empty; empty = 0; }
      row += p[0] === 'w' ? p[1].toUpperCase() : p[1].toLowerCase();
    }
    rows.push(row + (empty || ''));
  }
  return rows.join('/');
}
export const toFen = (map, turn) => `${placement(map)} ${turn} - - 0 1`;
export const kingSquare = (map, c) => Object.keys(map).find(s => map[s] === c + 'K');

// "White: king g1, rooks a1 and f1, pawns f2, g2 and h2." (pieces K Q R B N P, squares a→h)
export function describePosition(map, turn) {
  const side = c => {
    const groups = {};
    for (const [sq, code] of Object.entries(map)) if (code[0] === c) (groups[typeOf(code)] ||= []).push(sq);
    const parts = [];
    for (const t of ['k', 'q', 'r', 'b', 'n', 'p']) {
      const list = (groups[t] || []).sort(bySquare);
      if (list.length === 1) parts.push(`${WORD[t]} ${list[0]}`);
      else if (list.length > 1) parts.push(`${PLURAL[t]} ${andList(list)}`);
    }
    return `${SIDE[c]}: ${parts.join(', ')}.`;
  };
  const white = side('w'), black = side('b'), toMove = `${SIDE[turn]} to move.`;
  return { white, black, toMove, text: `${white} ${black} ${toMove}` };
}

// ----- geometry with blockers (independent of chess.js) -----
export function pawnAttacks(color, sq) {
  const dr = color === 'w' ? 1 : -1;
  return [-1, 1].map(df => sqName(fileIdx(sq) + df, rankIdx(sq) + dr)).filter(Boolean);
}
// Direction name from a to b when they share a file, rank or diagonal, else null.
export function dirBetween(a, b) {
  if (a === b) return null;
  const df = fileIdx(b) - fileIdx(a), dr = rankIdx(b) - rankIdx(a);
  if (df !== 0 && dr !== 0 && Math.abs(df) !== Math.abs(dr)) return null;
  return Object.keys(DIRS).find(k => DIRS[k][0] === Math.sign(df) && DIRS[k][1] === Math.sign(dr));
}
export function lineName(a, b) {
  if (fileIdx(a) === fileIdx(b)) return `the ${a[0]}-file`;
  if (rankIdx(a) === rankIdx(b)) return `the ${ORD[rankIdx(a)]} rank`;
  const [x, y] = [a, b].sort(bySquare);
  return `the ${x}–${y} diagonal`;
}
// Does the piece on `from` attack `to` (blockers count)? → { yes, kind, blocker? }
//   kind: 'jump' | 'step' | 'pawn' | 'line' (slider, clear or wrong direction) | 'blocked'
export function attackInfo(map, from, to) {
  const code = map[from], c = code[0], t = typeOf(code);
  if (from === to) return { yes: false, kind: 'same' };
  if (t === 'n') return { yes: isKnightJump(from, to), kind: 'jump' };
  if (t === 'k') return { yes: kingMoves(from).includes(to), kind: 'step' };
  if (t === 'p') return { yes: pawnAttacks(c, from).includes(to), kind: 'pawn' };
  const d = dirBetween(from, to);
  if (!d || !SLIDES[t].includes(d)) return { yes: false, kind: 'line' };
  const blocker = between(from, to).find(s => map[s]);
  return blocker ? { yes: false, kind: 'blocked', blocker } : { yes: true, kind: 'line' };
}
export const attackersOf = (map, sq, color) =>
  Object.keys(map).filter(s => map[s][0] === color && attackInfo(map, s, sq).yes);

// Ignoring king safety, can the piece on x go to y? → { ok, why, blocker? }
export function pseudoMove(map, x, y) {
  const code = map[x], c = code[0], t = typeOf(code);
  if (x === y) return { ok: false, why: 'shape' };
  if (map[y] && map[y][0] === c) return { ok: false, why: 'own' };
  if (t === 'p') {
    const dir = c === 'w' ? 1 : -1, f = fileIdx(x), r = rankIdx(x);
    const one = sqName(f, r + dir), two = sqName(f, r + 2 * dir);
    if (y === one) return map[y] ? { ok: false, why: 'pawn-blocked', blocker: y } : { ok: true, why: 'push' };
    if (y === two && r === (c === 'w' ? 1 : 6)) {
      if (map[one]) return { ok: false, why: 'pawn-blocked', blocker: one };
      if (map[y]) return { ok: false, why: 'pawn-blocked', blocker: y };
      return { ok: true, why: 'push2' };
    }
    if (pawnAttacks(c, x).includes(y)) return map[y] ? { ok: true, why: 'capture' } : { ok: false, why: 'pawn-diagonal' };
    return { ok: false, why: 'pawn-shape' };
  }
  const a = attackInfo(map, x, y);   // knights, kings (no castling here) and sliders move as they attack
  if (a.yes) return { ok: true, why: map[y] ? 'capture' : 'move' };
  return a.kind === 'blocked' ? { ok: false, why: 'blocked', blocker: a.blocker } : { ok: false, why: 'shape' };
}
export function applyMove(map, x, y) {
  const m = { ...map };
  let code = m[x];
  delete m[x];
  if (typeOf(code) === 'p' && (y[1] === '8' || y[1] === '1')) code = code[0] + 'Q';
  m[y] = code;
  return m;
}
// Full legality of x → y by geometry. → { ok, why, blocker?, attackers? }
export function legalInfo(map, x, y) {
  const p = pseudoMove(map, x, y);
  if (!p.ok) return p;
  const c = map[x][0], after = applyMove(map, x, y);
  const att = attackersOf(after, kingSquare(after, c), other(c));
  if (att.length) return { ok: false, why: 'king', attackers: att };
  return p;
}
// Is the piece on x pinned to its own king (an enemy slider behind it on the line to the king)?
export function pinInfo(map, x) {
  const c = map[x][0], king = kingSquare(map, c);
  const d = dirBetween(king, x);
  if (!d) return { yes: false, why: 'not-aligned', king };
  const shield = between(king, x).find(s => map[s]);
  if (shield) return { yes: false, why: 'shielded', king, shield };
  const behind = ray(x, d).find(s => map[s]);
  if (!behind) return { yes: false, why: 'nothing-behind', king };
  if (map[behind][0] === c) return { yes: false, why: 'own-behind', king, behind };
  if (!(SLIDES[typeOf(map[behind])] || []).includes(d)) return { yes: false, why: 'wrong-mover', king, behind };
  return { yes: true, king, pinner: behind };
}
export function checkInfo(map, color) {
  const king = kingSquare(map, color), opp = other(color);
  const attackers = attackersOf(map, king, opp);
  const near = Object.keys(map).filter(s => map[s][0] === opp).map(s => ({ s, a: attackInfo(map, s, king) }));
  return {
    yes: attackers.length > 0, king, attackers,
    blocked: near.filter(o => o.a.kind === 'blocked'),
    // enemy pieces on a line with the king that do not move along it (a bishop on the file…)
    offline: near.filter(o => o.a.kind === 'line' && dirBetween(o.s, king) && !o.a.yes).map(o => o.s),
    // enemy knights close by that are not a jump away; enemy pawns standing right in front
    knights: near.filter(o => o.a.kind === 'jump' && Math.max(...absDelta(o.s, king)) <= 2).map(o => o.s),
    pawns: near.filter(o => o.a.kind === 'pawn' && Math.max(...absDelta(o.s, king)) <= 1).map(o => o.s),
  };
}

// ----- ground truth from chess.js -----
export function chessPinned(fen, x) {
  const chess = new Chess(fen);
  const c = chess.get(x).color;
  const king = chess.findPiece({ type: 'k', color: c })[0];
  const before = chess.attackers(king, other(c));
  chess.remove(x);
  const after = chess.attackers(king, other(c));
  return after.some(s => !before.includes(s));
}

// Is this a sensible legal position? Returns a chess.js instance or null.
//  - one king each, not touching; no pawns on the first or last rank
//  - the side not to move is not in check; the side to move has at most one checker
//  - a checking pawn must have just stepped forward (not on its start rank, square behind empty)
//  - no white pawn beside a black pawn on the 5th rank (or black beside white on the 4th):
//    en passant would depend on the previous move, which a description cannot show
//  - the side to move has a legal move (no mates or stalemates)
export function legalChess(map, turn) {
  const codes = Object.values(map);
  if (codes.filter(p => p === 'wK').length !== 1 || codes.filter(p => p === 'bK').length !== 1) return null;
  const wk = kingSquare(map, 'w'), bk = kingSquare(map, 'b');
  if (kingMoves(wk).includes(bk)) return null;
  for (const [s, code] of Object.entries(map)) {
    if (code[1] !== 'P') continue;
    if (s[1] === '1' || s[1] === '8') return null;
    const rank = code[0] === 'w' ? '5' : '4', foe = code[0] === 'w' ? 'bP' : 'wP';
    if (s[1] === rank && [-1, 1].some(df => map[sqName(fileIdx(s) + df, rankIdx(s))] === foe)) return null;
  }
  let chess;
  try { chess = new Chess(toFen(map, turn)); } catch { return null; }
  const opp = other(turn);
  if (chess.isAttacked(kingSquare(map, opp), turn)) return null;
  const checkers = chess.attackers(kingSquare(map, turn), opp);
  if (checkers.length > 1) return null;
  if (checkers.length === 1 && map[checkers[0]][1] === 'P') {
    const s = checkers[0], w = map[s][0] === 'w';
    const back = sqName(fileIdx(s), rankIdx(s) + (w ? -1 : 1));
    if (s[1] === (w ? '2' : '7') || !back || map[back]) return null;
  }
  if (!chess.moves().length) return null;
  return chess;
}

const EXTRA_POOL = [['Q', 2], ['R', 3], ['B', 3], ['N', 3], ['P', 3]];
function placeRandom(rng, map, code) {
  for (let i = 0; i < 64; i++) {
    const s = rsquare(rng);
    if (map[s]) continue;
    if (code[1] === 'P' && (s[1] === '1' || s[1] === '8')) continue;
    map[s] = code;
    return s;
  }
  return null;
}
function randomExtra(rng, map, colors = ['w', 'b']) {
  const c = rpick(rng, colors);
  let t = wpick(rng, EXTRA_POOL);
  if (t === 'Q' && Object.values(map).includes(c + 'Q')) t = 'R';
  return placeRandom(rng, map, c + t);
}
// Put the missing king(s) somewhere, then `extras` random pieces, avoiding `keepClear` squares.
function fillPosition(rng, map, extras, keepClear = []) {
  const blocked = new Set(keepClear);
  for (const c of ['w', 'b']) {
    if (kingSquare(map, c)) continue;
    for (let i = 0; i < 64 && !kingSquare(map, c); i++) {
      const s = rsquare(rng);
      if (!map[s] && !blocked.has(s)) map[s] = c + 'K';
    }
  }
  for (let i = 0; i < extras; i++) {
    for (let j = 0; j < 20; j++) {
      const s = randomExtra(rng, map);
      if (!s) break;
      if (!blocked.has(s)) break;
      delete map[s];
    }
  }
  return map;
}
function randomPosition(rng, extras) {
  for (let i = 0; i < 200; i++) {
    const map = fillPosition(rng, {}, extras);
    const turn = rpick(rng, ['w', 'b']);
    const chess = legalChess(map, turn);
    if (chess) return { map, turn, chess };
  }
  return null;
}
// Squares from which a piece of this type and colour attacks sq on an empty board.
function sourcesAttacking(type, color, sq) {
  if (type === 'p') {
    const dr = color === 'w' ? -1 : 1;
    return [-1, 1].map(df => sqName(fileIdx(sq) + df, rankIdx(sq) + dr)).filter(s => s && s[1] !== '1' && s[1] !== '8');
  }
  return emptyBoardReach(type, sq);
}

const chebyshev = (a, b) => Math.max(...absDelta(a, b));

// --- question: does X attack Y? ---
function attackQ(rng, want) {
  const pos = randomPosition(rng, rint(rng, 2, 4));
  if (!pos) return null;
  const { map, turn, chess } = pos;
  // Pinned pieces still attack, but asking about them invites confusion: skip them.
  const xs = Object.keys(map).filter(s => typeOf(map[s]) !== 'k' && !pinInfo(map, s).yes);
  if (!xs.length) return null;
  const x = wpick(rng, xs.map(s => [s, 'qrb'.includes(typeOf(map[s])) ? 4 : 2]));
  const c = map[x][0], t = typeOf(map[x]);
  const truth = y => chess.attackers(y, c).includes(x);
  const okY = y => y !== x && map[y] !== c + 'K';
  let pool;
  if (want) {
    const att = SQUARES.filter(y => okY(y) && truth(y));
    if (!att.length) return null;
    const pieces = att.filter(y => map[y]), far = att.filter(y => chebyshev(x, y) >= 2);
    pool = pieces.length && rng() < 0.45 ? pieces : far.length && rng() < 0.8 ? far : att;
  } else {
    const reach = t === 'p' ? pawnAttacks(c, x) : emptyBoardReach(t, x);
    const no = y => okY(y) && !truth(y);
    const blocked = reach.filter(no);
    const fwd = t === 'p' ? [sqName(fileIdx(x), rankIdx(x) + (c === 'w' ? 1 : -1))].filter(y => y && no(y)) : [];
    const pieces = Object.keys(map).filter(no);
    const near = SQUARES.filter(y => no(y) && chebyshev(x, y) >= 2 && reach.some(r => kingMoves(r).includes(y)));
    const pools = [[blocked, 6], [fwd, 4], [pieces, 2], [near, 3]].filter(p => p[0].length);
    if (!pools.length) return null;
    pool = wpick(rng, pools);
  }
  const y = rpick(rng, pool);
  const answer = truth(y);
  if (answer !== want) return null;

  let obj = y, verb = 'attack';
  if (map[y]) { obj = `the ${pn(map, y)} on ${y}`; if (map[y][0] === c) verb = 'defend'; }
  const text = `Does the ${pn(map, x)} on ${x} ${verb} ${obj}?`;

  const info = attackInfo(map, x, y);
  let why;
  // Sentences start with a capital or a square name (squares stay lower case).
  if (t === 'n') why = info.yes ? `${x} to ${y} is a knight jump.` : `${x} to ${y} is not a knight jump.`;
  else if (t === 'k') why = info.yes ? `${y} is next to the king.` : 'A king only reaches the squares next to it.';
  else if (t === 'p') why = `${info.yes ? 'A' : 'Pawns attack diagonally forward: a'} ${COLOUR[c]} pawn on ${x} attacks ${andList(pawnAttacks(c, x))}.`;
  else if (info.kind === 'blocked') why = `The ${pn(map, info.blocker)} on ${info.blocker} is in the way.`;
  else if (info.yes) why = `Nothing stands between ${x} and ${y} on ${lineName(x, y)}.`;
  else why = t === 'r' ? `A rook moves along files and ranks, and ${x} and ${y} share neither.`
    : t === 'b' ? `A bishop moves diagonally, and ${x} and ${y} are not on the same diagonal.`
      : `A queen moves along files, ranks and diagonals, and ${x} and ${y} share none of them.`;
  const marks = [[x, 'sel'], [y, 'hint']];
  if (info.blocker) marks.push([info.blocker, 'path']);
  return {
    type: 'attack', map, turn, answer, geometry: info.yes, text,
    explain: `${info.yes ? 'Yes' : 'No'}. ${why}`,
    show: { marks, arrows: [[x, y, info.yes ? 'good' : 'bad']] },
  };
}

// --- question: is the king of the side to move in check? ---
function checkQ(rng, want) {
  const turn = rpick(rng, ['w', 'b']), opp = other(turn);
  const map = {};
  const k = rsquare(rng);
  map[k] = turn + 'K';
  const keep = [];
  if (want) {
    const T = wpick(rng, [['q', 2], ['r', 3], ['b', 3], ['n', 3], ['p', 1]]);
    const srcs = sourcesAttacking(T, opp, k);
    if (!srcs.length) return null;
    const s = rpick(rng, srcs);
    if (map[s]) return null;
    map[s] = opp + T.toUpperCase();
    keep.push(...between(s, k));
  } else {
    const kind = wpick(rng, [['blocked', 5], ['wrong-line', 2], ['knight', 2], ['pawn', 1]]);
    if (kind === 'blocked') {
      const T = wpick(rng, [['q', 2], ['r', 3], ['b', 3]]);
      const line = ray(k, rpick(rng, SLIDES[T]));
      if (line.length < 2) return null;
      const j = rint(rng, 1, line.length - 1), i = rint(rng, 0, j - 1);
      map[line[j]] = opp + T.toUpperCase();
      const bt = rpick(rng, ['N', 'B', 'R', 'P']);
      if (bt === 'P' && (line[i][1] === '1' || line[i][1] === '8')) return null;
      map[line[i]] = rpick(rng, ['w', 'b']) + bt;
    } else if (kind === 'wrong-line') {
      const diag = rng() < 0.5;
      const line = ray(k, rpick(rng, diag ? DIAGONAL_DIRS : ORTHO));
      if (line.length < 2) return null;
      const s = line[rint(rng, 1, line.length - 1)];
      map[s] = opp + (diag ? 'R' : 'B');
      keep.push(...between(s, k));
    } else if (kind === 'knight') {
      const near = SQUARES.filter(s => chebyshev(s, k) <= 2 && s !== k && !isKnightJump(s, k));
      map[rpick(rng, near)] = opp + 'N';
    } else {
      const fwd = sqName(fileIdx(k), rankIdx(k) + (turn === 'w' ? 1 : -1));
      if (!fwd || fwd[1] === '1' || fwd[1] === '8') return null;
      map[fwd] = opp + 'P';
    }
  }
  const n = Object.keys(map).length;
  fillPosition(rng, map, rint(rng, 0, Math.max(0, 5 - n - 1)), keep);
  const chess = legalChess(map, turn);
  if (!chess) return null;
  const answer = chess.inCheck();
  if (answer !== want) return null;

  const ci = checkInfo(map, turn);
  let why;
  const marks = [[ci.king, ci.yes ? 'check' : 'hint']], arrows = [];
  if (ci.yes) {
    const s = ci.attackers[0];
    const along = SLIDES[typeOf(map[s])] ? ` along ${lineName(s, ci.king)}` : '';
    why = `The ${pn(map, s)} on ${s} attacks the king on ${ci.king}${along}.`;
    marks.push([s, 'sel']); arrows.push([s, ci.king, 'bad']);
  } else if (ci.blocked.length) {
    const { s, a } = ci.blocked[0];
    why = `The ${pn(map, s)} on ${s} lines up with the king on ${ci.king}, but the ${pn(map, a.blocker)} on ${a.blocker} is in the way.`;
    marks.push([s, 'sel'], [a.blocker, 'path']); arrows.push([s, ci.king, 'alt']);
  } else if (ci.offline.length) {
    const s = ci.offline[0], t = typeOf(map[s]);
    const how = t === 'b' ? 'a bishop moves only diagonally' : t === 'r' ? 'a rook moves only along files and ranks'
      : t === 'n' ? 'a knight jumps and does not move along lines' : t === 'p' ? 'a pawn attacks only one square diagonally forward'
        : 'a king only reaches the squares next to it';
    why = `The ${pn(map, s)} on ${s} is on ${lineName(s, ci.king)} with the king, but ${how}.`;
    marks.push([s, 'sel']);
  } else if (ci.knights.length) {
    const s = ci.knights[0];
    why = `The ${pn(map, s)} on ${s} is close, but ${s} to ${ci.king} is not a knight jump.`;
    marks.push([s, 'sel']);
  } else if (ci.pawns.length) {
    const s = ci.pawns[0];
    why = `The ${pn(map, s)} on ${s} is next to the king, but it attacks only ${andList(pawnAttacks(map[s][0], s))}.`;
    marks.push([s, 'sel']);
  } else {
    why = `No ${COLOUR[opp]} piece attacks ${ci.king}.`;
  }
  return {
    type: 'check', map, turn, answer, geometry: ci.yes,
    text: `Is the ${COLOUR[turn]} king in check?`,
    explain: `${ci.yes ? 'Yes' : 'No'}. ${why}`, show: { marks, arrows },
  };
}

// Target squares worth asking about for a piece (no castling, no sideways pawn moves).
function moveShape(map, x) {
  const c = map[x][0], t = typeOf(map[x]);
  if (t === 'p') {
    const dir = c === 'w' ? 1 : -1, f = fileIdx(x), r = rankIdx(x);
    const out = [sqName(f, r + dir), ...pawnAttacks(c, x)];
    if (r === (c === 'w' ? 1 : 6)) out.push(sqName(f, r + 2 * dir));
    return out.filter(Boolean);
  }
  return t === 'k' ? kingMoves(x) : emptyBoardReach(t, x);
}

// --- question: can piece X legally move to Y (side to move)? ---
function legalQ(rng, want) {
  const pos = randomPosition(rng, rint(rng, 2, 4));
  if (!pos) return null;
  const { map, turn, chess } = pos;
  const mine = Object.keys(map).filter(s => map[s][0] === turn);
  const x = wpick(rng, mine.map(s => [s, typeOf(map[s]) === 'k' ? 3 : 'qrb'.includes(typeOf(map[s])) ? 3 : 2]));
  const t = typeOf(map[x]);
  const legalTo = new Set(chess.moves({ square: x, verbose: true }).map(m => m.to));
  const shape = moveShape(map, x);
  let pool;
  if (want) {
    const yes = shape.filter(y => legalTo.has(y));
    if (!yes.length) return null;
    const caps = yes.filter(y => map[y]), far = yes.filter(y => chebyshev(x, y) >= 2);
    pool = caps.length && rng() < 0.35 ? caps : far.length && rng() < 0.7 ? far : yes;
  } else {
    const no = shape.filter(y => !legalTo.has(y));
    const exposes = no.filter(y => pseudoMove(map, x, y).ok);
    const blocked = no.filter(y => { const p = pseudoMove(map, x, y); return !p.ok && p.why !== 'own'; });
    const own = no.filter(y => map[y] && map[y][0] === turn);
    const pools = [[exposes, 6], [blocked, 4], [own, 1]].filter(p => p[0].length);
    if (!pools.length) return null;
    pool = wpick(rng, pools);
  }
  const y = rpick(rng, pool);
  const answer = legalTo.has(y);
  if (answer !== want) return null;

  const li = legalInfo(map, x, y);
  const ci = checkInfo(map, turn);
  const opp = other(turn);
  const marks = [[x, 'sel'], [y, 'hint']], arrows = [[x, y, li.ok ? 'good' : 'bad']];
  let why;
  if (li.ok) {
    const promo = t === 'p' && (y[1] === '8' || y[1] === '1') ? ' It promotes.' : '';
    if (t === 'k') why = map[y]
      ? `The king can take the ${pn(map, y)}: no ${COLOUR[opp]} piece defends ${y}.`
      : ci.yes ? `The king steps out of check: no ${COLOUR[opp]} piece attacks ${y}.`
        : `No ${COLOUR[opp]} piece attacks ${y}, so the king can go there.`;
    else if (ci.yes) why = y === ci.attackers[0]
      ? `It captures the ${pn(map, y)} that is giving check.`
      : `It blocks the check from the ${pn(map, ci.attackers[0])} on ${ci.attackers[0]}.`;
    else if (li.why === 'capture') why = `It captures the ${pn(map, y)} on ${y}, and its king stays safe.`;
    else if (t === 'n') why = `${y} is a knight jump from ${x}, and the king stays safe.`;
    else if (t === 'p') why = li.why === 'push2' ? 'From its starting square a pawn may advance two squares, and both are empty.' : `${y} is empty, so the pawn can advance.`;
    else why = `The way from ${x} to ${y} is clear, and the king stays safe.`;
    why += promo;
  } else if (li.why === 'own') {
    why = `The ${pn(map, y)} already stands on ${y}; a piece cannot capture its own side.`;
  } else if (li.why === 'blocked') {
    why = `The ${pn(map, li.blocker)} on ${li.blocker} is in the way.`;
    marks.push([li.blocker, 'path']);
  } else if (li.why === 'pawn-blocked') {
    why = `The ${pn(map, li.blocker)} on ${li.blocker} blocks the pawn; pawns capture only diagonally.`;
    marks.push([li.blocker, 'path']);
  } else if (li.why === 'pawn-diagonal') {
    why = `A pawn moves diagonally only to capture, and ${y} is empty.`;
  } else if (li.why === 'king') {
    const a = li.attackers;
    if (t === 'k') {
      why = map[y] ? `The ${pn(map, y)} on ${y} is defended by the ${pn(map, a[0])} on ${a[0]}.`
        : `${y} is attacked by the ${pn(map, a[0])} on ${a[0]}.`;
      arrows.push([a[0], y, 'alt']);
    } else {
      const k = kingSquare(map, turn);
      const stillChecking = ci.yes ? a.find(s => ci.attackers.includes(s)) : null;
      if (stillChecking) why = `The ${COLOUR[turn]} king is in check from the ${pn(map, stillChecking)} on ${stillChecking}, and this move does not stop it.`;
      else why = `The ${WORD[t]} is pinned: moving it would expose the ${COLOUR[turn]} king on ${k} to the ${pn(map, a[0])} on ${a[0]}.`;
      arrows.push([stillChecking || a[0], k, 'alt']);
    }
  } else {
    why = t === 'n' ? `${y} is not a knight jump from ${x}.`
      : t === 'r' ? `A rook moves along files and ranks, and ${x} and ${y} share neither.`
        : t === 'b' ? `A bishop moves diagonally, and ${x} and ${y} are not on the same diagonal.`
          : t === 'q' ? `${x} and ${y} share no file, rank or diagonal.`
            : t === 'k' ? 'A king moves one square at a time.' : 'That is not a pawn move.';
  }
  return {
    type: 'legal', map, turn, answer, geometry: li.ok,
    text: `Can the ${pn(map, x)} on ${x} legally move to ${y}?`,
    explain: `${li.ok ? 'Yes' : 'No'}. ${why}`, show: { marks, arrows },
  };
}

// --- question: is piece X pinned to its king? ---
function pinQ(rng, want) {
  const c = rpick(rng, ['w', 'b']), opp = other(c);
  const map = {};
  const k = rsquare(rng);
  map[k] = c + 'K';
  const d = rpick(rng, Object.keys(DIRS));
  const line = ray(k, d);
  if (line.length < 2) return null;
  const i = rint(rng, 0, line.length - 2), j = rint(rng, i + 1, line.length - 1);
  let x = line[i];
  const s = line[j], diag = DIAGONAL_DIRS.includes(d);
  const xt = wpick(rng, [['N', 3], ['B', 2], ['R', 2], ['Q', 1], ['P', 2]]);
  if (xt === 'P' && (x[1] === '1' || x[1] === '8')) return null;
  map[x] = c + xt;
  const slider = () => rpick(rng, diag ? ['B', 'B', 'Q'] : ['R', 'R', 'Q']);
  if (want) map[s] = opp + slider();
  else {
    const kind = wpick(rng, [['wrong-mover', 3], ['shielded', 3], ['own-behind', 1], ['off-line', 2]]);
    if (kind === 'wrong-mover') map[s] = opp + rpick(rng, diag ? ['R', 'N'] : ['B', 'N']);
    else if (kind === 'own-behind') map[s] = c + slider();
    else if (kind === 'shielded') {
      map[s] = opp + slider();
      const gaps = [...between(k, x), ...between(x, s)];
      if (!gaps.length) return null;
      const g = rpick(rng, gaps), gt = rpick(rng, ['N', 'B', 'R', 'P']);
      if (gt === 'P' && (g[1] === '1' || g[1] === '8')) return null;
      map[g] = rpick(rng, ['w', 'b']) + gt;
    } else {
      map[s] = opp + slider();
      delete map[x];
      const seg = new Set([k, ...between(k, s), s]);
      const off = kingMoves(x).filter(q => !map[q] && !seg.has(q) && !(xt === 'P' && (q[1] === '1' || q[1] === '8')));
      if (!off.length) return null;
      x = rpick(rng, off);
      map[x] = c + xt;
    }
  }
  const n = Object.keys(map).length;
  fillPosition(rng, map, rint(rng, 0, Math.max(0, 5 - n - 1)), [...between(k, s)]);
  const turn = rpick(rng, ['w', 'b']);
  if (!legalChess(map, turn)) return null;
  const answer = chessPinned(toFen(map, turn), x);
  if (answer !== want) return null;

  const pi = pinInfo(map, x);
  const me = WORD[typeOf(map[x])];
  let why;
  const marks = [[x, 'sel'], [pi.king, 'hint']], arrows = [];
  if (pi.yes) {
    why = `It stands between its king on ${pi.king} and the ${pn(map, pi.pinner)} on ${pi.pinner}, on ${lineName(pi.king, pi.pinner)}.`;
    arrows.push([pi.pinner, pi.king, 'bad']);
  } else if (pi.why === 'not-aligned') {
    why = `${x} is not on the same file, rank or diagonal as its king on ${pi.king}, so nothing can pin it there.`;
  } else if (pi.why === 'shielded') {
    why = `The ${pn(map, pi.shield)} on ${pi.shield} also stands between the ${me} and its king, so the king stays covered.`;
    marks.push([pi.shield, 'path']);
  } else if (pi.why === 'nothing-behind') {
    why = `No piece stands behind the ${me} on the line from its king on ${pi.king}.`;
  } else if (pi.why === 'own-behind') {
    why = `The piece behind it on that line is the ${pn(map, pi.behind)} on ${pi.behind}, from its own side.`;
    arrows.push([pi.behind, pi.king, 'alt']);
  } else {
    const bt = typeOf(map[pi.behind]);
    const how = bt === 'b' ? 'a bishop moves only diagonally' : bt === 'r' ? 'a rook moves only along files and ranks'
      : bt === 'n' ? 'a knight jumps and does not move along lines' : bt === 'p' ? 'a pawn does not attack along lines'
        : 'a king only reaches the squares next to it';
    why = `The ${pn(map, pi.behind)} on ${pi.behind} is behind it on ${lineName(pi.king, pi.behind)}, but ${how}.`;
    arrows.push([pi.behind, pi.king, 'alt']);
  }
  return {
    type: 'pin', map, turn, answer, geometry: pi.yes,
    text: `Is the ${pn(map, x)} on ${x} pinned to its king?`,
    explain: `${pi.yes ? 'Yes' : 'No'}. ${why}`, show: { marks, arrows },
  };
}

const BUILD = { attack: attackQ, check: checkQ, legal: legalQ, pin: pinQ };
export const LOS_TYPES = Object.keys(BUILD);
export const losStats = { mismatch: 0 };

// A line-of-sight question:
// { type, fen, map, turn, words:{white, black, toMove, text}, text, answer, explain, show:{marks, arrows} }
export function lineOfSightQ(rng = R, { type, want } = {}) {
  const t = type || wpick(rng, [['attack', 35], ['check', 20], ['legal', 25], ['pin', 20]]);
  const w = want ?? rng() < 0.5;
  for (let i = 0; i < 2000; i++) {
    const q = BUILD[t](rng, w);
    if (!q) continue;
    if (q.geometry !== q.answer) { losStats.mismatch++; continue; }
    const n = Object.keys(q.map).length;
    if (n < 3 || n > 6) continue;
    delete q.geometry;
    q.fen = toFen(q.map, q.turn);
    q.words = describePosition(q.map, q.turn);
    return q;
  }
  // Practically unreachable; a fixed, checked question keeps the drill going.
  const map = { g1: 'wK', d1: 'wR', b5: 'wB', e8: 'bK', c6: 'bN' };
  return {
    type: 'pin', map, turn: 'b', answer: true, fen: toFen(map, 'b'), words: describePosition(map, 'b'),
    text: 'Is the black knight on c6 pinned to its king?',
    explain: 'Yes. It stands between its king on e8 and the white bishop on b5, on the b5–e8 diagonal.',
    show: { marks: [['c6', 'sel'], ['e8', 'hint']], arrows: [['b5', 'e8', 'bad']] },
  };
}

// Spoken form of a square or arrow prompt for speech output ("e4 → f6" → "e4 to f6").
export const speakable = text => String(text).replace(/→/g, ' to ').replace(/–/g, ' to ');

export { isSquare };
