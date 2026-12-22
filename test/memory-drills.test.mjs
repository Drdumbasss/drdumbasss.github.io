// Memory drills: Follow the moves (src/drills/move-memory.js) and Position recall
// (src/drills/recall.js). Sequence and position generation, question generation checked against
// an independent replay with chess.js, answer checking, recall input parsing and scoring, and
// the opening book's replay they draw on (src/data/openings.js: bookReady, bookLines).
// Run: node --test test/memory-drills.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Chess, validateFen } from 'chess.js';
import * as MM from '../src/drills/move-memory.js';
import * as RC from '../src/drills/recall.js';
import { mulberry32 } from '../src/drills/gen.js';
import { bestMove } from '../src/lib/engine.js';

const FILES = 'abcdefgh';
const NAME = { k: 'king', q: 'queen', r: 'rook', b: 'bishop', n: 'knight', p: 'pawn' };
const TYPE = Object.fromEntries(Object.entries(NAME).map(([k, v]) => [v, k]));
const COL = { white: 'w', black: 'b' };
const other = c => (c === 'w' ? 'b' : 'w');
const codeOf = p => p.color + p.type.toUpperCase();

// ----------------------------------------------------------------------------- independent oracle
// Replays SAN moves and tracks where every piece started (castling rooks, en passant, promotion).
function track(moves) {
  const c = new Chess();
  const origin = {};
  for (const f of FILES) for (const r of '1278') origin[f + r] = f + r;
  const hist = [];
  for (const san of moves) {
    const m = c.move(san);
    hist.push(m);
    const o = origin[m.from];
    delete origin[m.from];
    if (m.flags.includes('e')) delete origin[m.to[0] + m.from[1]];
    origin[m.to] = o;
    const r = m.from[1];
    if (m.flags.includes('k')) { origin['f' + r] = origin['h' + r]; delete origin['h' + r]; }
    if (m.flags.includes('q')) { origin['d' + r] = origin['a' + r]; delete origin['a' + r]; }
  }
  return { c, origin, hist };
}

const fx = s => FILES.indexOf(s[0]), ry = s => +s[1] - 1;
const sqAt = (x, y) => (x >= 0 && x < 8 && y >= 0 && y < 8 ? FILES[x] + (y + 1) : null);
const pieceAt = (c, s) => c.get(s) || null;

// Squares of `by` pieces attacking sq, computed without chess.js attack helpers.
function attackersOf(c, sq, by) {
  const out = [];
  const x = fx(sq), y = ry(sq);
  const is = (s, types) => { const p = s && pieceAt(c, s); return !!p && p.color === by && types.includes(p.type); };
  const dyPawn = by === 'w' ? -1 : 1;
  for (const dx of [-1, 1]) { const s = sqAt(x + dx, y + dyPawn); if (is(s, 'p')) out.push(s); }
  for (const [dx, dy] of [[1, 2], [2, 1], [-1, 2], [-2, 1], [1, -2], [2, -1], [-1, -2], [-2, -1]]) { const s = sqAt(x + dx, y + dy); if (is(s, 'n')) out.push(s); }
  for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) { if (dx || dy) { const s = sqAt(x + dx, y + dy); if (is(s, 'k')) out.push(s); } }
  for (const [dx, dy, types] of [[1, 0, 'rq'], [-1, 0, 'rq'], [0, 1, 'rq'], [0, -1, 'rq'], [1, 1, 'bq'], [1, -1, 'bq'], [-1, 1, 'bq'], [-1, -1, 'bq']]) {
    for (let k = 1; ; k++) {
      const s = sqAt(x + dx * k, y + dy * k);
      if (!s) break;
      const p = pieceAt(c, s);
      if (p) { if (p.color === by && types.includes(p.type)) out.push(s); break; }
    }
  }
  return out.sort();
}

const allPieces = c => c.board().flat().filter(Boolean);
const kingOf = (c, col) => allPieces(c).find(p => p.type === 'k' && p.color === col).square;

// Truth of a yes/no question, worked out from its text.
function ynTruth(q, T) {
  const { c, hist } = T;
  const t = q.text;
  let m;
  if ((m = /^Is the ([a-h])-file open\?$/.exec(t))) return !allPieces(c).some(p => p.type === 'p' && p.square[0] === m[1]);
  if ((m = /^Has (White|Black) castled\?$/.exec(t))) { const col = m[1][0].toLowerCase(); return hist.some(h => h.color === col && /[kq]/.test(h.flags)); }
  if ((m = /^Can the (bishop|rook|queen) on ([a-h][1-8]) see ([a-h][1-8]) \(nothing in between\)\?$/.exec(t))) {
    const [, name, from, to] = m;
    const p = pieceAt(c, from);
    assert.ok(p && p.type === TYPE[name], `${t}: a ${name} stands on ${from}`);
    const dx = fx(to) - fx(from), dy = ry(to) - ry(from);
    const straight = dx === 0 || dy === 0, diagonal = Math.abs(dx) === Math.abs(dy);
    assert.ok(name === 'rook' ? straight : name === 'bishop' ? diagonal : straight || diagonal, `${t}: a line the ${name} moves along`);
    const n = Math.max(Math.abs(dx), Math.abs(dy));
    assert.ok(n >= 2, `${t}: at least one square in between`);
    for (let k = 1; k < n; k++) if (pieceAt(c, sqAt(fx(from) + Math.sign(dx) * k, ry(from) + Math.sign(dy) * k))) return false;
    return true;
  }
  if ((m = /^Is the (white|black) king in check\?$/.exec(t))) {
    const col = COL[m[1]];
    assert.equal(col, c.turn(), `${t}: asked about the side to move`);
    return attackersOf(c, kingOf(c, col), other(col)).length > 0;
  }
  if ((m = /^Is there a (white|black) (king|queen|rook|bishop|knight|pawn) on ([a-h][1-8])\?$/.exec(t))) {
    const p = pieceAt(c, m[3]);
    return !!p && p.color === COL[m[1]] && p.type === TYPE[m[2]];
  }
  if (t === 'Has anything been captured yet?') return hist.some(h => h.captured);
  if ((m = /^Has (White|Black) captured anything\?$/.exec(t))) { const col = m[1][0].toLowerCase(); return hist.some(h => h.color === col && h.captured); }
  if ((m = /^Is the (white|black) (queen|rook|bishop|knight|pawn) on ([a-h][1-8]) attacked\?$/.exec(t))) {
    const p = pieceAt(c, m[3]);
    assert.ok(p && p.color === COL[m[1]] && p.type === TYPE[m[2]], `${t}: that piece stands there`);
    return attackersOf(c, m[3], other(p.color)).length > 0;
  }
  throw new Error(`unknown yes/no question: ${t}`);
}

