// Tests for the shared modules: squares.js, store.js merge, progress-model.js, board.js helpers.
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import * as S from '../src/lib/squares.js';
import { merge, emptyData } from '../src/lib/store.js';
import { fenToMap, mapToPlacement } from '../src/lib/board.js';
import { DRILLS, STAGES, PUZZLE_SETS, ENDGAMES } from '../src/lib/curriculum.js';
import { todayPlan, nextItem, stageStatus, itemStatus, puzzleCounts, started } from '../src/lib/progress-model.js';
import PUZZLES from '../src/data/puzzles.json' with { type: 'json' };

test('square colours', () => {
  assert.equal(S.isLight('a1'), false);
  assert.equal(S.isLight('h1'), true);
  assert.equal(S.isLight('d1'), true);   // white queen starts on a light square
  assert.equal(S.isLight('d8'), false);  // black queen starts on a dark square
  assert.equal(S.isLight('e4'), true);
  assert.equal(S.isLight('d4'), false);
  assert.equal(S.isLight('e5'), false);
  assert.equal(S.isLight('d5'), true);
  assert.equal(S.isLight('f7'), true);
  assert.equal(S.isLight('f2'), false);
  // matches chess.js
  const c = new Chess();
  for (const sq of S.SQUARES) assert.equal(S.isLight(sq), c.squareColor(sq) === 'light', sq);
  // rule: file number (a=1) + rank, even = dark
  for (const sq of S.SQUARES) assert.equal(S.isLight(sq), (S.fileIdx(sq) + 1 + S.rankIdx(sq) + 1) % 2 === 1);
});

test('diagonals and rays', () => {
  assert.ok(S.sameDiagonal('b2', 'g7'));
  assert.ok(S.sameDiagonal('a8', 'h1'));
  assert.ok(!S.sameDiagonal('b2', 'g8'));
  assert.equal(S.rayEnd('c1', 'up-right'), 'h6');
  assert.equal(S.rayEnd('c1', 'up-left'), 'a3');
  assert.equal(S.rayEnd('e4', 'down-left'), 'b1');
  assert.deepEqual(S.ray('a1', 'down-left'), []);
  assert.deepEqual(S.between('a1', 'd4'), ['b2', 'c3']);
  assert.deepEqual(S.between('a1', 'b3'), []);
  // every diagonal is one colour
  for (const sq of S.SQUARES) for (const d of S.DIAGONAL_DIRS) for (const t of S.ray(sq, d)) assert.equal(S.isLight(sq), S.isLight(t));
});

test('knight geometry', () => {
  assert.equal(S.knightMoves('a1').length, 2);
  assert.equal(S.knightMoves('e4').length, 8);
  assert.equal(S.knightDistance('a1', 'h8'), 6);
  assert.equal(S.knightDistance('e4', 'e5'), 3);  // orthogonal neighbour
  assert.equal(S.knightDistance('e4', 'f5'), 2);  // diagonal neighbour
  assert.equal(S.knightDistance('a1', 'b2'), 4);  // corner and its diagonal neighbour
  assert.equal(S.knightDistance('e4', 'g6'), 4);  // two squares diagonally
  for (const a of S.SQUARES) for (const b of S.SQUARES) {
    const d = S.knightDistance(a, b);
    assert.ok(d >= 0 && d <= 6);
    const p = S.knightPath(a, b);
    assert.equal(p.length - 1, d);
    for (let i = 1; i < p.length; i++) assert.ok(S.isKnightJump(p[i - 1], p[i]));
    if (d % 2) assert.notEqual(S.isLight(a), S.isLight(b)); // odd number of jumps changes colour
  }
});

test('fen <-> map round trip', () => {
  const fens = ['rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1', '3rkb1r/p2nqppp/5n2/1B2p1B1/4P3/1Q6/PPP2PPP/2KR3R w k - 3 13', '8/8/8/8/8/8/8/8'];
  for (const f of fens) assert.equal(mapToPlacement(fenToMap(f)), f.split(' ')[0]);
  assert.equal(fenToMap('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1').e1, 'wK');
});

