// Engine tests: move generation (perft, chess.js cross-check), FEN handling, draw rules, the mate
// finder (checked against an independent chess.js brute force), tactics, endgame play and timing.
// Run: node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import { LEVELS, legalMovesUci, perft, bestMove, mateMoves } from '../src/lib/engine.js';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const uciOf = m => m.from + m.to + (m.promotion || '');
const sorted = a => [...a].sort();

// Deterministic pseudo-random numbers so a failure can be reproduced.
function rng(seed) {
  return () => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return seed / 0x80000000; };
}

// Plays a uci move on a chess.js game (throws if it is illegal).
const play = (chess, uci) => chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });

// ---------------------------------------------------------------------------------------------
// Move generation
// ---------------------------------------------------------------------------------------------
const PERFT = [
  [START, [20, 400, 8902, 197281]],
  ['r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1', [48, 2039, 97862, 4085603]],
  ['8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1', [14, 191, 2812, 43238]],
  ['r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1', [6, 264, 9467, 422333]],
  ['rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8', [44, 1486, 62379, 2103487]],
  ['r4rk1/1pp1qppp/p1np1n2/2b1p1B1/2B1P1b1/P1NP1N2/1PP1QPPP/R4RK1 w - - 0 10', [46, 2079, 89890, 3894594]],
];

test('perft matches the reference counts (depth 1-4)', () => {
  for (const [fen, counts] of PERFT) {
    counts.forEach((n, i) => assert.equal(perft(fen, i + 1), n, `perft(${i + 1}) of ${fen}`));
  }
});

test('perft on special-rule positions (published counts)', () => {
  // en passant that would expose the king, en passant out of check, castling with check,
  // castling prevented, promotions (also to give check), stalemate traps, discovered and double check
  const cases = [
    ['3k4/3p4/8/K1P4r/8/8/8/8 b - - 0 1', 6, 1134888],
    ['8/8/4k3/8/2p5/8/B2P2K1/8 w - - 0 1', 6, 1015133],
    ['8/8/1k6/2b5/2pP4/8/5K2/8 b - d3 0 1', 6, 1440467],
    ['8/5bk1/8/2Pp4/8/1K6/8/8 w - d6 0 1', 6, 824064],
    ['5k2/8/8/8/8/8/8/4K2R w K - 0 1', 6, 661072],
    ['3k4/8/8/8/8/8/8/R3K3 w Q - 0 1', 6, 803711],
    ['r3k2r/1b4bq/8/8/8/8/7B/R3K2R w KQkq - 0 1', 4, 1274206],
    ['r3k2r/8/3Q4/8/8/5q2/8/R3K2R b KQkq - 0 1', 4, 1720476],
    ['2K2r2/4P3/8/8/8/8/8/3k4 w - - 0 1', 6, 3821001],
    ['8/8/1P2K3/8/2n5/1q6/8/5k2 b - - 0 1', 5, 1004658],
    ['4k3/1P6/8/8/8/8/K7/8 w - - 0 1', 6, 217342],
    ['8/P1k5/K7/8/8/8/8/8 w - - 0 1', 6, 92683],
    ['K1k5/8/P7/8/8/8/8/8 w - - 0 1', 6, 2217],
    ['8/k1P5/8/1K6/8/8/8/8 w - - 0 1', 7, 567584],
    ['8/8/2k5/5q2/5n2/8/5K2/8 b - - 0 1', 4, 23527],
  ];
  for (const [fen, d, n] of cases) {
    assert.equal(perft(fen, d), n, `perft(${d}) of ${fen}`);
    assert.equal(perft(fen, 2), new Chess(fen).perft(2), `perft(2) against chess.js for ${fen}`);
  }
});

