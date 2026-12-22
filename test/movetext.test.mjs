// Tests for src/lib/movetext.js. Run: node --test test/movetext.test.mjs (or plain `node --test`).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import { parseMove, sanToWords, pieceList, positionToText, normalizeSpoken } from '../src/lib/movetext.js';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const play = (...sans) => { const c = new Chess(); for (const s of sans) c.move(s); return c.fen(); };

// Named positions. Every one is checked to be legal (the side not to move is not in check).
const P = {
  start: START,
  e4e5: play('e4', 'e5'),
  e3e5: play('e3', 'e5'),
  e4d5: play('e4', 'd5'),
  nxe5: play('e4', 'e5', 'Nf3', 'a6'),
  knightsD2: play('d4', 'd5', 'Nf3', 'Nf6'),
  pawnsD5: play('e4', 'd5', 'c4', 'e6'),
  epD6: play('e4', 'a6', 'e5', 'd5'),
  epStale: play('e4', 'd5', 'e5', 'a6'),
  epBlack: play('a3', 'e5', 'a4', 'e4', 'd4'),
  qh4: play('f3', 'e5', 'g4'),
  checkH5: play('e4', 'f5', 'Qh5+'),
  pinC3: play('d4', 'e5', 'Nc3', 'Bb4'),
  mated: play('f3', 'e5', 'g4', 'Qh4#'),
  stalemate: 'k7/2Q5/1K6/8/8/8/8/8 b - - 0 1',
  castleW: 'r3k2r/pppppppp/8/8/8/8/PPPPPPPP/R3K2R w KQkq - 0 1',
  castleB: 'r3k2r/pppppppp/8/8/8/8/PPPPPPPP/R3K2R b KQkq - 0 1',
  kingMoved: 'r3k2r/8/8/8/8/8/8/R4K1R w kq - 0 1',
  rightsGone: 'r3k2r/8/8/8/8/8/8/R3K2R w Qkq - 0 1',
  throughCheck: 'r3k2r/8/8/8/2b5/8/8/R3K2R w KQkq - 0 1',
  landCheck: 'r3k2r/8/8/8/8/7n/8/R3K2R w KQkq - 0 1',
  castleInCheck: 'r3k2r/8/8/8/8/8/8/R3K1qR w KQkq - 0 1',
  qsideEnemy: 'r3k2r/8/8/8/8/8/8/Rn2K2R w KQkq - 0 1',
  noRookA1: 'r3k2r/8/8/8/8/8/8/4K2R w Kkq - 0 1',
  blackThroughCheck: 'r3k2r/8/8/2B5/8/8/8/R3K2R b KQkq - 0 1',
  promo: 'k7/4P3/8/8/8/8/8/K7 w - - 0 1',
  capPromo: 'r1n4k/1P6/8/8/8/8/8/7K w - - 0 1',
  aTakesB8: 'kn6/P7/8/8/8/8/8/7K w - - 0 1',
  blackPromo: 'k7/8/8/8/8/8/3p4/7K b - - 0 1',
  blackCapPromo: '7k/8/8/8/8/3K4/6p1/5R2 b - - 0 1',
  bishopAndPawn: 'k7/8/8/8/2p5/1P6/8/K4B2 w - - 0 1',
  pawnNotBishop: 'k7/8/8/8/2p5/1P6/4P3/K4B2 w - - 0 1',
  bishopNotPawn: 'k7/8/8/8/2p5/8/8/K4B2 w - - 0 1',
  twoPawnCaps: 'k7/8/8/2p5/1P1P4/8/8/K1B5 w - - 0 1',
  rooksAF: '7k/8/8/8/8/8/8/R4RK1 w - - 0 1',
  rooksE: '7k/8/8/8/8/4R3/8/4R1K1 w - - 0 1',
  queens: '8/8/7k/8/8/8/1Q6/QQ2K3 w - - 0 1',
  loneRook: '7k/8/8/8/8/8/8/R3K3 w - - 0 1',
  loneQueen: '7k/8/8/8/8/8/8/3QK3 w - - 0 1',
  loneKnight: '7k/8/8/8/8/8/8/1N2K3 w - - 0 1',
  loneKing: '7k/8/8/8/8/8/8/4K3 w - - 0 1',
  kings: '8/8/8/3k4/8/3K4/8/8 w - - 0 1',
  rookRank2: '4k3/8/8/8/8/8/r7/4K3 w - - 0 1',
  protectedKnight: '3rk3/8/8/8/8/8/3n4/4K3 w - - 0 1',
  doubleCheck: '4k3/8/8/1B6/6n1/8/8/4R1K1 b - - 0 1',
  knightE3: 'rnbqkbnr/pppppppp/8/8/8/4N3/PPPPPPPP/R1BQKBNR w KQkq - 0 1',
  bishopCaptures: 'k7/8/2n5/8/8/8/8/K3B3 w - - 0 1',
  ngXf3: 'k7/8/8/8/8/5n2/8/K5N1 w - - 0 1',
  // A named file or rank whose piece can't move, while another piece of the kind can.
  scandi: play('e4', 'd5'),
  aRookBlocked: 'r4rk1/ppp2ppp/2n5/8/8/2N5/PPP2PPP/RN3RK1 w - - 0 12',
  rank2Blocked: '6k1/5ppp/8/8/8/8/RB3PPP/3R2K1 w - - 0 1',
  rank4Blocked: '6k1/5ppp/8/8/RB6/8/5PPP/4R1K1 w - - 0 1',
  aPawnStuck: '4k3/8/8/1p6/2P5/8/P7/4K3 w - - 0 1',
  queenNoPawns: '4k3/8/8/8/8/1p6/8/3QK3 w - - 0 1',
  knightB2: '4k3/8/8/8/8/8/1N6/6K1 w - - 0 1',
  mateA8Blocked: 'R1n3k1/5ppp/8/8/8/8/5PPP/4R1K1 w - - 0 1',
  rookF1: '4k3/8/8/8/8/8/8/5RK1 w - - 0 1',
  rooksA1F1Knight: '6k1/8/8/5n2/8/8/8/R4RK1 w - - 0 1',
  rookF1Knight: '6k1/8/8/5n2/8/8/8/5RK1 w - - 0 1',
  rooksRank1: '6k1/8/8/8/8/4R3/8/R3K2R w - - 0 1',
  rookA1E3: '6k1/8/8/8/8/4R3/8/R3K3 w - - 0 1',
  knightsBFile: '7k/8/8/8/1N6/8/8/1N2K1N1 w - - 0 1',
  queensRank1: '8/8/7k/8/2Q5/8/8/QQ2K3 w - - 0 1',
  kingVsRook: '7k/8/8/8/8/8/8/r3K3 w - - 0 1',
  // Lower-case b: SAN "bxc5" is the b-pawn.
  bPawnAndBishop: '1n2kb2/8/1p6/2R1n3/P7/7b/8/RN4K1 b - - 0 22',
  bPawnStuck: '4k3/8/8/8/2p5/8/1P6/4KB2 w - - 0 1',
  qga: play('d4', 'd5', 'c4', 'dxc4', 'e3', 'Nf6'),
  rossolimo: play('e4', 'c5', 'Nf3', 'Nc6', 'Bb5', 'd6', 'O-O', 'Bd7', 'Bxc6'),
  twoDarkBishops: 'r1bk2n1/2r5/n7/P2Np3/4P3/4b1K1/1b6/8 b - - 5 28',
  afterE4: play('e4'),
  rookE7Black: '4k3/4r3/8/8/8/8/R7/3K4 b - - 0 1',
  // Words that only sound like a file or rank.
  knightC3: 'rnbqkbnr/pppppppp/8/8/8/2N5/PPPPPPPP/R1BQKBNR w KQkq - 1 1',
  knightA3: 'r1bqkbnr/pppppppp/2n5/8/8/N7/PPPPPPPP/R1BQKBNR w KQkq - 2 2',
  knightsE2G1: '4k3/8/8/8/8/8/4N3/4K1N1 w - - 0 1',
  knightsD2F3: play('e4', 'e5', 'Nf3', 'Nc6', 'd3', 'Nf6', 'Nbd2', 'Bc5'),
  nbd2Line: play('d4', 'd5', 'Nf3', 'Nf6', 'Nbd2', 'e6'),
  knightsA3F4: '4k3/8/8/8/5N2/N7/8/4K3 w - - 0 1',
  bishopsE2C1: play('d4', 'd5', 'e3', 'Nf6', 'Be2', 'e6'),
  blackburne: '2r2rk1/pb2qp1p/1p2p3/2p3N1/2P5/1P1B4/PBQ2PPP/4R1K1 w - - 0 1',
  rooksA3B2: '8/4Rppk/7p/4P2P/8/r7/1r6/6K1 b - - 9 50',
  promoB8: '4k3/1P6/8/8/8/8/8/4K3 w - - 0 1',
  promoD8: '3rk3/4P3/8/8/8/8/8/4K3 w - - 0 1',
  blackPromoCapture: 'k7/8/8/8/8/8/3p4/4R2K b - - 0 1',
};
// After ...c5 the en passant capture bxc6 is illegal (pin), so chess.js leaves the square out of fen().
const pinnedGame = new Chess('8/2p5/8/KP5r/8/8/8/7k b - - 0 1');
pinnedGame.move('c5');
P.epPinned = pinnedGame.fen({ forceEnpassantSquare: true });
P.epPinnedPlain = pinnedGame.fen();
// e2-e4 uncovers check from the bishop on d1: ...dxe3 en passant would not answer it.
const discovered = new Chess('8/8/8/7k/3p4/8/4P3/K2B4 w - - 0 1');
discovered.move('e4');
P.epInCheck = discovered.fen({ forceEnpassantSquare: true });
P.rookMovedBack = (() => {
  const c = new Chess('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1');
  for (const m of ['Rh2', 'Rh7', 'Rh1', 'Rh8']) c.move(m);
  return c;
})();

