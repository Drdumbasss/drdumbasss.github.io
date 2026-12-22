// Tests for the Puzzles view's pure helpers (src/views/puzzle-logic.js), run against the real
// puzzle data (src/data/puzzles.json) plus small hand-made puzzles for the edge cases.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Chess } from 'chess.js';
import * as L from '../src/views/puzzle-logic.js';
import { parseMove, sanToWords, positionToText } from '../src/lib/movetext.js';
import { PUZZLE_SETS } from '../src/lib/curriculum.js';

// PUZZLES_JSON=<path> runs the same checks on another file (e.g. data being generated).
const DATA_FILE = process.env.PUZZLES_JSON || new URL('../src/data/puzzles.json', import.meta.url);
const DATA = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
const ALL = Object.entries(DATA.sets || {}).flatMap(([set, list]) => (list || []).map(p => ({ set, p })));
const strip = s => L.stripSan(s);

// Type a SAN (or any text) into the solver the way the view does: parseMove, then play.
function typeMove(solver, text) {
  const r = parseMove(solver.chess, text);
  if (!r.ok) return { ok: false, parse: r };
  return solver.play(r.move);
}

// ---------------------------------------------------------------- the real data

test('puzzles.json: version, set names and unique ids', () => {
  assert.equal(DATA.version, 1);
  assert.ok(DATA.sets && typeof DATA.sets === 'object');
  for (const id of Object.keys(PUZZLE_SETS)) assert.ok(Array.isArray(DATA.sets[id]), `set ${id} is missing`);
  for (const id of Object.keys(DATA.sets)) assert.ok(PUZZLE_SETS[id], `unknown set ${id}`);
  assert.deepEqual(L.SET_IDS, Object.keys(PUZZLE_SETS));
  const seen = new Set();
  for (const { p } of ALL) {
    assert.ok(!seen.has(p.id), `duplicate id ${p.id}`);
    seen.add(p.id);
  }
  assert.ok(ALL.length > 0, 'no puzzles at all');
});

test('puzzles.json: every puzzle passes checkPuzzle (schema, legal tree, goal at every leaf)', () => {
  const bad = [];
  for (const { set, p } of ALL) {
    const errs = L.checkPuzzle(p, set);
    if (errs.length) bad.push(`${set}/${p.id}: ${errs.join('; ')}`);
  }
  assert.deepEqual(bad, []);
});

