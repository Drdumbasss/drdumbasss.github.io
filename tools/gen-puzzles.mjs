#!/usr/bin/env node
// Generates src/data/puzzles.json.
//
//   node tools/gen-puzzles.mjs [--only patterns,traps] [--games 4800] [--weak 4000] [--threads 4]
//                              [--cache file.json] [--out file.json] [--keep file.json]
//
// Sets:
//   patterns  composed positions for named mating patterns (exactly one key move each)
//   traps     famous opening traps and short games, replayed from the initial position
//   mate1     mate in one from engine self-play; level by piece count (<= 6, 7-10, 11-18)
//   mate2     mate in two from engine self-play: no mate in one, exactly one key move
//   games     whole self-play games, cut at the first position (plies 14-50) where the side to
//             move has a forced mate in 1 or 2 with one key move; level by length
//
// Every set runs from level 1 to 3. In mate1 and mate2 no position comes twice, not even mirrored
// or with the colours swapped, and within a level the same material does not come in a row.
//
// The engine (src/lib/engine.js) is used for self-play, for mateMoves() at every tree node and for
// scoring the moves of "win" puzzles. Every puzzle is then checked by tools/verify-data.mjs, whose
// mate search is an independent chess.js brute force; a puzzle that fails is dropped and reported.
// Self-play is reproducible: Math.random is replaced by a seeded generator for each game and only
// the fixed-depth engine levels 1-4 are used.
//
// --only rebuilds the named sets and keeps the others from the current puzzles.json.
// --cache stores the self-play games so the selection can be rerun without playing them again.
// --keep names the data whose puzzles stay (default: src/data/puzzles.json, the data that ships,
// also when --out writes elsewhere). Saved progress is stored under puzzle ids, so a mate1, mate2
// or games puzzle that is already there is chosen first and only drops out when it now breaks a
// check or a hard rule (one per game, one per exercise); the selection rules and quotas only
// decide the places left over. Pass --keep none to select from scratch.
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { Chess } from 'chess.js';
import fs from 'node:fs';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { OPENINGS } from '../src/data/openings.js';
import { bestMove, mateMoves } from '../src/lib/engine.js';
import { checkPuzzle, checkSetRules, scoreMoves, positionProblems, materialCounts, pieceCount, exerciseKeys, STANDARD, SET_IDS } from './verify-data.mjs';

const args = process.argv.slice(2);
const arg = (name, def) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : def; };

