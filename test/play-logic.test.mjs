// Tests for the Play view's pure helpers (src/views/play-logic.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Chess } from 'chess.js';
import * as L from '../src/views/play-logic.js';
import { ENDGAMES, GAME_SETUPS } from '../src/lib/curriculum.js';
import { parseMove } from '../src/lib/movetext.js';
import { OPENINGS, bookMoves } from '../src/data/openings.js';
import DATA from '../src/data/endgames.json' with { type: 'json' };

// Small seeded RNG so random tests are reproducible.
const rngFrom = seed => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
const play = (fen, sans) => { const c = new Chess(fen); for (const s of sans) c.move(s); return c; };
const START = GAME_SETUPS.full.fen;

// ---------------- game-over detection ----------------

const GAMES = [
  ...Object.entries(GAME_SETUPS).flatMap(([setup, { fen }]) => ['w', 'b'].map(color => ({ kind: 'game', setup, color, startFen: fen }))),
  ...Object.keys(ENDGAMES).flatMap(ending => [...DATA[ending], ...Array.from({ length: 5 }, () => L.pickEndgame(ending, []))].map(({ fen }) => ({ kind: 'endgame', ending, color: 'w', startFen: fen }))),
];

test('the examples beside the move box can be played in that kind of game, by either side', () => {
  for (const g of GAMES) {
    const shown = L.moveExamples(g), start = new Chess(g.startFen), white = g.color === 'w', at = san => `${g.setup || g.startFen}, ${g.color}: ${san}`;
    assert.ok(shown.length >= 2 && shown.length <= 4, shown.join());
    // positions a game soon has: the first move, the centre pawns face to face, the king's way open
    const lines = g.kind === 'endgame' ? [] : white ? [[], ['e4', 'd5'], ['d4', 'd5']] : [['a3'], ['d4', 'e5', 'a3'], ['a3', 'd5', 'a4']];
    const soon = lines.flatMap(sans => play(g.startFen, sans).moves());
    for (const san of shown) {
      const piece = /^[KQRBN]/.test(san) ? san[0].toLowerCase() : 'p', mine = start.board().flat().filter(p => p?.color === g.color && p.type === piece);
      if (san === 'O-O') assert.ok(start.getCastlingRights(g.color).k, at(san));
      else if (san.includes('=')) assert.equal(san[1], white ? '8' : '1', at(san));
      else if (g.kind === 'game') assert.ok(soon.includes(san), at(san));
      // the pawn of an ending never leaves its file, and the example is still ahead of it
      if (g.kind === 'endgame') assert.ok(mine.some(p => piece !== 'p' || (p.square[0] === san[0] && p.square[1] < san[1])), at(san));
    }
  }
  assert.deepEqual(L.moveExamples({ kind: 'game', setup: 'nonsense', color: 'w' }), L.moveExamples({ kind: 'game', setup: 'full', color: 'w' }));
});