test('puzzles.json: every main line can be typed in (SAN, SAN without +/#, and spoken words) and reaches the goal', () => {
  const problems = [];
  for (const { set, p } of ALL) {
    for (const variant of ['san', 'bare', 'words']) {
      const s = new L.Solver(p);
      let ok = true;
      for (let i = 0; i < p.line.length && ok; i += 2) {
        const san = p.line[i];
        const text = variant === 'san' ? san : variant === 'bare' ? san.replace(/[+#]+$/, '') : sanToWords(san);
        const r = typeMove(s, text);
        if (!r.ok) { problems.push(`${set}/${p.id} [${variant}] "${text}": ${r.parse?.message || r.kind}`); ok = false; break; }
        if (r.reply) {
          if (strip(r.reply.san) !== strip(p.line[i + 1])) { problems.push(`${set}/${p.id}: reply ${r.reply.san} != line ${p.line[i + 1]}`); ok = false; }
        } else if (i + 1 < p.line.length) { problems.push(`${set}/${p.id}: no reply after ${san}`); ok = false; }
      }
      if (!ok) continue;
      if (!s.done) problems.push(`${set}/${p.id} [${variant}]: not finished after the line`);
      if (L.mateIn(p.goal) && !s.chess.isCheckmate()) problems.push(`${set}/${p.id} [${variant}]: line does not end in mate`);
      if (L.mateIn(p.goal) && s.steps !== L.mateIn(p.goal)) problems.push(`${set}/${p.id}: mates in ${s.steps}, goal ${p.goal}`);
    }
  }
  assert.deepEqual(problems, []);
});

test('puzzles.json: every path through every tree is accepted by the matcher and ends in the goal', () => {
  const problems = [];
  let paths = 0;
  for (const { set, p } of ALL) {
    // Depth-first over the learner's choices; each path replayed on a fresh Solver.
    const walk = prefix => {
      const s = new L.Solver(p);
      for (const m of prefix) { const r = s.play(m); if (!r.ok) { problems.push(`${set}/${p.id}: path ${prefix.map(x => x.san).join(' ')} rejected`); return; } }
      if (s.done) {
        paths++;
        if (L.mateIn(p.goal) && !s.chess.isCheckmate()) problems.push(`${set}/${p.id}: path ${prefix.map(x => x.san).join(' ')} ends without mate`);
        return;
      }
      const opts = s.options();
      if (!opts.length) { problems.push(`${set}/${p.id}: dead end after ${prefix.map(x => x.san).join(' ')}`); return; }
      for (const o of opts) {
        const c = s.classify(o.move);
        if (c.kind !== 'tree') { problems.push(`${set}/${p.id}: tree move ${o.key} classified ${c.kind}`); continue; }
        walk([...prefix, { from: o.move.from, to: o.move.to, promotion: o.move.promotion, san: o.move.san }]);
      }
    };
    walk([]);
  }
  assert.deepEqual(problems, []);
  assert.ok(paths >= ALL.length);
});

test('puzzles.json: every accepted move of a mate puzzle really forces mate in time (engine)', () => {
  const bad = [];
  const walk = (set, p, chess, tree, left, path) => {
    for (const [key, child] of Object.entries(tree || {})) {
      const m = L.resolveSan(chess, key);
      if (!m) continue; // checkPuzzle reports it
      const c = new Chess(chess.fen());
      c.move({ from: m.from, to: m.to, promotion: m.promotion });
      const where = [...path, key].join(' ');
      if (!c.isCheckmate() && !L.forcedMates(chess.fen(), left).includes(m.from + m.to + (m.promotion || ''))) {
        bad.push(`${set}/${p.id}: ${where} does not force mate in ${left}`);
        continue;
      }
      if (child?.reply && child.next) {
        const r = L.resolveSan(c, child.reply);
        if (!r) continue;
        c.move({ from: r.from, to: r.to, promotion: r.promotion });
        walk(set, p, c, child.next, left - 1, [...path, key, child.reply]);
      }
    }
  };
  for (const { set, p } of ALL) {
    const n = L.mateIn(p.goal);
    if (!n || n > 3) continue;
    try { walk(set, p, new Chess(p.fen), p.tree, n, []); } catch { /* checkPuzzle reports bad FENs */ }
  }
  assert.deepEqual(bad, []);
});

test('puzzles.json: hints name the main line piece and square; reveal() plays the main line', () => {
  const names = { k: 'king', q: 'queen', r: 'rook', b: 'bishop', n: 'knight', p: 'pawn' };
  for (const { set, p } of ALL) {
    const s = new L.Solver(p);
    const e = s.expected();
    assert.ok(e, `${set}/${p.id}: no expected move`);
    assert.equal(strip(e.move.san), strip(p.line[0]), `${set}/${p.id}: expected move is not line[0]`);
    const h1 = s.hint(1), h2 = s.hint(2);
    assert.match(h1, new RegExp(names[e.move.piece]), `${set}/${p.id}: ${h1}`);
    assert.doesNotMatch(h1, /[a-h][1-8]/, `${set}/${p.id}: level 1 hint gives a square`);
    assert.match(h2, new RegExp(`${names[e.move.piece]} on ${e.move.from}`), `${set}/${p.id}: ${h2}`);
    const rest = s.rest();
    assert.deepEqual(rest.map(x => strip(x.san)), p.line.map(strip), `${set}/${p.id}: rest() differs from the line`);
    assert.equal(s.played.length, 0, 'rest() must not change the solver');
    const added = s.reveal();
    assert.deepEqual(added.map(x => strip(x.san)), p.line.map(strip));
    assert.ok(s.done);
  }
});

test('puzzles.json: sequence puzzles replay to their position; static ones describe well', () => {
  for (const { set, p } of ALL) {
    if (L.isSequence(p)) {
      const r = L.replay(L.startOf(p), p.moves);
      assert.ok(r.ok, `${set}/${p.id}: moves do not replay`);
      assert.equal(r.fens.length, p.moves.length);
      // The solving side is the side to move after the sequence.
      assert.equal(new Chess(r.fen).turn(), L.sideOf(p.fen));
      assert.ok(L.numberedLine(L.startOf(p), p.moves).length > 0);
    }
    const t = positionToText(p.fen);
    assert.match(t.words, /White: .*Black: .*to move\./, `${set}/${p.id}`);
    assert.equal(t.toMove, L.sideName(L.sideOf(p.fen)));
    assert.match(L.goalText(p.goal, L.sideOf(p.fen)), /^(White|Black) to play and (mate in [1-3]|win)$/);
  }
});

// ---------------------------------------------------------------- matcher edge cases

const BACK_RANK = '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1';

test('matching ignores check and mate marks on both sides', () => {
  for (const key of ['Rd8', 'Rd8#', 'Rd8+', 'Rd8#!']) {
    const s = new L.Solver({ fen: BACK_RANK, goal: 'mate1', tree: { [key]: {} }, line: [key] });
    assert.equal(s.options().length, 1, key);
    for (const typed of ['Rd8', 'Rd8#', 'Rd8+', 'rd8', 'd1d8', 'rook d8', 'Rook to d8 checkmate']) {
      const t = new L.Solver({ fen: BACK_RANK, goal: 'mate1', tree: { [key]: {} }, line: [key] });
      const r = typeMove(t, typed);
      assert.ok(r.ok, `${key} / ${typed}`);
      assert.equal(r.mine.san, 'Rd8#');
      assert.ok(t.done && t.chess.isCheckmate());
    }
  }
});

test('a mate that is not in the tree is accepted', () => {
  // m1 with two mates; the data lists only one.
  const fen = 'k7/2Q5/1K6/8/8/8/8/8 w - - 0 1';
  const s = new L.Solver({ fen, goal: 'mate1', tree: { 'Qb7#': {} }, line: ['Qb7#'] });
  const c = s.classify({ from: 'c7', to: 'c8' });
  assert.equal(c.kind, 'mate');
  const r = s.play({ from: 'c7', to: 'c8' });
  assert.ok(r.ok && r.done && r.kind === 'mate');
  assert.equal(r.mine.san, 'Qc8#');
  // Mate also ends a 'win' puzzle.
  const w = new L.Solver({ fen, goal: 'win', tree: { 'Qb7#': {} }, line: ['Qb7#'] });
  assert.ok(w.play({ from: 'c7', to: 'a7' }).done);
  // In a mate in 2, a direct mate on move one is accepted as well.
  const m2 = new L.Solver({ fen, goal: 'mate2', tree: { 'Qb8+': { reply: 'Kxb8', next: {} } }, line: ['Qb8+', 'Kxb8'] });
  assert.ok(m2.play({ from: 'c7', to: 'b7' }).done);
});

test('mate goals: another move that forces mate in time is accepted (engine); the defence holds out longest', () => {
  // Kg6 Kg8 Ra8# is the stored line; Kf7 Kh7 Rh1# mates in 2 as well.
  const p = { id: 'alt2', goal: 'mate2', level: 1, fen: '7k/8/5K2/8/8/8/8/R7 w - - 0 1',
    tree: { Kg6: { reply: 'Kg8', next: { 'Ra8#': {} } } }, line: ['Kg6', 'Kg8', 'Ra8#'] };
  assert.deepEqual(L.checkPuzzle(p, 'mate2'), []);
  let s = new L.Solver(p);
  assert.equal(s.classify(L.resolveSan(s.chess, 'Kf7')).kind, 'alt');
  let r = typeMove(s, 'Kf7');
  assert.equal(r.ok, true);
  assert.equal(r.kind, 'alt');
  assert.equal(r.reply.san, 'Kh7');
  assert.equal(r.done, false);
  assert.equal(s.movesLeft, 1);
  assert.equal(s.hint(1), 'Move your rook.');
  assert.equal(s.hint(2), 'Move the rook on a1.');
  const w = typeMove(s, 'Ra8');
  assert.equal(w.ok, false);
  assert.equal(w.kind, 'wrong');
  assert.equal(w.final, true);
  r = typeMove(s, 'Rh1');
  assert.equal(r.ok, true);
  assert.equal(r.done, true);
  assert.ok(s.chess.isCheckmate());
  assert.deepEqual(L.otherLine(p, s.played.map(x => x.san)), ['Kg6', 'Kg8', 'Ra8#']);
  assert.equal(L.otherLine(p, ['Kg6', 'Kg8', 'Ra8']), null, 'the main line itself (marks ignored)');
  // A move that only mates in 3 is not accepted for a mate in 2.
  s = new L.Solver(p);
  assert.equal(typeMove(s, 'Ra2').kind, 'wrong');
  // reveal() after an alternative finishes with the engine; rest() from the start is the main line.
  s = new L.Solver(p);
  typeMove(s, 'Kf7');
  s.reveal();
  assert.ok(s.chess.isCheckmate());
  assert.equal(s.steps, 2);
  assert.deepEqual(new L.Solver(p).rest().map(x => x.san), ['Kg6', 'Kg8', 'Ra8#']);
  // clone() replays the alternative the same way.
  s = new L.Solver(p);
  typeMove(s, 'Kf7');
  assert.deepEqual(s.clone().played.map(x => x.san), ['Kf7', 'Kh7']);
  // 'win' goals do not use the engine.
  s = new L.Solver({ ...p, goal: 'win', tree: { Kg6: {} }, line: ['Kg6'] });
  assert.equal(typeMove(s, 'Kf7').kind, 'wrong');
});

test('mate in 3 from every forcing first move: the defence makes it last, reveal() mates in time', () => {
  const fen = '7k/8/5K2/8/8/8/8/R7 w - - 0 1';
  const p = { id: 'alt3', goal: 'mate3', level: 1, fen, tree: { Kg6: { reply: 'Kg8', next: { 'Ra8#': {} } } }, line: ['Kg6', 'Kg8', 'Ra8#'] };
  const in2 = new Set(L.forcedMates(fen, 2)), in3 = L.forcedMates(fen, 3);
  assert.ok(in3.length > in2.size, 'there are moves that mate in exactly 3');
  for (const u of in3) {
    const s = new L.Solver(p);
    const r = s.play({ from: u.slice(0, 2), to: u.slice(2, 4) });
    assert.equal(r.ok, true, u);
    s.reveal();
    assert.ok(s.chess.isCheckmate(), u);
    assert.equal(s.steps, in2.has(u) ? 2 : 3, `${u}: ${s.played.map(x => x.san).join(' ')}`);
  }
  // A move that does not force mate within 3 is wrong.
  const s = new L.Solver(p);
  const legal = s.chess.moves({ verbose: true }).map(m => m.from + m.to);
  const loose = legal.find(u => !in3.includes(u));
  assert.ok(loose);
  assert.equal(s.play({ from: loose.slice(0, 2), to: loose.slice(2, 4) }).kind, 'wrong');
});

test('wrong legal moves: check, not mate, escape square, stalemate', () => {
  const s = new L.Solver({ fen: BACK_RANK, goal: 'mate1', tree: { 'Rd8#': {} }, line: ['Rd8#'] });
  const quiet = s.classify({ from: 'd1', to: 'd7' });
  assert.equal(quiet.kind, 'wrong');
  assert.equal(quiet.check, false);
  assert.equal(quiet.final, true);
  let f = L.wrongFeedback(quiet, 'w');
  assert.match(f.text, /^Rd7 is not mate\. It isn’t even a check\.$/);
  assert.equal(s.played.length, 0, 'a wrong move is not played');

  // Check but not mate: the reply that escapes is named.
  const fen = '6k1/6pp/8/8/8/8/5PPP/3R2K1 w - - 0 1'; // f7 empty: the king can step to f7
  const t = new L.Solver({ fen, goal: 'mate1', tree: { 'Rd7': {} }, line: ['Rd7'] });
  const chk = t.classify({ from: 'd1', to: 'd8' });
  assert.equal(chk.kind, 'wrong');
  assert.ok(chk.check && chk.final);
  assert.equal(chk.escape, 'Kf7');
  f = L.wrongFeedback(chk, 'w');
  assert.equal(f.text, 'Rd8+ is check, but not mate: Black can answer Kf7.');
  assert.match(f.say, /King f7/);

  // Not the final step of a mate in 2: no "not mate" talk, and nothing about checks (the
  // solution may be a quiet move): the answer that stops the mate.
  const m2 = new L.Solver({ fen: '3r2k1/5ppp/8/8/8/8/4RPPP/4R1K1 w - - 0 1', goal: 'mate2',
    tree: { 'Re8+': { reply: 'Rxe8', next: { 'Rxe8#': {} } } }, line: ['Re8+', 'Rxe8', 'Rxe8#'] });
  const w1 = m2.classify({ from: 'e2', to: 'e7' });
  assert.equal(w1.kind, 'wrong');
  assert.equal(w1.final, false);
  assert.equal(L.wrongFeedback(w1, 'w').text, 'After Re7, Black plays Rf8 and there is no mate next move.');

  // Stalemate is called out.
  const sm = new L.Solver({ fen: 'k7/8/1K6/8/8/8/8/2Q5 w - - 0 1', goal: 'mate1', tree: { 'Qc8#': {} }, line: ['Qc8#'] });
  const st = sm.classify({ from: 'c1', to: 'c7' });
  assert.equal(st.kind, 'wrong');
  assert.ok(st.stalemate);
  assert.match(L.wrongFeedback(st, 'w').text, /stalemate/);

  // Black to move: the other side is White.
  const b = new L.Solver({ fen: '6k1/8/8/8/8/8/2r3PP/7K b - - 0 1', goal: 'mate1', tree: { 'Rc1#': {} }, line: ['Rc1#'] });
  const bw = b.classify({ from: 'c2', to: 'c8' });
  assert.equal(bw.kind, 'wrong');
  assert.match(L.wrongFeedback(bw, 'b').text, /^Rc8 /);
  const bc = new L.Solver({ fen: '6k1/8/8/8/8/8/2r4P/7K b - - 0 1', goal: 'mate1', tree: { 'Rc8': {} }, line: ['Rc8'] });
  const bcc = bc.classify({ from: 'c2', to: 'c1' });
  assert.equal(bcc.kind, 'wrong'); // g2 is free: Kg2 escapes
  assert.equal(L.wrongFeedback(bcc, 'b').text, 'Rc1+ is check, but not mate: White can answer Kg2.');
});

test('wrong moves before the last one: the defender’s answer, true and with no word about the solution', () => {
  const play = (p, sans) => { const s = new L.Solver(p); for (const san of sans) assert.ok(typeMove(s, san).ok, san); return s; };
  const say = (s, typed) => {
    const r = s.classify(parseMove(s.chess, typed).move);
    assert.equal(r.kind, 'wrong', typed);
    return L.wrongFeedback(r, s.side);
  };
  // Mate in 2, solved by the quiet Kc6 (8/8/3K4/k7/7R/8/8/8 w): every reply, the only reply, a draw.
  const kc6 = { fen: '8/8/3K4/k7/7R/8/8/8 w - - 13 76', goal: 'mate2', tree: { Kc6: { reply: 'Ka6', next: { 'Ra4#': {} } } }, line: ['Kc6', 'Ka6', 'Ra4#'] };
  let f = say(new L.Solver(kc6), 'Kd5');
  assert.equal(f.text, 'After Kd5, whatever Black plays, there is no mate next move.');
  assert.equal(f.say, 'Not the solution. Whatever Black plays, there is no mate next move.');
  assert.equal(say(new L.Solver(kc6), 'Kc5').text, 'After Kc5, Black plays Ka6 and there is no mate next move.');
  f = say(new L.Solver(kc6), 'Rb4');
  assert.equal(f.text, 'After Rb4, Black plays Kxb4 and the game is drawn.');
  assert.equal(f.say, 'Not the solution. Black answers King takes b4, and the game is drawn.');
  // A check that lets the king take the queen: bare kings and a bishop.
  const kg6 = { fen: '3b1k2/8/4Q3/5K2/8/8/8/8 w - - 37 121', goal: 'mate2', tree: { Kg6: { reply: 'Ba5', next: { 'Qf7#': {} } } }, line: ['Kg6', 'Ba5', 'Qf7#'] };
  assert.equal(say(new L.Solver(kg6), 'Qf7').text, 'After Qf7+, Black plays Kxf7 and the game is drawn.');
  // A move that lets the other side mate.
  const smothered = { fen: 'r4r1k/pp1b2pp/1qpp3N/8/2Q5/2P5/PP3PPP/R5K1 w - - 0 1', goal: 'mate2',
    tree: { 'Qg8+': { reply: 'Rxg8', next: { 'Nf7#': {} } } }, line: ['Qg8+', 'Rxg8', 'Nf7#'] };
  f = say(new L.Solver(smothered), 'Kf1');
  assert.equal(f.text, 'After Kf1, Black mates with Qxf2#.');
  assert.equal(f.say, 'Not the solution. Black answers Queen takes f2, checkmate.');
  // Mate in 3, first move and second move.
  const reti = { fen: 'rnb1kb1r/pp3ppp/2p5/4q3/4n3/3Q4/PPPB1PPP/2KR1BNR w kq - 0 9', goal: 'mate3',
    tree: { 'Qd8+': { reply: 'Kxd8', next: { 'Bg5+': { reply: 'Kc7', next: { 'Bd8#': {} } } } } }, line: ['Qd8+', 'Kxd8', 'Bg5+', 'Kc7', 'Bd8#'] };
  assert.equal(say(new L.Solver(reti), 'Qd4').text, 'After Qd4, Black plays Qxd4 and there is no forced mate in the two moves left.');
  assert.equal(say(new L.Solver(reti), 'Bg5').text, 'After Bg5, Black plays Qxg5+ and there is no forced mate in the two moves left.');
  assert.equal(say(play(reti, ['Qd8+']), 'Bb4').text, 'After Bb4+, whatever Black plays, there is no mate next move.');
  // 'Win' goals: only that another move is much stronger (true by checkWin in tools/verify-data.mjs).
  const bb = { fen: 'r1b1kbnr/pppp1Npp/8/6q1/2BnP3/8/PPPP1PPP/RNBQK2R b KQkq - 0 5', goal: 'win', tree: { Qxg2: {} }, line: ['Qxg2'] };
  f = say(new L.Solver(bb), 'Nf6');
  assert.equal(f.text, 'Nf6 isn’t the solution: there is a much stronger move.');
  assert.equal(f.say, 'Not the solution. There is a much stronger move.');
  // The text depends on the position and the move only, never on the solution: the same move
  // gets the same words whichever move the tree holds.
  for (const [p, typed, other] of [[kc6, 'Kd5', 'Kc7'], [smothered, 'Kf1', 'Qc5'], [reti, 'Qd4', 'Qb5']]) {
    const t = say(new L.Solver(p), typed).text;
    assert.equal(say(new L.Solver({ ...p, tree: { [other]: {} }, line: [other] }), typed).text, t);
  }
  // refutation() outside the moves it knows about.
  const after = new Chess(kc6.fen);
  after.move('Kd5');
  assert.equal(L.refutation(after, 1), null);
  assert.equal(L.refutation(after, 5), null);
});

test('puzzles.json (sample): what wrong moves before the last one are told is true (brute force)', async () => {
  const V = await import('../tools/verify-data.mjs');
  const NUM = ['no', 'one', 'two', 'three'];
  // Every third mate in 2 or 3 of the data; a wrong check, capture and quiet move each (first in
  // chess.js order), at the first move.
  const list = ALL.filter(({ p }) => p.goal === 'mate2' || p.goal === 'mate3').filter((x, i) => i % 3 === 0);
  assert.ok(list.length >= 30, `${list.length} puzzles`);
  let n = 0;
  for (const { set, p } of list) {
    const s = new L.Solver(p);
    const legal = s.chess.moves({ verbose: true });
    const firstWrong = ok => legal.find(m => ok(m) && s.classify(m).kind === 'wrong');
    const pick = [firstWrong(m => m.san.includes('+')), firstWrong(m => m.captured && !m.san.includes('+')),
      firstWrong(m => !m.captured && !m.san.includes('+'))].filter(Boolean);
    for (const m of pick) {
      const where = `${set}/${p.id} ${m.san}`;
      const res = s.classify(m);
      const f = L.wrongFeedback(res, s.side);
      const left = s.movesLeft - 1;
      const other = L.sideName(L.otherSide(s.side));
      // Nothing about checks, except in the words of the named reply when that reply checks.
      assert.ok(!/check/i.test(f.text), `${where}: ${f.text}`);
      assert.ok(res.refute, `${where}: no answer found`);
      assert.ok(!/check/i.test(f.say.replace(sanToWords(res.refute.san), '')), `${where}: ${f.say}`);
      const after = new Chess(s.fen);
      after.move(m.san);
      const noMate = c => !V.attackerMates(c, left);
      const noMateText = left === 1 ? 'there is no mate next move' : `there is no forced mate in the ${NUM[left]} moves left`;
      let g;
      if ((g = new RegExp(`^After ${esc(m.san)}, whatever ${other} plays, ${noMateText}\\.$`).exec(f.text))) {
        // Brute force over every reply (mate in 3 checks two of them: a full sweep takes too long).
        const replies = after.moves();
        assert.ok(replies.length > 1, where);
        for (const r of left === 1 ? replies : replies.slice(0, 2)) {
          after.move(r);
          assert.ok(noMate(after), `${where}: after ${r} there is a mate in ${left}`);
          after.undo();
        }
      } else if ((g = new RegExp(`^After ${esc(m.san)}, ${other} mates with (\\S+)\\.$`).exec(f.text))) {
        after.move(g[1]);
        assert.ok(after.isCheckmate(), where);
      } else if ((g = new RegExp(`^After ${esc(m.san)}, ${other} plays (\\S+) and the game is drawn\\.$`).exec(f.text))) {
        after.move(g[1]);
        assert.ok(after.isDraw(), where);
      } else if ((g = new RegExp(`^After ${esc(m.san)}, ${other} plays (\\S+) and ${noMateText}\\.$`).exec(f.text))) {
        after.move(g[1]);
        assert.ok(!after.isGameOver() && noMate(after), `${where}: after ${g[1]} there is a mate in ${left}`);
      } else assert.fail(`${where}: unexpected text ${f.text}`);
      n++;
    }
  }
  assert.ok(n >= 60, `${n} moves checked`);
});

const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// ---------------------------------------------------------------- the cost of a wrong move

test('fenAfter() plays every kind of move the way chess.js does', () => {
  // The FEN chess.js gives after the move; chess.js leaves out an en passant square no pawn can
  // use, fenAfter gives it after every double step (the same position).
  const same = (fen, m, where) => {
    const mine = L.fenAfter(fen, m.from + m.to + (m.promotion || '')).split(' '), ref = m.after.split(' ');
    for (const i of [0, 1, 2, 4, 5]) assert.equal(mine[i], ref[i], `${where}: ${m.san} field ${i}: ${mine.join(' ')} / ${m.after}`);
    if (mine[3] !== ref[3]) assert.ok(ref[3] === '-' && m.flags.includes('b'), `${where}: ${m.san} en passant ${mine[3]} / ${ref[3]}`);
  };
  const special = [
    'r3k2r/pppppppp/8/8/8/8/PPPPPPPP/R3K2R w KQkq - 0 1',     // castling both ways, both sides
    'r3k2r/pppppppp/8/8/8/8/PPPPPPPP/R3K2R b KQkq - 5 9',
    'r3k2r/1ppppppp/8/8/8/8/1PPPPPPP/R3K2R w KQkq - 0 1',     // rooks take rooks on a1/a8: rights go
    'r3k2r/1ppppppp/8/8/8/8/1PPPPPPP/R3K2R b KQkq - 0 1',
    '4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 1',                     // en passant
    '4k3/8/8/8/3Pp3/8/8/4K3 b - d3 0 1',
    '1n2k3/P7/8/8/8/8/7p/4K1N1 w - - 0 1',                    // promotions, with and without a capture
    '1n2k3/P7/8/8/8/8/7p/4K1N1 b - - 3 40',
    'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
  ];
  for (const fen of special) for (const m of new Chess(fen).moves({ verbose: true })) same(fen, m, fen);
  // Every legal move of every puzzle position.
  let n = 0;
  for (const { set, p } of ALL) {
    const c = new Chess(p.fen);
    for (const m of c.moves({ verbose: true })) { same(c.fen(), m, `${set}/${p.id}`); n++; }
  }
  assert.ok(n > 5000, `${n} moves`);
});

test('a move before the last one is accepted exactly when the engine finds it forces mate in time', async () => {
  const { mateMoves } = await import('../src/lib/engine.js');
  // Positions with many ways to mate: mate-in-one positions played as a mate in 2, mate-in-two
  // positions as a mate in 3. No tree, so every accepted move is a mate or an 'alt'.
  const cases = [
    ...DATA.sets.mate1.filter((p, i) => i % 4 === 0).map(p => [p, 'mate2']),
    ...DATA.sets.mate2.filter((p, i) => i % 16 === 0).map(p => [p, 'mate3']),
  ];
  let alt = 0, wrong = 0;
  for (const [p, goal] of cases) {
    const forced = new Set(mateMoves(p.fen, L.mateIn(goal)));
    const s = new L.Solver({ ...p, goal, tree: {}, line: [] });
    for (const m of s.chess.moves({ verbose: true })) {
      const u = m.from + m.to + (m.promotion || '');
      const r = s.classify(m);
      assert.equal(r.kind === 'mate' || r.kind === 'alt', forced.has(u), `${p.id} as ${goal}: ${m.san} is ${r.kind}`);
      if (r.kind === 'alt') alt++;
      if (r.kind === 'wrong') {
        wrong++;
        if (!r.stalemate) assert.ok(r.refute?.san, `${p.id} as ${goal}: ${m.san} has no answer`);
      }
    }
  }
  assert.ok(alt > 25 && wrong > 500, `${alt} alt, ${wrong} wrong`);
});

test('a wrong move costs one chess.js move list for the position, not one per reply', () => {
  // The game finish with the most replies after a wrong move (44 after Rb8): before, the answer was
  // found by playing every reply in chess.js (which builds every legal move with its SAN and FENs
  // to play one) and searching each for mate in two: 250-630 ms per wrong move in Chromium with
  // the CPU slowed down 4x. Now the engine lists the replies, fenAfter plays them, and the search
  // stops early.
  const p = DATA.sets.games.find(x => x.id === 'gm-1x5xv4b') || ALL.find(({ p }) => p.goal === 'mate2').p;
  const s = new L.Solver(p);
  const proto = Chess.prototype, orig = { moves: proto.moves, move: proto.move };
  const calls = { moves: 0, move: 0 };
  proto.moves = function (...a) { calls.moves++; return orig.moves.apply(this, a); };
  proto.move = function (...a) { calls.move++; return orig.move.apply(this, a); };
  let texts;
  try {
    const legal = s.chess.moves({ verbose: true });
    calls.moves = 0;
    const wrong = legal.filter(m => !p.tree[m.san] && !m.san.endsWith('#')).slice(0, 8);
    texts = wrong.map(m => {
      const r = s.classify(m);
      assert.equal(r.kind, 'wrong', m.san);
      return L.wrongFeedback(r, s.side).text;
    });
  } finally { Object.assign(proto, orig); }
  // One move list for the puzzle position (kept for the next try), one move to spell each answer.
  assert.equal(calls.moves, 1, JSON.stringify(calls));
  assert.ok(calls.move <= texts.length, JSON.stringify(calls));
  for (const t of texts) assert.match(t, /^After \S+, (whatever (White|Black) plays|(White|Black) (plays|mates with) \S+)/, t);
});

test('forcedMates() keeps the positions used most recently', () => {
  // The cache holds 1000 results and lets the least recently used go first. The same array comes
  // back while a result is kept.
  const fen = i => `7k/8/6K1/8/8/8/8/R7 w - - ${i} 1`;
  const kept = L.forcedMates(fen(0), 1), dropped = L.forcedMates(fen(1), 1);
  assert.deepEqual(kept, ['a1a8']);
  for (let i = 2; i < 1100; i++) {
    L.forcedMates(fen(i), 1);
    if (i % 100 === 0) assert.equal(L.forcedMates(fen(0), 1), kept, `still kept at ${i}`);
  }
  assert.equal(L.forcedMates(fen(0), 1), kept);
  assert.notEqual(L.forcedMates(fen(1), 1), dropped, 'the oldest result went');
  assert.deepEqual(L.forcedMates(fen(1), 1), dropped);
});

test('solvedIn() counts only puzzles still in the set', () => {
  const list = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  assert.equal(L.solvedIn(list, { a: 1, c: 2 }), 2);
  assert.equal(L.solvedIn(list, { a: 1, gone: 2, 'm1-026axbg': 3 }), 1, 'ids no longer in the set do not count');
  assert.equal(L.solvedIn(list, {}), 0);
  assert.equal(L.solvedIn(list, null), 0);
  assert.equal(L.solvedIn([], { a: 1 }), 0);
  assert.equal(L.solvedIn(DATA.sets.mate1, Object.fromEntries(DATA.sets.mate1.map(p => [p.id, 1]))), DATA.sets.mate1.length);
});

test('usable() is cheap enough for the set list; playable() checks the moves when a puzzle opens', () => {
  const good = { id: 'x', fen: BACK_RANK, goal: 'mate1', level: 1, tree: { 'Rd8#': {} }, line: ['Rd8#'] };
  assert.ok(L.usable(good));
  assert.ok(L.playable(good));
  // A tree whose moves are not legal there passes the cheap check, not the full one.
  const illegal = { ...good, tree: { 'Qh5#': {}, 'Rd9': {} } };
  assert.ok(L.usable(illegal));
  assert.ok(!L.playable(illegal));
  // Bad shapes fail both.
  for (const bad of [null, 'x', [], { ...good, id: '' }, { ...good, id: 7 }, { ...good, fen: 'nonsense' },
    { ...good, fen: undefined }, { ...good, tree: {} }, { ...good, tree: { ' ': {} } }, { ...good, tree: ['Rd8#'] }, { ...good, tree: undefined }]) {
    assert.equal(L.usable(bad), false, JSON.stringify(bad));
    assert.equal(L.playable(bad), false, JSON.stringify(bad));
  }
  // The set list runs usable() over every puzzle: no chess.js move generation, which is what
  // took about a second on the first visit (chess.js builds every legal move with its FENs).
  const orig = Chess.prototype.moves;
  let calls = 0;
  Chess.prototype.moves = function (...a) { calls++; return orig.apply(this, a); };
  try {
    for (const { set, p } of ALL) assert.ok(L.usable(p), `${set}/${p.id}`);
  } finally { Chess.prototype.moves = orig; }
  assert.equal(calls, 0);
  for (const { set, p } of ALL) assert.ok(L.playable(p), `${set}/${p.id}`);
});

test('illegal moves are classified as illegal and never played', () => {
  const s = new L.Solver({ fen: BACK_RANK, goal: 'mate1', tree: { 'Rd8#': {} }, line: ['Rd8#'] });
  assert.equal(s.classify({ from: 'd1', to: 'e2' }).kind, 'illegal');
  assert.equal(s.classify({ from: 'e4', to: 'e5' }).kind, 'illegal');
  assert.equal(s.play({ from: 'g1', to: 'g2' }).ok, false);
  assert.equal(s.played.length, 0);
  assert.equal(s.classify(null).kind, 'illegal');
});

test('replies, the next tree level and the moves still to make', () => {
  const p = { fen: '3r2k1/5ppp/8/8/8/8/4RPPP/4R1K1 w - - 0 1', goal: 'mate2',
    tree: { 'Re8+': { reply: 'Rxe8', next: { 'Rxe8#': {} } } }, line: ['Re8+', 'Rxe8', 'Rxe8#'] };
  const s = new L.Solver(p);
  assert.equal(s.movesLeft, 2);
  assert.equal(s.finalStep, false);
  const r = s.play({ from: 'e2', to: 'e8' });
  assert.ok(r.ok && !r.done);
  assert.equal(r.mine.san, 'Re8+');
  assert.equal(r.mine.by, 'me');
  assert.equal(r.reply.san, 'Rxe8');
  assert.equal(r.reply.by, 'them');
  assert.equal(s.movesLeft, 1);
  assert.ok(s.finalStep);
  assert.equal(L.goalText(p.goal, s.side, s.movesLeft), 'White to play and mate in 1');
  assert.equal(s.hint(1), 'Move your rook.');
  assert.equal(s.hint(2), 'Move the rook on e1.');
  const r2 = s.play({ from: 'e1', to: 'e8' });
  assert.ok(r2.ok && r2.done);
  assert.equal(r2.mine.san, 'Rxe8#');
  assert.deepEqual(s.played.map(x => x.san), ['Re8+', 'Rxe8', 'Rxe8#']);
  assert.equal(s.play({ from: 'g1', to: 'f1' }).kind, 'done');
});

test('alternative branches: expected() follows the branch the learner chose', () => {
  // Two first moves; the main line uses the first.
  const p = { fen: '7k/R7/6K1/8/8/8/8/8 w - - 0 1', goal: 'mate2',
    tree: { 'Rb7': { reply: 'Kg8', next: { 'Rb8#': {} } }, 'Rc7': { reply: 'Kg8', next: { 'Rc8#': {} } } },
    line: ['Rb7', 'Kg8', 'Rb8#'] };
  const s = new L.Solver(p);
  assert.equal(s.expected().move.san, 'Rb7');
  assert.ok(s.play({ from: 'a7', to: 'c7' }).ok);
  assert.equal(s.onLine, false);
  assert.equal(s.expected().move.san, 'Rc8#');
  assert.deepEqual(s.rest().map(x => x.san), ['Rc8#']);
  // Any mate at the end is fine, in the tree or not.
  assert.equal(s.classify({ from: 'c7', to: 'c8' }).kind, 'tree');
  const t = s.clone();
  assert.deepEqual(t.played.map(x => x.san), ['Rc7', 'Kg8']);
});

test('promotions and castling keys', () => {
  // e8=Q is mate, e8=N is not.
  const fen = '6k1/4P3/6K1/8/8/8/8/8 w - - 0 1';
  const s = new L.Solver({ fen, goal: 'mate1', tree: { 'e8=Q#': {} }, line: ['e8=Q#'] });
  assert.equal(s.classify({ from: 'e7', to: 'e8' }).kind, 'tree', 'no piece given = queen');
  assert.equal(s.classify({ from: 'e7', to: 'e8', promotion: 'q' }).kind, 'tree');
  assert.equal(s.classify({ from: 'e7', to: 'e8', promotion: 'n' }).kind, 'wrong');
  assert.ok(typeMove(new L.Solver({ fen, goal: 'mate1', tree: { 'e8Q': {} }, line: ['e8Q'] }), 'e8=Q').ok);
  assert.ok(typeMove(new L.Solver({ fen, goal: 'mate1', tree: { 'e8=Q': {} }, line: ['e8=Q'] }), 'e8').ok);
  // Castling: O-O and 0-0 in the data, the king move in the input.
  const cf = 'r4rk1/5ppp/8/8/8/8/5PPP/4K2R w K - 0 1';
  for (const key of ['O-O', '0-0', 'O-O+']) {
    const c = new L.Solver({ fen: cf, goal: 'win', tree: { [key]: {} }, line: [key] });
    assert.equal(c.options().length, 1, key);
    assert.ok(typeMove(c, 'O-O').ok, key);
    assert.ok(typeMove(new L.Solver({ fen: cf, goal: 'win', tree: { [key]: {} }, line: [key] }), 'e1g1').ok, key);
  }
  // Over-disambiguated SAN in the data.
  const nd = new Chess('4k3/8/8/8/8/8/8/1N2K3 w - - 0 1');
  assert.equal(L.resolveSan(nd, 'Nbd2').san, 'Nd2');
  assert.equal(L.resolveSan(nd, 'Nb1d2').san, 'Nd2');
  assert.equal(L.resolveSan(nd, 'Nf3'), null);
  assert.equal(L.resolveSan(nd, ''), null);
  assert.equal(L.resolveSan(nd, null), null);
});

test('broken trees never crash the solver', () => {
  const fen = BACK_RANK;
  // reply that is illegal, and a reply without next
  let s = new L.Solver({ fen, goal: 'win', tree: { 'Rd7': { reply: 'Ke2' } }, line: ['Rd7'] });
  let r = s.play({ from: 'd1', to: 'd7' });
  assert.ok(r.ok && r.done && r.broken);
  s = new L.Solver({ fen, goal: 'win', tree: { 'Rd7': { reply: 'h6' } }, line: ['Rd7'] });
  r = s.play({ from: 'd1', to: 'd7' });
  assert.ok(r.ok && r.done && r.broken && r.reply.san === 'h6');
  // missing tree and line: a 'win' puzzle has nothing to offer; a mate puzzle falls back on the engine
  s = new L.Solver({ fen, goal: 'win' });
  assert.equal(s.expected(), null);
  assert.equal(s.hint(1), '');
  assert.deepEqual(s.reveal(), []);
  assert.ok(s.done);
  s = new L.Solver({ fen, goal: 'mate1' });
  assert.equal(s.expected().move.san, 'Rd8#');
  assert.equal(s.hint(1), 'Move your rook.');
  assert.deepEqual(s.reveal().map(x => x.san), ['Rd8#']);
  assert.ok(s.done && s.chess.isCheckmate());
  assert.ok(L.checkPuzzle({ id: 'x', fen, goal: 'mate1', level: 1, tree: {}, line: [] }, 'mate1').length > 0);
  assert.ok(L.checkPuzzle({ id: 'x', fen: 'nonsense', goal: 'mate1', level: 1, tree: {}, line: [] }, 'mate1').length > 0);
  assert.deepEqual(L.checkPuzzle({ id: 'x', fen, goal: 'mate1', level: 1, tree: { 'Rd8#': {} }, line: ['Rd8#'] }, 'mate1'), []);
  // checkPuzzle catches a leaf without mate, a missing title and a wrong move count
  assert.match(L.checkPuzzle({ id: 'x', fen, goal: 'mate1', level: 1, tree: { 'Rd7': {} }, line: ['Rd7'] }, 'mate1').join(), /leaf without mate/);
  assert.match(L.checkPuzzle({ id: 'x', fen, goal: 'mate1', level: 1, tree: { 'Rd8#': {} }, line: ['Rd8#'] }, 'patterns').join(), /missing title/);
  assert.match(L.checkPuzzle({ id: 'x', fen, goal: 'mate2', level: 1, tree: { 'Rd8#': {} }, line: ['Rd8#'] }, 'mate1').join(), /mates in 1/);
  assert.match(L.checkPuzzle({ id: 'x', fen, goal: 'mate1', level: 4, tree: { 'Rd8#': {} }, line: ['Rd8#'] }, 'mate1').join(), /bad level/);
  // sequence puzzles: the moves must lead to fen
  const seq = { id: 's', fen: 'r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4', goal: 'mate1', level: 1, title: 'T',
    moves: ['e4', 'e5', 'Bc4', 'Nc6', 'Qh5', 'Nf6'], tree: { 'Qxf7#': {} }, line: ['Qxf7#'] };
  assert.deepEqual(L.checkPuzzle(seq, 'traps'), []);
  assert.match(L.checkPuzzle({ ...seq, moves: ['e4', 'e5', 'Bc4', 'Nc6', 'Qh5', 'Nf6', 'a3'] }, 'traps').join(), /not in fen|illegal/);
  assert.match(L.checkPuzzle({ ...seq, moves: ['e4', 'e5', 'Bc4', 'Nc6', 'Qh5', 'Ke7'] }, 'traps').join(), /not in fen/);
});

// ---------------------------------------------------------------- texts, numbering, sets

test('goal texts and level labels', () => {
  assert.equal(L.goalText('mate2', 'w'), 'White to play and mate in 2');
  assert.equal(L.goalText('mate1', 'b'), 'Black to play and mate in 1');
  assert.equal(L.goalText('mate3', 'w', 1), 'White to play and mate in 1');
  assert.equal(L.goalText('win', 'b'), 'Black to play and win');
  assert.equal(L.goalShort('mate3'), 'Mate in 3');
  assert.equal(L.goalShort('win'), 'Win');
  assert.equal(L.mateIn('win'), null);
  assert.equal(L.levelsLabel([1, 2, 3]), 'Levels 1–3');
  assert.equal(L.levelsLabel([1, 3]), 'Levels 1 and 3');
  assert.equal(L.levelsLabel([2]), 'Level 2');
  assert.equal(L.levelsLabel([1, 2]), 'Levels 1 and 2');
  assert.equal(L.levelsLabel([]), '');
  assert.deepEqual(L.levelsOf([{ level: 3 }, { level: 1 }, { level: 3 }, { level: 9 }]), [1, 3]);
});

test('move numbering from any start, numbered and spoken lines', () => {
  const start = L.STANDARD_START;
  assert.equal(L.moveLabel(start, 0, 'e4'), '1. e4');
  assert.equal(L.moveLabel(start, 1, 'e5'), '1… e5');
  assert.equal(L.moveLabel(start, 4, 'Qh5'), '3. Qh5');
  assert.equal(L.numberedLine(start, ['e4', 'e5', 'Bc4', 'Nc6', 'Qh5']), '1. e4 e5 2. Bc4 Nc6 3. Qh5');
  const bfen = '6k1/8/8/8/8/8/2r3PP/7K b - - 0 12';
  assert.equal(L.numberedLine(bfen, ['Rc1#']), '12… Rc1#');
  assert.equal(L.numberedLine(bfen, ['Rc8', 'g4', 'Rc1#']), '12… Rc8 13. g4 Rc1#');
  assert.deepEqual([3, 19, 14].map(n => L.sidesText(start, n)), ['2 for White, 1 for Black', '10 for White, 9 for Black', '7 for each side']);
  assert.equal(L.sidesText(bfen, 3), '2 for Black, 1 for White');
  assert.deepEqual(L.movePairs(bfen, ['Rc8', 'g4']), [{ num: 12, w: null, b: { san: 'Rc8', ply: 0 } }, { num: 13, w: { san: 'g4', ply: 1 }, b: null }]);
  assert.equal(L.spokenLine(start, ['e4', 'e5', 'Nf3']), '1. e4. e5. 2. Knight f3.');
  assert.equal(L.spokenLine(bfen, ['Rc1#']), '12. Rook c1, checkmate.');
  assert.ok(L.isStandardStart(start));
  assert.ok(L.isStandardStart('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'));
  assert.ok(!L.isStandardStart(bfen));
  assert.ok(!L.isStandardStart('garbage'));
  const r = L.replay(start, ['e4', 'e5', 'Bc4', 'Nc6', 'Qh5', 'Nf6']);
  assert.ok(r.ok);
  assert.equal(r.fen, 'r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4');
  assert.equal(L.replay(start, ['e4', 'e4']).error.ply, 1);
});

test('set navigation: first, next, previous and filters', () => {
  const list = [
    { id: 'a', level: 1 }, { id: 'b', level: 2 }, { id: 'c', level: 1 }, { id: 'd', level: 3 }, { id: 'e', level: 1 },
  ];
  const solved = { a: 1, c: 1 };
  assert.equal(L.firstIndex(list, {}, solved), 1);
  assert.equal(L.firstIndex(list, { level: 1 }, solved), 4);
  assert.equal(L.firstIndex(list, { level: 1 }, { a: 1, c: 1, e: 1 }), 0, 'all solved: the first that fits');
  assert.equal(L.firstIndex([], {}, {}), -1);
  assert.equal(L.nextIndex(list, 1, {}, solved), 3);
  assert.equal(L.nextIndex(list, 4, {}, solved), 1, 'wraps round');
  assert.equal(L.nextIndex(list, 0, { level: 1 }, solved), 4);
  assert.equal(L.nextIndex(list, 4, { level: 1 }, solved), 0, 'no other unsolved level-1 puzzle: the next level-1 one');
  assert.equal(L.nextIndex(list, 4, { level: 1, unsolved: true }, solved), -1);
  assert.equal(L.nextIndex([{ id: 'x', level: 1 }], 0, {}, {}), -1);
  assert.deepEqual(L.filteredIndices(list, { level: 1, unsolved: true }, solved), [4]);
  assert.deepEqual(L.filteredIndices(list, {}, solved), [0, 1, 2, 3, 4]);
  assert.equal(L.stepIndex(list, 2, 1, { level: 1 }, solved), 4);
  assert.equal(L.stepIndex(list, 2, -1, { level: 1 }, solved), 0);
  assert.equal(L.stepIndex(list, 0, -1, {}, solved), -1);
  assert.equal(L.stepIndex(list, 1, 1, { level: 1 }, solved), 2, 'from outside the filter: the next one inside');
  assert.equal(L.stateOf('a', { solved: { a: 1 }, tried: { a: 1 } }), 'solved');
  assert.equal(L.stateOf('b', { solved: {}, tried: { b: 1 } }), 'tried');
  assert.equal(L.stateOf('c', { solved: {}, tried: {} }), 'new');
});

test('typed commands', () => {
  assert.equal(L.parseCommand('hint'), 'hint');
  assert.equal(L.parseCommand(' Peek. '), 'peek');
  assert.equal(L.parseCommand('read aloud'), 'read');
  assert.equal(L.parseCommand('show solution'), 'solution');
  assert.equal(L.parseCommand('I give up'), 'solution');
  assert.equal(L.parseCommand('pieces'), 'pieces');
  assert.equal(L.parseCommand('replay the moves'), 'replay');
  for (const move of ['e4', 'Nf3', 'knight to f3', 'Qxf7#', 'O-O', 'h4', 'Rd8']) assert.equal(L.parseCommand(move), null, move);
  // and the command words are not moves
  const c = new Chess();
  for (const w of ['hint', 'peek', 'read', 'solution', 'pieces', 'replay']) assert.equal(parseMove(c, w).ok, false, w);
});

// ---------------------------------------------------------------- styles

// The tick on a solved cell (a rotated box drawn with two of its borders) must not touch the
// number, also with three digits in the narrowest cell, nor the cell's rounded edge. Computed
// from puzzles.css: the whole rotated box must lie above the line box the number sits in (so no
// font can put a digit under it) and inside the edge with a pixel to spare.
test('puzzles.css: the tick of a solved cell stays above the number and inside the edge', () => {
  const css = fs.readFileSync(new URL('../src/css/puzzles.css', import.meta.url), 'utf8');
  const rule = sel => {
    const i = css.indexOf(`${sel}{`);
    assert.ok(i >= 0, `rule ${sel}`);
    return css.slice(i + sel.length + 1, css.indexOf('}', i));
  };
  const decl = (body, prop) => {
    const m = body.match(new RegExp(`(?:^|[;{\\s])${prop}:([^;]+)`));
    assert.ok(m, prop);
    return m[1].trim();
  };
  const px = s => { if (s === '0') return 0; const m = /^([\d.]+)px$/.exec(s); assert.ok(m, `${s} in px`); return +m[1]; };
  const cell = rule('#v-puzzles .pz-cell'), solved = rule('#v-puzzles .pz-cell.solved');
  const tick = rule('#v-puzzles .pz-cell.solved::after');

  const minH = px(decl(cell, 'min-height')), radius = px(decl(cell, 'border-radius'));
  const pad = decl(cell, 'padding').split(/\s+/).map(px), padBottom = pad[2] ?? pad[0];
  const [, size, lh] = /(\d+)px\/([\d.]+)/.exec(decl(cell, 'font')).map(Number);
  const edge = px(decl(solved, 'border').split(/\s+/)[0]);
  assert.equal(decl(tick, 'position'), 'absolute');
  assert.equal(decl(tick, 'transform'), 'rotate(45deg)');
  const [bt, br, bb, bl] = decl(tick, 'border-width').split(/\s+/).map(px);
  // Pseudo-elements keep content-box (base.css sets border-box with *, which does not reach them).
  const w = px(decl(tick, 'width')) + bl + br, h = px(decl(tick, 'height')) + bt + bb;
  // From the cell's top right corner: x to the left, y down. Rotated about the box's centre.
  const cx = edge + px(decl(tick, 'right')) + w / 2, cy = edge + px(decl(tick, 'top')) + h / 2;
  const c45 = Math.SQRT1_2;
  const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sy]) => {
    const dx = sx * w / 2, dy = sy * h / 2;    // screen axes: x right, y down
    return { x: cx - (dx * c45 - dy * c45), y: cy + (dx * c45 + dy * c45) };
  });

  // The number: one line of size*lh px, centred in the content box (the level dots are absolute).
  const lineTop = edge + (minH - 2 * edge - padBottom - size * lh) / 2;
  const bottom = Math.max(...corners.map(p => p.y));
  assert.ok(bottom + 1 <= lineTop, `tick ends at ${bottom.toFixed(2)}px, the number's line starts at ${lineTop}px`);

  // Inside the padding box, whose corner is rounded with radius - edge, with 1px to spare.
  const inner = radius - edge;
  for (const p of corners) {
    assert.ok(p.x >= edge + 1 && p.y >= edge + 1, `tick corner ${p.x.toFixed(2)},${p.y.toFixed(2)} on the edge`);
    if (p.x < radius && p.y < radius) {
      const d = Math.hypot(radius - p.x, radius - p.y);
      assert.ok(d <= inner - 1, `tick corner ${p.x.toFixed(2)},${p.y.toFixed(2)} in the rounded corner (${d.toFixed(2)} of ${inner})`);
    }
  }
});

