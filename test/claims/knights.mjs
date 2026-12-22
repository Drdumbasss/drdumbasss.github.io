// Claims and rules of the pages on knights and memory: site/text/drills/knight-jump.html,
// knight-distance.html, knight-route.html (kn-…), move-memory.html (mm-…, km-level) and recall.html (rc-…).
// The format is described at the end of ../claims.mjs. Distances and jumps come from chess.js
// (KNIGHT_ADJ, KNIGHT_DIST), what a drill asks from its own generator with fixed random numbers.
import { knightJumpQ, knightDistanceQ, knightRouteQ, checkKnightRoute, mulberry32 } from '../../src/drills/gen.js';
import { analyse, makeQuestions, PLIES } from '../../src/drills/move-memory.js';
import { makePosition, COUNTS, STUDY } from '../../src/drills/recall.js';

export default t => {
  const { assert, S, Chess, fenToMap, DRILLS, PUZZLES, all, one, closest, marksOf, arrowsOf, lineOf, squaresOn, KNIGHT_ADJ, KNIGHT_DIST, PAIRS, CORNERS, delta, numberWord, sourceText, textOf, listOf, phrase } = t;

  // ------------------------------------------------------------------------- knights
  const sorted = l => [...l].sort();
  const isJump = (a, b) => KNIGHT_ADJ[a].includes(b);
  const both = (a, b) => KNIGHT_ADJ[a].filter(s => isJump(s, b)).sort();   // one jump from a and from b
  const sameColour = (a, b) => S.isLight(a) === S.isLight(b);
  const count = (n, what) => `${numberWord(n)} ${what}${n === 1 ? '' : 's'}`;   // “one file”, “two ranks”
  const NUMBERS = Array.from({ length: 13 }, (_, n) => numberWord(n));
  const apart = (a, b) => { const [df, dr] = delta(a, b); return `${count(df, 'file')} and ${count(dr, 'rank')}`; };
  // “e4 and b3 are both light, three files and one rank apart: 2 moves”, “c2 and f8 have different colours: 3 moves,
  // although they are three files and six ranks apart”
  const pair = (a, b) => (sameColour(a, b) ? `${a} and ${b} are both ${S.colorName(a)}, ${apart(a, b)} apart: ${KNIGHT_DIST[a][b]} moves` : `${a} and ${b} have different colours: ${KNIGHT_DIST[a][b]} moves, although they are ${apart(a, b)} apart`);
  const onEdge = s => /^[ah]|[18]$/.test(s);
  const routes = (a, b) => (a === b ? [[a]] : KNIGHT_ADJ[a].filter(n => KNIGHT_DIST[n][b] === KNIGHT_DIST[a][b] - 1).flatMap(n => routes(n, b).map(r => [a, ...r])));
  // The sixteen squares two steps out from a square, clockwise from the top left corner of the ring.
  const RING = [-2, -1, 0, 1].map(x => [x, 2]).concat([2, 1, 0, -1].map(y => [2, y]), [2, 1, 0, -1].map(x => [x, -2]), [-2, -1, 0, 1].map(y => [-2, y]));
  // What the table of knight-distance.html says for squares that are not one jump apart, and the list
  // of exceptions under it: null for a pair that is not in the list.
  const table = (a, b) => (sameColour(a, b) ? (Math.max(...delta(a, b)) <= 4 ? 2 : 4) : 3);
  const APART = PAIRS.filter(([a, b]) => !isJump(a, b));
  const exception = (a, b) => {
    const [lo, hi] = delta(a, b).sort((x, y) => x - y), k = `${lo}+${hi}`;
    if (k === '2+2' || k === '4+4') return 4;
    if (k === '1+1' && (CORNERS.includes(a) || CORNERS.includes(b))) return 4;
    if (!sameColour(a, b) && (hi === 7 || k === '5+6')) return 5;
    if (k === '7+7') return 6;
    return null;
  };
  const sample = (question, n, seed = 1) => { const rng = mulberry32(seed), out = []; let q = null; for (let i = 0; i < n; i++) out.push(q = question(rng, q)); return out; };

  const rules = {
    'kn-both-change': () => { for (const a of S.SQUARES) for (const b of KNIGHT_ADJ[a]) assert.ok(a[0] !== b[0] && a[1] !== b[1], `${a}-${b}`); },
    'kn-one-two': () => { for (const [a, b] of PAIRS) assert.equal(isJump(a, b), String(delta(a, b).sort()) === '1,2', `${a} ${b}`); },
    // on an empty board and on a full one
    'kn-attacks': () => {
      for (const full of [false, true]) for (const a of S.SQUARES) {
        const c = new Chess(); c.clear();
        for (const s of S.SQUARES) if (s === a || full) c.put({ type: s === a ? 'n' : 'r', color: s === a ? 'w' : 'b' }, s);
        assert.deepEqual(S.SQUARES.filter(b => c.attackers(b, 'w').includes(a)).sort(), KNIGHT_ADJ[a], a);
      }
    },
    // every jump is a square of the ring, and going round it jumps and other squares alternate
    'kn-ring': () => {
      assert.equal(new Set(RING.map(String)).size, 16);
      for (const a of S.SQUARES) {
        const ring = RING.map(([x, y]) => S.sqName(S.fileIdx(a) + x, S.rankIdx(a) + y));
        ring.forEach((s, i) => { if (s) assert.equal(isJump(a, s), i % 2 === 1, `${a}-${s}`); });
        for (const b of KNIGHT_ADJ[a]) assert.ok(ring.includes(b), `${a}-${b}`);
      }
    },
    'kn-reach': () => {
      for (const s of S.SQUARES) {
        const n = KNIGHT_ADJ[s].length, middle = /^[c-f][3-6]$/.test(s);
        assert.equal(n === 8, middle, s);
        assert.equal(RING.every(([x, y]) => S.sqName(S.fileIdx(s) + x, S.rankIdx(s) + y)), middle, `${s}: the ring`);
        if (CORNERS.includes(s)) assert.equal(n, 2, s); else if (onEdge(s)) assert.ok(n === 3 || n === 4, s);
      }
      for (const n of [3, 4]) assert.ok(S.SQUARES.some(s => onEdge(s) && KNIGHT_ADJ[s].length === n));
    },
    // the table, apart from the pairs in the list under it
    'kn-table': () => { for (const [a, b] of APART) if (exception(a, b) === null) assert.equal(KNIGHT_DIST[a][b], table(a, b), `${a} ${b}`); },
    // the table is right, or the number is two more than it says
    'kn-two-more': () => {
      const more = APART.map(([a, b]) => KNIGHT_DIST[a][b] - table(a, b));
      assert.deepEqual(sorted(new Set(more)), [0, 2]);
      APART.forEach(([a, b], i) => assert.equal(more[i] === 2, exception(a, b) !== null, `${a} ${b}`));
    },
    // no route is one move longer than the table says; a correct one that is two moves longer is not the
    // shortest, except for the pairs in the list
    'kn-longer': () => {
      for (const a of S.SQUARES) {
        const after = [new Set([a])];   // the squares a knight can stand on after 0, 1, 2 … moves
        while (after.length < 7) after.push(new Set([...after.at(-1)].flatMap(s => KNIGHT_ADJ[s])));
        for (const [, b] of APART.filter(p => p[0] === a)) {
          const n = table(a, b);
          assert.ok(!after[n + 1].has(b), `${a} ${b} in ${n + 1}`); assert.ok(after[n + 2].has(b), `${a} ${b} in ${n + 2}`);
          assert.equal(KNIGHT_DIST[a][b] === n + 2, exception(a, b) !== null, `${a} ${b}`);
        }
      }
    },
    'kn-cover': () => {
      for (const [a, b] of PAIRS) if (isJump(a, b)) assert.equal(Math.max(...delta(a, b)), 2, `${a} ${b}`);
      const two = PAIRS.filter(([a, b]) => both(a, b).length);
      assert.equal(Math.max(...two.flatMap(([a, b]) => delta(a, b))), 4);
    },
    'kn-diagonal-steps': () => { for (const [a, b] of PAIRS) { const [df, dr] = delta(a, b); if (df === dr && (df === 2 || df === 4)) assert.equal(KNIGHT_DIST[a][b], 4, `${a} ${b}`); } },
    'kn-corner-jumps': () => { for (const c of CORNERS) assert.equal(KNIGHT_ADJ[c].length, 2, c); },
    'kn-corner-neighbour': () => { for (const [a, b] of PAIRS) if (CORNERS.includes(a) && delta(a, b).every(n => n === 1)) assert.equal(KNIGHT_DIST[a][b], 4, `${a} ${b}`); },
    // five moves for these pairs and for no others
    'kn-five': () => {
      for (const [a, b] of PAIRS) {
        const [lo, hi] = delta(a, b).sort((x, y) => x - y);
        assert.equal(KNIGHT_DIST[a][b] === 5, !sameColour(a, b) && (hi === 7 || (hi === 6 && lo === 5)), `${a} ${b}`);
      }
    },
    'kn-opposite-corners': () => { for (const [a, b] of PAIRS) assert.equal(KNIGHT_DIST[a][b] === 6, delta(a, b).every(n => n === 7), `${a} ${b}`); },
    // two, three or four moves, seen from the first jumps at both ends
    'kn-lists': () => {
      for (const [a, b] of PAIRS) {
        const linked = f => KNIGHT_ADJ[a].some(x => KNIGHT_ADJ[b].some(y => f(x, y)));
        const n = linked((x, y) => x === y) ? 2 : linked(isJump) ? 3 : linked((x, y) => both(x, y).length) ? 4 : null;
        if (KNIGHT_DIST[a][b] > 1) assert.equal(n, KNIGHT_DIST[a][b] > 4 ? null : KNIGHT_DIST[a][b], `${a} ${b}`);
      }
    },
    'kn-off-edge': () => {
      for (const [a, b] of PAIRS) if (KNIGHT_DIST[a][b] >= 3) assert.ok(routes(a, b).some(r => !r.slice(1, -1).some(onEdge)), `${a} ${b}`);
    },
    // two squares that can only be joined over an edge square lie together in the nine squares at a corner
    'kn-edge-corner': () => {
      const near = (s, c) => delta(s, c).every(n => n <= 2);
      let n = 0;
      for (const [a, b] of PAIRS) if (KNIGHT_DIST[a][b] === 2 && both(a, b).every(onEdge)) { n++; assert.ok(CORNERS.some(c => near(a, c) && near(b, c)), `${a} ${b}`); }
      assert.ok(n > 0);
      rules['kn-off-edge']();   // longer routes never need the edge
    },
  };
  const ruleText = {
    'kn-both-change': ['A knight’s move changes both the file and the rank'],
    'kn-one-two': ['One and two, in either order, is a jump'],
    'kn-attacks': ['A knight attacks every square it can jump to'],
    'kn-ring': ['The squares a knight can jump to lie in a ring around it, two steps out. They are every second square of that ring'],
    'kn-reach': ['Only the sixteen squares in the middle, c3 to f6, have all eight', 'Nearer the edge, part of the ring is off the board: on the edge a knight has three or four jumps, and in a corner two'],
    'kn-table': ['If the squares are not one jump apart, compare their colours and see how far apart they are. Colours At most four files and four ranks apart Farther apart Same 2 moves 4 moves Different 3 moves 3 moves'],
    'kn-two-more': ['The others take two moves more than it says'],
    'kn-longer': ['if your route is one move longer than the table says, a colour or a jump is wrong. If it is two moves longer, it has a detour, unless the pair is an exception'],
    'kn-lists': ['With two, the lists share a square. With three, a square on one list is a jump from a square on the other. With four, there is a square in between, as here'],
    'kn-cover': ['The limit is four because one jump covers at most two files or two ranks, so two jumps cover four at most'],
    'kn-diagonal-steps': ['4 moves: two or four steps apart on a diagonal'],
    'kn-corner-jumps': ['In the corner a knight has only two jumps'],
    'kn-corner-neighbour': ['4 moves: a corner and the square diagonally next to it'],
    'kn-five': ['5 moves: different colours, and seven files or seven ranks apart, or six and five'],
    'kn-opposite-corners': ['6 moves: opposite corners'],
    'kn-edge-corner': ['Only beside a corner can an edge square be the one way through'],
    'kn-off-edge': ['When a route takes three moves or more, there is always a shortest one that touches the edge only at its start or its end'],
  };

  const claims = {
    // “f3 and g5 are one file and two ranks apart”
    'kn-apart'(ctx, a, b) {
      const away = apart(a, b);
      ctx.says(`${a} and ${b} are ${away} apart`, pair(a, b), `${b} has ${sameColour(a, b) ? 'the same' : 'a different'} colour as ${a} and is ${away} away`,
        ...S.SQUARES.filter(x => apart(a, x) === away).map(x => [b, x].sort()).map(([x, y]) => `From ${a}, both ${x} and ${y} are ${away} away`));
    },
    // “From the d-file to the f-file is two steps”
    'kn-file-steps'(ctx, f, g) { ctx.contains(`From the ${f}-file to the ${g}-file is ${count(delta(f + 1, g + 1)[0], 'step')}`); },
    // the distance of two squares, and every number of moves the text gives is this one: “like c4 to e6”, “For a8 to e5
    // in three moves”
    'kn-moves'(ctx, a, b, n) {
      assert.equal(KNIGHT_DIST[a][b], +n, `${a} ${b}`);
      const said = [...ctx.text.matchAll(/\b(\w+) moves?\b/g)].map(m => m[1]).filter(w => /^\d+$/.test(w) || NUMBERS.includes(w));
      assert.ok(said.length && said.every(w => w === n || w === numberWord(+n)), `the text says “${said.join(' moves”, “')} moves”, but it is ${n}`);
      const route = new RegExp(`${a}(?:–[a-h][1-8])*–${b} and ${a}(?:–[a-h][1-8])*–${b} both get there in ${numberWord(+n)} moves`);
      if (!ctx.find(route)) ctx.says(pair(a, b), `like ${a} to ${b}`, `or ${a} to ${b}`, ...['from', 'for', 'to go from'].map(w => `${w} ${a} to ${b} in ${numberWord(+n)} moves`));
    },
    'kn-colours'(ctx, a, b, how) { 
      assert.equal(sameColour(a, b), how === 'same', `${a} is ${S.colorName(a)} and ${b} ${S.colorName(b)}`);
      const have = `have ${how === 'same' ? 'the same colour' : 'different colours'}`;
      ctx.says(`${a} and ${b} ${have}`, `Since ${a} and ${b} ${have}`, `the squares ${have}, like ${a} and ${b}`, ...(how === 'same' ? [`${b} has the same colour as ${a}`, `${a} has the same colour as ${b}`] : []));
    },
    // the answer to “can a knight go from a to b in one move?”
    'kn-yes'(ctx, a, b) { assert.ok(isJump(a, b), `a knight does not go from ${a} to ${b} in one move`); ctx.says(`${a} and ${b} are ${apart(a, b)} apart: yes`); },
    // or the reason with an example: “If the names share a letter or a number, like c4 and c6, the answer is no”
    'kn-no'(ctx, a, b) {
      assert.ok(!isJump(a, b), `a knight goes from ${a} to ${b} in one move`);
      for (const [x, y] of PAIRS) if (isJump(x, y)) assert.ok(x[0] !== y[0] && x[1] !== y[1] && !sameColour(x, y), `${x} ${y}`);
      const why = [(a[0] === b[0] || a[1] === b[1]) && 'the names share a letter or a number', sameColour(a, b) && 'the squares have the same colour'].filter(Boolean);
      ctx.says(`${a} and ${b} are ${apart(a, b)} apart: no`, ...why.map(w => `If ${w}, like ${a} and ${b}, the answer is no`));
    },
    // every jump from a square, going round it clockwise from the top
    'kn-clockwise'(ctx, sq, ...list) {
      const angle = s => (Math.atan2(S.fileIdx(s) - S.fileIdx(sq), S.rankIdx(s) - S.rankIdx(sq)) + 2 * Math.PI) % (2 * Math.PI);
      assert.deepEqual(list, [...KNIGHT_ADJ[sq]].sort((a, b) => angle(a) - angle(b)));
      ctx.matches(new RegExp(`From ${sq} there are ${numberWord(list.length)}, clockwise from the top: ${list.join(', ')}`));
    },
    // every jump from a square, in any order: “From a1 they are b3 and c2”; “the corner” must be one
    'kn-jumps'(ctx, sq, ...list) {
      assert.deepEqual(sorted(list), KNIGHT_ADJ[sq]);
      const corner = CORNERS.includes(sq) && ctx.find(new RegExp(`(?<=^| )${sq} (to [a-h][1-8] in [a-z]+ moves )that is the corner, where it can only go to ${listOf(list, 'or')}(?!\\d)`));
      if (!corner) ctx.says(`From ${sq} they are ${listOf(list)}`);
    },
    // “a white knight there attacks Black’s rook and king on their starting squares”: all it attacks there
    'kn-fork'(ctx, from, ...targets) {
      const c = new Chess(); c.remove(from); c.put({ type: 'n', color: 'w' }, from);
      assert.deepEqual(S.SQUARES.filter(s => c.get(s)?.color === 'b' && c.attackers(s, 'w').includes(from)).sort(), sorted(targets));
      ctx.contains(`From ${from}, both ${listOf(targets)} are ${apart(from, targets[0])} away, so a white knight there attacks Black’s ${targets.map(s => NAMES[pieceAt(c, s)[1]]).join(' and ')} on their starting squares`);
    },
    // the picture of the ring: the jumps are ringed, the squares between them shaded
    'kn-ring-picture'(ctx, sq, colour) {
      const marks = marksOf(ctx.board), of = kind => sorted(marks.filter(m => m.kind === kind).map(m => m.sq));
      const ring = RING.map(([x, y]) => S.sqName(S.fileIdx(sq) + x, S.rankIdx(sq) + y)).filter(Boolean);
      assert.deepEqual(of('hint'), KNIGHT_ADJ[sq]);
      assert.deepEqual(of('path'), sorted(ring.filter(s => !isJump(sq, s))));
      assert.ok(ring.every((s, i) => S.colorName(s) !== S.colorName(ring[(i + 1) % ring.length])), 'light and dark do not alternate');
      for (const s of KNIGHT_ADJ[sq]) assert.equal(S.colorName(s), colour, s);
      assert.equal(ctx.board.attrs['data-fen'] && fenToMap(ctx.board.attrs['data-fen'])[sq], 'wN');
      ctx.contains(`The ring around ${sq}. Light and dark squares alternate, and from a ${S.colorName(sq)} square the knight reaches the ${colour} ones.`);
    },
    // Of the wrong pairs of Knight jump? with different letters, numbers and colours all are of one
    // shape; a and b are an example.
    'kn-wrong-shape'(ctx, lo, hi, a, b) {
      const passes = (x, y) => !isJump(x, y) && !delta(x, y).includes(0) && !sameColour(x, y);
      const left = sample(knightJumpQ, 20000).filter(q => passes(q.a, q.b));
      assert.ok(left.length > 500, `${left.length} pairs`);
      for (const [x, y] of [...left.map(q => [q.a, q.b]), [a, b]]) assert.deepEqual(delta(x, y).sort(), [+lo, +hi], `${x} ${y}`);
      assert.ok(passes(a, b));
      ctx.contains(`In this drill, ${numberWord(+hi)} and ${numberWord(+lo)} is the only wrong distance that passes the first two checks, so look twice at pairs like ${a} and ${b}`);
    },
    // “a second and a half for each pair”: the time of a timed drill, shared out over its target
    'kn-seconds-each'(ctx, id, seconds) {
      assert.equal(DRILLS[id].seconds / DRILLS[id].target, +seconds, id);
      ctx.contains(`${{ 1.5: 'a second and a half' }[seconds]} for each pair`);
    },
    // how long a wrong answer stops Knight jump? while the clock runs on, and longer with the pairs read aloud
    'kn-wrong-pause'(ctx, seconds) {
      const src = sourceText('src/drills/knight-jump.js');
      assert.equal(+src.match(/const PAUSE = (\d+);/)[1], seconds * 1000);
      assert.ok(src.includes('wait: ok ? 0 : PAUSE'), 'only a wrong answer waits');
      assert.ok(src.includes('if (spoken) { await'), 'the next pair comes before the answer has been read out');
      assert.ok(!/timer\??\.(stop|pause)/.test(src), 'the drill stops the clock');
      assert.ok(src.includes('show: ok ? null : miniWrap') && src.includes("label: 'The two squares on a board'"), 'after a wrong answer the squares are not shown on a board');
      ctx.contains(`A wrong answer costs at least ${numberWord(+seconds)} seconds: the squares are shown on a board while the clock runs on`);
    },
    // “about nine pairs in ten”: how often the table alone is right for squares more than one jump
    // apart; the list has all the others
    'kn-table-settles'(ctx, k, n) {
      const share = APART.filter(([a, b]) => table(a, b) === KNIGHT_DIST[a][b]).length / APART.length;
      assert.ok(Math.abs(share - k / n) < 0.03, `${share}`);
      for (const [a, b] of APART) assert.equal(KNIGHT_DIST[a][b], exception(a, b) ?? table(a, b), `${a} ${b}: neither the table nor the list`);
      ctx.contains(`The table is right for about ${numberWord(+k)} pairs in ${numberWord(+n)}`);
    },
    // “on purpose: they are about a third of its questions”: how often Knight distance asks a pair of that
    // list, which is more than twice as often as in pairs drawn blindly
    'kn-exceptions-asked'(ctx, n) {
      const qs = sample(knightDistanceQ, 20000), share = qs.filter(q => exception(q.a, q.b) !== null).length / qs.length;
      assert.ok(Math.abs(share - 1 / n) < 0.03, `${share}`);
      assert.ok(share > 2 * APART.filter(([a, b]) => exception(a, b) !== null).length / PAIRS.length, 'no more often than by chance');
      ctx.contains(`The drill asks these pairs on purpose: they are about a ${{ 2: 'half', 3: 'third', 4: 'quarter' }[n]} of its questions`);
    },
    // “Without them you rarely reach the target”: of the runs few have no more pairs of that list than the
    // mistakes the target allows
    'kn-without'(ctx) {
      const { questions, target } = DRILLS['knight-distance'], qs = sample(knightDistanceQ, 20000).map(q => exception(q.a, q.b) !== null);
      const runs = qs.map((_, i) => qs.slice(i, i + questions)).filter((r, i) => i % questions === 0);
      const share = runs.filter(r => r.filter(Boolean).length <= questions - target).length / runs.length;
      assert.ok(share < 0.2, `${share}`);
      ctx.contains('Without them you rarely reach the target');
    },
    // on the board with the numbers: the squares at most four files and ranks away that need four moves are
    // those two and four steps away on a diagonal
    'kn-near-fours'(ctx, from, ...list) {
      assert.equal(ctx.board.attrs['data-knight-from'], from);
      const near = S.SQUARES.filter(s => s !== from && Math.max(...delta(from, s)) <= 4);
      assert.deepEqual(near.filter(s => KNIGHT_DIST[from][s] > 3).sort(), sorted(list));
      for (const s of list) assert.equal(KNIGHT_DIST[from][s], 4, s);
      assert.deepEqual(near.filter(s => ['2,2', '4,4'].includes(String(delta(from, s)))).sort(), sorted(list), 'two and four steps on a diagonal');
      assert.deepEqual(sorted(marksOf(ctx.board).filter(m => m.kind === 'hint').map(m => m.sq)), sorted(list), 'ringed');
      assert.deepEqual(sorted(marksOf(ctx.board).filter(m => m.kind === 'path').map(m => m.sq)), sorted(near), 'shaded');
      ctx.contains(`How many moves a knight on ${from} needs. The shaded squares are at most four files and four ranks away. Of these, only ${list.join(' and ')} take 4: they are two and four steps away on a diagonal`);
    },
    // the squares that are one jump from both a and b, all of them: “there are two, d5 and e4”
    'kn-both'(ctx, a, b, ...list) {
      assert.deepEqual(both(a, b), sorted(list), `one jump from ${a} and from ${b}`);
      ctx.says(`Between ${a} and ${b} there are ${numberWord(list.length)}, ${listOf(list)}`, `it is ${KNIGHT_DIST[a][b]} more moves, over ${listOf(list, 'or')}`);
    },
    // “it is 2 more moves … That makes 4 in all”: from a over b to c, on a shortest route
    'kn-adds'(ctx, a, b, c) {
      assert.equal(KNIGHT_DIST[a][b] + KNIGHT_DIST[b][c], KNIGHT_DIST[a][c]);
      ctx.contains(`From ${a} to ${c}`); ctx.contains(`Now ${c} has the same colour as ${b}`); ctx.contains(`it is ${KNIGHT_DIST[b][c]} more moves`); ctx.contains(`That makes ${KNIGHT_DIST[a][c]} in all`);
    },
    // the edge squares among the first jumps from a and from b, which a route of three moves or more can do without
    'kn-edge-out'(ctx, a, b, ...list) {
      assert.ok(KNIGHT_DIST[a][b] >= 3);
      assert.deepEqual(sorted([...KNIGHT_ADJ[a], ...KNIGHT_ADJ[b]].filter(onEdge)), sorted(list));
      assert.ok(routes(a, b).some(r => !r.slice(1, -1).some(onEdge)));
      ctx.contains(`From ${a} to ${b} you can cross off ${listOf(list)}`);
    },
    // a–b–c and a–d–c: the same two jumps in the opposite order
    'kn-swapped'(ctx, a, b, c, d) {
      const step = (x, y) => [S.fileIdx(y) - S.fileIdx(x), S.rankIdx(y) - S.rankIdx(x)];
      for (const [x, y] of [[a, b], [b, c], [a, d], [d, c]]) assert.ok(isJump(x, y), `${x}-${y}`);
      assert.deepEqual([step(a, b), step(b, c)], [step(d, c), step(a, d)]);
      ctx.contains(`${a}–${b}–${c} and ${a}–${d}–${c} are the same two jumps in the opposite order`);
    },
    // in most questions of Knight route two jumps of a right answer can change places and give another one
    'kn-mostly-several'(ctx) {
      const other = (x, y, z) => S.sqName(S.fileIdx(x) + S.fileIdx(z) - S.fileIdx(y), S.rankIdx(x) + S.rankIdx(z) - S.rankIdx(y));
      const swaps = r => r.slice(2).some((z, i) => { const s = other(r[i], r[i + 1], z); return s && s !== r[i + 1]; });
      const qs = sample(knightRouteQ, 2000), n = qs.filter(q => routes(q.a, q.b).some(swaps)).length;
      assert.ok(n > qs.length * 0.75, `${n} of ${qs.length}`);
      ctx.contains('Swapping jumps like this gives most pairs more than one shortest route');
    },
    // every shortest route from a to b goes over this square first (or over no other)
    'kn-only-over'(ctx, a, b, over) { for (const r of routes(a, b)) assert.equal(r[1], over, r.join('–')); ctx.contains(`from ${a} to ${b} in ${numberWord(KNIGHT_DIST[a][b])} moves, the knight has to go over ${over}`); },
    // “No square is one jump from both c7 and e5”, “From h8 they are f7 and g6, and neither is a jump from g7”
    'kn-no-link'(ctx, a, b) { assert.equal(both(a, b).length, 0, `${both(a, b)} is one jump from both`); assert.ok(KNIGHT_DIST[a][b] > 2); ctx.says(`No square is one jump from both ${a} and ${b}`, `From ${a} they are ${listOf([...KNIGHT_ADJ[a]].sort())}, and neither is a jump from ${b}, so two moves are not enough`); },
    // these are all the shortest routes, written a8-b6-c4-e5
    'kn-only-routes'(ctx, ...list) {
      const squares = list.map(r => r.split('-')), [a, b] = [squares[0][0], squares[0].at(-1)];
      assert.deepEqual(sorted(list), sorted(routes(a, b).map(r => r.join('-'))));
      for (const r of squares) ctx.contains(r.join('–'));
      ctx.contains(`the only routes in ${numberWord(KNIGHT_DIST[a][b])} moves`);
    },
    'kn-routes'(ctx, a, b, n) { assert.equal(routes(a, b).length, +n); ctx.contains(`from ${a} to ${b} there are ${numberWord(+n)}`); ctx.word('routes?'); },
    // the arrows of the picture are two shortest routes that part after the first jump
    'kn-route-arrows'(ctx, ...squares) {
      const arrows = arrowsOf(ctx.board), main = arrows.filter(a => !a.kind).map(a => `${a.from}-${a.to}`);
      assert.deepEqual(main, squares.slice(1).map((s, i) => `${squares[i]}-${s}`));
      assert.equal(squares.length - 1, KNIGHT_DIST[squares[0]][squares.at(-1)]);
      const other = arrows.filter(a => a.kind === 'alt').map(a => [a.from, a.to]);
      assert.equal(other.length, 2); assert.equal(other[0][1], other[1][0]);
      const at = squares.indexOf(other[0][0]) + 1, via = squares.map((s, i) => (i === at ? other[0][1] : s));
      assert.ok(routes(squares[0], squares.at(-1)).map(String).includes(String(via)), via.join('–'));
      ctx.contains(`Two of the routes from ${squares[0]} to ${squares.at(-1)}, one over ${squares[at]}, the other over ${other[0][1]}`);
    },
    // Knight route says how many moves the route takes: these numbers and no others
    'kn-route-lengths'(ctx, ...ns) {
      const seen = new Set(sample(knightRouteQ, 2000).map(q => q.n));
      assert.deepEqual([...seen].sort(), ns.map(Number));
      ctx.contains(`The drill gives you the number of moves, which is ${listOf(ns.map(n => numberWord(+n)), 'or')}`);
    },
    // Knight route accepts every shortest route
    'kn-all-accepted'(ctx) {
      for (const q of sample(knightRouteQ, 300)) for (const r of routes(q.a, q.b)) assert.ok(checkKnightRoute(q.a, q.b, q.n, r.join(' ')).ok, r.join(' '));
      ctx.says('The drill accepts all of them', 'The drill accepts every shortest route');
    },

    // --------------------------------------------------------------------- Follow the moves
    // These are about the line given with data-line in the text; n is the number of single moves played.
    // “e2 is empty, a pawn is on e4”, in a table whose rows begin with the move
    'mm-step'(ctx, n, from, to, code) {
      const m = history(ctx)[n - 1], c = position(ctx, n);
      const move = all(closest(ctx.el, x => x.tag === 'tr'), x => x.tag === 'td')[0];
      assert.equal(textOf(move), `${Math.ceil(n / 2)}.${n % 2 ? '' : '..'}${m.san}`);
      assert.deepEqual([m.from, m.to, m.color + m.piece.toUpperCase()], [from, to, code]);
      assert.equal(c.get(from) ?? null, null, from); assert.equal(code, pieceAt(c, to), to);
      const name = NAMES[code[1]];
      ctx.says(...['a', 'the'].flatMap(the => [`${from} is empty, ${the} ${name} is on ${to}`, `${from} is empty, ${the} ${code[0] === 'w' ? 'white' : 'black'} ${name} is on ${to}`]));
    },
    // “The bishop’s diagonal f1–a6 is open”: with the n-th single move the piece on `from` can reach the
    // far end of the line, which it could not before
    'mm-opens'(ctx, n, from, to) {
      const [before, after] = [n - 1, +n].map(k => position(ctx, k)), p = after.get(from);
      const reaches = c => c.attackers(to, p.color).includes(from);
      assert.ok(p && !reaches(before), `${from}–${to} was open before`); assert.ok(reaches(after), `${from}–${to} is not open`);
      const [df, dr] = [S.fileIdx(to) - S.fileIdx(from), S.rankIdx(to) - S.rankIdx(from)].map(Math.sign);
      assert.equal(S.ray(from, [df, dr]).at(-1), to, 'the line goes on');
      ctx.contains(`${NAMES[p.type.toUpperCase()]}’s ${df && dr ? 'diagonal' : dr ? 'file' : 'rank'} ${from}–${to} is open`);
    },
    // “It covers d4”: the piece that moved with the n-th single move attacks this square, and nothing stands there
    'mm-covers'(ctx, n, from, to) {
      const c = position(ctx, n);
      assert.equal(history(ctx)[n - 1].to, from);
      assert.ok(c.attackers(to, c.get(from).color).includes(from), `${from} ${to}`); assert.ok(!c.get(to), `${to} is not empty`);
      ctx.contains(`It covers ${to}`);
    },
    // the pieces that came to a square, in this order: “a white pawn … a black pawn … a white knight”
    'mm-history'(ctx, sq, ...codes) {
      assert.deepEqual(history(ctx).filter(m => m.to === sq).map(m => m.color + m.piece.toUpperCase()), codes);
      const men = codes.map((c, i) => `${i < codes.length - 1 ? 'a' : 'the'} ${c[0] === 'w' ? 'white' : 'black'} ${NAMES[c[1]]}`);
      ctx.contains(`“What stands on ${sq}?” The last arrival counts. First came ${men.join(', then ')}.`);
    },
    // “White’s pawn is gone”: taken with the n-th single move
    'mm-takes'(ctx, n, code) {
      const m = history(ctx)[n - 1];
      assert.equal(m.captured && (m.color === 'w' ? 'b' : 'w') + m.captured.toUpperCase(), code);
      ctx.contains(`${code[0] === 'w' ? 'White’s' : 'Black’s'} ${NAMES[code[1]]} is gone`);
    },
    'mm-attacks'(ctx, n, from, to) {
      const c = position(ctx, n), p = c.get(from), q = c.get(to);
      assert.ok(p && q && p.color !== q.color, `${from} ${to}`);
      assert.ok(c.attackers(to, p.color).includes(from), `${from} does not attack ${to}`);
      const [by, on] = [p, q].map(x => NAMES[x.type.toUpperCase()]);
      ctx.says(`a ${by} is on ${from}. It attacks the ${on} on ${to}`, `“Is the ${q.color === 'w' ? 'white' : 'black'} ${on} on ${to} attacked?” Yes, by the ${by} on ${from}`);
    },
    // how many squares differ from the starting position after the line: all, with a new piece, empty
    'mm-changed'(ctx, n, filled, emptied) {
      const { diff, full, empty } = changed(ctx);
      assert.deepEqual([diff.length, full.length, empty.length], [+n, +filled, +emptied]);
      const w = x => numberWord(+x);
      ctx.contains(`After these ${w(moves(ctx).length)} moves, only ${w(n)} squares differ from the starting position: ${w(filled)} have a new piece and ${w(emptied)} are empty.`);
    },
    // the same squares marked on the board of the figure: new pieces ringed, empty squares shaded red
    'mm-changed-picture'(ctx) {
      const { full, empty } = changed(ctx), of = kind => sorted(marksOf(ctx.board).filter(m => m.kind === kind).map(m => m.sq));
      assert.equal(ctx.board.attrs['data-fen'], position(ctx).fen());
      assert.deepEqual([of('hint'), of('last')], [sorted(full), sorted(empty)]);
      ctx.contains('New pieces are ringed, and the squares that are empty now are shaded red.');
    },
    // The drill can ask the question in “…” after this line, and this is its answer (_ for a space).
    'mm-asks'(ctx, answer) {
      const question = ctx.text.match(/“([^”]+\?)”/)?.[1];
      assert.ok(question, 'no question in “ ”');
      const A = analyse(moves(ctx)), level = PLIES.indexOf(A.moves.length) + 1, want = answer.replace(/_/g, ' ');
      assert.ok(level, 'not the length of a level');
      let q = null;
      for (let seed = 0; seed < 4000 && !q; seed++) q = makeQuestions(A, { rng: mulberry32(seed), level }).find(x => x.text === question);
      assert.ok(q, `the drill does not ask “${question}”`);
      assert.equal(q.answerText.toLowerCase(), want.toLowerCase());
      ctx.contains(`“${question}”`); const after = ctx.text.slice(ctx.text.indexOf(question));
      assert.ok(phrase(want, 'i').test(after), `the answer “${want}” is not there`); ctx.find(phrase(want, 'i'));
    },
    // the path of the piece that started on the first square
    'mm-path'(ctx, ...squares) {
      const p = analyse(moves(ctx)).pieces.find(x => x.origin === squares[0]);
      assert.deepEqual(p.path, squares);
      ctx.contains(`the ${NAMES[p.path.length && pieceAt(new Chess(), squares[0])[1]]} that started on ${squares[0]}?” Follow the piece: ${squares.join(', ')}.`);
    },
    // the numbers of one level: “at level 3 there are only eight”; “the target” stands for its level
    'km-level'(ctx, id, field, level, n) {
      const values = { 'move-memory plies': PLIES, 'move-memory moves': PLIES.map(p => p / 2), 'recall pieces': COUNTS, 'recall seconds': STUDY }[`${id} ${field}`];
      assert.equal(values?.[level - 1], +n, `${id} ${field} ${level}`);
      const w = numberWord(+n), unit = { plies: 'single moves', moves: 'for each side', pieces: 'pieces', seconds: 'seconds' }[field];
      if (DRILLS[id].target === +level && ctx.find(phrase(`The target, level ${level} of ${DRILLS[id].levels}, is`))) ctx.says(...[n, w].map(x => `${x} ${unit}`));
      else ctx.says(...[n, w].flatMap(x => [`at level ${level} there are only ${x}`, `at level ${level} there are ${x} ${unit}`]));
    },

    // --------------------------------------------------------------------- Position recall
    // The position around it (data-position) is one the drill shows at this level.
    'rc-level'(ctx, level, seed) {
      const at = closest(ctx.el, n => 'data-position' in n.attrs) || one(root(ctx.el), n => 'data-position' in n.attrs);
      assert.equal(at.attrs['data-position'].split(' ')[0], makePosition(+level, { rng: mulberry32(+seed) }).placement);
      ctx.contains(`This position has ${numberWord(COUNTS[level - 1])} pieces, as at level ${level}.`);
    },
    // the pieces of one group, in a list of groups: a king and its pawns are listed (“King on g1, pawns on f2, g2 and
    // h3.” under “White’s castled king”), other pieces are named in a sentence that another claim proves
    'rc-group'(ctx, ...squares) {
      assert.deepEqual(sorted(new Set(ctx.text.match(/\b[a-h][1-8]\b/g))), sorted(squares), 'the squares of the group');
      const men = squares.map(s => { const p = ctx.chess.get(s); assert.ok(p, `no piece on ${s}`); return p; });
      if (men[0].type !== 'k') return;
      assert.ok(men.length > 2 && men.slice(1).every(p => p.type === 'p') && men.every(p => p.color === men[0].color), 'a king and its pawns');
      ctx.contains(`King on ${squares[0]}, pawns on ${listOf(squares.slice(1))}.`);
    },
    // “The white rook on e3 attacks the bishop on e7, and the rook on e8 guards it.”
    'rc-attacked-guarded'(ctx, sq, from, by) {
      const c = ctx.chess, [p, a, g] = [sq, from, by].map(s => c.get(s)), name = x => NAMES[x.type.toUpperCase()], colour = { w: 'white', b: 'black' };
      assert.ok(a.color !== p.color && g.color === p.color, 'one of each colour');
      assert.ok(c.attackers(sq, a.color).includes(from), `${from} ${sq}`); assert.ok(c.attackers(sq, g.color).includes(by), `${by} ${sq}`);
      ctx.contains(`The ${colour[a.color]} ${name(a)} on ${from} attacks the ${name(p)} on ${sq}, and the ${name(g)} on ${by} guards it.`);
    },
    // around the list and the sentence before it: the groups hold every piece of the position once
    // “See twelve pieces as four groups”: the pieces of the position below, and the points of the list
    'rc-heading'(ctx) {
      const section = closest(ctx.el, n => n.tag === 'section'), at = one(section, n => 'data-position' in n.attrs), list = one(section, n => n.tag === 'ul');
      ctx.whole(`See ${numberWord(Object.keys(fenToMap(at.attrs['data-position'])).length)} pieces as ${numberWord(all(list, n => n.tag === 'li').length)} groups`);
    },
    'rc-groups'(ctx, n) {
      const groups = groupsIn(ctx.el), pieces = Object.keys(fenToMap(ctx.chess.fen()));
      assert.equal(groups.length, +n); assert.ok(groups.every(g => g.length));
      assert.deepEqual(sorted(groups.flat()), sorted(pieces));
      ctx.contains(`One by one, these are ${numberWord(pieces.length)} things to remember. In groups they are ${numberWord(+n)}:`);
      // the names of the groups: a castled king stands on the wing where castling puts it, with its pawns
      for (const g of groups) {
        const men = g.map(s => ctx.chess.get(s)), files = new Set(g.map(s => s[0]));
        if (men[0].type === 'k') { assert.ok(['g1', 'c1', 'g8', 'c8'].includes(g[0]) && g[0][1] === (men[0].color === 'w' ? '1' : '8'), `the king on ${g[0]} has not castled`); ctx.contains(`${men[0].color === 'w' ? 'White' : 'Black'}’s castled king.`); }
        else if (g.length === 1) ctx.contains('One piece on its own.');
        else { assert.equal(files.size, 1, 'one file'); ctx.contains(`The ${[...files][0]}-file.`); }
      }
    },
    // the groups of that list on the board: kings and pawns shaded red, arrows between the pieces of the
    // e-file, the queen without a mark
    'rc-groups-picture'(ctx) {
      const list = groupsIn(root(ctx.el)), map = fenToMap(ctx.board.attrs['data-fen']);
      const has = (g, t) => g.some(s => map[s]?.[1] === t);
      const shaded = list.filter(g => has(g, 'K')), alone = list.filter(g => g.length === 1), joined = list.filter(g => !has(g, 'K') && g.length > 1);
      assert.deepEqual([shaded.length, joined.length, alone.length], [2, 1, 1]);
      for (const g of shaded) assert.ok(g.every(s => 'KP'.includes(map[s][1])), 'a king and pawns');
      assert.deepEqual(sorted(marksOf(ctx.board).map(m => `${m.kind} ${m.sq}`)), sorted(shaded.flat().map(s => `last ${s}`)));
      const arrows = arrowsOf(ctx.board);
      assert.deepEqual(sorted(new Set(arrows.flatMap(a => [a.from, a.to]))), sorted(joined[0]));
      for (const a of arrows) assert.ok(ctx.chess.attackers(a.to, map[a.from][0] === 'w' ? 'w' : 'b').includes(a.from), `${a.from}-${a.to}`);
      assert.equal(new Set(joined[0].map(s => s[0])).size, 1); assert.equal(map[alone[0][0]], 'wQ');
      ctx.contains(`Each king and its pawns are shaded red. The arrows join the pieces on the ${joined[0][0][0]}-file, and the queen stands alone.`);
    },
    // “For white pawns on c3, d4 and e5, each guarding the next, “c3 to e5” is enough”
    'rc-chain'(ctx, ...squares) {
      const c = new Chess(); c.clear();
      for (const s of squares) c.put({ type: 'p', color: 'w' }, s);
      squares.slice(1).forEach((s, i) => assert.ok(c.attackers(s, 'w').includes(squares[i]), `${squares[i]} ${s}`));
      assert.ok(squares.length > 2); assert.deepEqual(squaresOn(squares[0], squares.at(-1)), squares);
      ctx.contains(`For white pawns on ${listOf(squares)}, each guarding the next, “${squares[0]} to ${squares.at(-1)}” is enough.`);
    },
    // where the drill gets its positions, that most have lost pieces, and that a pawn in front of a king
    // is missing in some
    'rc-removes'(ctx) {
      const puzzles = Object.values(PUZZLES.sets).flat(), kinds = new Set();
      const shield = (m, c) => { const k = Object.keys(m).find(s => m[s] === c + 'K'); return [-1, 0, 1].map(x => S.sqName(S.fileIdx(k) + x, S.rankIdx(k) + (c === 'w' ? 1 : -1))).filter(s => m[s] === c + 'P'); };
      let seen = 0, fewer = 0, open = 0;
      for (let i = 0; i < 300; i++) {
        const p = makePosition(1 + i % 6, { rng: mulberry32(i) }), [kind, id] = p.source.split(':');
        kinds.add(kind);
        if (kind !== 'puzzle') continue;
        const from = puzzles.filter(x => String(x.id) === id).map(x => fenToMap(x.fen)).filter(m => Object.keys(p.map).every(s => m[s] === p.map[s]));
        assert.ok(from.length, `${id}: pieces that are not in the puzzle`);
        seen++;
        if (from.every(m => Object.keys(m).length > Object.keys(p.map).length)) fewer++;
        if (from.every(m => [...shield(m, 'w'), ...shield(m, 'b')].some(s => !p.map[s]))) open++;
      }
      assert.deepEqual(sorted(kinds), ['line', 'puzzle']);
      assert.ok(fewer > seen * 0.75, `fewer pieces in ${fewer} of ${seen}`); assert.ok(open > seen * 0.1, `a pawn in front of a king missing in ${open} of ${seen}`);
      ctx.contains('The drill takes positions from openings and puzzles and usually removes some of the pieces, so a pawn in front of a king may be missing.');
    },
    // no pawn of either side on the file
    'rc-open-file'(ctx, f) {
      const map = fenToMap(ctx.chess.fen());
      assert.deepEqual(Object.keys(map).filter(s => s[0] === f && map[s][1] === 'P'), []);
      const at = S.SQUARES.filter(s => s[0] === f && map[s]);
      ctx.says(`the ${f}-file is open`, ...(at.length === 1 && at[0][1] === (map[at[0]][0] === 'w' ? '1' : '8') ? [`the ${f}-file is open in front of it`] : []));
    },
    // a pawn is where it started, or has moved: “The pawns have not moved”, “The one on h3 has moved one square”
    'rc-pawn-home'(ctx, ...squares) { for (const s of squares) { const p = ctx.chess.get(s); assert.equal(p?.type, 'p', s); assert.equal(s[1], p.color === 'w' ? '2' : '7', s); } ctx.contains(`pawns on ${listOf(squares)}. The pawns have not moved.`); },
    'rc-pawn-moved'(ctx, sq, n) {
      const p = ctx.chess.get(sq);
      assert.equal(p?.type, 'p', sq); assert.equal(Math.abs(+sq[1] - (p.color === 'w' ? 2 : 7)), +n, sq);
      ctx.contains(`The one on ${sq} has moved ${count(+n, 'square')}.`);
    },
    // the table of the levels: level, pieces, study time, one row for each level
    'rc-level-table'(ctx) {
      const rows = all(ctx.el, x => x.tag === 'tr').map(r => r.children.filter(x => x.tag).map(textOf));
      assert.deepEqual(rows, [['Level', 'Pieces', 'Study time'], ...COUNTS.map((n, i) => [`${i + 1}`, `${n}`, `${STUDY[i]} seconds`])]);
      ctx.whole(ctx.text);
    },
    // study time for each piece: more than `first` seconds at level 1, at most `most` from level `from` on
    'rc-per-piece'(ctx, first, from, most) {
      const each = COUNTS.map((n, i) => STUDY[i] / n);
      assert.ok(each[0] > +first && each[0] < +first + 1, `${each[0]}`);
      each.forEach((v, i) => assert.equal(v <= +most, i + 1 >= +from, `level ${i + 1}: ${v}`));
      ctx.contains(`At level 1 you have more than ${numberWord(+first)} seconds for each piece`); ctx.contains(`from level ${from} on at most ${numberWord(+most)}`);
    },
  };

  // ------------------------------------------------------------------------- the line of a text
  // the squares of each “rc-group” claim, one list for each li
  const groupsIn = el => all(el, x => x.tag === 'li').map(li => all(li, () => true).concat(li)
    .flatMap(x => (x.attrs['data-claim'] || '').split(';').map(c => c.trim().split(/\s+/)).filter(c => c[0] === 'rc-group').flatMap(c => c.slice(1)))).filter(g => g.length);
  const NAMES = { K: 'king', Q: 'queen', R: 'rook', B: 'bishop', N: 'knight', P: 'pawn' };
  const root = n => { while (n.parent) n = n.parent; return n; };
  function moves(ctx) {
    const at = closest(ctx.el, n => 'data-line' in n.attrs) || one(root(ctx.el), n => 'data-line' in n.attrs);
    assert.ok(at, 'no line of moves in this text');
    return lineOf(at);
  }
  function position(ctx, n) { const c = new Chess(); for (const m of moves(ctx).slice(0, n ?? Infinity)) c.move(m); return c; }
  const history = ctx => position(ctx).history({ verbose: true });
  // the squares that differ from the starting position: with a new piece on them, or empty
  function changed(ctx) {
    const c = position(ctx), start = new Chess(), diff = S.SQUARES.filter(s => pieceAt(c, s) !== pieceAt(start, s));
    return { diff, full: diff.filter(s => pieceAt(c, s)), empty: diff.filter(s => !pieceAt(c, s)) };
  }
  const pieceAt = (c, s) => { const p = c.get(s); return p ? p.color + p.type.toUpperCase() : null; };

  // the same rule in the words of the guide
  const ruleAlso = { 'kn-table': ['On the same colour the knight needs 2 moves if the squares are at most four files and four ranks apart, and 4 if they are farther apart. On different colours it needs 3.'] };
  return { ruleAlso, claims, rules, ruleText };
};