test('legal moves match chess.js in positions from random games', () => {
  const rnd = rng(20261217);
  const starts = [START, PERFT[1][0], PERFT[3][0], PERFT[4][0]];
  let positions = 0, games = 0, epCaptures = 0, promotions = 0, castles = 0;
  while (positions < 700) {
    const c = new Chess(starts[games++ % starts.length]);
    let ref;
    for (let ply = 0; ply < 120 && (ref = c.moves({ verbose: true })).length; ply++) {
      const fen = c.fen();
      assert.deepEqual(sorted(legalMovesUci(fen)), sorted(ref.map(uciOf)), fen);
      positions++;
      if (ref.some(m => m.flags.includes('e'))) epCaptures++;
      if (ref.some(m => m.promotion)) promotions++;
      if (ref.some(m => /[kq]/.test(m.flags))) castles++;
      // favour en passant, castling and double steps so those rules get exercised
      const ep = ref.filter(m => m.flags.includes('e')), big = ref.filter(m => m.flags.includes('b'));
      const castling = ref.filter(m => /[kq]/.test(m.flags));
      let mv = ref[Math.floor(rnd() * ref.length)];
      if (ep.length && rnd() < 0.9) mv = ep[0];
      else if (castling.length && rnd() < 0.3) mv = castling[Math.floor(rnd() * castling.length)];
      else if (big.length && rnd() < 0.4) mv = big[Math.floor(rnd() * big.length)];
      c.move(mv);
      if (mv.flags.includes('b')) {
        // the same position written with the en-passant square always present
        const f = c.fen().split(' ');
        f[3] = mv.from[0] + (mv.color === 'w' ? '3' : '6');
        assert.deepEqual(sorted(legalMovesUci(f.join(' '))), sorted(c.moves({ verbose: true }).map(uciOf)), f.join(' '));
      }
    }
  }
  assert.ok(epCaptures >= 5 && promotions >= 5 && castles >= 20, `coverage: ep ${epCaptures}, promotions ${promotions}, castling ${castles}`);
});

test('FEN handling: optional fields, en passant, castling notation, bad input', () => {
  assert.equal(legalMovesUci(START).length, 20);
  assert.deepEqual(sorted(legalMovesUci('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w')), sorted(legalMovesUci(START)));
  assert.deepEqual(sorted(legalMovesUci('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -')), sorted(legalMovesUci(START)));
  // en passant only when the square is given
  assert.ok(legalMovesUci('8/8/8/KPp5/8/8/8/k7 w - c6 0 1').includes('b5c6'));
  assert.ok(!legalMovesUci('8/8/8/KPp5/8/8/8/k7 w - - 0 1').includes('b5c6'));
  // ...and not when the capture would expose the king along the rank
  assert.ok(!legalMovesUci('8/8/8/KPp4r/8/8/8/k7 w - c6 0 1').includes('b5c6'));
  // castling is the king's two-square move; never through an attacked square
  const castle = legalMovesUci('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1');
  assert.ok(castle.includes('e1g1') && castle.includes('e1c1'));
  const black = legalMovesUci('r3k2r/8/8/8/8/8/8/R3K2R b KQkq - 0 1');
  assert.ok(black.includes('e8g8') && black.includes('e8c8'));
  assert.ok(!legalMovesUci('r3k2r/8/8/8/8/8/5r2/R3K2R w KQkq - 0 1').includes('e1g1'));
  assert.ok(!legalMovesUci('4k3/8/8/8/8/8/8/4K3 w KQ - 0 1').some(m => m === 'e1g1' || m === 'e1c1'), 'rights without rooks are ignored');
  // all four promotions
  assert.deepEqual(sorted(legalMovesUci('8/4P3/8/8/8/k7/8/K7 w - - 0 1').filter(m => m.startsWith('e7'))), ['e7e8b', 'e7e8n', 'e7e8q', 'e7e8r']);
  // bad input throws
  const bad = ['', 'hello', '8/8/8/8/8/8/8/8 w - - 0 1', 'k6k/8/8/8/8/8/8/K7 w - - 0 1', 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP w',
    'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR x', 'P3k3/8/8/8/8/8/8/4K3 w - - 0 1', '4k3/8/8/8/8/8/8/4K2r b - - 0 1', null];
  for (const fen of bad) {
    assert.throws(() => legalMovesUci(fen), Error, JSON.stringify(fen));
    assert.throws(() => bestMove(fen), Error, JSON.stringify(fen));
    assert.throws(() => mateMoves(fen, 1), Error, JSON.stringify(fen));
  }
});