test('progress merge keeps the best of both', () => {
  const a = emptyData(), b = emptyData();
  a.drills['square-color'] = { best: 20, runs: 3, last: [{ s: 20, t: 1 }], at: 1 };
  b.drills['square-color'] = { best: 24, runs: 2, last: [{ s: 24, t: 2 }], at: 2 };
  b.drills['find-square'] = { best: 9, runs: 1, last: [{ s: 9, t: 3 }], at: 3 };
  a.puzzles.mate1 = { solved: { x: 5 }, tried: { x: 5, y: 6 } };
  b.puzzles.mate1 = { solved: { x: 4, z: 7 }, tried: { z: 7 } };
  a.games = [{ t: 1, id: 'kqk', result: 'win' }];
  b.games = [{ t: 1, id: 'kqk', result: 'win' }, { t: 9, id: 'full', result: 'loss' }];
  a.days = { '2026-12-01': 1 }; b.days = { '2026-12-02': 1 };
  const m = merge(a, b);
  assert.equal(m.drills['square-color'].best, 24);
  assert.equal(m.drills['square-color'].last.length, 2);
  assert.equal(m.drills['find-square'].best, 9);
  assert.deepEqual(Object.keys(m.puzzles.mate1.solved).sort(), ['x', 'z']);
  assert.equal(m.puzzles.mate1.solved.x, 4);
  assert.equal(m.games.length, 2);
  assert.equal(Object.keys(m.days).length, 2);
  assert.deepEqual(merge(null, null), emptyData());
});

test('curriculum is consistent', () => {
  for (const st of STAGES) for (const [kind, id] of st.items) {
    if (kind === 'drill') assert.ok(DRILLS[id], id);
    if (kind === 'puzzles') assert.ok(PUZZLE_SETS[id], id);
    if (kind === 'endgame') assert.ok(ENDGAMES[id], id);
  }
  for (const [id, d] of Object.entries(DRILLS)) {
    if (d.kind === 'count') assert.ok(d.target <= d.questions, id);
    if (d.kind === 'level') assert.ok(d.target <= d.levels, id);
  }
});

test('the Today plan never shows the same drill twice', () => {
  // Every point of the course (the first n roadmap items done, the rest not started), on every day of the month.
  const items = STAGES.flatMap(st => st.items);
  try {
    for (let day = 1; day <= 31; day++) {
      mock.timers.enable({ apis: ['Date'], now: new Date(2026, 0, day, 12) });
      for (let n = 0; n <= items.length; n++) {
        const done = items.slice(0, n), has = (kind, id) => done.some(([k, i]) => k === kind && i === id);
        const store = {
          drill: id => (has('drill', id) ? { best: DRILLS[id].target, runs: 1, last: [], at: 1 } : { best: 0, runs: 0, last: [], at: 0 }),
          puzzleSet: id => ({ solved: has('puzzles', id) ? Object.fromEntries(PUZZLES.sets[id].slice(0, PUZZLE_SETS[id].target).map(p => [p.id, 1])) : {}, tried: {} }),
          games: () => done.filter(([k]) => k === 'endgame').map(([, id]) => ({ t: 1, kind: 'endgame', id, result: 'win' }))
            .concat(has('game', 'blind') ? [{ t: 2, kind: 'game', id: 'full', result: 'win', blind: 3 }] : []),
        };
        assert.equal(stageStatus(store).flatMap(st => st.items).filter(i => i.done).length, n); // the store is at that point
        const plan = todayPlan(store), key = go => `${go.view}:${go.id ?? ''}:${go.mode ?? ''}`;
        assert.equal(plan.length, 3);
        assert.equal(new Set(plan.map(p => key(p.go))).size, 3, `day ${day}, ${n} done: ${plan.map(p => key(p.go)).join(' | ')}`);
        if (n < items.length) assert.equal(key(plan[1].go), key(nextItem(store).item.go)); // the main task is the next roadmap item
      }
      mock.timers.reset();
    }
  } finally { mock.timers.reset(); }
});

// A store as the views see it, from saved data.
const storeOf = (d = {}) => ({
  data: { drills: {}, puzzles: {}, games: [], days: {}, ...d },
  drill(id) { return this.data.drills[id] || { best: 0, runs: 0, last: [], at: 0 }; },
  puzzleSet(id) { return this.data.puzzles[id] || { solved: {}, tried: {} }; },
  games() { return this.data.games; },
});