// Squares the moves touched: from, to, castling rook squares, en passant victims.
function touched(hist) {
  const s = new Set();
  for (const m of hist) {
    s.add(m.from); s.add(m.to);
    if (m.flags.includes('e')) s.add(m.to[0] + m.from[1]);
    const r = m.from[1];
    if (m.flags.includes('k')) { s.add('h' + r); s.add('f' + r); }
    if (m.flags.includes('q')) { s.add('a' + r); s.add('d' + r); }
  }
  return s;
}

// Squares an answered question's feedback reveals (the squares it marks, the moves it names).
function revealed(q, hist) {
  const s = new Set(q.squares);
  for (const ply of q.mentions || []) { s.add(hist[ply].from); s.add(hist[ply].to); }
  return s;
}

// Every question of a set checked against the oracle; returns facts for the statistics.
function checkQuestions(moves, qs, label) {
  const T = track(moves);
  const { c, origin, hist } = T;
  assert.equal(qs.length, 3, label);
  const [q1, q2, q3] = qs;
  // question 1: what stands on a touched square
  assert.equal(q1.kind, 'piece', label);
  assert.equal(q1.text, `What stands on ${q1.sq}?`, label);
  assert.ok(touched(hist).has(q1.sq), `${label}: ${q1.sq} was touched by the moves`);
  const p1 = pieceAt(c, q1.sq);
  assert.equal(q1.answer, p1 ? codeOf(p1) : 'empty', `${label}: ${q1.text}`);
  assert.ok(MM.isRight(q1, q1.answer));
  for (const v of ['empty', 'wK', 'wQ', 'wR', 'wB', 'wN', 'wP', 'bK', 'bQ', 'bR', 'bB', 'bN', 'bP']) assert.equal(MM.isRight(q1, v), v === q1.answer);
  assert.ok(q1.explain.startsWith(`${q1.sq} `), `${label}: ${q1.explain}`);
  assert.equal(q1.answerText, p1 ? `${q1.answer[0] === 'w' ? 'white' : 'black'} ${NAME[p1.type]}` : 'empty');
  // question 2: where is a piece
  assert.equal(q2.kind, 'square', label);
  const all = allPieces(c);
  let m;
  if ((m = /^Where is the (white|black) (king|queen|rook|bishop|knight|pawn)\?$/.exec(q2.text))) {
    assert.equal(q2.type, 'unique');
    const list = all.filter(p => p.color === COL[m[1]] && p.type === TYPE[m[2]]);
    assert.equal(list.length, 1, `${label}: ${q2.text} names the only such piece`);
    assert.deepEqual(q2.accept, [list[0].square]);
  } else if ((m = /^Name a square with a (white|black) (queen|rook|bishop|knight|pawn)\.$/.exec(q2.text))) {
    assert.equal(q2.type, 'any');
    const sqs = all.filter(p => p.color === COL[m[1]] && p.type === TYPE[m[2]]).map(p => p.square).sort();
    assert.ok(sqs.length >= 2, `${label}: ${q2.text} has several answers`);
    assert.deepEqual([...q2.accept].sort(), sqs);
  } else if ((m = /^Where is the (queen|rook|bishop|knight|pawn) that started on ([a-h][1-8])\?$/.exec(q2.text))) {
    assert.equal(q2.type, 'origin');
    const at = Object.keys(origin).filter(s => origin[s] === m[2]);
    assert.equal(at.length, 1, `${label}: ${q2.text}: the piece is still on the board`);
    assert.deepEqual(q2.accept, at);
    assert.ok(at[0] !== m[2] || hist.some(h => h.from === m[2]), `${label}: the piece from ${m[2]} has moved`);
    assert.equal(pieceAt(c, at[0]).type, TYPE[m[1]], `${label}: ${q2.text}: not promoted`);
  } else {
    throw new Error(`unknown square question: ${q2.text}`);
  }
  for (const s of q2.accept) assert.ok(MM.isRight(q2, s));
  for (const s of ['a1', 'b6', 'c3', 'd8', 'e5', 'f2', 'g7', 'h4']) assert.equal(MM.isRight(q2, s), q2.accept.includes(s));
  // question 3: yes or no
  assert.equal(q3.kind, 'yesno', label);
  const truth = ynTruth(q3, T);
  assert.equal(q3.answer, truth, `${label}: ${q3.text} -> ${q3.explain}`);
  assert.ok(q3.explain.startsWith(truth ? 'Yes.' : 'No.'), `${label}: ${q3.explain}`);
  assert.ok(MM.isRight(q3, truth) && !MM.isRight(q3, !truth));
  assert.equal(q3.answerText, truth ? 'yes' : 'no');
  // no question gives a later one away
  const r1 = revealed(q1, hist);
  const r2 = new Set([...r1, ...revealed(q2, hist)]);
  return {
    leak2: q2.accept.some(s => r1.has(s)),
    leak3: q3.squares.some(s => r2.has(s)),
    yes: truth, type: q3.type, q2type: q2.type, q1type: q1.type,
  };
}

// Plausible sequences without an engine (book stub plus sensible moves), seeded.
async function sequence(plies, seed, extra = {}) {
  return MM.buildSequence(plies, { rng: mulberry32(seed), ...extra });
}

const legalReplay = moves => { const c = new Chess(); for (const s of moves) c.move(s); return c; };

// ===================================================================================== notation
test('move labels and words', () => {
  assert.equal(MM.moveLabel(0, 'e4'), '1. e4');
  assert.equal(MM.moveLabel(1, 'e5'), '1... e5');
  assert.equal(MM.moveLabel(4, 'Bb5'), '3. Bb5');
  assert.equal(MM.moveLabel(5, 'a6'), '3... a6');
  assert.equal(MM.moveNumber(19), '10...');
  assert.match(MM.moveWords('e4'), /^Pawn\b.*e4/);
  assert.match(MM.moveWords('Nf3'), /^Knight\b.*f3/);
  assert.match(MM.moveWords('O-O'), /castle/i);
  assert.equal(MM.pieceName('wN'), 'white knight');
  assert.equal(MM.pieceName('bQ'), 'black queen');
});