// ---------------------------------------------------------------------------------------------
// Mate finder, checked against an independent brute force on chess.js
// ---------------------------------------------------------------------------------------------
// Moves of the side to move that force mate in at most n moves.
function bruteMate(fen, n) {
  const defenderLoses = (c, k) => {           // defender to move, k attacker moves left
    if (c.isCheckmate()) return true;
    if (k === 0 || c.isGameOver()) return false;
    for (const r of c.moves({ verbose: true })) {
      c.move(r);
      const lost = k === 1 ? c.moves().some(s => s.endsWith('#')) : attackerMates(c, k);
      c.undo();
      if (!lost) return false;
    }
    return true;
  };
  const attackerMates = (c, k) => {
    for (const m of c.moves({ verbose: true })) {
      c.move(m); const ok = defenderLoses(c, k - 1); c.undo();
      if (ok) return true;
    }
    return false;
  };
  const c = new Chess(fen), out = [];
  for (const m of c.moves({ verbose: true })) { c.move(m); if (defenderLoses(c, n - 1)) out.push(uciOf(m)); c.undo(); }
  return out.sort();
}

test('mateMoves: known positions', () => {
  assert.deepEqual(mateMoves('r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4', 1), ['h5f7']);
  assert.deepEqual(mateMoves('6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1', 1), ['d1d8']);
  assert.deepEqual(mateMoves('6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1', 3), ['d1d8']);
  assert.deepEqual(sorted(mateMoves('7k/5Ppp/8/8/8/8/8/K7 w - - 0 1', 1)), ['f7f8q', 'f7f8r']);   // not the minor promotions
  assert.deepEqual(sorted(mateMoves('7k/5Q2/6K1/8/8/8/8/8 w - - 0 1', 1)), ['f7e8', 'f7f8', 'f7g7', 'f7h7']);
  assert.deepEqual(mateMoves(START, 2), []);
  assert.deepEqual(mateMoves('7k/8/6K1/8/8/8/8/8 w - - 0 1', 3), []);    // nothing to mate with
  assert.deepEqual(mateMoves('rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3', 1), []);   // already mated
  assert.deepEqual(mateMoves('k7/8/1K6/8/8/8/8/7R w - - 0 1', 0), []);
  assert.throws(() => mateMoves(START, 5), RangeError);
});

test('mateMoves agrees with a brute-force solver (mates in 1, 2 and 3)', () => {
  const cases = [
    ['r2qkb1r/pp2nppp/3p4/2pNN1B1/2BnP3/3P4/PPP2PPP/R2bK2R w KQkq - 1 1', 2],
    ['6k1/pp4p1/2p5/2bp4/8/P5Pb/1P3rrP/2BRRN1K b - - 0 1', 2],
    ['4k3/8/4K3/8/8/8/8/R7 w - - 0 1', 1],
    ['8/8/8/8/8/1K6/2Q5/k7 w - - 0 1', 2],
    ['7k/5Ppp/8/8/8/8/8/K7 w - - 0 1', 2],
    ['7k/8/5K2/8/8/8/8/6R1 b - - 0 1', 2],                   // the lone king to move: nothing to find
    ['8/k7/8/1K6/1R6/8/8/8 w - - 0 1', 3],                   // mate in exactly three
    ['1k6/8/8/2K5/8/3R4/8/8 w - - 0 1', 3],                  // two different first moves
  ];
  // positions from random games where the side to move has a mate in one, and the position two
  // plies earlier (which may or may not hold a mate in two)
  const rnd = rng(99);
  let found = 0;
  while (found < 6) {
    const c = new Chess(), fens = [];
    let moves;
    while ((moves = c.moves({ verbose: true })).length && fens.length < 200) {
      fens.push(c.fen());
      if (fens.length >= 3 && moves.some(m => m.san.endsWith('#'))) {
        cases.push([fens[fens.length - 1], 1], [fens[fens.length - 3], 2]);
        found++;
        break;
      }
      const sharp = moves.filter(m => m.san.includes('+') || m.captured);
      const pool = sharp.length && rnd() < 0.5 ? sharp : moves;
      c.move(pool[Math.floor(rnd() * pool.length)]);
    }
  }
  for (const [fen, n] of cases) assert.deepEqual(sorted(mateMoves(fen, n)), bruteMate(fen, n), `mate in ${n}: ${fen}`);
  assert.deepEqual(mateMoves('8/k7/8/1K6/1R6/8/8/8 w - - 0 1', 3), ['b5c6']);
  assert.deepEqual(mateMoves('8/k7/8/1K6/1R6/8/8/8 w - - 0 1', 2), []);
});