// ---------------------------------------------------------------- voice input and republish (puzzles.js)

test('puzzles.js: voice moves are read like Play’s, and every refusal of one is said; only an illegal move is a wrong try (REQ-P1, REQ-P3)', () => {
  const src = fs.readFileSync(new URL('../src/views/puzzles.js', import.meta.url), 'utf8');
  // the other transcripts only when the best one names no move, and only one keeping what it named
  assert.match(src, /import \{ parseSpoken \} from '\.\/play-logic\.js';/);
  assert.match(src, /const res = parseSpoken\(c\.solver\.chess, text, alternatives\);/);
  assert.doesNotMatch(src, /for \(const alt of alternatives\)/);
  // a spoken move goes through submitSpoken, which says the move box's new message when nothing
  // else was said (as Play does)
  assert.match(src, /onFinal: \(t, alts\) => \{ showHeard\(t, true\); setMic\(false\); submitSpoken\(t, alts\); \}/);
  assert.match(src, /submitText\(text, alternatives, true\);\s*if \(cur === c && saidCount === said && c\.msg && c\.msg !== msg\) say\(c\.msg\.text\);/);
  assert.match(src, /function say\(text\) \{\s*saidCount\+\+;/);
  assert.match(src, /function speakNow\(text\) \{\s*saidCount\+\+;/);
  // only 'illegal' counts; a typed one is still said at once
  assert.match(src, /if \(res\.code === 'illegal'\) \{ countWrong\(\); if \(!spoken\) say\(res\.message\); \}/);
  const play = fs.readFileSync(new URL('../src/views/play.js', import.meta.url), 'utf8');
  assert.match(play, /submitText\(text, alternatives, true\);\s*if \(game === g && g\.ver === ver && saidCount === said && g\.msg && g\.msg !== msg\) say\(g\.msg\.text\);/);
  assert.match(play, /if \(res\.code === 'illegal'\) \{ g\.counters\.illegal\+\+;/);
});

test('puzzles.js and puzzles.css agree on when everything stands in one column', () => {
  const read = f => fs.readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8').replace(/\s/g, '');
  const [, query] = read('views/puzzles.js').match(/narrow=matchMedia\('([^']+)'\)/);
  assert.ok(read('css/puzzles.css').includes(`@media${query}{`), query);
});

test('puzzles.js: a republish keeps the moves of the puzzle being solved, if they still fit it, and takes no focus (RT-04)', () => {
  const src = fs.readFileSync(new URL('../src/views/puzzles.js', import.meta.url), 'utf8');
  // the snapshot: both sides' moves in order, and what decides how the puzzle counts
  // (also while the moves that lead to the puzzle are replayed)
  assert.match(src, /if \(c && !isOver\(c\)\) \{\s*Object\.assign\(out, \{ phase: c\.phase, played: c\.solver\.played\.map\(x => x\.san\), wrong: c\.wrong, aids: \{ \.\.\.c\.aids \}/);
  // restore() no longer waits for the address to name the view (main.js puts it back, but the host
  // may not let it), and takes no focus until the learner presses a key or touches the page
  const restore = src.slice(src.indexOf('export function restore('), src.indexOf('let quiet'));
  assert.doesNotMatch(restore, /location\.hash/);
  assert.match(restore, /export function restore\(state\) \{\s*if \(!state \|\| typeof state !== 'object'\) return;\s*hush\(\);/);
  assert.match(src, /quiet = true;\s*atFirstTouch\(\(\) => \{ quiet = false; \}\);/);
  assert.match(src, /cur\.busy \|\| quiet\) return;/);
  assert.match(src, /else if \(!coarse\(\) && !quiet\) E\.lStart\.focus/);
  assert.match(src, /if \(item && !quiet\) item\.focus/);
  // a saved move is kept only if it, and the reply after it, are still what the puzzle plays
  assert.match(src, /if \(!r\?\.ok \|\| r\.done \|\| !r\.reply \|\| r\.mine\.san !== sans\[i\] \|\| r\.reply\.san !== sans\[i \+ 1\]\) return;/);
  // ... and only for the puzzle it was saved for (a missing id opens another one, afresh)
  assert.match(src, /if \(i < 0\) \{ i = L\.firstIndex\(list, filterOf\(id\), progressOf\(id\)\.solved\); saved = null; \}/);
});

test('a puzzle’s moves saved as SAN play back onto a new solver with the same replies (what a republish relies on)', () => {
  // takeUp() in puzzles.js: resolveSan + play for each of the learner's moves; the reply must match.
  const takeUp = (p, sans) => {
    const s = new L.Solver(p);
    for (let i = 0; i < sans.length; i += 2) {
      const m = L.resolveSan(s.chess, sans[i], s.legal());
      const r = m ? s.play(m) : null;
      if (!r?.ok || r.done || !r.reply || r.mine.san !== sans[i] || r.reply.san !== sans[i + 1]) return null;
    }
    return s;
  };
  let checked = 0;
  for (const { p } of ALL) {
    if (!L.playable(p)) continue;
    const s = new L.Solver(p);
    // every learner move of the main line but the last (after it the puzzle is solved, not saved)
    for (let guard = 0; guard < 6; guard++) {
      const e = s.expected();
      if (!e) break;
      const before = s.played.length;
      const r = s.play(e.move);
      if (!r.ok || r.done) break;
      const sans = s.played.map(x => x.san);
      const t = takeUp(p, sans);
      assert.ok(t, `${p.id}: ${sans.join(' ')} plays back`);
      assert.equal(t.fen, s.fen, p.id);
      assert.deepEqual(t.played.map(x => x.by), s.played.map(x => x.by), p.id);
      checked++;
      // a reply that is no longer the puzzle's, or a move cut off, drops the moves
      assert.equal(takeUp(p, [...sans.slice(0, -1), sans.at(-1) + '+']), null, p.id);
      assert.equal(takeUp(p, sans.slice(0, before + 1)), null, p.id);
    }
  }
  assert.ok(checked > 20, `${checked} positions played back`);
});