// ===================================================================================== sequences
test('opening lines are replayed and cut at the first illegal move', () => {
  const lines = MM.legalLines([
    { id: 'a', name: 'A', moves: ['e4', 'e5', 'Nf3'] },
    { id: 'b', name: 'B', moves: ['d4', 'e5', 'Ke3'] },     // Ke3 is illegal
    { id: 'c', name: 'C', moves: ['Nf6'] },                 // illegal at once: dropped
  ]);
  assert.deepEqual(lines.map(l => [l.id, l.moves.join(' ')]), [['a', 'e4 e5 Nf3'], ['b', 'd4 e5']]);
  assert.deepEqual(MM.legalLines(null), []);
  const ops = [{ id: 'x', name: 'X', moves: ['e4'] }];
  assert.equal(MM.legalLines(ops), MM.legalLines(ops), 'cached per list');
});

// The opening book is replayed once (src/data/openings.js) for its moves (bookMoves) and lines
// (bookLines, which legalLines() gives for OPENINGS). bookReady() does it in slices while the
// browser is idle, so the drills start it when they open and never freeze the page for it.
test('the opening book: one replay, in slices with bookReady(), the same lines and moves as a replay of every line', async () => {
  const keyOf = fen => fen.split(' ').slice(0, 4).join(' ');
  const refLines = [], refMoves = new Map();
  const book = await import('../src/data/openings.js?fresh-replay');   // its own copy: nothing replayed yet
  for (const o of book.OPENINGS) {
    const c = new Chess(), moves = [];
    for (const san of o.moves) {
      const k = keyOf(c.fen());
      let m = null;
      try { m = c.move(san); } catch { m = null; }
      if (!m) break;
      if (!refMoves.has(k)) refMoves.set(k, []);
      if (!refMoves.get(k).includes(m.san)) refMoves.get(k).push(m.san);
      moves.push(m.san);
    }
    if (moves.length) refLines.push({ id: o.id, name: o.name, moves, fen: c.fen() });
  }
  // idle callbacks with no idle time left: every slice is a short one
  const had = Object.getOwnPropertyDescriptor(globalThis, 'requestIdleCallback');
  let slices = 0;
  globalThis.requestIdleCallback = fn => setTimeout(() => { slices++; fn({ didTimeout: true, timeRemaining: () => 0 }); }, 0);
  try {
    const ready = book.bookReady();
    assert.equal(book.bookReady(), ready, 'one replay for every caller');
    await ready;
  } finally {
    if (had) Object.defineProperty(globalThis, 'requestIdleCallback', had); else delete globalThis.requestIdleCallback;
  }
  assert.ok(slices > 1, `the replay is cut into slices (${slices})`);
  await book.bookReady();
  assert.deepEqual(book.bookLines(), refLines);
  for (const [k, list] of refMoves) assert.deepEqual(book.bookMoves(`${k} 0 1`), list, k);
  // without bookReady(), the first use finishes the replay at once
  const now = await import('../src/data/openings.js?fresh-at-once');
  assert.deepEqual(now.bookMoves(new Chess().fen()), refMoves.get(keyOf(new Chess().fen())));
  assert.deepEqual(now.bookLines(), refLines);
  // move memory and recall use the module's own replay
  const { bookLines } = await import('../src/data/openings.js');
  assert.equal(MM.legalLines(), bookLines());
  assert.deepEqual(MM.legalLines(), refLines);
  assert.deepEqual(MM.legalLines(book.OPENINGS.slice()), refLines, 'the same as a list replayed on its own');
});

test('sequences have exactly the right number of legal moves at every level', async () => {
  for (const [i, plies] of MM.PLIES.entries()) {
    for (let seed = 1; seed <= 6; seed++) {
      const seq = await sequence(plies, seed * 31 + i);
      assert.equal(seq.moves.length, plies);
      assert.equal(seq.sources.length, plies);
      assert.equal(seq.key, seq.moves.join(' '));
      const c = legalReplay(seq.moves);
      assert.deepEqual(c.history(), seq.moves, 'moves are normalised SAN');
    }
  }
  assert.deepEqual(MM.PLIES, [4, 6, 8, 12, 16, 20]);
});

const LINES = [
  'e4 e5 Nf3 Nc6 Bb5 a6', 'e4 e5 Nf3 Nc6 Bc4 Bc5', 'e4 e5 Nf3 Nc6 d4 exd4', 'e4 c5 Nf3 d6 d4 cxd4',
  'e4 c5 Nf3 Nc6 d4 cxd4', 'e4 e6 d4 d5 Nc3 Nf6', 'd4 d5 c4 e6 Nc3 Nf6', 'd4 Nf6 c4 g6 Nc3 Bg7', 'c4 e5 Nc3 Nf6 Nf3 Nc6',
].map((l, i) => ({ id: `l${i}`, name: `Line ${i}`, moves: l.split(' ') }));
const KEYS = LINES.map(l => l.moves.join(' '));

test('book lines are used as they are, and now and then cut short and continued', async () => {
  let whole = 0;
  for (let seed = 0; seed < 60; seed++) {
    const seq = await MM.buildSequence(6, { rng: mulberry32(seed), openings: LINES, book: () => [] });
    assert.equal(seq.moves.length, 6);
    legalReplay(seq.moves);
    if (KEYS.includes(seq.key)) { whole++; assert.ok(seq.sources.every(s => s === 'book')); continue; }
    const k = seq.sources.indexOf('engine');
    assert.ok(k >= 2 && seq.sources.slice(k).every(s => s === 'engine'), `book moves, then engine moves: ${seq.sources}`);
    assert.ok(KEYS.some(l => l.startsWith(seq.moves.slice(0, k).join(' '))), 'starts like a book line');
  }
  assert.ok(whole >= 36 && whole < 60, `${whole} of 60 whole book lines`);
});

test('recent sequences are avoided', async () => {
  for (let seed = 0; seed < 20; seed++) {
    const avoid = KEYS.filter((k, i) => i !== seed % KEYS.length);
    const seq = await MM.buildSequence(6, { rng: mulberry32(seed), openings: LINES, book: () => [], avoid });
    assert.ok(!avoid.includes(seq.key), seq.key);
  }
  const s = await MM.buildSequence(6, { rng: mulberry32(1), openings: LINES, avoid: KEYS });
  assert.equal(s.moves.length, 6, 'everything avoided: still a sequence');
  legalReplay(s.moves);
});