// ---------------------------------------------------------------------------------------------
// Search
// ---------------------------------------------------------------------------------------------
test('LEVELS: eight levels with sentence-case names and one-line descriptions', () => {
  assert.equal(LEVELS.length, 8);
  LEVELS.forEach((l, i) => {
    assert.equal(l.level, i + 1);
    assert.match(l.name, /^[A-Z][a-z]*( [a-z]+)*$/);
    assert.ok(typeof l.desc === 'string' && l.desc.length > 10 && !/\n/.test(l.desc) && !/\belo\b|rating/i.test(l.desc), l.desc);
  });
});

test('bestMove: result shape, score sign, positions without moves', () => {
  const r = bestMove(START, { depth: 3 });
  assert.ok(legalMovesUci(START).includes(r.uci));
  assert.equal(r.depth, 3);
  assert.ok(r.nodes > 0 && Array.isArray(r.pv) && r.pv[0] === r.uci && r.mate === null && Number.isInteger(r.score));
  // a queen up: positive for the side to move, negative for the other
  assert.ok(bestMove('4k3/8/8/8/8/8/8/3QK3 w - - 0 1', { depth: 2 }).score > 500);
  assert.ok(bestMove('4k3/8/8/8/8/8/8/3QK3 b - - 0 1', { depth: 2 }).score < -500);
  // checkmated and stalemated
  const mated = bestMove('rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3');
  assert.equal(mated.uci, null); assert.equal(mated.mate, 0); assert.deepEqual(mated.pv, []);
  const stale = bestMove('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1');
  assert.equal(stale.uci, null); assert.equal(stale.mate, null); assert.equal(stale.score, 0);
  // the side to move is mated next move whatever it does
  const lost = bestMove('7N/8/8/8/8/p3r3/P1k5/K7 w - - 0 1', { depth: 3 });
  assert.equal(lost.mate, -1); assert.ok(['h8g6', 'h8f7'].includes(lost.uci));
  // levels out of range are clamped, not rejected
  assert.ok(legalMovesUci(START).includes(bestMove(START, { level: 0 }).uci));
  assert.ok(legalMovesUci(START).includes(bestMove(START, { level: 99, timeMs: 50 }).uci));
});

test('tactics: takes a free queen, finds mates, does not hang its queen', () => {
  const freeQueen = [
    ['rnb1kbnr/pppp1ppp/8/4p3/7q/5N2/PPPPPPPP/RNBQKB1R w KQkq - 2 3', 'f3h4'],
    ['rnbqkb1r/pppppppp/5n2/7Q/4P3/8/PPPP1PPP/RNB1KBNR b KQkq - 2 2', 'f6h5'],
  ];
  for (const [fen, uci] of freeQueen) {
    for (let level = 1; level <= 4; level++) {
      let took = 0;
      for (let k = 0; k < 10; k++) if (bestMove(fen, { level }).uci === uci) took++;
      assert.ok(took >= 8, `level ${level} took the free queen ${took}/10 times in ${fen}`);
    }
  }
  const backRank = '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1';
  for (let level = 1; level <= 5; level++) {
    const r = bestMove(backRank, { level });
    assert.equal(r.uci, 'd1d8', `level ${level} mate in one`); assert.equal(r.mate, 1);
  }
  const mate2 = 'r2qkb1r/pp2nppp/3p4/2pNN1B1/2BnP3/3P4/PPP2PPP/R2bK2R w KQkq - 1 1';   // 1.Nf6+ gxf6 2.Bxf7#
  for (const level of [3, 4, 5]) {
    const r = bestMove(mate2, { level });
    assert.equal(r.uci, 'd5f6', `level ${level} mate in two`); assert.equal(r.mate, 2);
  }
  // from level 4 on the queen is never left where it can be taken for less than its value
  const queenPositions = [
    'r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5Q2/PPPP1PPP/RNB1KBNR w KQkq - 2 3',
    'rnb1kbnr/pppp1ppp/5q2/4p3/4P3/2N5/PPPP1PPP/R1BQKBNR b KQkq - 2 3',
    'r1b1kb1r/pppp1ppp/2n2n2/4p1q1/2B1P3/2NP4/PPP2PPP/R1BQK1NR b KQkq - 0 5',    // queen attacked by a bishop
    'rnb1kbnr/ppp2ppp/8/3qp3/8/2N5/PPPP1PPP/R1BQKBNR b KQkq - 1 4',              // queen attacked by a knight
    'rnbqkb1r/ppp2ppp/5n2/3p4/3P4/2N2Q2/PPP2PPP/R1B1KBNR w KQkq - 0 5',
  ];
  for (const fen of queenPositions) {
    for (const level of [4, 4, 4, 5]) {
      const r = bestMove(fen, { level });
      const c = new Chess(fen), us = c.turn(), them = us === 'w' ? 'b' : 'w';
      const mv = play(c, r.uci);
      if (mv.captured === 'q' || c.isCheckmate()) continue;          // a queen trade or a mate is fine
      const sq = c.board().flat().find(s => s && s.type === 'q' && s.color === us)?.square;
      assert.ok(sq, `level ${level} lost its queen with ${r.uci} in ${fen}`);
      const attackers = c.attackers(sq, them), defended = c.attackers(sq, us).length > 0;
      const cheap = attackers.some(a => c.get(a).type !== 'q' && c.get(a).type !== 'k');
      assert.ok(!cheap && (attackers.length === 0 || defended), `level ${level} hung its queen with ${r.uci} in ${fen}`);
    }
  }
});