// ------------------------------------------------------------------------------------------------
// Helpers
// ------------------------------------------------------------------------------------------------
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const uciMove = u => ({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
const sanOf = (fen, uci) => new Chess(fen).move(uciMove(uci)).san;
const uciOf = (fen, san) => { const m = new Chess(fen).move(san); return m.from + m.to + (m.promotion || ''); };
const VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };

// Ids of generated puzzles come from their content (FNV-1a), so they stay the same when the
// generator is rerun and progress stored under an id keeps pointing at the same puzzle.
function contentId(prefix, text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return `${prefix}-${h.toString(36).padStart(7, '0')}`;
}

// Moves (SAN) that force mate in <= n, from the engine's exhaustive mate solver.
const engineMates = (fen, n) => mateMoves(fen, n).map(u => sanOf(fen, u));
const shortestMate = (fen, max = 3) => { for (let k = 1; k <= max; k++) if (mateMoves(fen, k).length) return k; return null; };

function material(fen) {
  const m = materialCounts(fen);
  const sum = s => Object.entries(m[s]).reduce((a, [t, k]) => a + VALUE[t] * k, 0);
  return { w: sum('w'), b: sum('b'), counts: m };
}

// Move numbers as the app prints them: "24. Qh8+ Kxh8 25. Rh3#", "8… Nd3#".
function numbered(fen, sans) {
  const f = fen.split(' ');
  let num = +f[5], white = f[1] === 'w';
  const out = [];
  sans.forEach((s, i) => {
    if (white) out.push(`${num}. ${s}`);
    else { out.push(i === 0 ? `${num}\u2026 ${s}` : s); num++; }
    white = !white;
  });
  return out.join(' ');
}

// The attacker's threats: moves that would mate in <= n if the defender (to move) could pass.
// [] when the defender is in check.
function threats(chess, n) {
  if (chess.inCheck()) return [];
  const f = chess.fen().split(' ');
  const passed = [f[0], f[1] === 'w' ? 'b' : 'w', f[2], '-', '0', f[5]].join(' ');
  try { new Chess(passed); } catch { return []; }
  return engineMates(passed, n).map(s => s.replace(/[+#]$/, ''));
}

// Ranks the defender's replies at a tree node, best first. Preference: a reply named by the
// puzzle (historical games), then the most stubborn natural defence: answer a check by capturing
// the checker, then by a king move, then by a block; against a quiet key move, parry the threat
// that was on the board. Replies after which only one winning continuation exists are preferred;
// spite checks and pointless promotions are not.
function rankReplies(chess, n, preferred = []) {
  const replies = chess.moves({ verbose: true });
  const inCheck = chess.inCheck();
  const threat = threats(chess, n);
  const last = chess.history({ verbose: true }).slice(-1)[0];
  const out = [];
  for (const r of replies) {
    chess.move(r.san);
    const wins = engineMates(chess.fen(), n);
    const givesCheck = chess.inCheck();
    chess.undo();
    let score = 0;
    if (preferred.includes(r.san)) score += 1000;
    if (inCheck) score += r.captured ? 40 : r.piece === 'k' ? 25 : 15;
    else if (threat.length && !wins.some(w => threat.includes(w.replace(/[+#]$/, '')))) score += 40;
    if (r.captured) score += 10 + VALUE[r.captured];
    if (last && r.to === last.to) score += 10;                   // takes the piece that just moved
    if (wins.length === 1) score += 30;
    score -= 2 * wins.length;
    if (givesCheck) score -= 30;
    if (r.promotion) score -= 20;
    out.push({ san: r.san, score, wins });
  }
  return out.sort((a, b) => b.score - a.score || (a.san < b.san ? -1 : 1));
}

// Full mate tree: every solver node lists every move that forces mate within the moves left.
function mateTree(fen, n, prefer = {}) {
  const c = new Chess(fen);
  const keys = engineMates(fen, n);
  const first = prefer.order || [];
  keys.sort((a, b) => (first.includes(b) ? 1 : 0) - (first.includes(a) ? 1 : 0));
  const tree = {};
  for (const k of keys) {
    c.move(k);
    if (c.isCheckmate()) tree[k] = {};
    else {
      const reply = rankReplies(c, n - 1, prefer.replies || [])[0].san;
      c.move(reply);
      tree[k] = { reply, next: mateTree(c.fen(), n - 1, prefer) };
      c.undo();
    }
    c.undo();
  }
  return tree;
}

// Main line through a tree: the preferred moves where the tree has them, else the first key.
function mainLine(tree, preferredLine = []) {
  const out = [];
  let t = tree;
  for (let i = 0; t && Object.keys(t).length; i += 2) {
    const keys = Object.keys(t);
    const k = keys.includes(preferredLine[i]) ? preferredLine[i] : keys[0];
    out.push(k);
    const node = t[k];
    if (!node.reply) break;
    out.push(node.reply);
    t = node.next;
  }
  return out;
}

// Every move in a tree (chess.js move objects), for filters.
function treeMoves(fen, tree, out = []) {
  const c = new Chess(fen);
  for (const [k, node] of Object.entries(tree)) {
    out.push(c.move(k));
    if (node.reply) {
      out.push(c.move(node.reply));
      treeMoves(c.fen(), node.next, out);
      c.undo();
    }
    c.undo();
  }
  return out;
}

function replayMoves(sans, start = STANDARD) {
  const c = new Chess(start);
  for (const s of sans) c.move(s);
  return c;
}

// ------------------------------------------------------------------------------------------------
// Patterns: composed positions. The generator checks that the shortest mate has the stated
// length, that there is exactly one key move and that the main line is the one described.
// Intros describe the pattern, not the solution; notes explain this position's mate.
// ------------------------------------------------------------------------------------------------
const PATTERNS = [
  {
    slug: 'back-rank', title: 'Back-rank mate', level: 1, goal: 'mate1',
    fen: '6k1/5ppp/p3p3/1p6/8/P3P3/1Pr2PPP/3R2K1 w - - 0 1', line: ['Rd8#'],
    intro: 'In a back-rank mate a rook or queen checks the king along its first rank, and the king\u2019s own unmoved pawns take away every escape square.',
    note: 'Rd8# checks along the eighth rank, which also covers f8 and h8. The pawns on f7, g7 and h7 block the king\u2019s other squares, and no black piece can block on e8 or f8 or take the rook. One earlier pawn move such as \u2026 h6 would have given the king air.',
  },
  {
    slug: 'smothered', title: 'Smothered mate (Philidor\u2019s legacy)', level: 3, goal: 'mate2',
    fen: 'r4r1k/pp1b2pp/1qpp3N/8/2Q5/2P5/PP3PPP/R5K1 w - - 0 1', line: ['Qg8+', 'Rxg8', 'Nf7#'],
    intro: 'In a smothered mate a knight checks a king that is completely surrounded by its own pieces, so it has no square to go to and nothing can take the knight.',
    note: '1. Qg8+ Rxg8 is forced, because the knight on h6 guards g8 and the king may not take. Then 2. Nf7# is mate: the rook on g8 and the pawns on g7 and h7 smother the king, and nothing can take the knight. This queen sacrifice is known as Philidor\u2019s legacy.',
  },
  {
    slug: 'anastasia', title: 'Anastasia\u2019s mate', level: 3, goal: 'mate2',
    fen: 'r4r1k/1bq1Nppp/p7/1p5Q/8/2PR4/PP3PPP/6K1 w - - 0 1', line: ['Qxh7+', 'Kxh7', 'Rh3#'],
    intro: 'In Anastasia\u2019s mate a knight on e7 and the king\u2019s own pawn on g7 hem in a king on the edge of the board, and a rook or queen mates it along the h-file.',
    note: '1. Qxh7+ Kxh7 2. Rh3#. The queen sacrifice drags the king to h7. The knight on e7 covers g8 and g6, the pawn on g7 blocks the king, and the rook mates along the open h-file.',
  },
  {
    slug: 'arabian', title: 'Arabian mate', level: 2, goal: 'mate1',
    fen: '3r3k/pbq2p1p/1p3Np1/4p3/8/4B2R/PP3PPP/6K1 w - - 0 1', line: ['Rxh7#'],
    intro: 'In the Arabian mate, one of the oldest recorded patterns, a rook stands right next to a king in the corner, protected by a knight that also covers the last escape square.',
    note: 'Rxh7# checks from h7 and covers g7 along the rank. The knight on f6 protects the rook, so the king cannot take it, and it also covers g8.',
  },
  {
    slug: 'boden', title: 'Boden\u2019s mate', level: 3, goal: 'mate2',
    fen: '2kr1b1r/pp1nqppp/2n1p3/2p5/4QB2/2P5/PP2BPPP/3R2K1 w - - 0 1', line: ['Qxc6+', 'bxc6', 'Ba6#'],
    intro: 'In Boden\u2019s mate two bishops on crossing diagonals mate a king that has castled queenside, while its own rook and knight block its escape squares.',
    note: '1. Qxc6+ bxc6 2. Ba6#. The queen sacrifice removes the knight and pulls the b-pawn away from b7. The bishop on a6 gives check, the bishop on f4 covers b8 and c7, and the rook on d8 and the knight on d7 take the king\u2019s last squares.',
  },
  {
    slug: 'damiano', title: 'Damiano\u2019s mate', level: 1, goal: 'mate1',
    fen: 'r4rk1/ppqb1p1p/2n1p1P1/7Q/4P3/2NB4/PPP5/1K1R3R w - - 0 1', line: ['Qxh7#'],
    intro: 'In Damiano\u2019s mate, one of the oldest recorded mates, a pawn supports the queen as it checks the castled king from right next to it, and the king\u2019s own rook and f-pawn block its way out.',
    note: 'Qxh7#. The pawn on g6 and the rook on h1 both protect the queen, so the king cannot take it. The queen covers g7 and h8, and Black\u2019s own rook on f8 and pawn on f7 block the other squares.',
  },
  {
    slug: 'greco', title: 'Greco\u2019s mate', level: 2, goal: 'mate2',
    fen: 'r1bq1r1k/pp1n2pp/2p5/4p3/2B1P3/2P4R/PP1N1PPP/3Q2K1 w - - 0 1', line: ['Rxh7+', 'Kxh7', 'Qh5#'],
    intro: 'In Greco\u2019s mate a bishop on the a2\u2013g8 diagonal covers g8 beside a cornered king, the king\u2019s own g-pawn takes away g7, and a queen or rook mates along the edge file.',
    note: '1. Rxh7+ Kxh7 2. Qh5#. The rook sacrifice opens the h-file and drags the king to h7. The bishop on c4 covers g8, the pawn on g7 blocks the king, and the queen mates along the file while also covering g6.',
  },
  {
    slug: 'epaulette', title: 'Epaulette mate', level: 1, goal: 'mate1',
    fen: '3rkr2/pb4pp/1p6/q1p5/2P5/1PN4Q/P4PPP/2B2RK1 w - - 0 1', line: ['Qe6#'],
    intro: 'In the epaulette mate the king is flanked by its own rooks, like the epaulettes on a uniform, so a single queen check from in front of it is enough.',
    note: 'Qe6#. The queen checks along the e-file and covers d7, e7 and f7, and the rooks on d8 and f8 take the king\u2019s last two squares. No black piece can block on e7 or take the queen.',
  },
  {
    slug: 'hook', title: 'Hook mate', level: 2, goal: 'mate1',
    fen: '5k2/pb3ppp/1q3N2/1p4P1/8/1P6/PBr2P1P/4R1K1 w - - 0 1', line: ['Re8#'],
    intro: 'In the hook mate a rook checks the king, protected by a knight that is itself protected by a pawn, while the defender\u2019s own pawns close the last escape squares.',
    note: 'Re8#. The rook checks from e8, protected by the knight on f6, which in turn is protected by the pawn on g5. The rook covers e7, the knight covers g8, and Black\u2019s own pawns on f7 and g7 block the rest.',
  },
  {
    slug: 'lolli', title: 'Lolli\u2019s mate', level: 1, goal: 'mate1',
    fen: 'r4rk1/2qb1p1p/p4PpQ/1p6/8/2PB4/PP4PP/4R1K1 w - - 0 1', line: ['Qg7#'],
    intro: 'In Lolli\u2019s mate a pawn that has reached f6 supports the queen right in front of a castled king whose g-pawn has moved to g6.',
    note: 'Qg7#. The pawn on f6 protects the queen, so the king cannot take it. The queen covers h8, and Black\u2019s own rook on f8 and pawns on f7 and h7 fill the other squares. The black queen cannot take on g7 because its own bishop on d7 is in the way.',
  },
  {
    slug: 'pillsbury', title: 'Pillsbury\u2019s mate', level: 2, goal: 'mate1',
    fen: '2r2rk1/pb1q1p1p/1p2p3/8/2P5/1P1R4/PBQ2PPP/7K w - - 0 1', line: ['Rg3#'],
    intro: 'In Pillsbury\u2019s mate a rook checks the castled king along the open g-file while a bishop on the long diagonal covers the corner.',
    note: 'Rg3#. The rook checks along the open g-file and the bishop on b2 covers g7 and h8. The rook on f8 and the pawns on f7 and h7 leave the king no square, and the pawn on e6 stops the black queen from blocking on g4.',
  },
  {
    slug: 'morphy', title: 'Morphy\u2019s mate', level: 2, goal: 'mate1',
    fen: 'r4r1k/2qb1p1p/p3pn2/1p6/2P5/1P6/PB3P1P/3Q2RK w - - 0 1', line: ['Bxf6#'],
    intro: 'In Morphy\u2019s mate a bishop checks a king in the corner along the long diagonal, a rook covers the file next to it, and the king\u2019s own h-pawn blocks the last square.',
    note: 'Bxf6#. The bishop takes the knight with check along the long diagonal. The rook on g1 covers g8 and g7, the pawn on h7 blocks the king, and nothing can take the bishop or block on g7.',
  },
  {
    slug: 'opera', title: 'Opera mate', level: 1, goal: 'mate1',
    fen: 'r1b1kb1r/pp3ppp/2p1q3/n5B1/8/1QN5/PPP2PPP/2KR3R w - - 0 1', line: ['Rd8#'],
    intro: 'The Opera mate, named after Morphy\u2019s game at the Paris opera in 1858, is a rook mate on the back rank with the rook protected by a bishop.',
    note: 'Rd8#. The rook on d8 is protected by the bishop on g5, which also covers e7. The bishop on f8 and the pawn on f7 block the king, the rook covers d7, and the bishop on c8 shields d8 from the rook on a8.',
  },
  {
    slug: 'blackburne', title: 'Blackburne\u2019s mate', level: 2, goal: 'mate1',
    fen: '2r2rk1/pb2qp1p/1p2p3/2p3N1/2P5/1P1B4/PBQ2PPP/4R1K1 w - - 0 1', line: ['Bxh7#'],
    intro: 'In Blackburne\u2019s mate both bishops and a knight work together: one bishop sweeps the long diagonal from afar while the other, protected by the knight, checks right next to the king.',
    note: 'Bxh7#. The bishop checks from h7, protected by the knight on g5 (and the queen on c2). The bishop on b2 covers g7 and h8, and Black\u2019s own rook on f8 and pawn on f7 block the other squares.',
  },
  {
    slug: 'legal', title: 'L\u00e9gal\u2019s mate', level: 2, goal: 'mate2',
    moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'd6', 'Nc3', 'Bg4', 'h3', 'Bh5', 'Nxe5', 'Bxd1'],
    line: ['Bxf7+', 'Ke7', 'Nd5#'],
    intro: 'In L\u00e9gal\u2019s mate White lets the queen go, and three minor pieces mate the king in its own camp.',
    note: '7. Bxf7+ Ke7 8. Nd5#. The knight on d5 gives check and covers f6. The bishop on f7, protected by the knight on e5, covers e6 and e8, the knight on e5 also covers d7, and Black\u2019s own queen, pawn and bishop block d8, d6 and f8. Instead of 6\u2026 Bxd1, 6\u2026 dxe5 7. Qxh5 would only have cost Black a pawn.',
  },
];

// ------------------------------------------------------------------------------------------------
// Traps and famous short games, from the initial position.
// ------------------------------------------------------------------------------------------------
const TRAPS = [
  {
    slug: 'fools-mate', title: 'Fool\u2019s mate', level: 1, goal: 'mate1',
    moves: ['f3', 'e5', 'g4'], line: ['Qh4#'],
    intro: 'The shortest possible game. White has pushed the f- and g-pawns, which leaves the king badly exposed.',
    note: '2\u2026 Qh4#. The queen checks along the e1\u2013h4 diagonal, which 1. f3 opened. After 2. g4 the g-pawn can no longer block on g3, nothing else can block on f2 or g3, and the king has no square. No game can end sooner.',
  },
  {
    slug: 'scholars-mate', title: 'Scholar\u2019s mate', level: 1, goal: 'mate1',
    moves: ['e4', 'e5', 'Bc4', 'Nc6', 'Qh5', 'Nf6'], line: ['Qxf7#'],
    intro: 'White\u2019s queen and bishop both aim at f7, a square only the black king defends, and Black\u2019s last move attacked the queen without stopping the threat.',
    note: '4. Qxf7#. The bishop on c4 protects the queen, so the king cannot take it. 3\u2026 g6 or 3\u2026 Qe7 would have stopped the threat.',
  },
  {
    slug: 'legals-mate', title: 'L\u00e9gal trap', level: 2, goal: 'mate2',
    moves: ['e4', 'e5', 'Nf3', 'd6', 'Bc4', 'Bg4', 'Nc3', 'g6', 'Nxe5', 'Bxd1'], line: ['Bxf7+', 'Ke7', 'Nd5#'],
    intro: 'A trap named after L\u00e9gal, the 18th-century French master. White has let the queen go, and Black has taken it.',
    note: '6. Bxf7+ Ke7 7. Nd5#. The knight on d5 gives check, the bishop on f7 (protected by the knight on e5) covers e6 and e8, the knight on e5 covers d7, and Black\u2019s own pieces block the other squares. Black should have answered 5. Nxe5 with 5\u2026 dxe5; after 6. Qxg4 White is only a pawn up.',
  },
  {
    slug: 'blackburne-shilling', title: 'Blackburne Shilling Gambit', level: 2, goal: 'win',
    moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Nd4', 'Nxe5', 'Qg5', 'Nxf7'], line: ['Qxg2'],
    intro: 'Black gave up the e5 pawn with 3\u2026 Nd4. White took it, and has just taken on f7 as well, forking the queen and the rook.',
    note: '5\u2026 Qxg2 attacks the rook on h1 and opens the way to the white king. The famous finish is 6. Rf1 Qxe4+ 7. Be2 Nf3#, the bishop on e2 being pinned; 7. Qe2 instead loses the queen to 7\u2026 Nxe2. The check 5. Bxf7+ would have kept the game roughly level.',
  },
  {
    slug: 'kieninger', title: 'Kieninger trap', level: 2, goal: 'mate1',
    moves: ['d4', 'Nf6', 'c4', 'e5', 'dxe5', 'Ng4', 'Bf4', 'Nc6', 'Nf3', 'Bb4+', 'Nbd2', 'Qe7', 'a3', 'Ngxe5', 'axb4'],
    line: ['Nd3#'],
    intro: 'A trap in the Budapest Gambit. White has just taken the bishop on b4.',
    note: '8\u2026 Nd3#. The knight checks from d3 and cannot be taken, because the pawn on e2 is pinned by the queen on e7. The white king is boxed in by its own queen, knight, bishop and pawns.',
  },
  {
    slug: 'englund', title: 'Englund Gambit trap', level: 2, goal: 'mate1',
    moves: ['d4', 'e5', 'dxe5', 'Nc6', 'Nf3', 'Qe7', 'Bf4', 'Qb4+', 'Bd2', 'Qxb2', 'Bc3', 'Bb4', 'Qd2', 'Bxc3', 'Qxc3'],
    line: ['Qc1#'],
    intro: 'Englund Gambit. Black\u2019s queen has gone deep into White\u2019s camp, and White has just recaptured on c3 with the queen.',
    note: '8\u2026 Qc1#. The queen checks along the first rank and covers d1 and d2. The pawn on c2 shields c1 from the white queen, the knight on b1 blocks the rook, and the bishop on f1 and the pawns on e2 and f2 hem in the king.',
  },
  {
    slug: 'stafford', title: 'Stafford Gambit trap', level: 2, goal: 'mate2',
    moves: ['e4', 'e5', 'Nf3', 'Nf6', 'Nxe5', 'Nc6', 'Nxc6', 'dxc6', 'd3', 'Bc5', 'Bg5', 'Nxe4', 'Bxd8'],
    line: ['Bxf2+', 'Ke2', 'Bg4#'], replies: ['Ke2'],
    intro: 'Stafford Gambit. Black\u2019s knight took the e4 pawn, and White has just taken Black\u2019s queen on d8.',
    note: '7\u2026 Bxf2+ 8. Ke2 Bg4#. The knight on e4 protects the bishop on f2 and covers d2, so the king must go to e2, where the other bishop mates from g4. After 7. dxe4 instead, 7\u2026 Bxf2+ 8. Kxf2 Qxd1 wins the queen.',
  },
  {
    slug: 'opera-game', title: 'Opera Game (Morphy, Paris 1858)', level: 3, goal: 'mate2',
    moves: ['e4', 'e5', 'Nf3', 'd6', 'd4', 'Bg4', 'dxe5', 'Bxf3', 'Qxf3', 'dxe5', 'Bc4', 'Nf6', 'Qb3', 'Qe7', 'Nc3', 'c6',
      'Bg5', 'b5', 'Nxb5', 'cxb5', 'Bxb5+', 'Nbd7', 'O-O-O', 'Rd8', 'Rxd7', 'Rxd7', 'Rd1', 'Qe6', 'Bxd7+', 'Nxd7'],
    line: ['Qb8+', 'Nxb8', 'Rd8#'],
    intro: 'Paul Morphy against the Duke of Brunswick and Count Isouard, played during an opera in Paris in 1858. White has given up material to open lines against the uncastled black king.',
    note: '16. Qb8+ Nxb8 17. Rd8#. The queen sacrifice drags the knight away from d7. The rook mates on d8, protected by the bishop on g5, which also covers e7, while the bishop on f8 and the pawn on f7 block the king.',
  },
  {
    slug: 'reti-tartakower', title: 'R\u00e9ti vs Tartakower (Vienna 1910)', level: 3, goal: 'mate3',
    moves: ['e4', 'c6', 'd4', 'd5', 'Nc3', 'dxe4', 'Nxe4', 'Nf6', 'Qd3', 'e5', 'dxe5', 'Qa5+', 'Bd2', 'Qxe5', 'O-O-O', 'Nxe4'],
    line: ['Qd8+', 'Kxd8', 'Bg5+', 'Kc7', 'Bd8#'], replies: ['Kc7'],
    intro: 'Richard R\u00e9ti against Savielly Tartakower, Vienna 1910. Black has just taken the knight on e4. White\u2019s king has castled long, and Black\u2019s king is still in the centre.',
    note: '9. Qd8+ Kxd8 10. Bg5+ Kc7 11. Bd8#. The bishop move is a double check from the bishop and the rook on d1. After 10\u2026 Ke8, 11. Rd8# mates as well.',
  },
  {
    slug: 'lasker-thomas', title: 'Edward Lasker vs Thomas (London 1912)', level: 3, goal: 'mate2',
    moves: ['d4', 'e6', 'Nf3', 'f5', 'Nc3', 'Nf6', 'Bg5', 'Be7', 'Bxf6', 'Bxf6', 'e4', 'fxe4', 'Nxe4', 'b6', 'Ne5', 'O-O',
      'Bd3', 'Bb7', 'Qh5', 'Qe7', 'Qxh7+', 'Kxh7', 'Nxf6+', 'Kh6', 'Neg4+', 'Kg5', 'h4+', 'Kf4', 'g3+', 'Kf3', 'Be2+', 'Kg2'],
    line: ['Rh2+', 'Kg1', 'Kd2#'], replies: ['Kg1'],
    intro: 'Edward Lasker against George Thomas, London 1912. After the queen sacrifice 11. Qxh7+, White\u2019s pieces have chased the black king from g8 all the way to g2.',
    note: '17. Rh2+ Kg1 18. Kd2#. The king\u2019s step uncovers a check from the rook on a1 along the first rank, and every square around the black king is covered. 18. O-O-O# would have mated too.',
  },
  {
    slug: 'petrov', title: 'Petrov\u2019s Defence trap', level: 1, goal: 'win',
    moves: ['e4', 'e5', 'Nf3', 'Nf6', 'Nxe5', 'Nxe4', 'Qe2', 'Nf6'], line: ['Nc6+'],
    intro: 'Petrov\u2019s Defence. Black copied White\u2019s knight capture on move 3, and has just retreated the knight with 4\u2026 Nf6.',
    note: '5. Nc6+ is a discovered check from the queen on e2. While Black answers the check, the knight attacks the queen on d8, which falls next move. 4\u2026 Qe7 was the right reply to 4. Qe2.',
  },
  {
    slug: 'elephant', title: 'Elephant trap', level: 2, goal: 'win',
    moves: ['d4', 'd5', 'c4', 'e6', 'Nc3', 'Nf6', 'Bg5', 'Nbd7', 'cxd5', 'exd5', 'Nxd5'], line: ['Nxd5'],
    intro: 'Queen\u2019s Gambit Declined. White has just taken the pawn on d5 with the knight, counting on the pin of the knight on f6.',
    note: '6\u2026 Nxd5 shows that the pin is not real. After 7. Bxd8 Bb4+ 8. Qd2 Bxd2+ 9. Kxd2 Kxd8 Black has won a piece, and if White does not take the queen, Black has simply won a knight for a pawn.',
  },
  {
    slug: 'lasker', title: 'Lasker trap', level: 3, goal: 'win',
    moves: ['d4', 'd5', 'c4', 'e5', 'dxe5', 'd4', 'e3', 'Bb4+', 'Bd2', 'dxe3', 'Bxb4', 'exf2+', 'Ke2'], line: ['fxg1=N+'],
    intro: 'Albin Countergambit. Black\u2019s d-pawn has run all the way to f2 with check, and the white king had to step to e2.',
    note: '7\u2026 fxg1=N+ promotes to a knight with check. After 8. Rxg1 Bg4+ the queen on d1 is lost, and after 8. Ke1 Qh4+ the white king stays under a winning attack. Promoting to a queen would allow 8. Qxd8+.',
  },
  {
    slug: 'siberian', title: 'Siberian trap', level: 2, goal: 'win',
    moves: ['e4', 'c5', 'd4', 'cxd4', 'c3', 'dxc3', 'Nxc3', 'Nc6', 'Nf3', 'e6', 'Bc4', 'Qc7', 'O-O', 'Nf6', 'Qe2', 'Ng4', 'h3'],
    line: ['Nd4'],
    intro: 'Smith-Morra Gambit. White has just attacked the knight on g4 with 9. h3.',
    note: '9\u2026 Nd4 attacks the queen, and the knight on f3 is the only piece guarding h2. 10. Nxd4 allows 10\u2026 Qh2#, and if the queen moves away, 10\u2026 Nxf3+ and \u2026 Qh2# follow, so White has to give up the queen.',
  },
  {
    slug: 'noahs-ark', title: 'Noah\u2019s Ark trap', level: 3, goal: 'win',
    moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Ba4', 'd6', 'd4', 'b5', 'Bb3', 'Nxd4', 'Nxd4', 'exd4', 'Qxd4'], line: ['c5'],
    intro: 'Ruy Lopez. White has just recaptured on d4 with the queen. Look at the bishop on b3.',
    note: '8\u2026 c5 9. Qd5 Be6 10. Qc6+ Bd7 11. Qd5 c4 traps the bishop on b3 behind Black\u2019s pawns, the ark of the trap\u2019s name. White gets only two pawns for it.',
  },
  {
    slug: 'caro-kann-smothered', title: 'Caro-Kann smothered mate', level: 1, goal: 'mate1',
    moves: ['e4', 'c6', 'd4', 'd5', 'Nc3', 'dxe4', 'Nxe4', 'Nd7', 'Qe2', 'Ngf6'], line: ['Nd6#'],
    intro: 'Caro-Kann Defence. White\u2019s queen stands on e2, on the same file as the black king, and Black has just developed the other knight to f6.',
    note: '6. Nd6#. The knight checks from d6. The pawn on e7 cannot take it because the queen on e2 pins it, and the king is walled in by its own queen, bishop, knight and pawns.',
  },
  {
    slug: 'from-gambit', title: 'From\u2019s Gambit trap', level: 2, goal: 'mate3',
    moves: ['f4', 'e5', 'fxe5', 'd6', 'exd6', 'Bxd6', 'Nc3'], line: ['Qh4+', 'g3', 'Qxg3+', 'hxg3', 'Bxg3#'],
    intro: 'Bird\u2019s Opening, From\u2019s Gambit. Black has given a pawn for open lines towards the white king, and White has just developed the queen\u2019s knight.',
    note: '4\u2026 Qh4+ 5. g3 Qxg3+ 6. hxg3 Bxg3#. With the f-pawn gone the e1\u2013h4 diagonal is open, and the bishop mates from g3 because White\u2019s own queen, bishop and pawns fill d1, f1, d2 and e2. 4. Nf3, covering h4, prevents it.',
  },
  {
    slug: 'qga', title: 'Queen\u2019s Gambit Accepted trap', level: 2, goal: 'win',
    moves: ['d4', 'd5', 'c4', 'dxc4', 'e3', 'b5', 'a4', 'c6', 'axb5', 'cxb5'], line: ['Qf3'],
    intro: 'Queen\u2019s Gambit Accepted. Black has tried to hold on to the extra pawn with \u2026 b5 and has just recaptured on b5 with the c-pawn.',
    note: '6. Qf3 attacks the rook on a8 along the long diagonal, and every way of shielding it loses a piece: 6\u2026 Nc6 7. Qxc6+, or 6\u2026 Bb7 7. Qxb7. Holding on to the c4 pawn with 3\u2026 b5 caused it.',
  },
];

// ------------------------------------------------------------------------------------------------
// Self-play
// ------------------------------------------------------------------------------------------------
// [White level, Black level]
const MATE_LEVELS = [[2, 4], [3, 4], [4, 4], [4, 3], [4, 2], [3, 3], [2, 3], [3, 2], [4, 1], [1, 4], [3, 1], [1, 3]];
const WEAK_LEVELS = [[1, 3], [3, 1], [1, 4], [4, 1], [2, 4], [4, 2], [2, 3], [3, 2], [1, 2], [2, 1], [2, 2]];

// Plays one game. Pool 'mates': a random book prefix of at least 6 plies, then up to 320 plies.
// Pool 'weak': the whole book line (so the game is named after it), then weak play up to ply 60.
// marks: positions where the side to move has a forced mate in 1 (m1) or, if not, in 2 (m2).
function playGame(seed, pool) {
  const rng = mulberry32(seed);
  const saved = Math.random;
  Math.random = rng;
  try {
    const o = OPENINGS[Math.floor(rng() * OPENINGS.length)];
    const k = pool === 'weak' ? o.moves.length : Math.min(o.moves.length, 6 + Math.floor(rng() * (o.moves.length - 5)));
    const table = pool === 'weak' ? WEAK_LEVELS : MATE_LEVELS;
    const levels = table[Math.floor(rng() * table.length)];
    const c = new Chess();
    const fens = [c.fen()], sans = [];
    for (let i = 0; i < k; i++) { sans.push(c.move(o.moves[i]).san); fens.push(c.fen()); }
    const maxPlies = pool === 'weak' ? 60 : 320;
    while (!c.isGameOver() && sans.length < maxPlies) {
      const r = bestMove(c.fen(), { level: levels[c.turn() === 'w' ? 0 : 1], history: fens.slice(0, -1) });
      if (!r.uci) break;
      const m = c.move(uciMove(r.uci));
      sans.push(m.san); fens.push(c.fen());
    }
    const marks = [];
    for (let p = 0; p < fens.length - 1; p++) {
      if (pool === 'weak' && (p < 14 || p > 50)) continue;
      const m1 = mateMoves(fens[p], 1);
      const m2 = m1.length ? [] : mateMoves(fens[p], 2);
      if (m1.length || m2.length) marks.push({ ply: p, m1, m2 });
    }
    return { seed, pool, opening: o.id, book: k, levels, sans, mate: c.isCheckmate(), marks };
  } finally { Math.random = saved; }
}

async function runPool(pool, n, base, threads) {
  const seeds = [...Array(n)].map((_, i) => base + i);
  const out = [];
  let done = 0;
  await Promise.all([...Array(threads)].map((_, w) => new Promise((resolve, reject) => {
    const wk = new Worker(new URL(import.meta.url), { workerData: { pool, seeds: seeds.filter((_, i) => i % threads === w) } });
    wk.on('message', g => {
      out.push(g);
      if (++done % 200 === 0) process.stderr.write(`  ${pool}: ${done}/${n} games\n`);
    });
    wk.on('error', reject);
    wk.on('exit', resolve);
  })));
  return out.sort((a, b) => a.seed - b.seed);
}

function withFens(games) {
  return games.map(g => {
    const c = new Chess();
    const fens = [c.fen()];
    for (const s of g.sans) { c.move(s); fens.push(c.fen()); }
    return { g, fens };
  });
}

// ------------------------------------------------------------------------------------------------
// Mate in one / two from self-play
// ------------------------------------------------------------------------------------------------
const levelByPieces = k => (k <= 6 ? 1 : k <= 10 ? 2 : k <= 18 ? 3 : 0);

// Non-sequence puzzles are read out as a piece list, which says nothing about castling rights or
// en passant. So castling rights are dropped (the position stays legal) and positions with an en
// passant capture available are not used.
function puzzleFen(fen) {
  const f = fen.split(' ');
  if (f[3] !== '-') return null;
  return new Chess([f[0], f[1], '-', '-', f[4], f[5]].join(' ')).fen();
}

// Facts used to judge whether a position is a sensible puzzle.
function features(fen, keySan) {
  const c = new Chess(fen);
  const side = c.turn(), other = side === 'w' ? 'b' : 'w';
  const mat = material(fen);
  const m = mat.counts;
  const mv = new Chess(fen).move(keySan);
  return {
    side, diff: mat[side] - mat[other],
    twoQueens: (m.w.q || 0) > 1 || (m.b.q || 0) > 1,
    promoted: ['n', 'b', 'r'].some(t => (m.w[t] || 0) > 2 || (m.b[t] || 0) > 2),
    attackerPawns: m[side].p || 0, defenderPawns: m[other].p || 0,
    defenderMen: Object.values(m[other]).reduce((a, b) => a + b, 0),
    inCheck: c.inCheck(), halfmove: +fen.split(' ')[4],
    piece: mv.promotion ? 'promo' : mv.piece,
  };
}

// Higher is better; null = not used.
function naturalScore(f, level) {
  if (f.twoQueens || f.promoted || f.halfmove >= 60) return null;
  if (f.diff > (level === 1 ? 14 : 10)) return null;
  if (level === 3 && (f.defenderPawns < 2 || f.attackerPawns < 2)) return null;
  if (level === 2 && f.defenderMen < 3) return null;
  let s = 100 - Math.max(0, f.diff - 3) * 4;
  if (f.inCheck) s -= 15;
  return s;
}

function mateCandidates(indexed, kind) {
  const out = [];
  for (const { g, fens } of indexed) {
    for (const mk of g.marks) {
      if (kind === 'mate1' && !(mk.m1.length >= 1 && mk.m1.length <= 2)) continue;
      if (kind === 'mate2' && !(mk.m1.length === 0 && mk.m2.length === 1)) continue;
      const fen = puzzleFen(fens[mk.ply]);
      if (!fen) continue;
      const level = levelByPieces(pieceCount(fen));
      if (!level) continue;
      const played = g.sans.slice(mk.ply, mk.ply + 3);
      const keys = kind === 'mate1' ? mk.m1 : mk.m2;
      const keyUci = keys.includes(uciOf(fens[mk.ply], played[0])) ? uciOf(fens[mk.ply], played[0]) : keys[0];
      const f = features(fen, sanOf(fen, keyUci));
      const score = naturalScore(f, level);
      if (score === null) continue;
      out.push({ seed: g.seed, ply: mk.ply, fen, level, f, played, score: score + (kind === 'mate1' && mk.m1.length === 1 ? 10 : 0) });
    }
  }
  return out.sort((a, b) => b.score - a.score || a.seed - b.seed || a.ply - b.ply);
}

// Other defences after the key move of a mate in two, for the note.
function otherDefences(fen, tree) {
  const [key] = Object.keys(tree);
  const node = tree[key];
  if (!node.reply) return '';
  const c = new Chess(fen);
  c.move(key);
  const ranked = rankReplies(c, 1).filter(r => r.san !== node.reply);
  if (!ranked.length) return '';
  const shown = ranked.slice(0, 3).map(r => numbered(c.fen(), [r.san, r.wins[0]]));
  return `Other defences lose too: ${shown.join(', ')}${ranked.length > 3 ? ', and so on' : ''}.`;
}

function mateRecord(base, fen, n, prefer = {}) {
  const tree = mateTree(fen, n, prefer);
  const line = mainLine(tree, prefer.line || []);
  return { ...base, fen, goal: `mate${n}`, tree, line };
}

const problems = [];
function accept(rec, setId) {
  const errs = checkPuzzle(rec, setId);
  if (errs.length) { problems.push(`${setId}/${rec.id}: ${errs.join('; ')}`); return false; }
  return true;
}

function buildMateCandidate(cand, kind, level) {
  const n = kind === 'mate1' ? 1 : 2;
  if (kind === 'mate1') { const k = mateMoves(cand.fen, 1).length; if (k < 1 || k > 2) return null; }
  else if (mateMoves(cand.fen, 1).length || mateMoves(cand.fen, 2).length !== 1) return null;
  const rec = mateRecord({ id: `${kind}-candidate`, level }, cand.fen, n, { line: cand.played, order: [cand.played[0]] });
  if (treeMoves(cand.fen, rec.tree).some(m => m.flags.includes('e') || m.flags.includes('k') || m.flags.includes('q'))) return null;
  if (n === 2) rec.note = otherDefences(cand.fen, rec.tree) || undefined;
  return accept(rec, kind) ? rec : null;
}

// Material as the solver hears it, for spreading puzzles out: 'KQR v KP' (the solver's men
// first), and every mate of a lone king as one kind.
function materialKind(fen) {
  const m = materialCounts(fen), side = fen.split(' ')[1], other = side === 'w' ? 'b' : 'w';
  const men = s => Object.entries(m[s]).map(([t, k]) => t.toUpperCase().repeat(k)).join('').split('').sort().join('');
  return Object.keys(m[other]).length === 1 ? 'lone king' : `${men(side)} v ${men(other)}`;
}

// Within each level, easy first (sorted), but a puzzle waits while the same kind of material was
// among the last `gap` ones, so the set does not open with a run of the same mate.
function spread(sorted, gap = 3) {
  const out = [];
  for (const lv of [1, 2, 3]) {
    const rest = sorted.filter(x => x.rec.level === lv);
    const recent = [];
    while (rest.length) {
      const i = Math.max(0, rest.findIndex(x => !recent.includes(materialKind(x.rec.fen))));
      const [x] = rest.splice(i, 1);
      out.push(x);
      recent.push(materialKind(x.rec.fen));
      if (recent.length > gap) recent.shift();
    }
  }
  return out;
}

// Picks `want` puzzles per level: about 70 % with White to move, at most 40 % mating with the
// same kind of piece, at most 20 % against a lone king (the drills cover those), one per game
// and one per exercise (a position, its mirror images and its colour swaps: exerciseKeys).
// The limits are relaxed step by step only if a level would stay short.
function buildMateSet(indexed, kind, plan, keep = new Set()) {
  const cands = mateCandidates(indexed, kind);
  const prefix = kind === 'mate1' ? 'm1' : 'm2';
  const usedGames = new Set(), boards = new Set();
  const chosen = [];
  for (const [level, want] of Object.entries(plan)) {
    const lv = +level;
    const quota = { w: Math.round(want * 0.7), b: want - Math.round(want * 0.7) };
    const kindCap = Math.ceil(want * 0.4), loneCap = Math.round(want * 0.2);
    const got = [], sides = { w: 0, b: 0 }, kinds = {};
    let lone = 0;
    const pass = (relax, keptOnly = false) => {
      for (const cand of cands) {
        if (got.length >= want) return;
        if (cand.level !== lv || usedGames.has(cand.seed) || exerciseKeys(cand.fen).some(k => boards.has(k))) continue;
        if (keptOnly && !keep.has(contentId(prefix, cand.fen))) continue;
        if (relax < 1 && (sides[cand.f.side] >= quota[cand.f.side] || (kinds[cand.f.piece] || 0) >= kindCap)) continue;
        if (relax < 2 && cand.f.defenderMen === 1 && lone >= loneCap) continue;
        const rec = buildMateCandidate(cand, kind, lv);
        if (!rec) continue;
        got.push({ rec, cand });
        usedGames.add(cand.seed); boards.add(exerciseKeys(cand.fen)[0]);
        sides[cand.f.side]++; kinds[cand.f.piece] = (kinds[cand.f.piece] || 0) + 1;
        if (cand.f.defenderMen === 1) lone++;
      }
    };
    pass(2, true);   // the puzzles already in the data, whatever the quotas (see --keep)
    for (const relax of [0, 1, 2]) pass(relax);
    if (got.length < want) problems.push(`${kind}: level ${lv} has only ${got.length}/${want}`);
    chosen.push(...got);
  }
  chosen.sort((a, b) => a.rec.level - b.rec.level || pieceCount(a.rec.fen) - pieceCount(b.rec.fen) || a.cand.seed - b.cand.seed);
  return spread(chosen).map(x => order(fromMoveOne({ ...x.rec, id: contentId(prefix, x.rec.fen) })));
}

// A position that is given on its own starts at move 1, and so do the moves in its note; the game
// it comes from may have been at move 100. (The id keeps the number of the game.)
function fromMoveOne(rec) {
  const fen = [...rec.fen.split(' ').slice(0, 4), '0', '1'].join(' ');
  return { ...rec, fen, note: rec.note && otherDefences(fen, rec.tree) };
}

// ------------------------------------------------------------------------------------------------
// Game finishes
// ------------------------------------------------------------------------------------------------
function buildGames(indexed, want = 40, keep = new Set()) {
  const cands = [];
  for (const { g, fens } of indexed) {
    const inRange = g.marks.filter(m => m.ply >= 14 && m.ply <= 50);
    if (!inRange.length) continue;
    // The first position in range with a forced mate: it must have a single key move, so no
    // earlier mate was missed in the part of the game the learner follows.
    const mk = inRange[0];
    const n = mk.m1.length ? 1 : 2;
    if ((n === 1 ? mk.m1 : mk.m2).length !== 1) continue;
    const fen = fens[mk.ply];
    const o = OPENINGS.find(x => x.id === g.opening);
    const mat = material(fen);
    if ((mat.counts.w.q || 0) > 1 || (mat.counts.b.q || 0) > 1) continue;
    const level = mk.ply <= 25 ? 1 : mk.ply <= 37 ? 2 : 3;
    const score = 100 - Math.abs(mat.w - mat.b) * 3 + (n === 2 ? 10 : 0);
    cands.push({ g, ply: mk.ply, fen, n, level, title: o.name.replace(/'/g, '\u2019'), score });
  }
  cands.sort((a, b) => b.score - a.score || a.g.seed - b.g.seed);
  const plan = { 1: Math.round(want / 3), 2: want - 2 * Math.round(want / 3), 3: Math.round(want / 3) };
  const titles = new Set();
  const chosen = [];
  const counts = {};
  for (const cand of cands) counts[cand.level] = (counts[cand.level] || 0) + 1;
  // A level with too few candidates passes its places on to the next level.
  let carry = 0;
  for (const lv of [1, 2, 3]) {
    const k = plan[lv] + carry;
    let got = 0;
    // The games already in the data first (see --keep), then the rest, each by score.
    const kept = c => keep.has(contentId('gm', c.g.sans.slice(0, c.ply).join(' ')));
    const here = cands.filter(x => x.level === lv);
    for (const cand of [...here.filter(kept), ...here.filter(c => !kept(c))]) {
      if (got >= k) break;
      if (titles.has(cand.title)) continue;
      const moves = cand.g.sans.slice(0, cand.ply);
      const played = cand.g.sans.slice(cand.ply, cand.ply + 3);
      const base = {
        id: 'game-candidate', level: lv, title: cand.title,
        intro: `A game between two computer players that opened with ${/^(Petrov|Alekhine|Bird)\u2019s/.test(cand.title) ? '' : 'the '}${cand.title}. Follow it move by move, then find the forced mate.`,
        start: STANDARD, moves,
      };
      const rec = mateRecord(base, cand.fen, cand.n, { line: played, order: [played[0]], replies: [played[1]] });
      if (Object.keys(rec.tree).length !== 1) continue;
      if (cand.n === 2) rec.note = otherDefences(cand.fen, rec.tree) || undefined;
      if (!accept(rec, 'games')) continue;
      titles.add(cand.title);
      chosen.push(rec);
      got++;
    }
    carry = k - got;
    if (got < plan[lv]) problems.push(`games: level ${lv} has ${got}/${plan[lv]} (candidates ${counts[lv] || 0})`);
  }
  chosen.sort((a, b) => a.level - b.level || a.moves.length - b.moves.length);
  return chosen.map(r => order({ ...r, id: contentId('gm', r.moves.join(' ')) }));
}

// ------------------------------------------------------------------------------------------------
// Patterns and traps
// ------------------------------------------------------------------------------------------------
async function winRecord(base, fen, wanted) {
  const scores = await scoreMoves(fen, 9);
  const best = scores[0].score;
  const accepted = scores.filter(s => s.score >= best - 100);
  const rest = scores.filter(s => s.score < best - 100);
  const gap = rest.length ? best - rest[0].score : Infinity;
  const tree = {};
  for (const s of [...accepted].sort((a, b) => (b.san === wanted) - (a.san === wanted))) tree[s.san] = {};
  return { rec: { ...base, fen, goal: 'win', tree, line: [wanted] }, scores, gap };
}

function buildPatterns() {
  const out = [];
  for (const p of PATTERNS) {
    const n = +p.goal.slice(4);
    let fen, base = { id: `pat-${p.slug}` };
    if (p.moves) {
      const c = replayMoves(p.moves);
      fen = c.fen();
      base = { ...base, start: STANDARD, moves: c.history() };
    } else fen = new Chess(p.fen).fen();
    const pp = positionProblems(fen);
    if (pp.length) { problems.push(`patterns/${p.slug}: ${pp.join('; ')}`); continue; }
    const shortest = shortestMate(fen);
    if (shortest !== n) { problems.push(`patterns/${p.slug}: shortest mate ${shortest}, goal ${p.goal}`); continue; }
    const replies = p.replies || p.line.filter((_, i) => i % 2 === 1);
    const rec = mateRecord({ ...base, level: p.level, title: p.title, intro: p.intro }, fen, n, { line: p.line, replies, order: [p.line[0]] });
    rec.note = p.note;
    const keys = Object.keys(rec.tree);
    if (keys.length !== 1) { problems.push(`patterns/${p.slug}: ${keys.length} key moves (${keys.join(' ')})`); continue; }
    if (rec.line.join(' ') !== p.line.join(' ')) { problems.push(`patterns/${p.slug}: line ${rec.line.join(' ')} differs from ${p.line.join(' ')}`); continue; }
    if (accept(rec, 'patterns')) out.push(order(rec));
  }
  // Easy first, like the other sets; within a level the order above (by theme) stays.
  return out.sort((a, b) => a.level - b.level);
}

async function buildTraps() {
  const out = [];
  for (const t of TRAPS) {
    const c = replayMoves(t.moves);
    const fen = c.fen();
    const base = { id: `tr-${t.slug}`, level: t.level, title: t.title, intro: t.intro, start: STANDARD, moves: c.history() };
    let rec;
    if (t.goal === 'win') {
      const r = await winRecord(base, fen, t.line[0]);
      rec = r.rec;
      const keys = Object.keys(rec.tree);
      const top = r.scores.slice(0, 4).map(s => `${s.san} ${s.score}`).join(', ');
      if (!keys.includes(t.line[0])) { problems.push(`traps/${t.slug}: ${t.line[0]} is not among the best moves (${top})`); continue; }
      if (r.gap < 250) { problems.push(`traps/${t.slug}: the best moves beat the rest by only ${r.gap} cp (${top})`); continue; }
      console.log(`  trap ${t.slug}: accepted ${keys.join(' ')} (${top})`);
    } else {
      const n = +t.goal.slice(4);
      const shortest = shortestMate(fen);
      if (shortest !== n) { problems.push(`traps/${t.slug}: shortest mate ${shortest}, goal ${t.goal}`); continue; }
      rec = mateRecord(base, fen, n, { line: t.line, replies: t.replies || t.line.filter((_, i) => i % 2 === 1), order: [t.line[0]] });
      if (rec.line.join(' ') !== t.line.join(' ')) { problems.push(`traps/${t.slug}: line ${rec.line.join(' ')} differs from ${t.line.join(' ')}`); continue; }
      console.log(`  trap ${t.slug}: keys ${Object.keys(rec.tree).join(' ')}`);
    }
    rec.note = t.note;
    if (accept(rec, 'traps')) out.push(order(rec));
  }
  // Easy first, like the other sets; within a level the order above stays.
  return out.sort((a, b) => a.level - b.level);
}

// Stable key order in the JSON.
const KEY_ORDER = ['id', 'fen', 'goal', 'level', 'title', 'intro', 'start', 'moves', 'tree', 'line', 'note'];
function order(rec) {
  const o = {};
  for (const k of KEY_ORDER) if (rec[k] !== undefined) o[k] = rec[k];
  return o;
}

// ------------------------------------------------------------------------------------------------
// Main
// ------------------------------------------------------------------------------------------------
async function main() {
  const threads = +arg('--threads', Math.max(1, Math.min(4, os.cpus().length)));
  const nMates = +arg('--games', 4800), nWeak = +arg('--weak', 4000);
  const cacheFile = arg('--cache', null);
  const shipped = fileURLToPath(new URL('../src/data/puzzles.json', import.meta.url));
  const outFile = arg('--out', shipped);
  const only = arg('--only', SET_IDS.join(',')).split(',');
  const t0 = Date.now();
  const old = fs.existsSync(outFile) ? JSON.parse(fs.readFileSync(outFile, 'utf8')) : { sets: {} };
  const keepArg = arg('--keep', null), keepFile = keepArg || shipped;
  if (keepArg && keepArg !== 'none' && !fs.existsSync(keepArg)) throw new Error(`--keep ${keepArg}: no such file (--keep none selects from scratch)`);
  const kept = keepFile !== 'none' && fs.existsSync(keepFile) ? JSON.parse(fs.readFileSync(keepFile, 'utf8')) : { sets: {} };
  const keep = new Set(Object.values(kept.sets || {}).flat().map(p => p?.id).filter(Boolean));
  const sets = {};
  for (const id of SET_IDS) sets[id] = old.sets?.[id] || [];

  if (only.includes('patterns')) { console.log('patterns'); sets.patterns = buildPatterns(); }
  if (only.includes('traps')) { console.log('traps'); sets.traps = await buildTraps(); }

  if (['mate1', 'mate2', 'games'].some(s => only.includes(s))) {
    // Games are played by seed, so a cache is extended with the missing seeds only.
    const pools = cacheFile && fs.existsSync(cacheFile) ? JSON.parse(fs.readFileSync(cacheFile, 'utf8')) : { mates: [], weak: [] };
    const missing = { mates: nMates - pools.mates.length, weak: nWeak - pools.weak.length };
    if (missing.mates > 0 || missing.weak > 0) {
      console.log(`self-play: ${Math.max(0, missing.mates)} games for the mate sets, ${Math.max(0, missing.weak)} weak games, ${threads} threads`);
      if (missing.mates > 0) pools.mates.push(...await runPool('mates', missing.mates, 100000 + pools.mates.length, threads));
      if (missing.weak > 0) pools.weak.push(...await runPool('weak', missing.weak, 500000 + pools.weak.length, threads));
      if (cacheFile) fs.writeFileSync(cacheFile, JSON.stringify(pools));
      console.log(`self-play done (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
    }
    pools.mates = pools.mates.slice(0, nMates);
    pools.weak = pools.weak.slice(0, nWeak);
    const mates = withFens(pools.mates);
    if (only.includes('mate1')) sets.mate1 = buildMateSet(mates, 'mate1', { 1: 40, 2: 40, 3: 40 }, keep);
    if (only.includes('mate2')) sets.mate2 = buildMateSet(mates, 'mate2', { 1: 16, 2: 32, 3: 32 }, keep);
    if (only.includes('games')) sets.games = buildGames(withFens(pools.weak), 40, keep);
  }

  for (const [set, list] of Object.entries(sets)) for (const e of checkSetRules(set, list)) problems.push(`${set}: ${e}`);
  const ids = new Set();
  for (const list of Object.values(sets)) for (const p of list) { if (ids.has(p.id)) problems.push(`duplicate id ${p.id}`); ids.add(p.id); }

  // One puzzle per line keeps the file readable and diffs small.
  const body = SET_IDS.map(set => `${JSON.stringify(set)}:[\n${sets[set].map(p => JSON.stringify(p)).join(',\n')}\n]`).join(',\n');
  fs.writeFileSync(outFile, `{"version":1,"sets":{\n${body}\n}}\n`);
  console.log(`wrote ${outFile}`);
  for (const set of SET_IDS) {
    const list = sets[set];
    const lv = {}, side = { w: 0, b: 0 }, goals = {};
    for (const p of list) { lv[p.level] = (lv[p.level] || 0) + 1; side[p.fen.split(' ')[1]]++; goals[p.goal] = (goals[p.goal] || 0) + 1; }
    console.log(`  ${set}: ${list.length} (levels ${JSON.stringify(lv)}, goals ${JSON.stringify(goals)}, White/Black to move ${side.w}/${side.b})`);
  }
  for (const set of SET_IDS) {
    const before = (kept.sets?.[set] || []).map(p => p.id), now = new Set(sets[set].map(p => p.id));
    const gone = before.filter(id => !now.has(id)), added = [...now].filter(id => !before.includes(id));
    if (gone.length || added.length) console.log(`  ${set} against ${keepFile}: dropped ${gone.join(' ') || 'none'}; new ${added.join(' ') || 'none'}`);
  }
  if (problems.length) { console.log(`\n${problems.length} problem(s), puzzles dropped:`); for (const p of problems) console.log(`  ${p}`); }
  console.log(`total ${((Date.now() - t0) / 1000).toFixed(0)} s`);
}

if (isMainThread) await main();
else for (const s of workerData.seeds) parentPort.postMessage(playGame(s, workerData.pool));