test('puzzle counts leave out puzzles that are no longer in the set', () => {
  const [a, b, c] = PUZZLES.sets.mate1.map(p => p.id);
  const s = storeOf({ puzzles: {
    mate1: { solved: { [a]: 1, [b]: 2, 'm1-gone': 3, constructor: 4 }, tried: { [a]: 1, [b]: 2, [c]: 3, 'm1-gone': 3, 'm1-old': 4 } },
    mate2: { solved: { [a]: 1 }, tried: { [a]: 1 } }, // an id of another set
    traps: { solved: null, tried: 'x' } } });
  assert.deepEqual(puzzleCounts(s, 'mate1'), { solved: 2, tried: 3 });
  assert.deepEqual(puzzleCounts(s, 'mate2'), { solved: 0, tried: 0 });
  assert.deepEqual(puzzleCounts(s, 'traps'), { solved: 0, tried: 0 });
  assert.deepEqual(puzzleCounts(s, 'patterns'), { solved: 0, tried: 0 });
  assert.deepEqual(puzzleCounts(storeOf(), 'no-such-set'), { solved: 0, tried: 0 });
  assert.deepEqual(puzzleCounts(storeOf(), 'constructor'), { solved: 0, tried: 0 });
  const st = itemStatus(s, ['puzzles', 'mate1']);
  assert.equal(st.value, 2);
  assert.equal(st.label, '2 solved · target 25');
  // A set solved only through puzzles taken out of it is not done.
  const gone = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`m1-gone${i}`, 1]));
  assert.equal(itemStatus(storeOf({ puzzles: { mate1: { solved: gone, tried: gone } } }), ['puzzles', 'mate1']).done, false);
});

test('started: anything recorded counts, not only roadmap progress', () => {
  const [a] = PUZZLES.sets.mate1.map(p => p.id);
  assert.equal(started(storeOf()), false);
  assert.equal(started(storeOf({ drills: { recall: { best: 0, runs: 1, last: [{ s: 0, t: 1 }], at: 1 } } })), true);
  assert.equal(started(storeOf({ puzzles: { mate1: { solved: {}, tried: { [a]: 1 } } } })), true);
  assert.equal(started(storeOf({ puzzles: { mate1: { solved: {}, tried: { 'm1-gone': 1 } } } })), false);
  assert.equal(started(storeOf({ games: [{ t: 1, kind: 'game', id: 'full', result: 'loss' }] })), true);
  assert.equal(started(storeOf({ days: { '2026-11-02': 1 } })), true);
});

test('the blind-game steps open Play on the Game tab, the endgames on their ending', () => {
  const s = storeOf();
  assert.deepEqual(itemStatus(s, ['game', 'blind']).go, { view: 'play', mode: 'game' });
  for (const id of Object.keys(ENDGAMES)) assert.deepEqual(itemStatus(s, ['endgame', id]).go, { view: 'play', id });
  // Every roadmap item done: the finish of the Today plan is a blind game.
  const all = storeOf({
    drills: Object.fromEntries(Object.entries(DRILLS).map(([id, d]) => [id, { best: d.target, runs: 1, last: [], at: 1 }])),
    puzzles: Object.fromEntries(Object.keys(PUZZLE_SETS).map(id => {
      const m = Object.fromEntries(PUZZLES.sets[id].map(p => [p.id, 1]));
      return [id, { solved: m, tried: m }];
    })),
    games: Object.keys(ENDGAMES).map(id => ({ t: 1, kind: 'endgame', id, result: 'win' }))
      .concat({ t: 2, kind: 'game', id: 'full', result: 'win', blind: 3 }) });
  assert.equal(nextItem(all).allDone, true);
  const finish = todayPlan(all)[2];
  assert.equal(finish.name, 'A blind game');
  assert.deepEqual(finish.go, { view: 'play', mode: 'game' });
  for (const p of todayPlan(storeOf())) if (p.go.view === 'play' && !p.go.id) assert.equal(p.go.mode, 'game', p.name);
});