test('bestMove always returns a legal move (random positions, fixed-depth levels)', () => {
  const rnd = rng(7);
  for (let g = 0; g < 4; g++) {
    const c = new Chess(), hist = [];
    for (let ply = 0; ply < 70 && !c.isGameOver(); ply++) {
      const fen = c.fen();
      const level = 1 + Math.floor(rnd() * 4);
      const r = bestMove(fen, { level, history: hist });
      assert.ok(legalMovesUci(fen).includes(r.uci), `${r.uci} at level ${level} in ${fen}`);
      hist.push(fen);
      // mix engine moves with random ones so the positions stay varied
      if (rnd() < 0.5) play(c, r.uci); else { const ms = c.moves(); c.move(ms[Math.floor(rnd() * ms.length)]); }
    }
  }
});

test('draws: repetition against the game history, fifty-move rule, dead material', () => {
  // White is winning and avoids the move that would repeat a position for the third time
  const fen = '8/8/8/3k4/8/8/2Q5/4K3 w - - 10 40';
  const first = bestMove(fen, { depth: 4 });
  const c = new Chess(fen); play(c, first.uci);
  const after = c.fen();
  const avoid = bestMove(fen, { depth: 4, history: [after, START, after] });
  assert.notEqual(avoid.uci, first.uci, 'avoids completing a threefold repetition');
  assert.ok(avoid.score > 500);
  assert.ok(bestMove(fen, { depth: 4, history: [after] }).score > 500, 'a second occurrence is not yet a draw');
  // the lone king heads for the repetition instead
  const def = '8/8/8/3k4/8/8/2Q5/4K3 b - - 10 40';
  const target = new Chess(def); play(target, 'd5e5');
  const r = bestMove(def, { depth: 4, history: [target.fen(), START, target.fen()] });
  assert.equal(r.uci, 'd5e5'); assert.equal(r.score, 0);
  // fifty-move rule: with the clock at 99 every quiet move draws, unless it mates
  assert.equal(bestMove('8/8/8/3k4/8/8/2Q5/4K3 w - - 99 80', { depth: 4 }).score, 0);
  assert.equal(bestMove('7k/8/6K1/8/8/8/8/1Q6 w - - 99 80', { depth: 3 }).mate, 1);
  // dead material scores zero
  assert.equal(bestMove('8/8/3k4/8/8/2NK4/8/8 w - - 0 1', { depth: 5 }).score, 0);
  assert.equal(bestMove('8/2b5/3k4/8/8/3KB3/8/8 w - - 0 1', { depth: 5 }).score, 0);   // bishops on one colour
});

test('never stalemates a lone king when winning (any level)', () => {
  // the queen already boxes the king in: most natural king moves (and some queen moves) stalemate
  for (const fen of ['8/8/8/8/8/8/5Q2/K6k w - - 0 1', 'k7/8/1Q6/8/8/8/8/K7 w - - 0 1']) {
    for (const level of [1, 1, 1, 1, 1, 1, 2, 2, 3, 4, 5]) {
      const c = new Chess(fen);
      play(c, bestMove(fen, { level }).uci);
      assert.ok(!c.isStalemate(), `level ${level} stalemated in ${fen}`);
    }
  }
});