test('lines are extended with book continuations, then engine moves', async () => {
  const openings = [{ id: 'qg', name: "Queen's Gambit", moves: ['d4', 'd5', 'c4'] }];
  const calls = [];
  const book = fen => (fen.startsWith('rnbqkbnr/ppp1pppp/8/3p4/2PP4/8/PP2PPPP/RNBQKBNR b') ? ['e6', 'Zz9'] : []);
  const engineMove = (fen, history) => { calls.push([fen, history.length]); return bestMove(fen, { level: 5, history, timeMs: 25 }); };
  const seq = await MM.buildSequence(8, { rng: mulberry32(9), openings, book, engineMove });
  assert.deepEqual(seq.moves.slice(0, 4), ['d4', 'd5', 'c4', 'e6']);
  assert.deepEqual(seq.sources, ['book', 'book', 'book', 'book', 'engine', 'engine', 'engine', 'engine']);
  assert.equal(calls.length, 4);
  assert.deepEqual(calls.map(x => x[1]), [4, 5, 6, 7], 'the engine gets the earlier positions');
  legalReplay(seq.moves);
});

test('a failing engine never breaks a sequence', async () => {
  const engines = [() => { throw new Error('down'); }, () => null, () => 'zzzz', () => ({ uci: 'e2e5' }), async () => ({ uci: 'a1a1' })];
  for (const [i, engineMove] of engines.entries()) {
    const seq = await MM.buildSequence(12, { rng: mulberry32(i), engineMove });
    assert.equal(seq.moves.length, 12);
    legalReplay(seq.moves);
  }
  const bare = await MM.buildSequence(20, { rng: mulberry32(5), openings: [], book: null });
  assert.equal(bare.moves.length, 20);
  legalReplay(bare.moves);
});

test('sensible moves are legal and avoid aimless king walks', () => {
  const rng = mulberry32(11);
  let kingWalks = 0, n = 0;
  for (let g = 0; g < 12; g++) {
    const c = new Chess();
    for (let i = 0; i < 30 && !c.isGameOver(); i++) {
      const san = MM.sensibleMove(c, rng);
      const m = c.move(san);
      n++;
      if (m.piece === 'k' && !/[kq]/.test(m.flags)) kingWalks++;
    }
  }
  assert.ok(kingWalks / n < 0.08, `king walks ${kingWalks}/${n}`);
  assert.equal(MM.sensibleMove(new Chess('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1'), rng), null, 'stalemate: no move');
});