test('what the move box says about a text it cannot read names moves of that kind of game', () => {
  const say = (g, typed) => L.refusalText(parseMove(g.startFen, typed), { blind: 3, examples: L.moveExamples(g) }).text;
  for (const g of GAMES) {
    const [a, b] = L.moveExamples(g);
    for (const typed of ['', 'xyz', 'takes']) assert.match(say(g, typed), new RegExp(` ${a}, ${b} or (pawn|knight|king|rook) to ${b.slice(-2)}\\.$`), `${g.startFen}, ${g.color}: "${typed}"`);
  }
  const kpk = { kind: 'endgame', ending: 'kpk', color: 'w', startFen: '8/8/8/3k4/8/1P6/8/1K6 w - - 0 1' };
  assert.equal(say(kpk, ''), 'Enter a move, for example Kd5, b7 or pawn to b7.');
  assert.equal(say(kpk, 'pawn'), 'Add the square the pawn goes to, for example b7 or pawn to b7.');
  assert.equal(say(GAMES[0], 'pawn'), 'Add the square the pawn goes to, for example e4 or pawn to e4.');
  const src = fs.readFileSync(new URL('../src/views/play.js', import.meta.url), 'utf8');
  assert.match(src, /L\.refusalText\(res, \{ blind: g\.blind, inCheck: g\.chess\.inCheck\(\), examples: L\.moveExamples\(g\) \}\)/);
  assert.match(src, /`Type a move such as \$\{L\.moveExamples\(g\)\.slice\(0, 2\)\.join\(' or '\)\}\./);   // help
});

test('gameStatus: checkmate, stalemate, draws and ongoing games', () => {
  const fools = play(START, ['f3', 'e5', 'g4', 'Qh4#']);
  assert.deepEqual(L.gameStatus(fools), { over: true, reason: 'checkmate', winner: 'b', turn: 'w', check: true });
  assert.equal(L.describeGameEnd(L.gameStatus(fools), 'b').result, 'win');
  assert.equal(L.describeGameEnd(L.gameStatus(fools), 'w').result, 'loss');
  assert.match(L.describeGameEnd(L.gameStatus(fools), 'w').title, /Checkmate/);

  const stale = new Chess('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1');
  const st = L.gameStatus(stale);
  assert.equal(st.reason, 'stalemate');
  assert.equal(st.winner, null);
  const d = L.describeGameEnd(st, 'w');
  assert.equal(d.result, 'draw');
  assert.match(d.detail, /computer has no legal move/);
  assert.match(L.describeGameEnd(st, 'b').detail, /You have no legal move/);

  assert.equal(L.gameStatus(new Chess('8/8/8/4k3/8/8/8/4KB2 w - - 0 1')).reason, 'insufficient');

  const rep = play(START, ['Nf3', 'Nf6', 'Ng1', 'Ng8', 'Nf3', 'Nf6', 'Ng1', 'Ng8']);
  assert.equal(L.gameStatus(rep).reason, 'threefold');
  assert.equal(L.describeGameEnd(L.gameStatus(rep), 'w').result, 'draw');

  const fifty = new Chess('8/8/8/4k3/8/8/4R3/4K3 w - - 99 80');
  fifty.move('Ra2');
  assert.equal(L.gameStatus(fifty).reason, 'fifty');

  const going = play(START, ['e4', 'e5', 'Qh5', 'Nc6', 'Bc4', 'Nf6']);
  assert.equal(L.gameStatus(going).over, false);
  going.move('Qxf7#');
  assert.equal(L.gameStatus(going).reason, 'checkmate');
  assert.equal(L.gameStatus(going).winner, 'w');
  const check = play(START, ['e4', 'f5', 'Qh5+']);
  assert.deepEqual([L.gameStatus(check).over, L.gameStatus(check).check], [false, true]);
});

test('checkmate wins over the fifty-move rule', () => {
  // 99 half-moves played; the 100th delivers mate: the game ends by checkmate, not a draw.
  const c = new Chess('6k1/5ppp/8/8/8/8/8/R5K1 w - - 99 80');
  c.move('Ra8#');
  assert.equal(L.gameStatus(c).reason, 'checkmate');
});

// ---------------- move numbering, take-backs, replays ----------------

test('move labels, rows and movetext', () => {
  assert.equal(L.moveLabel(START, 0, 'e4'), '1. e4');
  assert.equal(L.moveLabel(START, 1, 'e5'), '1… e5');
  assert.equal(L.moveLabel(START, 2, 'Nf3'), '2. Nf3');
  const blackStart = '8/8/8/4k3/8/8/4P3/4K3 b - - 0 12';
  assert.equal(L.moveLabel(blackStart, 0, 'Kd5'), '12… Kd5');
  assert.equal(L.moveLabel(blackStart, 1, 'e4+'), '13. e4+');
  assert.deepEqual(L.moveRows(START, ['e4', 'e5', 'Nf3']), [
    { num: 1, w: { san: 'e4', ply: 0 }, b: { san: 'e5', ply: 1 } },
    { num: 2, w: { san: 'Nf3', ply: 2 }, b: null },
  ]);
  assert.deepEqual(L.moveRows(blackStart, ['Kd5', 'e4+']), [
    { num: 12, w: null, b: { san: 'Kd5', ply: 0 } },
    { num: 13, w: { san: 'e4+', ply: 1 }, b: null },
  ]);
  assert.equal(L.movetext(START, ['e4', 'e5', 'Nf3']), '1. e4 e5 2. Nf3');
  assert.equal(L.movetext(blackStart, ['Kd5', 'e4+', 'Ke5']), '12… Kd5 13. e4+ Ke5');
});

test('take-back counts the plies back to the player’s last move', () => {
  assert.equal(L.takebackPlies(START, 0, 'w'), 0);
  assert.equal(L.takebackPlies(START, 2, 'w'), 2);   // e4 e5 -> undo both
  assert.equal(L.takebackPlies(START, 3, 'w'), 1);   // player's move not yet answered
  assert.equal(L.takebackPlies(START, 1, 'b'), 0);   // only the computer's first move
  assert.equal(L.takebackPlies(START, 3, 'b'), 2);
  assert.equal(L.countMovesBy(START, 5, 'w'), 3);
  assert.equal(L.countMovesBy(START, 5, 'b'), 2);
});

test('uci, replay, promotions and history', () => {
  assert.deepEqual(L.uciToMove('e2e4'), { from: 'e2', to: 'e4' });
  assert.deepEqual(L.uciToMove('e7e8q'), { from: 'e7', to: 'e8', promotion: 'q' });
  assert.equal(L.uciToMove('e9e4'), null);
  assert.equal(L.uciToMove(null), null);
  const c = L.replay(START, ['e4', 'e5', 'Nf3']);
  assert.equal(c.history().length, 3);
  assert.equal(L.replay(START, ['e4', 'e4']), null);
  assert.equal(L.replay('not a fen', []), null);
  assert.deepEqual(L.historyFens(c), [START, ...c.history({ verbose: true }).slice(0, 2).map(m => m.after)]);
  const promo = new Chess('8/4P3/8/8/8/k7/8/4K3 w - - 0 1');
  assert.deepEqual(L.promotionPieces(promo, 'e7', 'e8').sort(), ['b', 'n', 'q', 'r']);
  assert.deepEqual(L.promotionPieces(promo, 'e1', 'e2'), []);
  assert.deepEqual(L.promotionOnly(promo, ['e8=Q', 'e8=R', 'e8=B', 'e8=N']), { from: 'e7', to: 'e8' });
  assert.equal(L.promotionOnly(new Chess(START), ['Nbd2', 'Nfd2']), null);
  assert.deepEqual(L.legalTargets(new Chess(START), 'g1').sort(), ['f3', 'h3']);
  assert.equal(L.kingSquare(new Chess(START), 'b'), 'e8');
});

test('the hint and help list a word for every aid the level offers, and every word works (NP-3)', () => {
  const WORD = { peek: 'peek', mine: 'mine', all: 'all', moves: 'moves', takeback: 'undo', explain: 'why' };
  const CMD = { peek: 'peek', mine: 'mine', all: 'all', moves: 'moves', takeback: 'undo', explain: 'explain' };
  for (const blind of [0, 1, 2, 3, 4]) {
    const words = L.commandWords(blind, { repeat: true, resign: true });
    const a = L.aidsFor(blind);
    for (const aid of L.AIDS) {
      assert.equal(words.includes(WORD[aid]), !!a[aid], `blind ${blind}: ${aid}`);
      if (a[aid]) assert.equal(L.parseCommand(WORD[aid]), CMD[aid], WORD[aid]);
    }
    for (const w of words) assert.ok(L.parseCommand(w), `blind ${blind}: "${w}" is a command`);
    assert.deepEqual(words.slice(-2), ['repeat', 'resign']);
    // the hint leaves out repeat when voice is off, and resign
    assert.deepEqual(L.commandWords(blind, { repeat: false }), words.slice(0, -2));
  }
  assert.deepEqual(L.commandWords(3), ['peek', 'mine', 'all', 'why', 'repeat']);
  assert.deepEqual(L.commandWords(4, { repeat: false }), ['peek', 'mine', 'all', 'moves', 'why']);
  // the view builds both lists from it, not from lists of its own
  const src = fs.readFileSync(new URL('../src/views/play.js', import.meta.url), 'utf8');
  assert.equal((src.match(/L\.commandWords\(g\.blind/g) || []).length, 2);
  assert.doesNotMatch(src, /'peek', 'mine', 'all'|&& 'peek'/);
});

test('typed commands', () => {
  for (const [t, cmd] of [['peek', 'peek'], ['Peek.', 'peek'], ['my pieces', 'mine'], ['mine', 'mine'], ['all', 'all'],
    ['pieces', 'all'], ['moves', 'moves'], ['take back', 'undo'], ['takeback', 'undo'], ['undo', 'undo'],
    ['Repeat', 'repeat'], ['say again', 'repeat'], ['resign', 'resign'], ['?', 'help'], ['help', 'help'],
    ['why', 'explain'], ['Why?', 'explain'], ['explain', 'explain'], ['why not', 'explain']]) {
    assert.equal(L.parseCommand(t), cmd, t);
  }
  for (const t of ['e4', 'Nf3', 'O-O', 'knight f3', 'bishop takes e5', '', 'peeking', 'd1', 'queen on d one']) assert.equal(L.parseCommand(t), null, t);
});

test('resolveColor', () => {
  assert.equal(L.resolveColor('white'), 'w');
  assert.equal(L.resolveColor('black'), 'b');
  assert.equal(L.resolveColor('random', () => 0.1), 'w');
  assert.equal(L.resolveColor('random', () => 0.9), 'b');
});

// ---------------- opening book (PLAY-6) ----------------

test('the book index is built a line at a time and gives the same moves as bookMoves', () => {
  const START = GAME_SETUPS.full.fen;
  const idx = L.bookIndex(OPENINGS);
  assert.ok(OPENINGS.length > 50);
  assert.equal(idx.done, false);
  let steps = 1;
  while (idx.step()) steps++;
  assert.equal(steps, OPENINGS.length);
  assert.equal(idx.done, true);
  assert.equal(idx.step(), false);
  let positions = 0;
  for (const o of OPENINGS) {
    const c = new Chess();
    for (const san of [...o.moves, null]) {
      assert.deepEqual(idx.moves(c.fen()), bookMoves(c.fen()), `${o.id} at ${c.fen()}`);
      positions++;
      if (san) c.move(san);
    }
  }
  assert.ok(positions > 1000);
  assert.ok(idx.moves(START).length >= 4);
  assert.deepEqual(idx.moves('8/8/8/8/8/2k5/2Q5/2K5 b - - 0 1'), []);
  // moves() finishes an unfinished index first
  const fresh = L.bookIndex(OPENINGS);
  fresh.step();
  assert.deepEqual(fresh.moves(START), bookMoves(START));
  assert.equal(fresh.done, true);
  // no lines, or a line that goes wrong: what came before it still counts
  assert.equal(L.bookIndex(null).done, true);
  assert.deepEqual(L.bookIndex(null).moves(START), []);
  const broken = L.bookIndex([{ moves: ['e4', 'Ke2', 'Nf3'] }]);
  assert.deepEqual(broken.moves(START), ['e4']);
  assert.deepEqual(broken.moves(new Chess(START).move('e4').after), []);
});

// ---------------- what the player sees, aids and counters ----------------

test('view and aids per blind level', () => {
  assert.deepEqual([0, 1, 2, 3, 4].map(b => L.viewFor(b).mode), ['pieces', 'dots', 'blank', 'blank', 'blank']);
  assert.deepEqual([0, 1, 2, 3, 4].map(b => L.viewFor(b).veil), [false, false, false, true, true]);
  assert.deepEqual([0, 1, 2, 3, 4].map(b => L.viewFor(b).moveList), [true, true, true, true, false]);
  assert.deepEqual([0, 1, 2, 3, 4].map(b => L.viewFor(b).clickable), [true, true, true, false, false]);
  assert.deepEqual([0, 1, 2, 3, 4].map(b => L.aidsFor(b).takeback), [true, true, true, false, false]);
  assert.deepEqual([0, 1, 2, 3, 4].map(b => L.aidsFor(b).moves), [false, false, false, false, true]);
  assert.deepEqual([0, 1, 2, 3, 4].map(b => L.aidsFor(b).peek), [false, true, true, true, true]);
  assert.deepEqual([0, 1, 2, 3, 4].map(b => L.aidsFor(b).explain), [false, false, false, true, true]);
  assert.equal(L.viewFor('7').veil, true); // clamped to 4
});

test('aid counters', () => {
  const c = L.newCounters();
  assert.equal(L.countAid(c, 'peek'), 1);
  L.countAid(c, 'peek'); L.countAid(c, 'mine'); L.countAid(c, 'all'); L.countAid(c, 'moves'); L.countAid(c, 'takeback');
  assert.equal(c.peek, 2);
  assert.equal(L.peekCount(c), 5);          // take-backs are not peeks
  // the board looks are added up after them, so the line agrees with the 'Board looks' figure (UX-17)
  assert.equal(L.aidSummary(c), '2 peeks, 2 piece lists, 1 look at the moves (5 board looks), 1 take-back');
  assert.equal(L.aidSummary(L.newCounters()), 'none');
  assert.throws(() => L.countAid(c, 'cheat'));
  // the full reason for a refused move (levels 3–4) says where pieces stand: it counts as a peek
  L.countAid(c, 'explain');
  assert.equal(L.peekCount(c), 6);
  assert.equal(L.aidSummary(c), '2 peeks, 2 piece lists, 1 look at the moves, 1 explanation (6 board looks), 1 take-back');
  const rec = L.buildRecord({ kind: 'game', id: 'full', level: 3, blind: 4, color: 'b', result: 'win', counters: { ...c, illegal: 2, quizRight: 1, quizWrong: 1 }, plies: 40, secs: 61.4 });
  assert.deepEqual(rec, { kind: 'game', id: 'full', level: 3, blind: 4, color: 'black', result: 'win', peeks: 6, illegal: 2, plies: 40,
    aids: { peek: 2, mine: 1, all: 1, moves: 1, takeback: 1, explain: 1 }, secs: 61, quiz: { right: 1, asked: 2 } });
  // a game saved before explanations existed restores with none
  const old = L.cleanSaved({ v: 1, kind: 'game', setup: 'full', startFen: START, sans: [], color: 'w', counters: { peek: 1 } });
  assert.equal(old.counters.explain, 0);
});

test('the result’s Board looks figure and its Aids used line agree (UX-17)', () => {
  const c = L.newCounters();
  L.countAid(c, 'peek'); L.countAid(c, 'all');
  // 'Peeks 2' once stood beside '1 peek, 1 piece list'
  assert.equal(L.peekCount(c), 2);
  assert.equal(L.aidSummary(c), '1 peek, 1 piece list (2 board looks)');
  // one kind of board look: the figure beside it is the same number, so no total
  const one = L.newCounters();
  L.countAid(one, 'peek'); L.countAid(one, 'peek'); L.countAid(one, 'takeback');
  assert.equal(L.aidSummary(one), '2 peeks, 1 take-back');
  const back = L.newCounters();
  L.countAid(back, 'takeback');
  assert.equal(L.peekCount(back), 0);
  assert.equal(L.aidSummary(back), '1 take-back');
  // the result panel calls the figure 'Board looks' (Progress's games column does too)
  const src = fs.readFileSync(new URL('../src/views/play.js', import.meta.url), 'utf8');
  assert.match(src, /\['Board looks', String\(L\.peekCount\(c\)\)\]/);
  assert.doesNotMatch(src, /\['Peeks'/);
});

// ---------------- refused moves at Move list only and Fully blind (PLAY-4) ----------------

const SQUARE = /\b[a-h][1-8]\b|\b[a-h]-(file|pawn|rook|knight|bishop|queen|king)/;

test('at levels 3–4 a refused move names no square; the full reason is held back', () => {
  const cases = [
    // [fen, typed, words the full reason contains]
    ['r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3', 'Qh5', /queen on d1 is blocked by your knight on f3/],
    ['r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3', 'd4d5', /no piece on d4/],       // coordinates as an oracle
    ['r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3', 'c6d4', /knight on c6 belongs to Black/],
    ['r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3', 'exe5', /diagonally/],         // a rule, but only said when an e-pawn exists
    ['rnbqk1nr/pppp1ppp/8/4p3/1b1P4/2N5/PPP1PPPP/R1BQKBNR w KQkq - 2 3', 'Ne4', /bishop on b4 pins your knight/],
    ['r3k2r/pppppppp/8/8/2b5/8/PPPP1PPP/R3K2R w KQkq - 0 1', 'O-O', /check on f1 \(the bishop on c4/],
  ];
  for (const [fen, typed, why] of cases) {
    const c = new Chess(fen);
    const res = parseMove(c, typed);
    assert.equal(res.code, 'illegal', typed);
    for (const blind of [3, 4]) {
      const r = L.refusalText(res, { blind, inCheck: c.inCheck() });
      assert.equal(r.text, 'That move isn’t legal here.', typed);
      assert.equal(r.full, res.message, typed);
      assert.match(r.full, why, typed);
    }
    // levels 0–2 show the full reason straight away
    for (const blind of [0, 1, 2]) assert.deepEqual(L.refusalText(res, { blind }), { text: res.message, full: null });
  }
  // ambiguous: two knights can reach d2
  const two = parseMove(new Chess('4k3/8/8/8/8/8/8/1N2KN2 w - - 0 1'), 'Nd2');
  assert.equal(two.code, 'ambiguous');
  const r2 = L.refusalText(two, { blind: 4 });
  assert.equal(r2.text, 'More than one of your pieces can make that move: add the file or rank it moves from.');
  assert.equal(r2.full, two.message);
  assert.match(r2.full, /Nbd2 or Nfd2/);
  // ambiguous between different squares: the square is what is missing
  const caps = parseMove(new Chess('4k3/8/8/2p1p3/3P4/8/8/4K3 w - - 0 1'), 'pawn captures pawn');
  assert.equal(caps.code, 'ambiguous');
  const r3 = L.refusalText(caps, { blind: 3 });
  assert.equal(r3.text, 'That fits more than one move: add the square it goes to.');
  assert.match(r3.full, /dxc5 or dxe5/);
  for (const r of [r2, r3]) assert.doesNotMatch(r.text, SQUARE);
  // in check: the move box says so (the label says it too), still without squares
  const chk = new Chess('rnb1kbnr/pppp1ppp/8/4p3/7q/5P2/PPPPP1PP/RNBQKBNR w KQkq - 1 3');
  const rc = L.refusalText(parseMove(chk, 'Nc3'), { blind: 3, inCheck: true });
  assert.equal(rc.text, 'That move isn’t legal here. You are in check.');
  assert.match(rc.full, /queen on h4/);
});

test('a spoken ‘two’ that may name a piece on rank 2 is refused with a short true text at levels 3–4 (REQ-P2)', () => {
  // 'two' or 'too' reads as 'to', but may name a piece on rank 2 that cannot make the move: the
  // parser plays nothing and gives the one move it would be (code 'ambiguous', one candidate)
  const cases = [
    ['k7/8/8/8/R7/8/1R6/4K3 w - - 0 1', 'rook two a1', 'Ra1#'],
    ['k7/8/8/8/R7/8/1R6/4K3 w - - 0 1', 'rook too a1', 'Ra1#'],
    ['4k3/8/8/8/8/8/4N3/4K1N1 w - - 0 1', 'knight two f3', 'Nf3'],
  ];
  for (const [fen, said, san] of cases) {
    const res = parseMove(new Chess(fen), said);
    assert.equal(res.code, 'ambiguous', said);
    assert.deepEqual(res.candidates, [san], said);
    for (const blind of [3, 4]) {
      const r = L.refusalText(res, { blind });
      assert.equal(r.text, 'That could also name a piece on rank 2: say “to”, or add the square it moves from.', said);
      assert.equal(r.full, res.message, said);   // Explain still gives the parser's whole reason
      assert.doesNotMatch(r.text, /More than one|fits more than one/, said);
    }
    for (const blind of [0, 1, 2]) assert.deepEqual(L.refusalText(res, { blind }), { text: res.message, full: null });
  }
  // two real candidates still get the old texts
  const two = parseMove(new Chess('4k3/8/8/8/8/8/8/1N2KN2 w - - 0 1'), 'Nd2');
  assert.equal(L.refusalText(two, { blind: 4 }).text, 'More than one of your pieces can make that move: add the file or rank it moves from.');
});

// ---------------- the recogniser's other transcripts (REQ-P1) ----------------

test('a spoken move falls back on the other transcripts only when the best one names no move, and only to one that keeps what it named', () => {
  const at = fen => new Chess(fen);
  const said = (fen, text, alts) => { const r = L.parseSpoken(at(fen), text, alts); return r.ok ? r.move.san : r.code; };
  const MATE = 'R1n3k1/5ppp/8/8/8/8/5PPP/4R1K1 w - - 0 1';   // the a8 rook is blocked; Re8 mates
  const BISHOP = '4k3/8/8/2p5/1P6/8/3B4/4K3 w - - 0 1';      // the bishop cannot take c5; the b-pawn can
  // a refused move is refused, never swapped for another piece's or another square's
  assert.equal(said(MATE, 'a rook to e8', ['rook to e8', 'the rook to e8']), 'illegal');
  assert.equal(said(BISHOP, 'bishop takes c5', ['b takes c5', 'be takes c5']), 'illegal');
  // and the alternatives are not even read then (the old loop played the first that parsed)
  assert.equal(L.parseSpoken(at(BISHOP), 'bishop takes c5', ['b takes c5']).message, parseMove(at(BISHOP), 'bishop takes c5').message);
  // the best one names no move at all: the first alternative that is a move is played
  assert.equal(said(MATE, 'um', ['rook to e8']), 'Re8#');
  assert.equal(said(START, 'night of three', ['knight to f3']), 'Nf3');
  assert.equal(said(START, '', ['e4']), 'e4');
  // ... but only one that keeps the piece, file, rank or square it did name
  assert.equal(said(MATE, 'rook', ['rook to e8']), 'Re8#');
  assert.equal(said(MATE, 'a rook', ['rook to e8']), 'unrecognized');           // the a-file rook cannot go there
  assert.equal(said(BISHOP, 'bishop takes', ['b takes c5']), 'unrecognized');   // a pawn is not the bishop
  assert.equal(said(BISHOP, 'b takes', ['bishop takes c5', 'b takes c5']), 'bxc5');
  assert.equal(said(START, 'knight', ['e4', 'knight to f3']), 'Nf3');
  // an ambiguous best reading (here a spoken 'two') is not replaced either
  const NE2 = '4k3/8/8/8/8/8/4N3/4K1N1 w - - 0 1';
  assert.equal(said(NE2, 'knight two f3', ['knight to f3']), 'ambiguous');
  // no alternatives, or junk in them, changes nothing
  assert.equal(said(START, 'banana', undefined), 'unrecognized');
  assert.equal(said(START, 'banana', [null, 3, '', '  ', 'banana']), 'unrecognized');
  assert.equal(said(START, 'e4', ['d4']), 'e4');
  // both views read voice moves this way
  for (const view of ['play.js', 'puzzles.js']) {
    const src = fs.readFileSync(new URL(`../src/views/${view}`, import.meta.url), 'utf8');
    assert.match(src, /parseSpoken\((g|c\.solver)\.chess, text, alternatives\)/, view);
    assert.doesNotMatch(src, /for \(const alt of alternatives\)/, view);
  }
});

test('refusals that depend only on what was typed are shown in full at every level', () => {
  const c = new Chess('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1');
  for (const typed of ['castle', 'black king to d7', 'e8=K']) {
    const res = parseMove(c, typed);
    assert.equal(res.ok, false, typed);
    assert.deepEqual(L.refusalText(res, { blind: 4 }), { text: res.message, full: null }, typed);
  }
  // unreadable input is not a refusal of a move: shown as it is
  const un = parseMove(c, 'banana');
  assert.deepEqual(L.refusalText(un, { blind: 4 }), { text: un.message, full: null });
  assert.equal(L.refusalText(undefined, { blind: 4 }).full, null);
});

// ---------------- saying moves back (echo, PLAY-7) ----------------

test('typed notation is told apart from words', () => {
  for (const t of ['Nf3', 'nf3', 'e4', 'E4', 'exd5', 'bxc5', 'e8=Q+', 'e8Q', 'O-O', '0-0-0', 'o-o', 'g1f3', 'g1-f3', 'Ng1-f3', 'Ng1xf3',
    '12. Nf3', '12...Nf6', '12… Nf6', 'Nf3!?', 'Qh4#', 'exd6e.p.', '♘f3']) assert.equal(L.sanShaped(t), true, t);
  for (const t of ['knight f3', 'knight to f3', 'pawn e4', 'e2 e4', 'castle', 'castles kingside', 'e takes d5', 'night to F 3', '']) {
    assert.equal(L.sanShaped(t), false, t);
  }
});

test('a move said back in words names both squares and reads back as the same move', () => {
  const games = [
    [START, ['e4', 'd5', 'exd5', 'c6', 'dxc6', 'Nf6', 'cxb7', 'Bd7', 'bxa8=Q', 'e5', 'Qe2', 'Nc6', 'Nf3', 'Be7']],
    ['r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1', ['O-O', 'O-O-O']],
    ['4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 2', ['exd6']],
    ['4k3/8/8/8/8/8/8/R3K3 w Q - 0 1', ['Ra8+']],
    ['6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1', ['Ra8#']],
    ['4k3/1P6/8/8/8/8/8/4K3 w - - 0 1', ['b8=N']],
  ];
  for (const [fen, sans] of games) {
    const c = new Chess(fen);
    for (const san of sans) {
      const before = c.fen();
      const m = c.move(san);
      const words = L.moveWords(m);
      if (!m.flags.includes('k') && !m.flags.includes('q')) assert.ok(words.includes(m.from) && words.includes(m.to), words);
      const back = parseMove(new Chess(before), words);
      assert.ok(back.ok, `${san}: ${words}: ${back.message}`);
      assert.equal(back.move.san, m.san, words);
    }
  }
  const c = new Chess(START);
  assert.equal(L.moveWords(c.move('Nf3')), 'knight g1 to f3');
  assert.equal(L.moveWords(new Chess('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1').move('O-O')), 'castles kingside');
  assert.equal(L.moveWords(new Chess('4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 2').move('exd6')), 'pawn e5 takes d6 en passant');
  assert.equal(L.moveWords(new Chess('4k3/1P6/8/8/8/8/8/4K3 w - - 0 1').move('b8=Q+')), 'pawn b7 to b8, promotes to queen, check');
});

test('a move given by voice is said back with the computer’s answer, in one text (NP-5)', () => {
  const moveOf = (fen, san) => new Chess(fen).move(san);
  const nf3 = moveOf(START, 'Nf3');
  // without a spoken move nothing changes: the computer's move, the board check it opened, the result
  assert.equal(L.spokenAfter({ san: 'Nf6' }), 'Knight f6');
  assert.equal(L.spokenAfter({ san: 'Bb6', quiz: 'Where is one of your rooks?' }), 'Bishop b6. Board check. Where is one of your rooks?');
  assert.equal(L.spokenAfter({ san: 'Qa1#', title: 'Checkmate. The computer wins.' }), 'Queen a1. Checkmate. The computer wins.');
  assert.equal(L.spokenAfter({ title: 'Checkmate. You win.' }), 'Checkmate. You win.');
  // the spoken move comes first, said the way the screen shows it ('You played: knight g1 to f3.')
  assert.equal(L.spokenAfter({ heard: nf3, san: 'Nf6' }), 'You played knight g1 to f3. Computer: Knight f6');
  assert.equal(L.spokenAfter({ heard: nf3, san: 'd5', quiz: 'Where is your queen?' }),
    'You played knight g1 to f3. Computer: d5. Board check. Where is your queen?');
  // the computer's answer ends the game
  const b3 = moveOf('q5k1/8/8/8/8/8/1P3PPP/6K1 w - - 0 1', 'b3');
  assert.equal(L.spokenAfter({ heard: b3, san: 'Qa1#', title: 'Checkmate. The computer wins.' }),
    'You played pawn b2 to b3. Computer: Queen a1. Checkmate. The computer wins.');
  // the player's own move ends it: its check or mate is left to the result, said once
  const mate = moveOf('6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1', 'Ra8#');
  const won = L.spokenAfter({ heard: mate, title: 'Checkmate. You win.' });
  assert.equal(won, 'You played rook a1 to a8. Checkmate. You win.');
  assert.equal(won.match(/checkmate/gi).length, 1);
  // a check the player gave stays when it is the computer's move that ends the drill
  const ra8 = moveOf('1k6/8/2K5/8/8/8/8/R7 w - - 0 1', 'Ra8+');
  assert.equal(L.moveWords(ra8), 'rook a1 to a8, check');
  assert.equal(L.moveWords(ra8, { mark: false }), 'rook a1 to a8');
  assert.equal(L.spokenAfter({ heard: ra8, san: 'Kxa8', title: 'The king took your rook' }),
    'You played rook a1 to a8, check. Computer: King takes a8. The king took your rook');
  // every move said back reads back as the same move (so what is heard can be checked)
  for (const [fen, san] of [[START, 'e4'], ['r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1', 'O-O-O'], ['4k3/1P6/8/8/8/8/8/4K3 w - - 0 1', 'b8=Q+']]) {
    const m = moveOf(fen, san);
    const said = L.spokenAfter({ heard: m, san: 'Kd7' }).match(/^You played (.*?)\. Computer: /)[1];
    assert.equal(parseMove(new Chess(fen), said).move?.san, m.san, said);
  }
});

test('the computer’s mating move and the result say checkmate once', () => {
  assert.equal(L.endSpeech('Qa1#', 'Checkmate. The computer wins.'), 'Queen a1. Checkmate. The computer wins.');
  assert.equal(L.endSpeech('Kxe4', 'The king took your pawn'), 'King takes e4. The king took your pawn');
  assert.equal(L.endSpeech('Qh5+', 'Draw by repetition'), 'Queen h5. Draw by repetition');
  // the whole scenario of the report: White plays b3, Black mates on a1
  const c = new Chess('q5k1/8/8/8/8/8/1P3PPP/6K1 w - - 0 1');
  c.move('b3');
  const mv = c.move('Qa1#');
  const text = L.endSpeech(mv.san, L.describeGameEnd(L.gameStatus(c), 'w').title);
  assert.equal(text, 'Queen a1. Checkmate. The computer wins.');
  assert.equal(text.match(/checkmate/gi).length, 1);
});

test('board-check quiz timing', () => {
  assert.equal(L.quizDue(0, 0), false);
  assert.equal(L.quizDue(9, 0), false);
  assert.equal(L.quizDue(10, 0), true);
  assert.equal(L.quizDue(10, 10), false);   // asked already (e.g. after a take-back)
  assert.equal(L.quizDue(20, 10), true);
  assert.equal(L.quizDue(15, 10), false);
});

// ---------------- board-check questions ----------------

test('quiz questions are about the player’s own pieces and have the right answers', () => {
  const rng = rngFrom(7);
  for (const [fen, color] of [[START, 'w'], [START, 'b'], [GAME_SETUPS.pawns.fen, 'w'], [GAME_SETUPS.minors.fen, 'b'],
    ['r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQ1RK1 w kq - 6 5', 'w']]) {
    const c = new Chess(fen);
    for (let i = 0; i < 40; i++) {
      const q = L.quizQuestion(fen, color, { rng });
      assert.ok(q && q.text.startsWith('Where is'), q?.text);
      assert.ok(q.squares.length >= 1);
      for (const s of q.squares) assert.equal(c.get(s)?.color, color, `${q.text} ${s}`);
      // the description matches the pieces on those squares
      const word = q.text.match(/your (?:(light|dark)-squared )?(\w)?-?(king|queen|rook|bishop|knight|pawn)/);
      assert.ok(word, q.text);
      const type = { king: 'k', queen: 'q', rook: 'r', bishop: 'b', knight: 'n', pawn: 'p' }[word[3]];
      for (const s of q.squares) assert.equal(c.get(s).type, type, q.text);
      assert.equal(L.checkQuizAnswer(q, q.squares[0]).correct, true);
      assert.ok(q.answer.includes(q.squares[0]));
    }
  }
  // kings and pawns only: asks about the king or a pawn by its file
  const kp = L.quizQuestion(GAME_SETUPS.pawns.fen, 'w', { rng: () => 0.99 });
  assert.match(kp.text, /king|-pawn/);
  // skips the square the player just moved to when there is a choice
  for (let i = 0; i < 20; i++) {
    const q = L.quizQuestion('4k3/8/8/8/8/8/8/3QK3 w - - 0 1', 'w', { rng, avoid: ['d1'] });
    assert.equal(q.text, 'Where is your king?');
  }
  const bishops = L.quizQuestion('4k3/8/8/8/8/8/8/2B1KB2 w - - 0 1', 'w', { rng: () => 0 });
  assert.match(bishops.text, /(light|dark)-squared bishop/);
});

test('square answers in typed and spoken forms', () => {
  assert.equal(L.extractSquare('d1'), 'd1');
  assert.equal(L.extractSquare('D1'), 'd1');
  assert.equal(L.extractSquare('Qd1'), 'd1');
  assert.equal(L.extractSquare('queen on d 1'), 'd1');
  assert.equal(L.extractSquare('d one'), 'd1');
  assert.equal(L.extractSquare('the bishop is on c four'), 'c4');
  assert.equal(L.extractSquare('h10'), null);
  assert.equal(L.extractSquare('no idea'), null);
  const q = { squares: ['a1', 'h1'] };
  assert.deepEqual(L.checkQuizAnswer(q, 'h1'), { square: 'h1', correct: true });
  assert.deepEqual(L.checkQuizAnswer(q, 'b1'), { square: 'b1', correct: false });
  assert.deepEqual(L.checkQuizAnswer(q, 'pass'), { square: null, correct: false });
});

// ---------------- endgame goals ----------------

test('endgame goal: mate within the limit, stalemate fails', () => {
  // K+Q v K, the queen mates on g7
  const c = new Chess('7k/8/5K2/8/8/8/8/6Q1 w - - 0 1');
  const mate = c.move('Qg7#');
  assert.deepEqual(L.endgameAfterPlayer('kqk', c, mate, 4, 10).success, true);
  assert.match(L.endgameAfterPlayer('kqk', c, mate, 4, 10).title, /Checkmate in 4 moves/);

  const s = new Chess('7k/8/5K2/8/8/8/8/6Q1 w - - 0 1');
  const stale = s.move('Qg6');
  const out = L.endgameAfterPlayer('kqk', s, stale, 3, 10);
  assert.equal(out.success, false);
  assert.equal(out.result, 'draw');
  assert.equal(out.reason, 'stalemate');
  assert.match(out.detail, /no legal move/);

  // running out of moves
  const lim = new Chess('8/8/8/4k3/8/8/8/3QK3 w - - 0 1');
  const quiet = lim.move('Qd2');
  assert.equal(L.endgameAfterPlayer('kqk', lim, quiet, 9, 10), null);
  const lim2 = new Chess('8/8/8/4k3/8/8/8/3QK3 w - - 0 1');
  const out2 = L.endgameAfterPlayer('kqk', lim2, lim2.move('Qd2'), 10, 10);
  assert.equal(out2.reason, 'limit');
  assert.equal(out2.result, 'loss');
  assert.match(out2.title, /No mate in 10 moves/);

  // the king takes an unprotected rook: draw
  const r = new Chess('8/8/8/4k3/4R3/8/8/K7 b - - 0 1');
  const cap = r.move('Kxe4');
  const out3 = L.endgameAfterComputer('krk', r, cap);
  assert.equal(out3.reason, 'captured');
  assert.match(out3.title, /took your rook/);
  // a quiet defence keeps the drill going
  const q = new Chess('8/8/8/4k3/8/8/8/3QK3 b - - 0 1');
  assert.equal(L.endgameAfterComputer('kqk', q, q.move('Ke4')), null);
});

test('endgame goal for the pawn ending: a safe queen', () => {
  // promotes with the king guarding e8
  const a = new Chess('8/3KP3/8/5k2/8/8/8/8 w - - 0 1');
  const okq = L.endgameAfterPlayer('kpk', a, a.move('e8=Q'), 6, 30);
  assert.equal(okq.success, true);
  assert.equal(okq.reason, 'promoted');
  // the black king takes the new queen at once
  const b = new Chess('8/4Pk2/8/8/8/8/8/K7 w - - 0 1');
  const hang = L.endgameAfterPlayer('kpk', b, b.move('e8=Q'), 6, 30);
  assert.equal(hang.success, false);
  assert.equal(hang.reason, 'hanging');
  // queen out of the black king's reach
  const c = new Chess('8/4P3/8/8/8/8/8/k1K5 w - - 0 1');
  assert.equal(L.endgameAfterPlayer('kpk', c, c.move('e8=Q'), 6, 30).success, true);
  // stalemating promotion
  const s = new Chess('8/k1P5/2K5/8/8/8/8/8 w - - 0 1');
  const st = L.endgameAfterPlayer('kpk', s, s.move('c8=Q'), 6, 30);
  assert.equal(st.reason, 'stalemate');
  // under-promotion to a knight cannot win
  const n = new Chess('8/3KP3/8/5k2/8/8/8/8 w - - 0 1');
  assert.equal(L.endgameAfterPlayer('kpk', n, n.move('e8=N'), 6, 30).reason, 'minor');
  // a safe rook also wins
  const r = new Chess('8/3KP3/8/5k2/8/8/8/8 w - - 0 1');
  assert.equal(L.endgameAfterPlayer('kpk', r, r.move('e8=R'), 6, 30).success, true);
  // pawn lost
  const p = new Chess('8/8/8/8/3kP3/8/8/7K b - - 0 1');
  assert.equal(L.endgameAfterComputer('kpk', p, p.move('Kxe4')).reason, 'captured');
  // White stalemated after Black's move
  const ws = new Chess('K7/P7/3k4/8/8/8/8/8 b - - 0 1');
  const out = L.endgameAfterComputer('kpk', ws, ws.move('Kc7'));
  assert.equal(out.reason, 'stalemate');
  assert.match(out.detail, /You have no legal move/);
});

test('the lone king takes a hanging pawn, queen or rook at once (PLAY-1)', () => {
  const capture = fen => L.drawingCapture(new Chess(fen));
  // the report's position after 1.Ka2: the pawn on e4 is undefended next to the black king
  assert.deepEqual(capture('8/8/8/8/3kP3/8/K7/8 b - - 0 1'), { from: 'd4', to: 'e4' });
  assert.deepEqual(capture('8/8/8/4k3/4R3/8/8/K7 b - - 0 1'), { from: 'e5', to: 'e4' });
  assert.deepEqual(capture('8/8/8/8/8/2k5/2Q5/7K b - - 0 1'), { from: 'c3', to: 'c2' });
  // protected or out of reach: no capture, the engine decides
  assert.equal(capture('8/8/8/8/3kP3/4K3/8/8 b - - 0 1'), null);
  assert.equal(capture('8/8/8/4k3/8/8/4R3/K7 b - - 0 1'), null);
  assert.equal(capture('8/8/8/8/8/2k5/2Q5/2K5 b - - 0 1'), null);
  // a capture that leaves mating material is no automatic choice (normal games never use this)
  assert.equal(capture('8/8/8/4k3/4R3/8/4R3/K7 b - - 0 1'), null);
  assert.equal(capture(START), null);
  // whatever the capture, the drill then ends as a draw that names the lost piece
  for (const fen of ['8/8/8/8/3kP3/8/K7/8 b - - 0 1', '8/8/8/4k3/4R3/8/8/K7 b - - 0 1', '8/8/8/8/8/2k5/2Q5/7K b - - 0 1']) {
    const c = new Chess(fen);
    const m = c.move(capture(fen));
    const id = { p: 'kpk', r: 'krk', q: 'kqk' }[m.captured];
    const out = L.endgameAfterComputer(id, c, m);
    assert.equal(out.reason, 'captured', fen);
    assert.equal(out.result, 'draw');
  }
  // every random KPK start where Black could take an undefended pawn: the capture is chosen
  const rng = rngFrom(11);
  let seen = 0;
  for (let i = 0; i < 4000 && seen < 60; i++) {
    const sq = () => 'abcdefgh'[Math.floor(rng() * 8)] + (1 + Math.floor(rng() * 8));
    const [wk, wp, bk] = [sq(), sq(), sq()];
    const apart = Math.max(Math.abs(wk.charCodeAt(0) - bk.charCodeAt(0)), Math.abs(wk.charCodeAt(1) - bk.charCodeAt(1))) > 1;
    if (new Set([wk, wp, bk]).size < 3 || /[18]$/.test(wp) || !apart) continue;
    const place = { [wk]: 'K', [wp]: 'P', [bk]: 'k' };
    const rows = [];
    for (let r = 8; r >= 1; r--) {
      let row = '', e = 0;
      for (const f of 'abcdefgh') { const p = place[f + r]; if (!p) { e++; continue; } if (e) { row += e; e = 0; } row += p; }
      rows.push(row + (e || ''));
    }
    let c;
    try { c = new Chess(rows.join('/') + ' b - - 0 1'); } catch { continue; }
    if (c.isGameOver()) continue;
    const take = c.moves({ verbose: true }).find(m => m.captured);
    if (!take) { assert.equal(L.drawingCapture(c), null); continue; }
    seen++;
    assert.deepEqual(L.drawingCapture(c), { from: take.from, to: take.to });
  }
  assert.ok(seen >= 20, `${seen} positions with a hanging pawn`);
});

test('endgame texts and limits', () => {
  assert.equal(L.goalText('kqk', 10), 'Checkmate within 10 moves.');
  assert.match(L.goalText('kpk', 30), /Promote to a queen/);
  assert.equal(L.bestText('krk', 7), 'Best play mates in 7 moves.');
  assert.equal(L.bestText('kpk', 1), 'Best play promotes in 1 move.');
  assert.equal(L.bestText('kqk', null), '');
  assert.equal(L.endgameLimit('kqk', 6), ENDGAMES.kqk.moveLimit);
  assert.equal(L.endgameLimit('kqk', 10), 15);
  assert.equal(L.endgameLimit('krk', 16), 24);
  assert.equal(L.endgameLimit('kpk', 19), ENDGAMES.kpk.moveLimit);
  assert.equal(L.endgameLimit('krk', null), ENDGAMES.krk.moveLimit);
});

// ---------------- endgame start positions ----------------

test('random K+Q and K+R positions are legal drill starts', () => {
  const rng = rngFrom(42);
  for (const id of ['kqk', 'krk']) {
    const seen = new Set();
    for (let i = 0; i < 300; i++) {
      const { fen } = L.randomEndgame(id, rng);
      seen.add(fen);
      assert.ok(L.isPlayableEndgame(id, fen), fen);
      const c = new Chess(fen);
      assert.equal(c.turn(), 'w');
      const pieces = c.board().flat().filter(Boolean).map(p => p.color + p.type).sort();
      assert.deepEqual(pieces, ['bk', 'wk', id === 'kqk' ? 'wq' : 'wr'].sort());
      // Black is not in check, and would have a legal move if it were Black's turn
      const asBlack = new Chess(fen.replace(' w ', ' b '));
      assert.equal(asBlack.inCheck(), false, fen);
      assert.ok(asBlack.moves().length > 0, fen);
      assert.ok(c.moves().length > 0);
    }
    assert.ok(seen.size > 250, 'positions vary');
  }
});

test('isPlayableEndgame rejects bad positions', () => {
  assert.equal(L.isPlayableEndgame('kqk', '8/8/8/4k3/8/8/8/3QK3 w - - 0 1'), true);
  assert.equal(L.isPlayableEndgame('kqk', '8/8/8/4k3/8/8/8/3QK3 b - - 0 1'), false);  // Black to move
  assert.equal(L.isPlayableEndgame('kqk', '8/8/8/3k4/3K4/8/8/3Q4 w - - 0 1'), false); // kings touch
  assert.equal(L.isPlayableEndgame('kqk', '8/8/8/4k3/8/8/8/4QK2 w - - 0 1'), false);  // Black in check, White to move
  assert.equal(L.isPlayableEndgame('krk', '8/8/8/4k3/8/8/8/3QK3 w - - 0 1'), false);  // wrong material
  assert.equal(L.isPlayableEndgame('kpk', '4k3/8/4K3/4P3/8/8/8/8 w - - 0 1'), true);
  assert.equal(L.isPlayableEndgame('kpk', 'garbage'), false);
});

test('pickEndgame uses data when present, else falls back', () => {
  const data = [{ fen: '8/8/8/4k3/8/8/8/3QK3 w - - 0 1', moves: 8 }, { fen: '8/8/2k5/8/8/8/8/3QK3 w - - 0 1', moves: 9 }, { fen: 'bad', moves: 3 }];
  const p = L.pickEndgame('kqk', data, { rng: () => 0 });
  assert.equal(p.source, 'data');
  assert.equal(p.moves, 8);
  const q = L.pickEndgame('kqk', data, { rng: () => 0, avoid: data[0].fen });
  assert.equal(q.fen, data[1].fen);
  const r = L.pickEndgame('krk', [], { rng: rngFrom(3) });
  assert.equal(r.source, 'random');
  assert.ok(L.isPlayableEndgame('krk', r.fen));
  const k = L.pickEndgame('kpk', [], { rng: rngFrom(5) });
  assert.ok(L.KPK_POSITIONS.some(x => x.fen === k.fen));
  assert.ok(k.moves > 0);
});

test('src/data/endgames.json entries are playable starts', () => {
  const data = JSON.parse(fs.readFileSync(new URL('../src/data/endgames.json', import.meta.url), 'utf8'));
  for (const id of ['kqk', 'krk', 'kpk']) {
    assert.ok(Array.isArray(data[id]), id);
    for (const e of data[id]) {
      assert.ok(L.isPlayableEndgame(id, e.fen), `${id} ${e.fen}`);
      assert.ok(Number.isInteger(e.moves) && e.moves > 0 && e.moves <= Math.max(ENDGAMES[id].moveLimit, 40), `${id} ${e.fen} moves ${e.moves}`);
    }
  }
});

// ---------------- KPK fallback positions: proven wins ----------------
// Retrograde solver for king and pawn against king with the drill's goal: White wins by promoting to a
// queen that Black cannot take at once and that does not stalemate Black (or by checkmate).
function solveKpk() {
  const F = s => s & 7, R = s => s >> 3;
  const adj = (a, b) => a !== b && Math.max(Math.abs(F(a) - F(b)), Math.abs(R(a) - R(b))) <= 1;
  const KM = Array.from({ length: 64 }, (_, s) => [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]]
    .map(([df, dr]) => [F(s) + df, R(s) + dr]).filter(([f, r]) => f >= 0 && f < 8 && r >= 0 && r < 8).map(([f, r]) => r * 8 + f));
  const pawnAtt = p => (R(p) < 7 ? [F(p) > 0 ? p + 7 : -1, F(p) < 7 ? p + 9 : -1].filter(x => x >= 0) : []);
  const idx = (wk, wp, bk) => (wk * 64 + wp) * 64 + bk;
  const legal = (wk, wp, bk, side) => wk !== wp && wk !== bk && wp !== bk && R(wp) >= 1 && R(wp) <= 6 && !adj(wk, bk) && !(side === 0 && pawnAtt(wp).includes(bk));
  const queenAtt = (q, wk) => {
    const out = new Set();
    for (const [df, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      let f = F(q) + df, r = R(q) + dr;
      while (f >= 0 && f < 8 && r >= 0 && r < 8) { const s = r * 8 + f; out.add(s); if (s === wk) break; f += df; r += dr; }
    }
    return out;
  };
  const promoWins = (wk, q, bk) => {
    if (adj(bk, q) && !adj(wk, q)) return false;
    const att = queenAtt(q, wk);
    const moves = KM[bk].filter(t => t !== wk && !adj(t, wk) && !att.has(t) && t !== q);
    return moves.length > 0 || att.has(bk);
  };
  const wMoves = (wk, wp, bk) => {
    const out = [];
    for (const t of KM[wk]) if (t !== wp && !adj(t, bk)) out.push({ wk: t, wp });
    const one = wp + 8;
    if (one !== wk && one !== bk) {
      if (R(one) === 7) out.push({ promo: true, win: promoWins(wk, one, bk) });
      else {
        out.push({ wk, wp: one });
        if (R(wp) === 1 && wp + 16 !== wk && wp + 16 !== bk) out.push({ wk, wp: wp + 16 });
      }
    }
    return out;
  };
  const bMoves = (wk, wp, bk) => KM[bk].filter(t => t !== wk && !adj(t, wk) && !pawnAtt(wp).includes(t) && (t !== wp || !adj(wp, wk)));
  const W = new Int16Array(64 ** 3).fill(-1), B = new Int16Array(64 ** 3).fill(-1);
  for (let wk = 0; wk < 64; wk++) for (let wp = 8; wp < 56; wp++) for (let bk = 0; bk < 64; bk++) {
    if (legal(wk, wp, bk, 1) && !bMoves(wk, wp, bk).length && pawnAtt(wp).includes(bk)) B[idx(wk, wp, bk)] = 0; // mate
  }
  for (let n = 1; n < 64; n++) {
    let changed = false;
    for (let wk = 0; wk < 64; wk++) for (let wp = 8; wp < 56; wp++) for (let bk = 0; bk < 64; bk++) {
      const i = idx(wk, wp, bk);
      if (W[i] >= 0 || !legal(wk, wp, bk, 0)) continue;
      if (wMoves(wk, wp, bk).some(m => (m.promo ? m.win : B[idx(m.wk, m.wp, bk)] >= 0 && B[idx(m.wk, m.wp, bk)] <= n - 1))) { W[i] = n; changed = true; }
    }
    for (let wk = 0; wk < 64; wk++) for (let wp = 8; wp < 56; wp++) for (let bk = 0; bk < 64; bk++) {
      const i = idx(wk, wp, bk);
      if (B[i] >= 0 || !legal(wk, wp, bk, 1)) continue;
      const ms = bMoves(wk, wp, bk);
      if (!ms.length || ms.includes(wp)) continue; // stalemate or the pawn can be taken
      const vals = ms.map(t => W[idx(wk, wp, t)]);
      if (vals.every(v => v >= 0 && v <= n)) { B[i] = Math.max(...vals); changed = true; }
    }
    if (!changed) break;
  }
  return { value: fen => {
    const c = new Chess(fen), sq = s => (s.charCodeAt(1) - 49) * 8 + (s.charCodeAt(0) - 97);
    let wk, wp, bk;
    for (const p of c.board().flat().filter(Boolean)) { if (p.type === 'k') (p.color === 'w' ? (wk = sq(p.square)) : (bk = sq(p.square))); else wp = sq(p.square); }
    return W[idx(wk, wp, bk)];
  } };
}

test('every fallback pawn-ending position is a win in exactly the stated number of moves', () => {
  const kpk = solveKpk();
  assert.ok(L.KPK_POSITIONS.length >= 6);
  for (const { fen, moves } of L.KPK_POSITIONS) {
    assert.ok(L.isPlayableEndgame('kpk', fen), fen);
    assert.equal(kpk.value(fen), moves, fen);
    assert.ok(moves <= ENDGAMES.kpk.moveLimit);
  }
  // sanity checks of the solver against known theory
  assert.equal(kpk.value('8/8/8/4k3/8/4K3/4P3/8 w - - 0 1'), -1);   // opposition held: draw
  assert.equal(kpk.value('8/8/4k3/8/8/8/P7/K7 w - - 0 1'), -1);     // rook pawn, king too far: draw (black king reaches a8 corner area)
  assert.ok(kpk.value('4k3/8/4K3/4P3/8/8/8/8 w - - 0 1') > 0);
});

// ---------------- page structure ----------------

test('the board check with the move before it and Say it again, the endgame count and Explain are inside the move box (PLAY-2, PLAY-4, NP-1, NP-4)', () => {
  // Below 880px the move box sticks to the bottom of the screen and covers what sits just above
  // it, so what the learner must read while typing lives inside it.
  const css = fs.readFileSync(new URL('../src/css/play.css', import.meta.url), 'utf8');
  assert.match(css, /\.play-entry\s*\{[^}]*position:\s*sticky;\s*bottom:\s*0/);
  const html = fs.readFileSync(new URL('../src/content/play.html', import.meta.url), 'utf8');
  const start = html.indexOf('<form id="play-form"'), end = html.indexOf('</form>', start);
  assert.ok(start > 0 && end > start);
  const form = html.slice(start, end);
  for (const id of ['play-quiz', 'play-quiz-text', 'play-quiz-skip', 'play-entry-goal', 'play-input-label', 'play-input', 'play-feedback', 'play-why']) {
    assert.ok(form.includes(`id="${id}"`), `#${id} is in the move box`);
  }
  assert.equal((html.match(/id="play-quiz"/g) || []).length, 1);
  assert.match(form, /<button type="button" class="btn ghost" id="play-quiz-skip">I don’t know<\/button>/);
  assert.match(form, /<button type="button" class="btn play-why" id="play-why" hidden>Explain <span class="n" id="play-n-explain"><\/span><\/button>/);
  // NP-1: the box covers the last-move panel above it (and on a phone held sideways the sticky site
  // header does), so the check names the computer's move itself, first in the check panel, at every width.
  const quiz = form.slice(form.indexOf('id="play-quiz"'), form.indexOf('id="play-quiz-skip"'));
  assert.ok(quiz.indexOf('id="play-quiz-last"') > 0 && quiz.indexOf('id="play-quiz-last"') < quiz.indexOf('id="play-quiz-text"'));
  assert.doesNotMatch(css, /play-quiz-last[^{]*\{[^}]*display:\s*none/);
  // ... and while the check is open, the one Say it again button (its home is the last-move panel)
  // moves into the check panel, after I don’t know, and back when the check closes
  assert.equal((html.match(/>Say it again</g) || []).length, 1);
  const last = html.slice(html.indexOf('<div id="play-last"'), html.indexOf('</div>', html.indexOf('<div id="play-last"')));
  assert.match(last, /<button type="button" class="btn ghost play-repeat" id="play-repeat" hidden>Say it again<\/button>\s*$/);
  const src = fs.readFileSync(new URL('../src/views/play.js', import.meta.url), 'utf8');
  assert.match(src, /const home = g\.quizQ && !g\.over \? els\.quiz : els\.last;\s*if \(els\.repeat\.parentNode !== home\) \{/);
  assert.match(src, /home\.append\(els\.repeat\);/);
  assert.match(css, /\.play-quiz \.btn\.ghost \+ \.btn\.ghost\{margin-left:0;margin-top:0\}/);
  // NP-4: the feedback line can take focus when the button that was used hides itself (Explain, I don’t know)
  assert.match(form, /<p class="feedback" id="play-feedback" aria-live="polite" tabindex="-1"><\/p>/);
});

test('a board check scrolls the move box into view without hiding its top or its input', () => {
  // phone held sideways (844x390): 103px sticky header, the box (282px with the check) at 196..478.
  // scrollIntoView went 32px only (it counted the header's scroll padding), leaving the input off screen.
  assert.equal(L.revealScroll({ top: 196, bottom: 478 }, { top: 103, height: 390 }), 88);
  // taller than the room under the header: the top (the question) stays in view
  assert.equal(L.revealScroll({ top: 196, bottom: 520 }, { top: 103, height: 390 }), 93);
  // scrolled away above it: back up to it
  assert.equal(L.revealScroll({ top: -300, bottom: -50 }, { top: 0, height: 667 }), -300);
  assert.equal(L.revealScroll({ top: 40, bottom: 300 }, { top: 103, height: 900 }), -63);
  // in view, or stuck to the bottom of the screen: no scrolling
  assert.equal(L.revealScroll({ top: 385, bottom: 667 }, { top: 0, height: 667 }), 0);
  assert.equal(L.revealScroll({ top: 385.2, bottom: 667.4 }, { top: 0, height: 667 }), 0);
  assert.equal(L.revealScroll({ top: 300, bottom: 560 }, { top: 61, height: 900 }), 0);
  const src = fs.readFileSync(new URL('../src/views/play.js', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /form\.scrollIntoView/);
});

test('the review buttons stay focusable at either end of the game (NP-2), and Peek and Take back while they are off', () => {
  // A disabled button drops keyboard focus; moving it to the nearest working button let a held
  // Enter on Next go on with Back. aria-disabled keeps focus on the pressed button instead
  // (setOff; how such a button looks: test/shell.test.mjs).
  const src = fs.readFileSync(new URL('../src/views/play.js', import.meta.url), 'utf8');
  assert.match(src, /\[els\.rvNext, p >= n\], \[els\.rvEnd, p >= n\]\]\) setOff\(b, off\);/);
  assert.match(src, /if \(!isOff\(b\)\) reviewTo\(to\(\)\);/);
  // on a touch screen nothing gives the focus back that a disabled aid would drop
  assert.deepEqual(src.match(/[\w.]+\.disabled = /g), ['els.quizOpt.disabled = ']);
  assert.match(src, /if \(!b \|\| isOff\(b\)\) return;\s*press\(b, \(\) => runCommand\(/);
  // held, Enter goes on stepping through the game, which it does nowhere else (ui.js)
  assert.match(fs.readFileSync(new URL('../src/content/play.html', import.meta.url), 'utf8'), /<div class="row play-review-btns"[^>]* data-held>/);
});

// ---------------- saved games ----------------

test('the move box keeps still through a game: the last-move panel keeps one height (UX-11)', () => {
  const css = fs.readFileSync(new URL('../src/css/play.css', import.meta.url), 'utf8');
  // the move and words lines keep their room when empty (they collapsed with display:none)
  assert.doesNotMatch(css, /play-last-(san|words):empty\s*\{[^}]*display:\s*none/);
  assert.match(css, /#v-play \.play-last-san\{min-height:1\.02em;font:800 clamp\(40px,6vw,64px\)\/1\.02 /);
  assert.match(css, /#v-play \.play-last-words\{min-height:1\.55em;font-size:19px;/);
  // endgames keep room for the two-line start position (at its own size and line height) in both columns
  assert.match(css, /#v-play \.play-last\.start \.play-last-san\{font-size:clamp\(28px,3\.6vw,38px\);line-height:1\.15\}/);
  assert.match(css, /#v-play \.play-last\.eg \.play-last-san\{[^}]*min-height:calc\(2\.3 \* clamp\(28px,3\.6vw,38px\)\)/);
  assert.match(css, /#v-play \.play-left \.play-last\.start \.play-last-san\{font-size:clamp\(30px,4\.4vw,48px\)\}/);
  assert.match(css, /#v-play \.play-left \.play-last\.eg \.play-last-san\{min-height:calc\(2\.3 \* clamp\(30px,4\.4vw,48px\)\)\}/);
  const src = fs.readFileSync(new URL('../src/views/play.js', import.meta.url), 'utf8');
  assert.match(src, /els\.last\.classList\.toggle\('eg', g\.kind === 'endgame'\);/);
  // Say it again keeps its row while voice is on: hidden from view, not taken out, when there is nothing to repeat
  assert.match(src, /els\.repeat\.hidden = !voice;\s*els\.repeat\.style\.visibility = canRepeat \? '' : 'hidden';/);
  assert.doesNotMatch(src, /els\.repeat\.hidden = !canRepeat/);
  // the new-game line at levels 3–4 fits one line on a 320px phone (the old one wrapped at 390px)
  assert.match(src, /words = g\.blind >= 3 \? 'Nothing has moved yet\.' : '';/);
});

test('the move box placeholder is short enough to show whole beside Speak and Play (UX-20)', () => {
  const html = fs.readFileSync(new URL('../src/content/play.html', import.meta.url), 'utf8');
  const src = fs.readFileSync(new URL('../src/views/play.js', import.meta.url), 'utf8');
  assert.match(html, /id="play-input"[^>]*placeholder="e4 or Nf3"/);
  assert.match(src, /els\.input\.placeholder = g\.quizQ \? 'A square' : examples\.slice\(0, 2\)\.join\(' or '\);/);
  assert.doesNotMatch(html + src, /e4, Nf3, O-O/);
  // where the box is narrow (a phone held sideways, 200% zoom, a 320px phone) the row closes up
  const css = fs.readFileSync(new URL('../src/css/play.css', import.meta.url), 'utf8');
  assert.match(css, /#v-play \.play-entry\{container-type:inline-size\}\s*@container \(max-width:319px\)\{\s*#v-play \.play-entry-row\{gap:6px\}\s*#v-play \.play-entry-row \.input\{padding-inline:8px\}\s*#v-play \.play-entry-row \.btn\{padding:0 10px\}\s*\}/);
});

test('Play’s confirmations start on the safe choice: the destructive one is a danger action (UX-04)', () => {
  // ui.js modal(): focus starts on the first action that is not danger, and a held key cannot confirm
  const src = fs.readFileSync(new URL('../src/views/play.js', import.meta.url), 'utf8');
  for (const [safe, risky] of [['Keep it', 'Start a new game'], ['Keep playing', 'Leave the game'], ['Keep playing', 'Resign']]) {
    assert.match(src, new RegExp(`actions: \\[\\{ label: '${safe}', value: false \\}, \\{ label: '${risky}', danger: true, value: true \\}\\]`), risky);
  }
  // promotion is not destructive: Queen stays the first choice
  assert.match(src, /\{ label: 'Queen', primary: true, value: 'q' \}/);
  const ui = fs.readFileSync(new URL('../src/lib/ui.js', import.meta.url), 'utf8');
  assert.match(ui, /actions\.findIndex\(a => !a\.danger\)/);
});

test('a blind-game button (data-mode="game") opens the Game tab, whatever was played last (guide-blind-game-buttons)', () => {
  const src = fs.readFileSync(new URL('../src/views/play.js', import.meta.url), 'utf8');
  const show = src.slice(src.indexOf('export function show('), src.indexOf('export function hide('));
  assert.match(show, /\} else if \(params\?\.mode === 'game'\) \{[^}]*form\.mode = 'game';\s*store\.setPref\('play\.mode', 'game'\);\s*screen = 'setup';\s*\}/);
  // like the endgame buttons, it opens the setup even after a finished game; a game still going is
  // offered by the Resume panel (unfinished() is the game in memory while it is not over)
  assert.match(show, /if \(screen === 'game' && game\) showGame\(false\);\s*else showSetup\(false\);/);
  assert.match(src, /function unfinished\(\) \{\s*if \(game && !game\.over\) return snapshotOf\(game\);/);
});

test('typed moves are sent by Enter and the Play button themselves, not by form submission (RT-01)', () => {
  // A frame sandboxed without allow-forms never fires 'submit'.
  const src = fs.readFileSync(new URL('../src/views/play.js', import.meta.url), 'utf8');
  const bind = src.slice(src.indexOf('function bindGame()'), src.indexOf('els.mic.addEventListener'));
  assert.match(bind, /els\.input\.addEventListener\('keydown', e => \{\s*if \(e\.key !== 'Enter' \|\| e\.isComposing\) return;\s*e\.preventDefault\(\);\s*if \(!e\.repeat\) sendTyped\(\);/);
  assert.match(bind, /els\.submit\.addEventListener\('click', e => \{ e\.preventDefault\(\); sendTyped\(\); \}\);/);
  assert.match(bind, /els\.form\.addEventListener\('submit', e => \{\s*e\.preventDefault\(\);\s*if \(performance\.now\(\) - sentAt > 500\) sendTyped\(\);/);
  assert.match(src, /function sendTyped\(\) \{\s*sentAt = performance\.now\(\);\s*submitText\(els\.input\.value\);\s*\}/);
});

test('a restored game takes no focus until the learner presses a key or touches the page (RT-04)', () => {
  const src = fs.readFileSync(new URL('../src/views/play.js', import.meta.url), 'utf8');
  assert.match(src, /export function restore\(state\) \{\s*if \(!state \|\| typeof state !== 'object'\) return;\s*hush\(\);/);
  assert.match(src, /function focusInput\(\) \{\s*if \(!visible \|\| screen !== 'game' \|\| !game \|\| game\.over \|\| quiet\) return;/);
  assert.match(src, /if \(!visible \|\| screen !== 'game' \|\| quiet\) return;\s*els\.result\.focus\(/);
  // only the learner's own key or touch wakes it (test/shell.test.mjs)
  assert.match(src, /quiet = true;\s*atFirstTouch\(\(\) => \{ quiet = false; \}\);/);
});

test('play.css: red text in --accent-text; the chosen card keeps a look in forced colours (UX-01, UX-05)', () => {
  const css = fs.readFileSync(new URL('../src/css/play.css', import.meta.url), 'utf8');
  assert.match(css, /#v-play \.play-entry \.lab\.accent\{color:var\(--accent-text\)\}/);
  // every text colour in play.css that is red is --accent-text (fills and borders keep --accent)
  for (const m of css.matchAll(/(^|[;{])color:var\(--accent\)/g)) assert.fail(`red text in --accent: ${css.slice(m.index - 60, m.index + 30)}`);
  const forced = css.slice(css.lastIndexOf('@media (forced-colors:active){'));
  assert.match(forced, /#v-play \.play-card\[aria-pressed=true\]\{forced-color-adjust:none;background:Highlight;color:HighlightText;border-color:Highlight\}/);
  assert.match(forced, /#v-play \.play-card\[aria-pressed=true\] span,#v-play \.play-card\[aria-pressed=true\] \.play-card-status\.ok\{color:HighlightText\}/);
  assert.match(forced, /#v-play \.play-card\[aria-pressed=true\] b::before\{background:HighlightText\}/);
  // it comes after the card's own rules (hover included), so it wins at equal specificity
  assert.ok(css.indexOf('#v-play .play-card:hover') < css.lastIndexOf('@media (forced-colors:active){'));
});

test('cleanSaved accepts a valid snapshot and rejects broken ones', () => {
  const good = { v: 1, kind: 'game', setup: 'full', startFen: START, sans: ['e4', 'e5'], color: 'w', level: 3, blind: 4, quiz: true,
    counters: { peek: 2, illegal: 1 }, inBook: true, lastQuizAt: 0, quizQ: null, elapsed: 12.5, over: null };
  const g = L.cleanSaved(good);
  assert.equal(g.sans.length, 2);
  assert.equal(g.counters.peek, 2);
  assert.equal(g.counters.mine, 0);
  assert.equal(g.blind, 4);
  assert.equal(L.cleanSaved({ ...good, sans: ['e4', 'Ke7'] }), null);
  assert.equal(L.cleanSaved({ ...good, v: 2 }), null);
  assert.equal(L.cleanSaved({ ...good, color: 'x' }), null);
  assert.equal(L.cleanSaved({ ...good, kind: 'endgame', ending: 'zzz' }), null);
  assert.equal(L.cleanSaved(null), null);
  assert.equal(L.cleanSaved({ ...good, blind: 9 }).blind, 4);
});

test('PGN export', () => {
  const c = play(START, ['f3', 'e5', 'g4', 'Qh4#']);
  const res = L.pgnResult({ result: 'loss', reason: 'checkmate' }, 'w', c);
  assert.equal(res, '0-1');
  const pgn = L.pgnOf({ startFen: START, sans: c.history(), white: 'You', black: 'Computer, level 3', result: res, date: new Date(2026, 11, 17) });
  assert.match(pgn, /\[Date "2026\.12\.17"\]/);
  assert.match(pgn, /\[White "You"\]/);
  assert.ok(!pgn.includes('[FEN'));
  assert.ok(pgn.trim().endsWith('1. f3 e5 2. g4 Qh4# 0-1'));
  const fromBlack = L.pgnOf({ startFen: '8/8/8/4k3/8/8/4P3/4K3 b - - 0 12', sans: ['Kd5'], result: '*' });
  assert.match(fromBlack, /\[SetUp "1"\]\n\[FEN "8\/8\/8\/4k3\/8\/8\/4P3\/4K3 b - - 0 12"\]/);
  assert.ok(fromBlack.trim().endsWith('12... Kd5 *'));
  // the movetext parses back with chess.js
  const back = new Chess();
  back.loadPgn(pgn);
  assert.equal(back.history().length, 4);
  assert.equal(L.pgnResult({ result: 'draw' }, 'b', null), '1/2-1/2');
  assert.equal(L.pgnResult({ result: 'resign', reason: 'resign' }, 'b', new Chess()), '1-0');
  assert.equal(L.pgnResult({ result: 'win', reason: 'promoted' }, 'w', new Chess()), '*');
  assert.equal(L.pgnResult(null, 'w', null), '*');
});