// Run parseMove on a fresh instance (or the given one) and check it was not mutated.
function run(fenOrChess, text) {
  const c = typeof fenOrChess === 'string' ? new Chess(fenOrChess) : fenOrChess;
  const before = [c.fen(), c.pgn(), c.history().join(' ')];
  const r = parseMove(c, text);
  assert.deepEqual([c.fen(), c.pgn(), c.history().join(' ')], before, 'parseMove must not mutate the game');
  return r;
}
function expectOk(fen, text, san, promotion) {
  const r = run(fen, text);
  assert.ok(r.ok, `"${text}" should be ${san} but got ${r.code}: ${r.message}`);
  assert.equal(r.move.san, san, `"${text}"`);
  if (promotion !== undefined) assert.equal(r.move.promotion, promotion);
  const legal = new Chess(typeof fen === 'string' ? fen : fen.fen()).moves({ verbose: true })
    .find(m => m.from === r.move.from && m.to === r.move.to && (m.promotion || undefined) === r.move.promotion);
  assert.ok(legal, 'from/to/promotion must describe a legal move');
  assert.equal(legal.san, r.move.san);
  if (!legal.promotion) assert.ok(!('promotion' in r.move), 'no promotion key for ordinary moves');
}
function expectErr(fen, text, code, message) {
  const r = run(fen, text);
  assert.equal(r.ok, false, `"${text}" should fail but gave ${r.move?.san}`);
  assert.equal(r.code, code, `"${text}": ${r.message}`);
  if (message instanceof RegExp) assert.match(r.message.replace(/\u2019/g, "'"), message);
  else if (message) assert.equal(r.message, message.replace(/'/g, '\u2019'));
  return r;
}
const okCases = (name, rows) => describe(name, () => {
  for (const [fen, text, san, promo] of rows) test(`${text} -> ${san}`, () => expectOk(P[fen] ?? fen, text, san, promo));
});
const errCases = (name, rows) => describe(name, () => {
  for (const [fen, text, code, msg] of rows) test(`${text} (${fen}) -> ${code}`, () => expectErr(P[fen] ?? fen, text, code, msg));
});

test('fixture positions are legal', () => {
  for (const [name, v] of Object.entries(P)) {
    const c = typeof v === 'string' ? new Chess(v) : v;
    const fen = c.fen().split(' ');
    fen[1] = fen[1] === 'w' ? 'b' : 'w';
    fen[3] = '-';
    const flipped = new Chess(fen.join(' '), { skipValidation: true });
    assert.equal(flipped.inCheck(), false, `${name}: the side not to move is in check`);
  }
});

okCases('typed SAN', [
  ['start', 'e4', 'e4'], ['start', 'Nf3', 'Nf3'], ['start', 'nf3', 'Nf3'], ['start', 'NF3', 'Nf3'],
  ['start', 'Nf3!', 'Nf3'], ['start', 'Nf3?!', 'Nf3'], ['start', 'e4!!', 'e4'], ['start', ' e4 ', 'e4'],
  ['start', '1. e4', 'e4'], ['start', '1.e4', 'e4'], ['e4e5', '2. Nf3', 'Nf3'], ['epBlack', '3... exd3', 'exd3'],
  ['start', '♘f3', 'Nf3'], ['e4e5', '♗c4', 'Bc4'], ['nxe5', 'Nxe5', 'Nxe5'], ['nxe5', 'N:e5', 'Nxe5'],
  ['nxe5', 'Ne5', 'Nxe5'], ['e4d5', 'exd5', 'exd5'], ['e4d5', 'ed5', 'exd5'], ['e4d5', 'e4xd5', 'exd5'],
  ['qh4', 'Qh4#', 'Qh4#'], ['qh4', 'qh4', 'Qh4#'], ['qh4', 'Qh4+', 'Qh4#'], ['knightsD2', 'Nbd2', 'Nbd2'],
  ['knightsD2', 'Nfd2', 'Nfd2'], ['knightsD2', 'N1d2', 'Nbd2'], ['knightsD2', 'Nb1d2', 'Nbd2'],
  ['rooksE', 'R1e2', 'R1e2'], ['rooksE', 'R3e2', 'R3e2'], ['rooksAF', 'Rad1', 'Rad1'], ['rooksAF', 'Rfd1', 'Rfd1'],
  ['queens', 'Q2c2', 'Q2c2'], ['queens', 'Q1c2', 'Q1c2'], ['e4e5', 'Ke2', 'Ke2'], ['e4e5', 'Pf4', 'f4'],
]);

okCases('coordinates and long algebraic', [
  ['start', 'e2e4', 'e4'], ['start', 'e2-e4', 'e4'], ['start', 'e2 e4', 'e4'], ['start', 'E2E4', 'e4'],
  ['start', 'g1f3', 'Nf3'], ['start', 'Ng1-f3', 'Nf3'], ['start', 'Ng1f3', 'Nf3'], ['ngXf3', 'Ng1xf3', 'Nxf3'],
  ['start', 'e2 to e4', 'e4'], ['start', 'from e2 to e4', 'e4'], ['start', 'e4 from e2', 'e4'],
  ['knightsD2', 'b1d2', 'Nbd2'], ['knightsD2', 'B1D2', 'Nbd2'], ['knightsD2', 'f3-d2', 'Nfd2'],
  ['promo', 'e7e8q', 'e8=Q+', 'q'], ['promo', 'e7e8n', 'e8=N', 'n'], ['promo', 'e7-e8=Q', 'e8=Q+', 'q'],
  ['promo', 'e7e8', 'e8=Q+', 'q'], ['qh4', 'd8h4', 'Qh4#'], ['qh4', 'd8-h4', 'Qh4#'],
]);

okCases('words', [
  ['start', 'knight f3', 'Nf3'], ['start', 'knight to f3', 'Nf3'], ['start', 'Knight to F3.', 'Nf3'],
  ['nxe5', 'Knight takes e5', 'Nxe5'], ['nxe5', 'knight x e5', 'Nxe5'], ['nxe5', 'N takes e5', 'Nxe5'],
  ['nxe5', 'knight takes pawn on e5', 'Nxe5'], ['nxe5', 'knight takes pawn', 'Nxe5'], ['nxe5', 'takes e5', 'Nxe5'],
  ['nxe5', 'takes e5 with the knight', 'Nxe5'], ['nxe5', 'knight captures e5 check', 'Nxe5'],
  ['e4e5', 'bishop c4', 'Bc4'], ['e4e5', 'Bishop to C4', 'Bc4'], ['loneRook', 'rook to d1', 'Rd1'],
  ['e4e5', 'queen h5', 'Qh5'], ['e4e5', 'queen to h5, check', 'Qh5'], ['e4e5', 'king e2', 'Ke2'],
  ['start', 'pawn e4', 'e4'], ['start', 'pawn to e4', 'e4'], ['start', 'e4', 'e4'],
  ['e4d5', 'pawn takes d5', 'exd5'], ['e4d5', 'e takes d5', 'exd5'], ['e4d5', 'e-pawn takes d5', 'exd5'],
  ['knightsD2', 'knight b d2', 'Nbd2'], ['knightsD2', 'b knight to d2', 'Nbd2'], ['knightsD2', 'b-knight to d2', 'Nbd2'],
  ['knightsD2', 'knight on b1 to d2', 'Nbd2'], ['knightsD2', 'knight from f3 to d2', 'Nfd2'], ['knightsD2', 'f knight d2', 'Nfd2'],
  ['rooksAF', 'rook a d1', 'Rad1'], ['rooksAF', 'a-rook to d1', 'Rad1'], ['rooksAF', 'f rook to d1', 'Rfd1'],
  ['rooksE', 'rook 1 e2', 'R1e2'], ['rooksE', 'rook one e2', 'R1e2'], ['rooksE', 'rook three e2', 'R3e2'],
  ['qh4', 'queen h4 checkmate', 'Qh4#'], ['qh4', 'queen to h4 check mate', 'Qh4#'], ['qh4', 'black queen h4', 'Qh4#'],
  ['bishopCaptures', 'bishop to b4', 'Bb4'], ['start', 'white knight f3', 'Nf3'], ['start', 'move the knight to f3', 'Nf3'],
  ['start', 'f3 knight', 'Nf3'], ['nxe5', 'knight takes e5 pawn', 'Nxe5'], ['nxe5', 'takes e5 knight', 'Nxe5'],
  ['loneQueen', 'd8 queen', 'Qd8+'], ['loneQueen', 'queen d8 check', 'Qd8+'],
]);

okCases('dictation quirks', [
  ['start', 'night f3', 'Nf3'], ['start', 'nite f3', 'Nf3'], ['start', 'knights f3', 'Nf3'], ['start', 'horse to f3', 'Nf3'],
  ['loneRook', 'rock d1', 'Rd1'], ['loneRook', 'brook to d1', 'Rd1'], ['loneRook', 'rooks d1', 'Rd1'],
  ['e4e5', 'bishops c4', 'Bc4'], ['e4e5', 'queens h5', 'Qh5'], ['start', 'pond e4', 'e4'], ['start', 'porn e4', 'e4'],
  ['start', 'paun e4', 'e4'], ['start', 'prawn to e4', 'e4'], ['start', 'pawns e4', 'e4'],
  ['start', 'e for', 'e4'], ['start', 'e four', 'e4'], ['start', 'e fore', 'e4'], ['start', 'E 4', 'e4'],
  ['start', 'e-four', 'e4'], ['start', 'E-4', 'e4'], ['start', 'd 4', 'd4'], ['start', 'the four', 'd4'],
  ['start', 'dee four', 'd4'], ['start', 'delta four', 'd4'], ['start', 'be four', 'b4'], ['start', 'bee 4', 'b4'],
  ['start', 'bravo four', 'b4'], ['start', 'see four', 'c4'], ['start', 'sea four', 'c4'], ['start', 'charlie 4', 'c4'],
  ['start', 'ay three', 'a3'], ['start', 'alpha three', 'a3'], ['start', 'a three', 'a3'], ['start', 'h tree', 'h3'],
  ['start', 'aitch three', 'h3'], ['start', 'age free', 'h3'], ['start', 'hotel four', 'h4'], ['start', 'gee three', 'g3'],
  ['start', 'golf four', 'g4'], ['start', 'echo four', 'e4'], ['start', 'f three', 'f3'], ['start', 'ef four', 'f4'],
  ['start', 'knight to f three', 'Nf3'], ['start', 'knight to eff three', 'Nf3'], ['start', 'knight to foxtrot three', 'Nf3'],
  ['start', 'knight two F3', 'Nf3'], ['start', 'knight too f3', 'Nf3'], ['start', 'Knight 2 F3', 'Nf3'],
  ['start', 'knight to see three', 'Nc3'], ['e4e5', 'queen to age five', 'Qh5'], ['e4e5', 'bishop to be five', 'Bb5'],
  ['start', 'e two e four', 'e4'], ['start', 'e to e4', 'e4'], ['start', 'knightf3', 'Nf3'],
  ['start', 'I play e4', 'e4'], ['start', 'my move is knight to f3', 'Nf3'], ['start', 'my move: knight f3', 'Nf3'],
  ['start', 'um, knight to f3 please', 'Nf3'], ['start', "I'll play Nf3", 'Nf3'], ['start', 'okay so e4', 'e4'],
  ['start', 'Knight to F3!', 'Nf3'], ['start', '"e4"', 'e4'], ['promo', 'e eight queen', 'e8=Q+', 'q'],
  ['promo', 'e ate knight', 'e8=N', 'n'], ['aTakesB8', 'alpha takes bravo eight queen', 'axb8=Q+', 'q'],
]);

okCases('lower-case b: the b-pawn as in SAN, the bishop when you have no b-pawn', [
  ['pawnNotBishop', 'bc4', 'bxc4'], ['pawnNotBishop', 'bxc4', 'bxc4'], ['pawnNotBishop', 'b takes c4', 'bxc4'],
  ['bishopNotPawn', 'bc4', 'Bxc4'], ['bishopNotPawn', 'bxc4', 'Bxc4'], ['bishopNotPawn', 'b takes c4', 'Bxc4'],
  ['bishopAndPawn', 'Bxc4', 'Bxc4'], ['bishopAndPawn', 'Bc4', 'Bxc4'], ['bishopAndPawn', 'b3xc4', 'bxc4'],
  ['bishopAndPawn', 'b3 takes c4', 'bxc4'], ['bishopAndPawn', 'bee takes c4', 'bxc4'], ['bishopAndPawn', 'b-pawn takes c4', 'bxc4'],
  ['bishopAndPawn', 'B pawn takes C4', 'bxc4'], ['bishopAndPawn', 'bishop takes c4', 'Bxc4'], ['capPromo', 'bxa8=N', 'bxa8=N', 'n'],
  ['bishopAndPawn', 'bxc4', 'bxc4'], ['bishopAndPawn', 'b takes c4', 'bxc4'], ['bishopAndPawn', 'bxc4+', 'bxc4'],
  ['bPawnAndBishop', 'bxc5', 'bxc5'], ['bPawnAndBishop', 'b takes c5', 'bxc5'], ['bPawnAndBishop', 'Bxc5', 'Bxc5+'],
  ['bPawnAndBishop', 'bishop takes c5', 'Bxc5+'], ['rossolimo', 'bxc6', 'bxc6'], ['rossolimo', 'Bxc6', 'Bxc6'],
  ['qga', 'Bxc4', 'Bxc4'], ['qga', 'bc4', 'Bxc4'], ['bPawnStuck', 'bc4', 'Bxc4'],
  ['twoDarkBishops', 'Bbd4', 'Bbd4'], ['twoDarkBishops', 'b-bishop to d4', 'Bbd4'], ['twoDarkBishops', 'b bishop to d4', 'Bbd4'],
  ['twoDarkBishops', 'bishop b to d4', 'Bbd4'], ['twoDarkBishops', 'e-bishop to d4', 'Bed4'],
]);

describe('ambiguity', () => {
  test('two knights (spec example)', () => {
    const r = expectErr(P.knightsD2, 'Nd2', 'ambiguous', 'Two knights can go to d2: say which one (Nbd2 or Nfd2).');
    assert.deepEqual(r.candidates, ['Nbd2', 'Nfd2']);
  });
  test('knight to d2 in words', () => expectErr(P.knightsD2, 'knight to d2', 'ambiguous', /Two knights can go to d2/));
  test('two rooks', () => {
    const r = expectErr(P.rooksAF, 'Rd1', 'ambiguous', 'Two rooks can go to d1: say which one (Rad1 or Rfd1).');
    assert.deepEqual(r.candidates, ['Rad1', 'Rfd1']);
  });
  test('rooks on one file', () => expectErr(P.rooksE, 'rook to e2', 'ambiguous', 'Two rooks can go to e2: say which one (R1e2 or R3e2).'));
  test('two pawns can take', () => {
    const r = expectErr(P.pawnsD5, 'pawn takes d5', 'ambiguous', 'Two pawns can take on d5: say which one (cxd5 or exd5).');
    assert.deepEqual(r.candidates, ['cxd5', 'exd5']);
  });
  test('takes d5 without a piece', () => expectErr(P.pawnsD5, 'takes d5', 'ambiguous', /Two pawns can take on d5/));
  test('file letters settle it', () => { expectOk(P.pawnsD5, 'c takes d5', 'cxd5'); expectOk(P.pawnsD5, 'see takes d5', 'cxd5'); });
  test('bc4 with bishop and b-pawn both legal', () => {
    const r = expectErr(P.bishopAndPawn, 'bc4', 'ambiguous',
      'Both your bishop and your b-pawn can take on c4: say which one (Bxc4 or bxc4).');
    assert.deepEqual(r.candidates, ['Bxc4', 'bxc4']);
  });
  test('bxc4 with bishop and b-pawn both legal is the b-pawn, as in SAN', () => expectOk(P.bishopAndPawn, 'bxc4', 'bxc4'));
  test('suggested spellings resolve', () => {
    for (const [fen, text] of [[P.bishopAndPawn, 'bc4'], [P.bPawnAndBishop, 'bc5'], [P.knightsD2, 'Nd2'], [P.queens, 'Qa2']]) {
      const r = run(fen, text);
      const spelled = r.message.match(/\((.*)\)/)[1].split(/, | or /);
      assert.deepEqual(spelled.map(s => run(fen, s).move.san), r.candidates, text);
    }
  });
  test('three queens', () => expectErr(P.queens, 'Qa2', 'ambiguous', /^Three queens can go to a2: say which one \(.+, .+ or .+\)\.$/));
  test('castle with both sides open', () => {
    const r = expectErr(P.castleW, 'castle', 'ambiguous', 'You can castle on either side: say kingside (O-O) or queenside (O-O-O).');
    assert.deepEqual(r.candidates, ['O-O', 'O-O-O']);
  });
  test('two queens on c2', () => expectErr(P.queens, 'queen to c2', 'ambiguous', /Two queens can go to c2/));
  test('queen two c2 (spoken "to" or rank 2)', () => expectErr(P.queens, 'queen two c2', 'ambiguous'));
});

okCases('castling', [
  ['castleW', 'O-O', 'O-O'], ['castleW', '0-0', 'O-O'], ['castleW', 'o-o', 'O-O'], ['castleW', 'OO', 'O-O'],
  ['castleW', 'O-O-O', 'O-O-O'], ['castleW', '0-0-0', 'O-O-O'], ['castleW', 'o-o-o', 'O-O-O'], ['castleW', 'ooo', 'O-O-O'],
  ['castleW', 'castles kingside', 'O-O'], ['castleW', 'short castle', 'O-O'], ['castleW', 'castle short', 'O-O'],
  ['castleW', 'castle queenside', 'O-O-O'], ['castleW', 'long castles', 'O-O-O'], ['castleW', 'castle long', 'O-O-O'],
  ['castleW', 'castle king side', 'O-O'], ['castleW', "castle on the queen's side", 'O-O-O'], ['castleW', 'kingside castle', 'O-O'],
  ['castleW', 'oh oh', 'O-O'], ['castleW', 'oh oh oh', 'O-O-O'], ['castleW', 'zero zero zero', 'O-O-O'], ['castleW', 'O-O+', 'O-O'],
  ['castleW', 'e1g1', 'O-O'], ['castleW', 'e1c1', 'O-O-O'], ['castleW', 'e1h1', 'O-O'], ['castleW', 'e1a1', 'O-O-O'],
  ['castleW', 'Kg1', 'O-O'], ['castleW', 'king to c1', 'O-O-O'], ['castleW', 'Ke1-g1', 'O-O'], ['castleW', 'castle g1', 'O-O'],
  ['castleB', 'O-O', 'O-O'], ['castleB', 'o-o-o', 'O-O-O'], ['castleB', 'e8g8', 'O-O'], ['castleB', 'e8a8', 'O-O-O'],
  ['castleB', 'black castles kingside', 'O-O'], ['castleB', 'Kc8', 'O-O-O'],
  ['rightsGone', 'castle', 'O-O-O'], ['throughCheck', 'castle', 'O-O-O'], ['qsideEnemy', 'castles', 'O-O'],
]);

errCases('castling that is not allowed', [
  ['kingMoved', 'O-O', 'illegal', "You can't castle kingside: your king is not on e1."],
  ['kingMoved', 'castle', 'illegal', "You can't castle: your king is not on e1."],
  ['rightsGone', 'O-O', 'illegal', "You can't castle kingside: your king or the rook on h1 has moved earlier in the game."],
  ['throughCheck', 'O-O', 'illegal', "You can't castle kingside: the king would pass through check on f1 (the bishop on c4 covers it)."],
  ['landCheck', 'O-O', 'illegal', "You can't castle kingside: the king would land in check on g1 (the knight on h3 covers it)."],
  ['landCheck', 'e1g1', 'illegal', /^You can't castle kingside: the king would land in check on g1/],
  ['landCheck', 'Kg1', 'illegal', /^You can't castle kingside/],
  ['castleInCheck', 'O-O-O', 'illegal', "You can't castle queenside: you are in check."],
  ['castleInCheck', 'castle', 'illegal', "You can't castle: you are in check."],
  ['qsideEnemy', 'O-O-O', 'illegal', "You can't castle queenside: the knight on b1 is in the way."],
  ['noRookA1', 'O-O-O', 'illegal', "You can't castle queenside: you have no rook on a1."],
  ['start', 'O-O', 'illegal', "You can't castle kingside: your bishop on f1 and your knight on g1 are in the way."],
  ['start', 'castle', 'illegal', /^You can't castle kingside \(your bishop on f1 and your knight on g1 are in the way\) or queenside \(.+\)\.$/],
  ['blackThroughCheck', 'O-O', 'illegal', "You can't castle kingside: the king would pass through check on f8 (the bishop on c5 covers it)."],
  ['castleB', 'white castles', 'illegal', "It's Black's move."],
  ['castleW', 'castle g8', 'illegal', 'Castling kingside takes your king to g1.'],
  ['loneKing', 'Kg1', 'illegal', "You can't castle kingside: you have no rook on h1."],
  // the king's name with its rook's square is a step of the king, not castling: whoever believes the king is on g1 has to hear it
  ['castleW', 'Kh1', 'illegal', /rook on h1/], ['castleW', 'king h1', 'illegal', /rook on h1/], ['castleW', 'Ka1', 'illegal', /rook on a1/],
]);

test('castling refused: what happened in the game, and nothing that did not', () => {
  const after = (...sans) => { const c = new Chess(); for (const m of sans) c.move(m); return c; };
  expectErr(after('e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'Ke2', 'Nf6', 'Ke1', 'O-O'), 'O-O', 'illegal', "You can't castle kingside: your king has moved.");
  expectErr(after('e4', 'e5', 'Ke2', 'Nc6'), 'O-O', 'illegal', "You can't castle kingside: your king has moved.");
  expectErr(after('e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'O-O', 'Nf6'), 'O-O', 'illegal', "You can't castle kingside: your king has moved.");
  // starts without rooks, and with the king elsewhere: neither a rook nor the king has moved
  expectErr(new Chess('4k3/pppppppp/8/8/8/8/PPPPPPPP/4K3 w - - 0 1'), 'O-O', 'illegal', "You can't castle kingside: you have no rook on h1.");
  expectErr(new Chess('4k3/pppppppp/8/8/8/8/PPPPPPPP/4K3 w - - 0 1'), 'O-O-O', 'illegal', "You can't castle queenside: you have no rook on a1.");
  expectErr(new Chess('8/8/3k4/8/3KP3/8/8/8 w - - 0 1'), 'O-O', 'illegal', "You can't castle kingside: your king is not on e1.");
});

test('castling refused after the rook moved and came back (game history)', () => {
  expectErr(P.rookMovedBack, 'O-O', 'illegal', "You can't castle kingside: your rook on h1 has moved.");
  expectOk(P.rookMovedBack, 'castle', 'O-O-O');
});

okCases('promotion', [
  ['promo', 'e8', 'e8=Q+', 'q'], ['promo', 'e8=Q', 'e8=Q+', 'q'], ['promo', 'e8Q', 'e8=Q+', 'q'], ['promo', 'e8q', 'e8=Q+', 'q'],
  ['promo', 'e8(Q)', 'e8=Q+', 'q'], ['promo', 'e8=N', 'e8=N', 'n'], ['promo', 'e8=R', 'e8=R+', 'r'], ['promo', 'e8=B', 'e8=B', 'b'],
  ['promo', 'e8 queen', 'e8=Q+', 'q'], ['promo', 'e8 knight', 'e8=N', 'n'], ['promo', 'e8 promote to knight', 'e8=N', 'n'],
  ['promo', 'e8 promotes to a bishop', 'e8=B', 'b'], ['promo', 'pawn to e8 equals queen', 'e8=Q+', 'q'],
  ['promo', 'e8 = rook', 'e8=R+', 'r'], ['promo', 'e8=♕', 'e8=Q+', 'q'], ['promo', 'promote to knight', 'e8=N', 'n'],
  ['promo', 'queening', 'e8=Q+', 'q'], ['promo', 'e8 underpromote to knight', 'e8=N', 'n'], ['promo', 'e8=Q#', 'e8=Q+', 'q'],
  ['capPromo', 'bxa8=N', 'bxa8=N', 'n'], ['capPromo', 'bxa8', 'bxa8=Q', 'q'], ['capPromo', 'bxc8=R', 'bxc8=R+', 'r'],
  ['capPromo', 'b takes a8 knight', 'bxa8=N', 'n'], ['capPromo', 'pawn takes c8 queen', 'bxc8=Q+', 'q'],
  ['capPromo', 'b7a8n', 'bxa8=N', 'n'], ['capPromo', 'b8', 'b8=Q', 'q'], ['capPromo', 'b8=B', 'b8=B', 'b'],
  ['aTakesB8', 'a takes b8 queen', 'axb8=Q+', 'q'], ['aTakesB8', 'axb8=R', 'axb8=R+', 'r'], ['aTakesB8', 'a7b8', 'axb8=Q+', 'q'],
  ['blackPromo', 'd1', 'd1=Q+', 'q'], ['blackPromo', 'd1=N', 'd1=N', 'n'], ['blackPromo', 'd2d1r', 'd1=R+', 'r'],
  ['blackPromo', 'd1 knight', 'd1=N', 'n'], ['blackCapPromo', 'gxf1=Q', 'gxf1=Q+', 'q'], ['blackCapPromo', 'g1', 'g1=Q', 'q'],
  ['blackCapPromo', 'g takes f1 knight', 'gxf1=N', 'n'],
]);

errCases('promotion mistakes', [
  ['promo', 'e8=K', 'illegal', 'A pawn can only be promoted to a queen, rook, bishop or knight.'],
  ['promo', 'e8 king', 'illegal', 'A pawn can only be promoted to a queen, rook, bishop or knight.'],
  ['promo', 'e8=P', 'illegal', 'A pawn can only be promoted to a queen, rook, bishop or knight.'],
  ['blackPromo', 'd8=Q', 'illegal', /^Only a pawn that reaches the first rank can be promoted\.$/],
  ['start', 'e4=Q', 'illegal', 'Only a pawn that reaches the eighth rank can be promoted.'],
  ['promo', 'Qe8', 'illegal', 'You have no queen (to promote your pawn, write e8=Q).'],
  ['promo', 'knight e8', 'illegal', 'You have no knight (to promote your pawn, write e8=N).'],
  ['aTakesB8', 'a8', 'illegal', 'Your pawn on a7 is blocked by the king on a8.'],
]);

okCases('en passant', [
  ['epD6', 'exd6', 'exd6'], ['epD6', 'e5d6', 'exd6'], ['epD6', 'pawn takes d6', 'exd6'], ['epD6', 'e takes d6', 'exd6'],
  ['epD6', 'e takes d6 en passant', 'exd6'], ['epD6', 'en passant', 'exd6'], ['epD6', 'exd6 e.p.', 'exd6'],
  ['epD6', 'exd6ep', 'exd6'], ['epD6', 'takes en passant', 'exd6'], ['epD6', 'ed6', 'exd6'], ['epD6', 'e5xd6', 'exd6'],
  ['epD6', 'on passant', 'exd6'], ['epBlack', 'exd3', 'exd3'], ['epBlack', 'e4d3', 'exd3'], ['epBlack', 'en passant', 'exd3'],
]);

errCases('en passant that is not available', [
  ['epStale', 'exd6', 'illegal', 'You can take the pawn on d5 en passant only straight after it has moved two squares.'],
  ['epStale', 'e5d6', 'illegal', 'You can take the pawn on d5 en passant only straight after it has moved two squares.'],
  ['epStale', 'pawn takes d6', 'illegal', /en passant only straight after it has moved two squares/],
  ['epStale', 'en passant', 'illegal', 'You can take the pawn on d5 en passant only straight after it has moved two squares.'],
  ['start', 'en passant', 'illegal', 'En passant is only possible straight after an enemy pawn moves two squares and lands beside one of your pawns.'],
  ['epStale', 'exd3', 'illegal', 'There is nothing to take on d3.'],
  ['epD6', 'exf6', 'illegal', 'There is nothing to take on f6.'],
  ['epPinned', 'bxc6', 'illegal', 'That move would leave your king in check (the rook on h5 pins your pawn).'],
  ['epPinned', 'en passant', 'illegal', 'That move would leave your king in check (the rook on h5 pins your pawn).'],
  ['epPinnedPlain', 'bxc6', 'illegal', 'That move would leave your king in check (the rook on h5 pins your pawn).'],
  ['epPinnedPlain', 'en passant', 'illegal', 'That move would leave your king in check (the rook on h5 pins your pawn).'],
  ['epInCheck', 'dxe3', 'illegal', 'You are in check from the bishop on d1 — you must deal with it.'],
  ['epInCheck', 'en passant', 'illegal', 'You are in check from the bishop on d1 — you must deal with it.'],
]);

errCases('check, pins and the end of the game', [
  ['checkH5', 'Nf6', 'illegal', 'You are in check from the queen on h5 — you must deal with it.'],
  ['checkH5', 'e5', 'illegal', 'You are in check from the queen on h5 — you must deal with it.'],
  ['checkH5', 'Kf7', 'illegal', "Your king can't go to f7: the queen on h5 attacks that square."],
  ['pinC3', 'Ne4', 'illegal', 'That move would leave your king in check (the bishop on b4 pins your knight).'],
  ['pinC3', 'knight to d5', 'illegal', 'That move would leave your king in check (the bishop on b4 pins your knight).'],
  ['doubleCheck', 'Ne5', 'illegal', 'You are in double check from the bishop on b5 and the rook on e1 — only a king move can help.'],
  ['kings', 'Kd4', 'illegal', "Your king can't go to d4: the two kings may never stand next to each other."],
  ['rookRank2', 'Ke2', 'illegal', "Your king can't go to e2: the rook on a2 attacks that square."],
  ['protectedKnight', 'Kxd2', 'illegal', "Your king can't take the knight on d2: it is protected by the rook on d8."],
  ['mated', 'e4', 'illegal', 'You are checkmated, so there are no legal moves.'],
  ['stalemate', 'Kb7', 'illegal', "It's stalemate, so there are no legal moves."],
]);
okCases('getting out of check', [['checkH5', 'g6', 'g6'], ['checkH5', 'pawn g6', 'g6'], ['doubleCheck', 'Kf8', 'Kf8']]);

errCases('illegal moves explained', [
  ['start', 'Nd4', 'illegal', 'None of your knights can reach d4.'],
  ['loneKnight', 'Nd3', 'illegal', "Your knight on b1 can't reach d3 in one jump."],
  ['start', 'Bf4', 'illegal', 'Your bishop on c1 is blocked by your pawn on d2.'],
  ['start', 'Bc4', 'illegal', 'Your bishop on f1 is blocked by your pawn on e2.'],
  ['start', 'Ra3', 'illegal', 'Your rook on a1 is blocked by your pawn on a2.'],
  ['start', 'Qd3', 'illegal', 'Your queen on d1 is blocked by your pawn on d2.'],
  ['bishopNotPawn', 'Bf2', 'illegal', "Your bishop on f1 stays on light squares, so it can't reach f2."],
  ['bishopNotPawn', 'Bh5', 'illegal', "Your bishop on f1 can't reach h5: it is not on the same diagonal."],
  ['loneRook', 'Rb3', 'illegal', "Your rook on a1 can't reach b3: it is not on the same rank or file."],
  ['rooksAF', 'Rb2', 'illegal', 'None of your rooks can reach b2.'],
  ['rooksAF', 'Rh1', 'illegal', 'Your rook on f1 is blocked by your king on g1.'],
  ['loneQueen', 'Qe3', 'illegal', "Your queen on d1 can't reach e3: it is not on the same rank, file or diagonal."],
  ['loneKing', 'Ke3', 'illegal', 'Your king on e1 can only move one square at a time.'],
  ['loneKing', 'Nf3', 'illegal', 'You have no knight.'],
  ['loneKing', 'e4', 'illegal', 'You have no pawns.'],
  ['loneKing', 'queen d4', 'illegal', 'You have no queen.'],
  ['start', 'Nd2', 'illegal', 'You already have a pawn on d2.'],
  ['start', 'Nxe2', 'illegal', "You can't take your own pawn on e2."],
  ['start', 'Nxf3', 'illegal', 'There is nothing to take on f3.'],
  ['start', 'knight takes f3', 'illegal', 'There is nothing to take on f3.'],
  ['start', 'Ke1', 'illegal', 'Your king is already on e1.'],
  ['start', 'e3e4', 'illegal', 'There is no piece on e3.'],
  ['start', 'e7e5', 'illegal', 'The pawn on e7 belongs to Black.'],
  ['start', 'Bg1f3', 'illegal', 'The piece on g1 is your knight, not a bishop.'],
  ['start', 'black knight f6', 'illegal', "It's White's move."],
  ['start', 'e2e5', 'illegal', "Your pawn on e2 can't reach e5: pawns move one square at a time, or two from their starting square."],
  ['start', 'e2d3', 'illegal', 'Pawns move diagonally only to capture, and d3 is empty.'],
  ['start', 'e2f4', 'illegal', "Your pawn on e2 can't reach f4: pawns move straight ahead and capture one square diagonally."],
  ['e4e5', 'e4e3', 'illegal', "Your pawn on e4 can't move backwards."],
  ['e4e5', 'e4d4', 'illegal', "Your pawn on e4 can't move sideways."],
  ['e4e5', 'e5', 'illegal', 'Your pawn on e4 is blocked by the pawn on e5.'],
  ['e3e5', 'e5', 'illegal', 'Your pawn on e3 has already moved, so it can only go one square.'],
  ['knightE3', 'e4', 'illegal', 'Your pawn on e2 is blocked by your knight on e3.'],
  ['nxe5', 'pawn takes e5', 'illegal', 'Pawns capture diagonally, not straight ahead.'],
  ['nxe5', 'Bxe5', 'illegal', 'None of your bishops can take on e5.'],
  ['nxe5', 'knight takes knight', 'illegal', 'None of your knights can take a knight.'],
  ['bishopCaptures', 'Bxc6', 'illegal', "Your bishop on e1 stays on dark squares, so it can't reach c6."],
  ['bishopCaptures', 'bishop takes rook on c6', 'illegal', 'The piece on c6 is a knight, not a rook.'],
  ['bishopCaptures', 'bishop takes queen', 'illegal', 'Black has no queen.'],
  ['knightsD2', 'Nbd4', 'illegal', 'You already have a pawn on d4.'],
  ['knightsD2', 'Nbd3', 'illegal', "Your knight on b1 can't reach d3 in one jump."],
  ['knightsD2', 'Ncd2', 'illegal', 'You have no knight on the c-file (for your knights on b1 and f3, write Nbd2 or Nfd2).'],
  ['rooksE', 'R2e2', 'illegal', 'You have no rook on rank 2 (for your rooks on e1 and e3, write R1e2 or R3e2).'],
  ['twoPawnCaps', 'pawn c5', 'illegal', 'You have no pawn on the c-file (to capture on c5, use bxc5 or dxc5).'],
  ['e4d5', 'd5', 'illegal', /^Your pawn on d2 can't reach d5: .* \(to capture on d5, use exd5\)\.$/],
  ['pawnNotBishop', 'Bxc4', 'illegal', 'Your bishop on f1 is blocked by your pawn on e2 (for the b-pawn, write bxc4).'],
  ['nxe5', 'pawn takes e5 knight', 'illegal', 'The piece on e5 is a pawn, not a knight.'],
]);

// A file or rank the player names is never dropped to let another piece move: the answer is the
// one the SAN form gets, with a tip for the piece that can. A spoken "two" or "too",
// which usually means "to", gets the same reason as 'ambiguous' instead (not an illegal try; see below).
const c2d5 = "Your pawn on c2 can't reach d5: pawns move straight ahead and capture one square diagonally (for your pawn on e4, write exd5).";
const a1d1 = 'Your rook on a1 is blocked by your knight on b1 (for your rook on f1, write Rd1).';
const a2d2 = 'Your rook on a2 is blocked by your bishop on b2 (for your rook on d1, write Rd2).';
const a4e4 = 'Your rook on a4 is blocked by your bishop on b4 (for your rook on e1, write Re4).';
const a2b5 = "Your pawn on a2 can't reach b5: pawns move straight ahead and capture one square diagonally (for your pawn on c4, write cxb5).";
const a8e8 = 'Your rook on a8 is blocked by the knight on c8 (for your rook on e1, write Re8).';
const b2c4 = "Your pawn on b2 can't reach c4: pawns move straight ahead and capture one square diagonally (for your bishop on f1, write Bxc4).";
errCases('a named file or rank is never dropped', [
  ['scandi', 'see takes d5', 'illegal', c2d5], ['scandi', 'see pawn takes d5', 'illegal', c2d5], ['scandi', 'sea takes d5', 'illegal', c2d5],
  ['scandi', 'c takes d5', 'illegal', c2d5], ['scandi', 'c-pawn takes d5', 'illegal', c2d5], ['scandi', 'cxd5', 'illegal', c2d5],
  ['aRookBlocked', 'a-rook to d1', 'illegal', a1d1], ['aRookBlocked', 'a rook to d1', 'illegal', a1d1],
  ['aRookBlocked', 'rook a to d1', 'illegal', a1d1], ['aRookBlocked', 'alpha rook to d1', 'illegal', a1d1], ['aRookBlocked', 'Rad1', 'illegal', a1d1],
  ['aRookBlocked', 'rook a1 to d1', 'illegal', 'Your rook on a1 is blocked by your knight on b1.'],
  ['rank2Blocked', 'rook 2 d2', 'illegal', a2d2], ['rank2Blocked', 'rook 2 to d2', 'illegal', a2d2], ['rank2Blocked', 'R2d2', 'illegal', a2d2],
  ['rank2Blocked', 'rook on 2 to d2', 'illegal', a2d2],
  ['rank4Blocked', 'rook for e4', 'illegal', a4e4], ['rank4Blocked', 'rook four e4', 'illegal', a4e4], ['rank4Blocked', 'R4e4', 'illegal', a4e4],
  ['aPawnStuck', 'a takes b5', 'illegal', a2b5], ['aPawnStuck', 'a-pawn takes b5', 'illegal', a2b5], ['aPawnStuck', 'a x b5', 'illegal', a2b5],
  ['aPawnStuck', 'axb5', 'illegal', a2b5],
  ['queenNoPawns', 'a takes b3', 'illegal', 'You have no pawns.'], ['queenNoPawns', 'axb3', 'illegal', 'You have no pawns.'],
  ['knightB2', 'a-knight to c4', 'illegal', 'You have no knight on the a-file (for your knight on b2, write Nc4).'],
  ['knightB2', 'Nac4', 'illegal', 'You have no knight on the a-file (for your knight on b2, write Nc4).'],
  ['mateA8Blocked', 'a-rook to e8', 'illegal', a8e8], ['mateA8Blocked', 'a rook to e8', 'illegal', a8e8], ['mateA8Blocked', 'Rae8', 'illegal', a8e8],
  ['rookF1', 'a-rook to d1', 'illegal', 'You have no rook on the a-file (for your rook on f1, write Rd1).'],
  ['bPawnStuck', 'bxc4', 'illegal', b2c4], ['bPawnStuck', 'b takes c4', 'illegal', b2c4], ['qga', 'bxc4', 'illegal', b2c4],
  ['bPawnStuck', 'b-pawn takes c4', 'illegal', "Your pawn on b2 can't reach c4: pawns move straight ahead and capture one square diagonally."],
  ['bPawnAndBishop', 'B6xc5', 'illegal', 'You have no bishop on rank 6 (for the b-pawn, write bxc5).'],
  ['rooksA1F1Knight', 'a rook takes knight', 'illegal', "Your rook on a1 can't take the knight on f5 (for your rook on f1, write Rxf5)."],
  ['rooksA1F1Knight', 'a-rook takes knight', 'illegal', "Your rook on a1 can't take the knight on f5 (for your rook on f1, write Rxf5)."],
  ['rookF1Knight', 'a-rook takes knight', 'illegal', 'You have no rook on the a-file (for your rook on f1, write Rxf5).'],
]);
okCases('a, see, for and two still read as words when they name no piece of yours', [
  ['scandi', 'exd5', 'exd5'], ['scandi', 'e takes d5', 'exd5'], ['scandi', 'takes d5', 'exd5'],
  ['aRookBlocked', 'rook to d1', 'Rd1'], ['aRookBlocked', 'f-rook to d1', 'Rd1'], ['rank2Blocked', 'rook to d2', 'Rd2'],
  ['rank4Blocked', 'rook to e4', 'Re4'], ['aPawnStuck', 'c takes b5', 'cxb5'], ['queenNoPawns', 'takes b3', 'Qxb3'],
  ['knightB2', 'a knight to c4', 'Nc4'], ['rookF1', 'a rook to d1', 'Rd1'], ['mateA8Blocked', 'rook to e8', 'Re8#'],
  ['rooksAF', 'a rook to d1', 'Rad1'], ['rookE7Black', 'rook two e2', 'Re2'], ['rookE7Black', 'rook 2 e2', 'Re2'],
  ['rooksA1F1Knight', 'rook takes knight', 'Rxf5'], ['rookF1Knight', 'a rook takes knight', 'Rxf5'],
]);

// Thinking aloud: after "let's", "let me" or "I", "see" is the verb, and after "go",
// "going" or "play", "for" is filler, whatever pieces stand on the c-file or rank 4.
okCases('thinking aloud: see and for after let\'s, let me, I, go and play', [
  ['start', "let's see, d4", 'd4'], ['start', "let's see d4", 'd4'], ['start', 'let me see d4', 'd4'], ['start', "let's see e4", 'e4'],
  ['start', 'I see e4', 'e4'], ['start', 'let us see e4', 'e4'], ['start', "we'll see, e4", 'e4'], ['start', 'lets see b4', 'b4'],
  ['start', 'going for d4', 'd4'], ['start', 'go for e4', 'e4'], ['start', 'I go for e4', 'e4'], ['start', 'I play for e4', 'e4'],
  ['start', "I'm going for d4", 'd4'], ['start', 'I went for c4', 'c4'], ['start', 'playing for b4', 'b4'],
  ['e4e5', 'let me see bishop c4', 'Bc4'], ['e4e5', "let's see Bc4", 'Bc4'], ['e4e5', "let's see, d4", 'd4'], ['e4e5', "let's see f4", 'f4'],
  ['e4e5', 'I go for Bc4', 'Bc4'], ['e4e5', 'going for knight f3', 'Nf3'], ['knightC3', "let's see knight to f3", 'Nf3'],
  ['knightC3', "let's see, knight to e4", 'Ne4'], ['scandi', "let's see, exd5", 'exd5'], ['scandi', 'let me see e takes d5', 'exd5'],
  ['rank4Blocked', 'I go for rook e4', 'Re4'], ['rank4Blocked', 'going for rook to e4', 'Re4'],
]);
// ...but right before "takes" or "x" the letter stays a file, and without a lead-in the name still holds.
errCases('thinking aloud does not drop a file named before takes', [
  ['scandi', "let's see takes d5", 'illegal', c2d5], ['scandi', "let's see, takes d5", 'illegal', c2d5],
  ['scandi', 'I see x d5', 'illegal', c2d5], ['scandi', 'let me see c takes d5', 'illegal', c2d5],
  ['rank4Blocked', 'rook for e4', 'illegal', a4e4], ['start', 'see d4', 'illegal', /^Your pawn on c2 can't reach d4/],
]);

// An article or filler right before a piece name is not a name when no piece of the kind on that file could
// make the move, even on an empty board ("a pawn to e4": no a-pawn reaches e4; "a knight to f3"), or when ours
// there is a bishop of the other colour ("see bishop c4" with the dark bishop on c1).
okCases('a, see and for before a piece name that cannot name the piece that moves', [
  ['start', 'a pawn to e4', 'e4'], ['start', 'a pawn e4', 'e4'], ['start', 'move a pawn to e4', 'e4'],
  ['knightA3', 'a knight to f3', 'Nf3'], ['knightA3', 'I play a knight to f3', 'Nf3'], ['knightA3', 'a knight to b5', 'Nb5'],
  ['knightA3', 'a-knight to b5', 'Nb5'], ['knightC3', 'see knight to f3', 'Nf3'], ['knightC3', 'see knight to e4', 'Ne4'],
  ['e4e5', 'see Bc4', 'Bc4'], ['e4e5', 'see bishop c4', 'Bc4'],
]);
// Elsewhere the letter or number is the file or rank whenever a piece of the kind stands there, as in SAN: a
// first word before a square ("see e4"), a letter after the piece name ("knight a to e6") and the digit 2.
errCases('a, see and for elsewhere, and the digit 2, still name the file or rank', [
  ['start', 'see e4', 'illegal', "Your pawn on c2 can't reach e4: pawns move straight ahead and capture one square diagonally (for your pawn on e2, write e4)."],
  ['start', 'a e4', 'illegal', /^Your pawn on a2 can't reach e4: .*\(for your pawn on e2, write e4\)\.$/],
  ['start', 'I play a e4', 'illegal', /^Your pawn on a2 can't reach e4/], ['start', 'play a d4', 'illegal', /^Your pawn on a2 can't reach d4/],
  ['start', 'see f4', 'illegal', /^Your pawn on c2 can't reach f4/],
  ['knightsA3F4', 'knight a to e6', 'illegal', "Your knight on a3 can't reach e6 in one jump (for your knight on f4, write Ne6)."],
  ['knightsD2F3', 'knight 2 g5', 'illegal', "Your knight on d2 can't reach g5 in one jump (for your knight on f3, write Ng5)."],
  ['knightsD2F3', 'Knight 2 G5', 'illegal', /^Your knight on d2 can't reach g5 in one jump/],
  ['nbd2Line', 'knight 2 g5', 'illegal', "Your knight on d2 can't reach g5 in one jump (for your knight on f3, write Ng5)."],
  ['bishopsE2C1', 'bishop 2 d2', 'illegal', "Your bishop on e2 stays on light squares, so it can't reach d2 (for your bishop on c1, write Bd2)."],
  ['blackburne', 'bishop 2 h7', 'illegal', "Your bishop on b2 stays on dark squares, so it can't reach h7 (for your bishop on d3, write Bxh7)."],
]);

// "two" and "too" are mostly "to". When no piece of the kind on rank 2 could be the
// one meant, the move is played; when one could but can't move there, the answer is 'ambiguous' (not an
// illegal try) with that piece's reason and the move "to" makes. The digit 2 is rank 2 (see above).
okCases('two and too heard for to', [
  ['knightsD2F3', 'knight two g5', 'Ng5'], ['knightsD2F3', 'knight too g5', 'Ng5'], ['knightsD2F3', 'Knight two G5', 'Ng5'],
  ['bishopsE2C1', 'bishop two d2', 'Bd2'], ['bishopsE2C1', 'bishop too d2', 'Bd2'],
  ['nbd2Line', 'knight two g5', 'Ng5'], ['nbd2Line', 'knight too g5', 'Ng5'],
  ['bishopsE2C1', 'bishop two b5', 'Bb5+'], ['blackburne', 'bishop two h7', 'Bxh7#'], ['blackburne', 'bishop too h7', 'Bxh7#'],
  ['knightsE2G1', 'knight two d4', 'Nd4'], ['knightsE2G1', 'knight to f3', 'Nf3'], ['rooksA3B2', 'rook to a1', 'Ra1#'],
  ['start', 'knight two f3', 'Nf3'], ['start', 'Knight 2 F3', 'Nf3'], ['start', 'knight 2 f3', 'Nf3'],
]);
describe('two and too that may name rank 2', () => {
  const e2f3 = "Your knight on e2 can't reach f3 in one jump (if you meant knight to f3, write Nf3).";
  for (const t of ['knight two f3', 'knight too f3', 'knight two to f3', 'Knight two F3']) {
    test(`${t} -> ambiguous`, () => assert.deepEqual(expectErr(P.knightsE2G1, t, 'ambiguous', e2f3).candidates, ['Nf3']));
  }
  test('rook two d2 -> ambiguous', () => {
    const r = expectErr(P.rank2Blocked, 'rook two d2', 'ambiguous', 'Your rook on a2 is blocked by your bishop on b2 (if you meant rook to d2, write Rd2).');
    assert.deepEqual(r.candidates, ['Rd2']);
    assert.equal(r.heard, 'rook to d2');
  });
  test('rook too d2 -> ambiguous', () => expectErr(P.rank2Blocked, 'rook too d2', 'ambiguous', /^Your rook on a2 is blocked .*write Rd2\)\.$/));
  test('rook two a1 (puzzle) -> ambiguous', () => {
    const r = expectErr(P.rooksA3B2, 'rook two a1', 'ambiguous',
      "Your rook on b2 can't reach a1: it is not on the same rank or file (if you meant rook to a1, write Ra1).");
    assert.deepEqual(r.candidates, ['Ra1#']);
  });
  test('the digit 2 is rank 2', () => {
    expectErr(P.knightsE2G1, 'knight 2 f3', 'illegal', "Your knight on e2 can't reach f3 in one jump (for your knight on g1, write Nf3).");
    expectErr(P.knightsE2G1, 'Knight 2 F3', 'illegal', /^Your knight on e2 can't reach f3/);
    expectErr(P.rooksA3B2, 'rook 2 a1', 'illegal', /^Your rook on b2 can't reach a1: .* \(for your rook on a3, write Ra1\)\.$/);
  });
  test('the move the tip names reads back', () => {
    for (const [fen, t] of [[P.knightsE2G1, 'knight two f3'], [P.rank2Blocked, 'rook two d2'], [P.rooksA3B2, 'rook two a1']]) {
      const r = run(fen, t);
      const [, said, sans] = r.message.match(/\(if you meant (.+), write (.+)\)\.$/);
      assert.deepEqual([run(fen, said).move.san], r.candidates, t);
      assert.deepEqual(sans.split(' or ').map(s => run(fen, s).move.san), r.candidates, t);
    }
  });
});

// Castling written with zeros, then a word: "00" is not a move number.
okCases('castling zeros before a word', [
  ['castleW', '00 check', 'O-O'], ['castleW', '000 check', 'O-O-O'], ['castleW', '00 mate', 'O-O'], ['castleW', '00, check', 'O-O'],
  ['castleW', '00 please', 'O-O'], ['castleW', '000 queenside', 'O-O-O'], ['castleW', '10 O-O', 'O-O'], ['castleW', '12 0-0', 'O-O'],
  ['castleW', '12. 0-0-0', 'O-O-O'], ['castleB', '00 check', 'O-O'],
]);

// A hyphenated promotion letter stays a piece; a letter before a word is a file.
okCases('hyphenated promotion to a bishop', [
  ['promoB8', 'b8-B', 'b8=B', 'b'], ['promoB8', 'b8-b', 'b8=B', 'b'], ['promoB8', 'b7-b8-B', 'b8=B', 'b'], ['promoB8', 'b8-bishop', 'b8=B', 'b'],
  ['promoB8', 'b8-Q', 'b8=Q+', 'q'], ['promoB8', 'b8-N', 'b8=N', 'n'], ['promoD8', 'exd8-B', 'exd8=B', 'b'], ['promoD8', 'e takes d8-B', 'exd8=B', 'b'],
  ['blackPromo', 'd2-d1-B', 'd1=B', 'b'], ['blackPromo', 'd1-B', 'd1=B', 'b'], ['twoDarkBishops', 'b-bishop to d4', 'Bbd4'],
  ['blackPromoCapture', 'dxe1-B', 'dxe1=B', 'b'], ['blackPromoCapture', 'd takes e1-B', 'dxe1=B', 'b'],
]);

// A capital B: in notation with lower-case squares it is the bishop, as in "Bxc4"; the
// letter said before "takes", as dictation writes it ("B takes C4"), is the b-pawn like "b takes c4".
okCases('a capital B on its own', [
  ['bishopAndPawn', 'B x c4', 'Bxc4'], ['bishopAndPawn', 'B xc4', 'Bxc4'], ['bishopAndPawn', 'B xc4+', 'Bxc4'], ['bPawnStuck', 'B xc4', 'Bxc4'],
  ['bishopAndPawn', 'B takes C4', 'bxc4'], ['bishopAndPawn', 'B takes c4', 'bxc4'], ['bishopAndPawn', 'B x C4', 'bxc4'],
  ['pawnNotBishop', 'B takes C4', 'bxc4'], ['bishopNotPawn', 'B takes C4', 'Bxc4'], ['bishopNotPawn', 'B x C4', 'Bxc4'],
]);
errCases('a capital B on its own, refused', [
  ['pawnNotBishop', 'B xc4', 'illegal', 'Your bishop on f1 is blocked by your pawn on e2 (for the b-pawn, write bxc4).'],
  ['bPawnStuck', 'B takes C4', 'illegal', b2c4], ['bPawnStuck', 'B x C4', 'illegal', b2c4], ['bPawnStuck', 'B takes c4', 'illegal', b2c4],
  ['bishopAndPawn', 'B c4', 'ambiguous', 'Both your bishop and your b-pawn can take on c4: say which one (Bxc4 or bxc4).'],
  ['bishopAndPawn', 'BXC4', 'ambiguous', 'Both your bishop and your b-pawn can take on c4: say which one (Bxc4 or bxc4).'],
]);

// With a file or rank named, the explanation keeps it and names a piece that can make the move.
errCases('a named file or rank is kept in the explanation', [
  ['rooksRank1', 'R1e2', 'illegal', 'None of your rooks on rank 1 can reach e2 (for your rook on e3, write Re2).'],
  ['rooksRank1', 'rook one to e2', 'illegal', 'None of your rooks on rank 1 can reach e2 (for your rook on e3, write Re2).'],
  ['knightsBFile', 'Nbe2', 'illegal', 'None of your knights on the b-file can reach e2 (for your knight on g1, write Ne2).'],
  ['knightsBFile', 'b-knight to e2', 'illegal', 'None of your knights on the b-file can reach e2 (for your knight on g1, write Ne2).'],
  ['queensRank1', 'Q1e6', 'illegal', 'None of your queens on rank 1 can reach e6 (for your queen on c4, write Qe6).'],
  ['rookA1E3', 'R1e2', 'illegal', "Your rook on a1 can't reach e2: it is not on the same rank or file (for your rook on e3, write Re2)."],
  ['kingVsRook', 'king takes rook', 'illegal', "Your king on e1 can't take the rook on a1."],
]);
okCases('the piece that can, as the tips write it', [
  ['rooksRank1', 'Re2', 'Re2'], ['knightsBFile', 'Ne2', 'Ne2'], ['queensRank1', 'Qe6', 'Qe6+'], ['bPawnStuck', 'Bxc4', 'Bxc4'],
]);

// A move number without a dot is ignored like "1. e4", not read as a rank.
okCases('a leading move number', [
  ['start', '1 e4', 'e4'], ['start', 'one e4', 'e4'], ['start', 'one e four', 'e4'], ['start', 'won e4', 'e4'],
  ['start', '1, e4', 'e4'], ['start', '2 e4', 'e4'], ['start', 'four e4', 'e4'], ['start', '12 Nf3', 'Nf3'],
  ['start', '1 c3', 'c3'], ['start', '1 f3', 'f3'], ['start', '1 Nc3', 'Nc3'], ['start', '1 e2 e4', 'e4'],
  ['afterE4', '1 e5', 'e5'], ['afterE4', '1 Nf6', 'Nf6'], ['afterE4', '8 f6', 'f6'], ['afterE4', '8 c6', 'c6'],
  ['afterE4', 'one e5', 'e5'], ['afterE4', '1... e5', 'e5'],
]);

errCases('empty, unreadable and incomplete input', [
  ['start', '', 'empty', 'Enter a move, for example e4, Nf3 or knight to f3.'],
  ['start', '   ', 'empty'],
  ['start', '?!', 'unrecognized'],
  ['start', 'hello', 'unrecognized', "Couldn't read that as a move. Try something like e4, Nf3 or knight to f3."],
  ['start', 'P-K4', 'unrecognized'],
  ['start', 'knight', 'unrecognized', 'Add the square the knight goes to, for example Nf3 or knight to f3.'],
  ['start', 'bishop takes', 'unrecognized', 'Add the square the bishop goes to, for example Bc4 or bishop to c4.'],
  ['start', 'takes', 'unrecognized', 'Add the square to move to, for example e4, Nf3 or knight to f3.'],
  ['start', 'Nf3 Nc6', 'unrecognized', 'Enter one move at a time.'],
  ['start', 'e4 e5', 'unrecognized', 'Enter one move at a time.'],
  ['start', 'd4 d5', 'unrecognized', 'Enter one move at a time.'],
  ['start', 'e4, e5', 'unrecognized', 'Enter one move at a time.'],
  ['start', 'd3 d6', 'unrecognized', 'Enter one move at a time.'],
  ['start', 'e4 e5 Nf3', 'unrecognized'],
  ['start', 'x'.repeat(300), 'unrecognized'],
  ['start', 'knight to f3 sorry', 'unrecognized'],
]);

test('a FEN string is accepted in place of a Chess instance', () => {
  assert.equal(parseMove(START, 'Nf3').move.san, 'Nf3');
});

test('heard shows how the input was read', () => {
  assert.equal(parseMove(new Chess(), 'Night to F 3.').heard, 'knight to f3');
  assert.equal(parseMove(new Chess(), 'pond to e for').heard, 'pawn to e4');
  assert.equal(parseMove(new Chess(), 'knight two f3').heard, 'knight to f3');
  assert.equal(parseMove(new Chess(), 'knight two to f3').heard, 'knight to f3');
  assert.equal(parseMove(new Chess(P.qh4), 'qh4#').heard, 'Qh4#');
  assert.equal(parseMove(new Chess(P.castleW), 'o-o+').heard, 'O-O+');
  assert.equal(parseMove(new Chess(P.castleW), '0-0-0').heard, 'O-O-O');
  assert.equal(parseMove(new Chess(P.promo), 'e8q').heard, 'e8=Q');
});

test('result shape', () => {
  const r = parseMove(new Chess(), 'e4');
  assert.deepEqual(Object.keys(r.move).sort(), ['from', 'san', 'to']);
  assert.deepEqual(r.move, { from: 'e2', to: 'e4', san: 'e4' });
  const p = parseMove(new Chess(P.promo), 'e8=N');
  assert.deepEqual(p.move, { from: 'e7', to: 'e8', san: 'e8=N', promotion: 'n' });
  const bad = parseMove(new Chess(), 'Nd4');
  assert.deepEqual(Object.keys(bad).sort(), ['code', 'heard', 'message', 'ok']);
});

test('the game passed in is never changed (history kept)', () => {
  const c = new Chess();
  for (const m of ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Nf6']) c.move(m);
  const pgn = c.pgn();
  for (const t of ['O-O', 'castle', 'Ng5', 'Nxe5', 'd4', 'Bxf7+', 'Qh5', 'exd5', 'e4e5', 'O-O-O', 'garbage', '']) parseMove(c, t);
  assert.equal(c.pgn(), pgn);
  assert.equal(c.history().length, 6);
  assert.equal(c.turn(), 'w');
});

test('every error is one sentence ending with a full stop', () => {
  const inputs = ['Nd4', 'O-O', 'castle', 'e5', 'Qh5', 'Ke2', 'Bb5', 'Ra3', 'e2e5', 'Nxe5', 'exd5', 'knight', 'zzz', 'e8=Q', 'Kg1'];
  for (const fen of [START, P.e4e5, P.pinC3, P.checkH5, P.kingMoved, P.landCheck, P.epStale]) {
    for (const t of inputs) {
      const r = parseMove(new Chess(fen), t);
      if (r.ok) continue;
      assert.match(r.message, /^[A-Z][^]*\.$/, `${t} @ ${fen}: ${r.message}`);
      assert.doesNotMatch(r.message, /undefined|null|NaN|\[object/);
      if (r.code !== 'unrecognized') assert.equal(r.message.split(/\.\s+[A-Z]/).length, 1, `one sentence: ${r.message}`);
    }
  }
});

// Deterministic random games: every legal move must read back from its SAN (also without + or # and, but
// for bishop moves, in lower case), long algebraic, UCI and words.
test('round trip on random positions: SAN, LAN, UCI and sanToWords all read back', () => {
  let seed = 20261217;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  const fens = [P.castleW, P.castleB, P.capPromo, P.blackCapPromo, P.epD6, P.epBlack, P.queens, P.rooksE,
    'n1n5/PPPk4/8/8/8/8/4Kppp/5N1N w - - 0 1', 'n1n5/PPPk4/8/8/8/8/4Kppp/5N1N b - - 0 1',
    P.bPawnAndBishop, P.twoDarkBishops, P.rossolimo, P.qga, P.aRookBlocked, P.knightsBFile];
  for (let g = 0; g < 8; g++) {
    const c = new Chess();
    const n = 6 + Math.floor(rnd() * 70);
    for (let i = 0; i < n && !c.isGameOver(); i++) { const ms = c.moves(); c.move(ms[Math.floor(rnd() * ms.length)]); }
    if (!c.isGameOver()) fens.push(c.fen());
  }
  let count = 0;
  for (const fen of fens) {
    const c = new Chess(fen);
    for (const m of c.moves({ verbose: true })) {
      const forms = [m.san, m.san.replace(/[+#]$/, ''), m.lan, m.from + m.to + (m.promotion || ''), sanToWords(m.san)];
      if (m.piece !== 'b') forms.push(m.san.toLowerCase());
      for (const f of new Set(forms)) {
        const r = parseMove(c, f);
        assert.ok(r.ok, `${fen} "${f}" -> ${r.code}: ${r.message}`);
        assert.deepEqual([r.move.from, r.move.to, r.move.promotion], [m.from, m.to, m.promotion], `${fen} "${f}"`);
        count++;
      }
    }
    assert.equal(c.fen(), fen);
  }
  assert.ok(count > 1000, `checked ${count}`);
});

describe('sanToWords', () => {
  const cases = [
    ['Nf3', 'Knight f3'], ['Nxf3+', 'Knight takes f3, check'], ['Nxe5+', 'Knight takes e5, check'],
    ['exd5', 'e-pawn takes d5'], ['axb5', 'a-pawn takes b5'], ['O-O', 'Castles kingside'], ['O-O-O', 'Castles queenside'],
    ['0-0', 'Castles kingside'], ['O-O+', 'Castles kingside, check'], ['O-O-O#', 'Castles queenside, checkmate'],
    ['e8=Q#', 'e8, promotes to queen, checkmate'], ['e8=N', 'e8, promotes to knight'], ['exd8=N+', 'e-pawn takes d8, promotes to knight, check'],
    ['Rad1', 'a-rook to d1'], ['Raxd1', 'a-rook takes d1'], ['Nbd7', 'b-knight to d7'], ['R1e2', 'Rook 1 e2'], ['R1xe2', 'Rook 1 takes e2'],
    ['Qh4e1', 'Queen h4 e1'], ['Qh4xe1+', 'Queen h4 takes e1, check'], ['e4', 'e4'], ['a1=Q', 'a1, promotes to queen'],
    ['Kxf2', 'King takes f2'], ['Bb5+', 'Bishop b5, check'], ['Qxf7#', 'Queen takes f7, checkmate'], ['Ra1', 'Rook a1'],
    ['Nf3!?', 'Knight f3'], ['exd6 e.p.', 'e-pawn takes d6'], ['e2e4', 'e2 e4'], ['', ''], ['not a move', 'not a move'],
  ];
  for (const [san, words] of cases) test(`${san || '(empty)'} -> ${words || '(empty)'}`, () => assert.equal(sanToWords(san), words));
  test('a file letter is never left on its own', () => {
    for (const san of ['axb5', 'Rad1', 'Nab3', 'Raxa7', 'bxa8=N']) assert.doesNotMatch(sanToWords(san), /(^| )[a-h]( |$)/);
  });
});

describe('pieceList and positionToText', () => {
  const SPEC = '6k1/5ppp/8/8/8/8/5PPP/R2Q1RK1 w - - 0 1';
  test('spec example: compact lists', () => {
    assert.deepEqual(pieceList(SPEC), { w: ['Kg1', 'Qd1', 'Ra1', 'Rf1', 'f2', 'g2', 'h2'], b: ['Kg8', 'f7', 'g7', 'h7'] });
  });
  test('spec example: words', () => {
    assert.deepEqual(positionToText(SPEC), {
      white: 'Kg1, Qd1, Ra1, Rf1, f2, g2, h2', black: 'Kg8, f7, g7, h7', toMove: 'White',
      words: 'White: king g1, queen d1, rooks a1 and f1, pawns f2, g2 and h2. Black: king g8, pawns f7, g7 and h7. White to move.',
    });
  });
  test('start position order K Q R B N then pawns by file', () => {
    assert.deepEqual(pieceList(START).w, ['Ke1', 'Qd1', 'Ra1', 'Rh1', 'Bc1', 'Bf1', 'Nb1', 'Ng1', 'a2', 'b2', 'c2', 'd2', 'e2', 'f2', 'g2', 'h2']);
    assert.equal(positionToText(START).words.split('. ')[0],
      'White: king e1, queen d1, rooks a1 and h1, bishops c1 and f1, knights b1 and g1, pawns a2, b2, c2, d2, e2, f2, g2 and h2');
  });
  test('black to move, single pawn and two queens', () => {
    const t = positionToText('4k3/4p3/8/8/8/8/8/Q3K2Q b - - 0 1');
    assert.equal(t.toMove, 'Black');
    assert.equal(t.words, 'White: king e1, queens a1 and h1. Black: king e8, pawn e7. Black to move.');
  });
  test('same file sorted by rank', () => assert.deepEqual(pieceList('4k3/8/8/8/2P5/2P5/8/4K3 w - - 0 1').w, ['Ke1', 'c3', 'c4']));
  test('placement only defaults to White to move', () => {
    const t = positionToText('4k3/8/8/8/8/8/8/4K2R');
    assert.equal(t.toMove, 'White');
    assert.equal(t.white, 'Ke1, Rh1');
  });
  test('empty side and invalid FEN', () => {
    assert.equal(positionToText('8/8/8/8/8/8/8/8 w - - 0 1').words, 'White: no pieces. Black: no pieces. White to move.');
    assert.deepEqual(pieceList('not a fen'), { w: [], b: [] });
    assert.deepEqual(pieceList(undefined), { w: [], b: [] });
  });
});

describe('normalizeSpoken', () => {
  const cases = [
    ['Night to F 3.', 'knight to f3'], ['pond takes e for', 'pawn takes e4'], ['I play knight to f3 please', 'knight to f3'],
    ['castle king side', 'castle kingside'], ['oh oh oh', 'O-O-O'], ['be five', 'b5'], ['the four', 'd4'],
    ['Rock takes D1 check', 'rook takes d1 check'], ['Nf3', 'Nf3'], ['NF3', 'Nf3'], ['E4', 'e4'], ['e8q', 'e8=Q'],
    ['knight two F3', 'knight to f3'], ['knight two to f3', 'knight to f3'], ['Queen to H5, check!', 'queen to h5 check'], ['e-four', 'e4'],
    ["let's see, d4", 'd4'], ['going for knight f3', 'knight f3'],
    ['e8 promote to a knight', 'e8 promote to knight'], ['', ''], ['   ', ''],
  ];
  for (const [input, out] of cases) test(`${JSON.stringify(input)} -> ${JSON.stringify(out)}`, () => assert.equal(normalizeSpoken(input), out));
});

test('garbage never throws', () => {
  let seed = 7;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  const alphabet = 'abcdefghxKQRBNOo0-=+#12345678 takesknightcastle.♘♕';
  const boards = [new Chess(), new Chess(P.castleW), new Chess(P.epD6), new Chess(P.mated)];
  for (let i = 0; i < 1500; i++) {
    let s = '';
    const n = 1 + Math.floor(rnd() * 16);
    for (let j = 0; j < n; j++) s += alphabet[Math.floor(rnd() * alphabet.length)];
    const r = parseMove(boards[i % boards.length], s);
    assert.equal(typeof r.ok, 'boolean');
    if (!r.ok) assert.ok(r.message.length > 0);
    assert.equal(typeof normalizeSpoken(s), 'string');
    assert.equal(typeof sanToWords(s), 'string');
  }
});