// ===================================================================================== opening names
test('opening names after the questions', () => {
  const openings = [
    { id: 'it', name: 'Italian Game', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4'] },
    { id: 'gp', name: 'Italian Game: Giuoco Piano', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5'] },
    { id: 'ruy', name: 'Ruy Lopez, Morphy Defence', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6'] },
  ];
  assert.deepEqual(MM.openingName(['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'c3'], openings),
    { kind: 'is', name: 'Italian Game: Giuoco Piano', names: ['Italian Game: Giuoco Piano'], matched: 6 });
  assert.equal(MM.openingName(['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Nf6'], openings).name, 'Italian Game');
  const st = MM.openingName(['e4', 'e5'], openings);
  assert.equal(st.kind, 'starts');
  assert.deepEqual(st.names, ['Italian Game', 'Ruy Lopez']);
  assert.equal(MM.openingName(['d4'], openings).kind, 'none');
  const br = MM.openingName(['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'Nf6'], openings);
  assert.deepEqual(br, { kind: 'branch', name: 'Ruy Lopez', names: ['Ruy Lopez'], matched: 5 });
  assert.equal(MM.openingName(['e4', 'c5'], openings).kind, 'none', 'one shared move is not enough');
  // review heading and note
  assert.equal(MM.openingTitle(st), 'Italian Game or Ruy Lopez');
  assert.equal(MM.openingTitle({ kind: 'starts', names: ['A', 'B', 'C', 'D', 'E'] }), 'A, B, C or 2 more');
  assert.equal(MM.openingTitle({ kind: 'none', names: [] }), 'Not a named line');
  const book = n => Array(n).fill('book');
  assert.equal(MM.openingNote(br, { moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'Nf6'], sources: [...book(5), 'engine'] }),
    'The moves follow it up to 3. Bb5; the computer chose the rest.');
  const gp = ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'c3'];
  assert.equal(MM.openingNote(MM.openingName(gp, openings), { moves: gp, sources: book(7) }), 'The line ends with 3... Bc5; the game went on from there.');
  assert.equal(MM.openingNote(st, { moves: ['e4', 'e5'], sources: book(2) }), 'These first moves can lead to any of them.');
});

// ===================================================================================== analysis
test('analysis tracks pieces through castling, en passant and promotion', () => {
  const castle = MM.analyse(['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'O-O']);
  assert.equal(castle.at.g1.origin, 'e1');
  assert.equal(castle.at.f1.origin, 'h1');
  assert.deepEqual(castle.touches.get('h1').map(t => t.role), ['rook-from']);
  assert.deepEqual(castle.touches.get('f1').map(t => t.role), ['from', 'rook-to']);
  const ep = MM.analyse(['e4', 'Nf6', 'e5', 'd5', 'exd6']);
  assert.equal(ep.at.d6.origin, 'e2');
  const victim = ep.pieces.find(p => p.origin === 'd7');
  assert.equal(victim.square, null);
  assert.equal(victim.capturedOn, 'd5');
  assert.deepEqual(ep.touches.get('d5').map(t => t.role), ['to', 'ep']);
  const promo = MM.analyse(['a4', 'b5', 'axb5', 'a6', 'bxa6', 'Bb7', 'axb7', 'Nc6', 'bxa8=Q']);
  assert.equal(promo.at.a8.origin, 'a2');
  assert.equal(promo.at.a8.code, 'wQ');
  assert.equal(promo.pieces.find(p => p.origin === 'a8').captured, 8);
  assert.equal(promo.fen, legalReplay(promo.moves).fen());
});

test('the tracked board always matches chess.js', async () => {
  for (let seed = 1; seed <= 40; seed++) {
    const seq = await sequence(MM.PLIES[seed % 6], seed);
    const A = MM.analyse(seq.moves);
    const T = track(seq.moves);
    const want = Object.fromEntries(allPieces(T.c).map(p => [p.square, codeOf(p)]));
    assert.deepEqual(A.board, want);
    for (const [sq, p] of Object.entries(A.at)) assert.equal(p.origin, T.origin[sq], `origin of ${sq}`);
  }
});

// ===================================================================================== questions
const SPECIAL = [
  ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'O-O', 'Nf6', 'd3', 'O-O', 'Bg5', 'h6'],          // both castle
  ['d4', 'd5', 'c4', 'e6', 'Nc3', 'Nf6', 'Bg5', 'Be7', 'e3', 'O-O', 'Qc2', 'Nbd7', 'O-O-O'], // long castling
  ['e4', 'Nf6', 'e5', 'd5', 'exd6', 'Qxd6', 'd4', 'Qxd4', 'Qxd4'],                            // en passant, trades
  ['a4', 'b5', 'axb5', 'a6', 'bxa6', 'Bb7', 'axb7', 'Nc6', 'bxa8=Q', 'Qxa8'],                  // promotion
  ['e4', 'e5', 'Qh5', 'Nc6', 'Bc4', 'Nf6', 'Qxf7+'],                                         // check
  ['f3', 'e5', 'g4', 'Qh4#'].slice(0, 3),                                                      // quiet start
  ['e4', 'd5', 'exd5', 'Qxd5', 'Nc3', 'Qa5', 'd4', 'c6', 'Nf3', 'Bf5', 'Bc4', 'e6', 'Bd2', 'Nbd7', 'Qe2', 'Bb4', 'O-O-O', 'O-O-O', 'a3', 'Bxc3'],
];

test('questions match an independent replay (special positions)', () => {
  for (const [i, moves] of SPECIAL.entries()) {
    const A = MM.analyse(moves);
    for (let seed = 0; seed < 60; seed++) {
      const qs = MM.makeQuestions(A, { rng: mulberry32(seed * 7 + i), level: 1 + (seed % 6) });
      checkQuestions(moves, qs, `special ${i} seed ${seed}`);
    }
  }
});

test('questions match an independent replay (generated sequences), vary, and never leak', async () => {
  const stats = { n: 0, yes: 0, types: new Map(), q2: new Map(), q1: new Map(), leak2: 0, leak3: 0 };
  let recent = [];
  for (let seed = 1; seed <= 240; seed++) {
    const level = 1 + (seed % 6);
    const seq = await sequence(MM.PLIES[level - 1], 1000 + seed);
    const A = MM.analyse(seq.moves);
    const qs = MM.makeQuestions(A, { rng: mulberry32(seed), level, recent });
    recent = [...recent, qs[2].type].slice(-3);
    const r = checkQuestions(seq.moves, qs, `seed ${seed}: ${seq.moves.join(' ')}`);
    stats.n++;
    if (r.yes) stats.yes++;
    stats.types.set(r.type, (stats.types.get(r.type) || 0) + 1);
    stats.q2.set(r.q2type, (stats.q2.get(r.q2type) || 0) + 1);
    stats.q1.set(r.q1type, (stats.q1.get(r.q1type) || 0) + 1);
    if (r.leak2) stats.leak2++;
    if (r.leak3) stats.leak3++;
  }
  const yesShare = stats.yes / stats.n;
  assert.ok(yesShare > 0.38 && yesShare < 0.62, `yes answers ${stats.yes} of ${stats.n}`);
  assert.ok(stats.types.size >= 6, `yes/no kinds: ${[...stats.types.keys()].join(', ')}`);
  for (const k of stats.types.keys()) assert.ok(k in MM.YN_KINDS, k);
  assert.ok(stats.q2.size === 3, `square question forms: ${[...stats.q2.keys()].join(', ')}`);
  assert.ok(stats.q1.get('empty') > stats.n * 0.2 && stats.q1.get('occupied') > stats.n * 0.4, `empty ${stats.q1.get('empty')}, occupied ${stats.q1.get('occupied')}`);
  assert.equal(stats.leak2, 0, 'question 2 never answers on a square question 1 revealed');
  assert.equal(stats.leak3, 0, 'question 3 never uses a square an earlier question revealed');
});

test('yes/no questions can be asked for either answer', () => {
  const A = MM.analyse(SPECIAL[0]);
  const T = track(SPECIAL[0]);
  for (const want of [true, false]) {
    for (let seed = 0; seed < 30; seed++) {
      const q = MM.yesNoQuestion(A, mulberry32(seed), undefined, { want });
      assert.equal(q.answer, want, q.text);
      assert.equal(ynTruth(q, T), want, q.text);
    }
  }
  const cands = MM.yesNoCandidates(A);
  assert.ok(cands.length > 20);
  for (const c of cands) assert.equal(c.answer, ynTruth(c, T), c.text);
});

// Question 3 gave its answer away: "in check?" or "open file?" was nearly always no in an
// opening, "sees?" and "piece on?" mostly yes. Now yes and no are even within each kind.
test('question 3: within each kind, yes and no are about equally likely', async () => {
  const seqs = [];
  for (const l of MM.legalLines()) for (const n of MM.PLIES) if (l.moves.length >= n) seqs.push(l.moves.slice(0, n));
  for (let i = 0; i < 60; i++) seqs.push((await sequence(MM.PLIES[i % 6], 4242 + i)).moves);
  const rng = mulberry32(5);   // one stream: independent draws
  const st = {};
  let n = 0;
  for (const moves of seqs) {
    const A = MM.analyse(moves);
    let recent = [];
    for (let k = 0; k < 4; k++) {
      const q = MM.makeQuestions(A, { rng, level: 1 + (k % 6), recent })[2];
      recent = [...recent, q.type].slice(-3);
      const x = st[q.type] ||= { n: 0, yes: 0 };
      x.n++;
      if (q.answer) x.yes++;
      n++;
    }
  }
  let likelier = 0;
  for (const [kind, x] of Object.entries(st)) {
    likelier += Math.max(x.yes, x.n - x.yes);
    if (x.n >= 100) assert.ok(x.yes / x.n > 0.38 && x.yes / x.n < 0.62, `${kind}: yes ${x.yes} of ${x.n}`);
  }
  for (const kind of ['sees', 'piece-on', 'attacked']) assert.ok(st[kind]?.n >= 100, `${kind} asked ${st[kind]?.n} times`);
  assert.ok(likelier / n < 0.57, `knowing the kind, the likelier answer is right ${likelier} of ${n} times`);
});

// Balance per kind was not enough: within the kind "captured", "Has anything been captured
// yet?" was only ever asked when its answer was yes (with only one side having captured, the
// other side's question is the kind's no). So: a wording (the text without its squares,
// pieces and sides) is asked only in a position where it also has the other answer, unless
// no wording there has both; and every wording asked often is near 50% yes.
test('question 3: a wording is asked only where it has both answers, so none gives its answer away', async () => {
  const wording = t => t.replace(/[a-h][1-8]/g, 'SQ').replace(/\b(White|Black)\b/g, 'SIDE').replace(/\b(white|black)\b/g, 'COL')
    .replace(/\b(king|queen|rook|bishop|knight|pawn)\b/g, 'PIECE').replace(/\b[a-h]-file\b/g, 'F-file');
  const lines = new Set();
  for (const l of MM.legalLines()) for (const n of MM.PLIES) if (l.moves.length >= n) lines.add(l.moves.slice(0, n).join(' '));
  for (let i = 0; i < 60; i++) lines.add((await sequence(MM.PLIES[i % 6], 777 + i)).moves.join(' '));
  const seqs = [...lines].map(l => l.split(' '));
  const rng = mulberry32(31);
  const st = {};
  let oneSidedPositions = 0, exactlyOneCaptured = 0;
  for (const moves of seqs) {
    const A = MM.analyse(moves);
    const answers = {};
    for (const c of MM.yesNoCandidates(A)) (answers[wording(c.text)] ||= new Set()).add(c.answer);
    const twoSided = Object.keys(answers).filter(w => answers[w].size === 2);
    if (!twoSided.length) oneSidedPositions++;
    const capturedBy = new Set(A.history.filter(m => m.captured).map(m => m.color));
    if (capturedBy.size === 1) exactlyOneCaptured++;
    for (let k = 0; k < 4; k++) {
      const q = MM.yesNoQuestion(A, rng, undefined, { level: 1 + (k % 6) });
      const w = wording(q.text);
      if (twoSided.length) assert.ok(twoSided.includes(w), `${moves.join(' ')}: "${q.text}" is ${q.answerText} here, and its wording has no other answer`);
      const x = st[w] ||= { n: 0, yes: 0 };
      x.n++;
      if (q.answer) x.yes++;
    }
  }
  assert.ok(exactlyOneCaptured >= 40, `positions where only one side has captured: ${exactlyOneCaptured}`);
  assert.ok(oneSidedPositions < seqs.length * 0.02, `positions with no two-sided wording: ${oneSidedPositions} of ${seqs.length}`);
  // Yes at even odds: each wording's share of yes within 3.5 standard deviations of a half.
  for (const [w, x] of Object.entries(st)) if (x.n >= 30) assert.ok(Math.abs(x.yes / x.n - 0.5) < 3.5 * Math.sqrt(0.25 / x.n), `"${w}": yes ${x.yes} of ${x.n}`);
  assert.ok((st['Has SIDE captured anything?']?.n || 0) >= 30, 'the captures question is still asked');
});

// After a double pawn step that can be taken en passant, chess.js does not count the pawn as
// attacked (the capture lands behind it), so "No, nothing attacks it" would mislead.
test('a pawn that can be taken en passant is asked about only when something else attacks it', () => {
  for (const line of ['e4 Nf6 e5 d5', 'e4 e6 e5 d5', 'd4 e6 d5 c5', 'e4 c5 e5 d5', 'e4 d5 e5 f5', 'e4 a6 e5 a5 Nc3 d5']) {
    const moves = line.split(' ');
    const A = MM.analyse(moves);
    const c = legalReplay(moves);
    const victims = c.moves({ verbose: true }).filter(m => m.flags.includes('e')).map(m => m.to[0] + m.from[1]);
    assert.ok(victims.length, `${line}: en passant is possible`);
    for (const v of victims) {
      const att = c.attackers(v, c.turn());
      const cands = MM.yesNoCandidates(A).filter(x => x.type === 'attacked' && x.squares[0] === v);
      if (!att.length) assert.deepEqual(cands, [], `${line}: no "${cands[0]?.text}" -> ${cands[0]?.explain}`);
      else {
        assert.equal(cands.length, 1, `${line}: ${v} is attacked by ${att.join(', ')}`);
        assert.equal(cands[0].answer, true);
      }
    }
  }
  // other pawns are still asked about either way
  const A = MM.analyse('e4 Nf6 e5 d5'.split(' '));
  assert.ok(MM.yesNoCandidates(A).some(x => x.type === 'attacked' && !x.answer));
});

test('answer texts', () => {
  const A = MM.analyse(SPECIAL[0]);
  const [q1, q2, q3] = MM.makeQuestions(A, { rng: mulberry32(4) });
  assert.equal(MM.answerText(q1, 'empty'), 'empty');
  assert.equal(MM.answerText(q1, 'bN'), 'black knight');
  assert.equal(MM.answerText(q2, 'e4'), 'e4');
  assert.equal(MM.answerText(q3, true), 'yes');
  assert.equal(MM.answerText(q3, false), 'no');
});

test('what a passed level says fits the level that Again plays', () => {
  assert.equal(MM.afterPass(2, 'next', '8 moves'), 'Next: level 3, 8 moves.');
  assert.equal(MM.afterPass(2, undefined, '8 moves'), 'Next: level 3, 8 moves.');
  for (const fixed of ['1', '2', '6']) assert.equal(MM.afterPass(2, fixed, '8 moves'), 'To go on, set “Level” to “Next”.');
  for (const setting of ['next', '6']) assert.equal(MM.afterPass(6, setting, ''), 'That was the top level.');
  // the names in the sentence are those of the setting
  for (const mod of [MM.default, RC.default]) {
    const o = mod.options.find(x => x.key === 'level');
    assert.equal(o.label, 'Level');
    assert.deepEqual(o.choices[0], ['next', 'Next']);
  }
});

// ===================================================================================== recall
const NO_DATA = { puzzles: { sets: {} }, openings: [] };
const PUZZLE_DATA = {
  puzzles: {
    sets: {
      a: [
        { id: 'p1', fen: 'r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/3P1N2/PPP2PPP/RNBQK2R w KQkq - 0 5' },
        { id: 'p2', fen: '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1' },
        { id: 'bad', fen: 'not a fen' },
      ],
      b: [{ id: 'p3', fen: 'r4rk1/pp3ppp/2n1b3/3q4/3P4/2N2N2/PP3PPP/R2Q1RK1 w - - 0 14' }],
    },
  },
  openings: [{ id: 'sic', name: 'Sicilian Defence', moves: ['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3'] }],
};

// Legal and quiet, worked out without the module's helpers.
function checkPosition(map, n, label) {
  const sqs = Object.keys(map);
  assert.equal(sqs.length, n, `${label}: ${n} pieces`);
  const wk = sqs.filter(s => map[s] === 'wK'), bk = sqs.filter(s => map[s] === 'bK');
  assert.equal(wk.length, 1, `${label}: one white king`);
  assert.equal(bk.length, 1, `${label}: one black king`);
  assert.ok(Math.max(Math.abs(fx(wk[0]) - fx(bk[0])), Math.abs(ry(wk[0]) - ry(bk[0]))) >= 2, `${label}: kings apart`);
  for (const s of sqs) {
    assert.match(map[s], /^[wb][KQRBNP]$/);
    if (map[s][1] === 'P') assert.ok(!/[18]$/.test(s), `${label}: pawn on ${s}`);
  }
  const c = new Chess();
  c.clear();
  for (const [s, code] of Object.entries(map)) c.put({ type: code[1].toLowerCase(), color: code[0] }, s);
  assert.equal(attackersOf(c, wk[0], 'b').length, 0, `${label}: white king not attacked`);
  assert.equal(attackersOf(c, bk[0], 'w').length, 0, `${label}: black king not attacked`);
  const fen = `${c.fen().split(' ')[0]} w - - 0 1`;
  assert.ok(validateFen(fen).ok, `${label}: ${fen}`);
  const w = sqs.filter(s => map[s][0] === 'w' && map[s][1] !== 'K').length;
  const b = sqs.filter(s => map[s][0] === 'b' && map[s][1] !== 'K').length;
  return { w, b };
}

test('recall levels', () => {
  assert.deepEqual(RC.COUNTS, [3, 5, 7, 9, 12, 16]);
  assert.deepEqual(RC.STUDY, [10, 12, 15, 18, 22, 30]);
});

test('recall positions: right size, legal, quiet, at every level and from every source', () => {
  const datas = [['bundled', {}], ['puzzles and a line', PUZZLE_DATA], ['no data', NO_DATA]];
  for (const [name, data] of datas) {
    for (let level = 1; level <= 6; level++) {
      let unbalanced = 0;
      for (let seed = 0; seed < 16; seed++) {
        const pos = RC.makePosition(level, { rng: mulberry32(seed * 13 + level), ...data });
        const label = `${name} level ${level} seed ${seed}`;
        const { w, b } = checkPosition(pos.map, RC.COUNTS[level - 1], label);
        if (Math.abs(w - b) > 1) unbalanced++;
        assert.equal(pos.count, RC.COUNTS[level - 1]);
        assert.ok(RC.isQuietLegal(pos.map), label);
        assert.equal(pos.fen, `${pos.placement} w - - 0 1`);
        assert.equal(new Chess(pos.fen).fen().split(' ')[0], pos.placement, label);
      }
      assert.ok(unbalanced <= 2, `${name} level ${level}: ${unbalanced} unbalanced positions`);
    }
  }
});

test('recall positions avoid the recent ones', () => {
  const seen = [];
  for (let i = 0; i < 12; i++) {
    const pos = RC.makePosition(2, { rng: mulberry32(500 + i), ...PUZZLE_DATA, avoid: seen });
    assert.ok(!seen.includes(pos.placement), `repeat after ${i}`);
    seen.push(pos.placement);
  }
});

test('recall sources skip unreadable puzzles', () => {
  const list = RC.sources(PUZZLE_DATA.puzzles, PUZZLE_DATA.openings);
  assert.deepEqual(list.map(s => `${s.kind}:${s.id}`), ['puzzle:p1', 'puzzle:p2', 'puzzle:p3', 'line:sic']);
  assert.deepEqual(list.map(s => s.count), [32, 9, 23, 30]);
});

test('subsets keep both kings and balance the colours', () => {
  const start = { e1: 'wK', d1: 'wQ', a1: 'wR', h1: 'wR', c1: 'wB', f1: 'wB', b1: 'wN', g1: 'wN', e8: 'bK', d8: 'bQ', a8: 'bR', h8: 'bR', c8: 'bB', f8: 'bB', b8: 'bN', g8: 'bN', e2: 'wP', d7: 'bP' };
  for (let seed = 0; seed < 40; seed++) {
    const n = 3 + (seed % 14);
    const sub = RC.pickSubset(start, n, mulberry32(seed));
    assert.equal(Object.keys(sub).length, n);
    assert.equal(sub.e1, 'wK');
    assert.equal(sub.e8, 'bK');
    for (const [s, c] of Object.entries(sub)) assert.equal(start[s], c);
    const w = Object.values(sub).filter(c => c[0] === 'w').length, b = n - w;
    assert.ok(Math.abs(w - b) <= 1, `n ${n}: ${w} white, ${b} black`);
  }
  // material is mirrored: one side's pieces include the other's, kind for kind
  const full = { ...Object.fromEntries([...'abcdefgh'].flatMap(f => [[f + 2, 'wP'], [f + 7, 'bP']])),
    a1: 'wR', b1: 'wN', c1: 'wB', d1: 'wQ', e1: 'wK', f1: 'wB', g1: 'wN', h1: 'wR', a8: 'bR', b8: 'bN', c8: 'bB', d8: 'bQ', e8: 'bK', f8: 'bB', g8: 'bN', h8: 'bR' };
  const includes = (a, b) => { const x = [...a]; return [...b].every(ch => { const k = x.indexOf(ch); if (k < 0) return false; x.splice(k, 1); return true; }); };
  let mirrored = 0;
  for (let seed = 0; seed < 100; seed++) {
    const sub = RC.pickSubset(full, 3 + (seed % 14), mulberry32(seed));
    const kinds = col => Object.values(sub).filter(c => c[0] === col).map(c => c[1]).sort().join('');
    if (includes(kinds('w'), kinds('b')) || includes(kinds('b'), kinds('w'))) mirrored++;
  }
  assert.ok(mirrored >= 90, `${mirrored} of 100 mirrored`);
  assert.equal(RC.pickSubset({ e1: 'wK', d1: 'wQ' }, 3), null, 'no black king');
  assert.equal(RC.pickSubset({ e1: 'wK', e8: 'bK' }, 3), null, 'not enough pieces');
});

test('quiet and legal check', () => {
  assert.ok(RC.isQuietLegal({ e1: 'wK', e8: 'bK', d4: 'wQ' }));
  assert.ok(!RC.isQuietLegal({ e1: 'wK', e2: 'bK' }), 'kings touch');
  assert.ok(!RC.isQuietLegal({ e1: 'wK', e8: 'bK', e4: 'wR' }), 'black king attacked');
  assert.ok(!RC.isQuietLegal({ e1: 'wK', e8: 'bK', f2: 'bP' }), 'white king attacked by a pawn');
  assert.ok(!RC.isQuietLegal({ e1: 'wK', e8: 'bK', a8: 'wP' }), 'pawn on the last rank');
  assert.ok(!RC.isQuietLegal({ e1: 'wK', a1: 'wK', e8: 'bK' }), 'two white kings');
  assert.ok(!RC.isQuietLegal({ e8: 'bK', d4: 'wQ' }), 'no white king');
});

test('typed placements', () => {
  assert.deepEqual(RC.parsePlacements('Ke1'), { ok: true, ops: [{ sq: 'e1', code: 'wK' }] });
  assert.deepEqual(RC.parsePlacements('ke8'), { ok: true, ops: [{ sq: 'e8', code: 'bK' }] });
  assert.deepEqual(RC.parsePlacements('  K e1, qd8; Nf3. bb5 Bc4 e4 '), {
    ok: true,
    ops: [{ sq: 'e1', code: 'wK' }, { sq: 'd8', code: 'bQ' }, { sq: 'f3', code: 'wN' }, { sq: 'b5', code: 'bB' }, { sq: 'c4', code: 'wB' }, { sq: 'e4', code: null }],
  });
  assert.deepEqual(RC.parsePlacements('K-e1 E1'), { ok: true, ops: [{ sq: 'e1', code: 'wK' }, { sq: 'e1', code: null }] });
  assert.deepEqual(RC.parsePlacements('pe7 Pe2'), { ok: true, ops: [{ sq: 'e7', code: 'bP' }, { sq: 'e2', code: 'wP' }] });
  assert.deepEqual(RC.parsePlacements('   '), { ok: false, empty: true, message: '' });
  const bad = RC.parsePlacements('Ke1 Zz9');
  assert.equal(bad.ok, false);
  assert.match(bad.message, /“Zz9” is not a placement/);
  assert.match(RC.parsePlacements('Pa8').message, /pawn cannot stand on a8/i);
  assert.match(RC.parsePlacements('pe1').message, /pawn cannot stand on e1/i);
  assert.equal(RC.parsePlacements('Ke9').ok, false);
  assert.equal(RC.parsePlacements('Xe1').ok, false);
});

test('recall scoring', () => {
  const target = { e1: 'wK', e8: 'bK', d4: 'wQ', f7: 'bP', a2: 'wP' };
  const exact = RC.scoreRecall(target, { ...target });
  assert.equal(exact.exact, true);
  assert.equal(exact.right, 5);
  assert.equal(RC.summary(target, target, exact), 'All 5 pieces in the right places.');
  assert.equal(RC.breakdown(exact), '');
  assert.deepEqual(RC.issues(target, target, exact), []);
  const given = { e1: 'wK', e8: 'bK', d4: 'bQ', h7: 'bP', a2: 'wP', c3: 'wN' };
  const res = RC.scoreRecall(target, given);
  assert.equal(res.exact, false);
  assert.deepEqual(res.correct, ['a2', 'e1', 'e8']);
  assert.deepEqual(res.wrong, ['d4']);
  assert.deepEqual(res.extra, ['c3', 'h7']);
  assert.deepEqual(res.missing, ['f7']);
  assert.equal(res.right, 3);
  assert.equal(res.total, 5);
  assert.equal(RC.breakdown(res), '1 wrong piece, 1 missing and 2 extra');
  assert.equal(RC.summary(target, given, res), '3 of 5 right: 1 wrong piece, 1 missing and 2 extra.');
  assert.deepEqual(RC.issues(target, given, res), [
    { sq: 'd4', kind: 'wrong', text: 'white queen, not a black queen' },
    { sq: 'f7', kind: 'missing', text: 'black pawn, left empty' },
    { sq: 'c3', kind: 'extra', text: 'empty, you put a white knight' },
    { sq: 'h7', kind: 'extra', text: 'empty, you put a black pawn' },
  ]);
  const empty = RC.scoreRecall(target, {});
  assert.equal(empty.right, 0);
  assert.equal(RC.breakdown(empty), '5 missing');
});

// ===================================================================================== modules
test('module definitions', () => {
  const mm = MM.default, rc = RC.default;
  assert.equal(mm.id, 'move-memory');
  assert.equal(rc.id, 'recall');
  assert.equal(rc.wide, true);
  for (const mod of [mm, rc]) {
    for (const fn of ['mount', 'start', 'stop', 'idle']) assert.equal(typeof mod[fn], 'function', `${mod.id}.${fn}`);
    assert.match(mod.how, /<kbd>/);
    assert.ok(mod.tip.length > 20);
    for (const o of mod.options) {
      assert.match(o.label, /^[A-Z][^A-Z]*$/, `${mod.id} option label in sentence case: ${o.label}`);
      if (o.type === 'seg') assert.ok(o.choices.some(([v]) => v === o.default), `${mod.id}.${o.key} default`);
    }
    const level = mod.options.find(o => o.key === 'level');
    assert.deepEqual(level.choices.map(c => c[0]), ['next', '1', '2', '3', '4', '5', '6']);
    assert.equal(level.default, 'next');
  }
  assert.deepEqual(mm.options.map(o => o.key), ['level', 'pace', 'speak']);
  assert.deepEqual(mm.options.find(o => o.key === 'pace').choices.map(c => c[0]), Object.keys(MM.PACES));
  assert.deepEqual(MM.PACES, { slow: 3500, medium: 2200, fast: 1300, manual: 0 });
  assert.equal(mm.options.find(o => o.key === 'speak').speech, true);
  assert.deepEqual(rc.options.map(o => o.key), ['level', 'orientation']);
});