test('KPK: holds a drawn ending, wins a won one', () => {
  const game = (fen, plies) => {
    const c = new Chess(fen), hist = [];
    while (!c.isGameOver() && c.history().length < plies) {
      const r = bestMove(c.fen(), { depth: 6, history: hist });
      hist.push(c.fen()); play(c, r.uci);
    }
    return c;
  };
  const whiteHeavy = c => c.board().flat().some(s => s && s.color === 'w' && (s.type === 'q' || s.type === 'r'));
  // the defending king stands in front of the pawn: correct defence draws
  const drawn = game('8/8/4k3/8/4K3/4P3/8/8 w - - 0 1', 80);
  assert.ok(!drawn.isCheckmate() && !whiteHeavy(drawn), 'drawn KPK stays drawn: ' + drawn.history().join(' '));
  // won position: the pawn promotes and the queen survives
  const won = game('8/8/8/2k5/8/8/1K1P4/8 w - - 0 1', 70);
  assert.ok(won.history({ verbose: true }).some(m => m.promotion === 'q') && whiteHeavy(won), 'won KPK promotes: ' + won.history().join(' '));
  // evaluations: a won position is winning, a drawn one is zero
  assert.ok(bestMove('8/8/8/2k5/8/8/1K1P4/8 w - - 0 1', { depth: 6 }).score > 500);
  assert.equal(bestMove('7k/8/7K/7P/8/8/8/8 w - - 0 1', { depth: 8 }).score, 0);   // rook pawn, king in the corner
  assert.equal(bestMove('8/8/4k3/8/4K3/4P3/8/8 w - - 0 1', { depth: 8 }).score, 0);
});

test('KQK: level 6 mates a lone king within 20 moves', () => {
  const rnd = rng(424242);
  const sq = i => 'abcdefgh'[i % 8] + (1 + Math.floor(i / 8));
  let games = 0;
  while (games < 2) {
    const used = new Set(), pick = () => { let x; do x = Math.floor(rnd() * 64); while (used.has(x)); used.add(x); return sq(x); };
    const setup = new Chess(); setup.clear();
    setup.put({ type: 'k', color: 'w' }, pick()); setup.put({ type: 'k', color: 'b' }, pick()); setup.put({ type: 'q', color: 'w' }, pick());
    const fen = setup.fen().replace(/ [wb] /, ' w ');
    if (new Chess(fen.replace(' w ', ' b ')).inCheck()) continue;    // Black may not be in check with White to move
    const c = new Chess(fen), hist = [];
    if (c.isGameOver()) continue;
    let moves = 0;
    while (!c.isGameOver() && moves < 20) {
      const white = c.turn() === 'w';
      const r = bestMove(c.fen(), white ? { level: 6, history: hist } : { depth: 5, history: hist });   // stubborn defence
      hist.push(c.fen()); play(c, r.uci);
      if (white) moves++;
    }
    assert.ok(c.isCheckmate(), `no mate within 20 moves from ${fen}: ${c.history().join(' ')}`);
    games++;
  }
});

test('level timing: every level answers within its budget', () => {
  const fen = 'r1bq1rk1/pp2bppp/2n1pn2/3p4/2PP4/2N1PN2/PP1B1PPP/R2QKB1R w KQ - 0 8';
  const budget = [0, 3000, 3000, 3000, 3000, 450, 950, 1800, 2850];
  for (let level = 1; level <= 8; level++) {
    const t = performance.now();
    const r = bestMove(fen, { level });
    const ms = performance.now() - t;
    assert.ok(legalMovesUci(fen).includes(r.uci));
    assert.ok(ms < budget[level], `level ${level} took ${ms.toFixed(0)} ms`);
    if (level >= 5) assert.ok(r.depth >= 5, `level ${level} reached depth ${r.depth}`);
  }
  // explicit limits
  let t = performance.now();
  bestMove(START, { timeMs: 200 });
  assert.ok(performance.now() - t < 400);
  t = performance.now();
  assert.equal(bestMove(START, { depth: 2 }).depth, 2);
  assert.ok(performance.now() - t < 1000);
});
