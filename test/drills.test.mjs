// Tests for the drill generators and checkers (src/drills/gen.js) and the drill module contract.
// Every answer is cross-checked against an independent implementation written here (plain
// coordinate arithmetic and a small move generator), over thousands of seeded samples, and
// the yes/no questions are checked for balance.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import * as G from '../src/drills/gen.js';
import { DRILLS } from '../src/lib/curriculum.js';

// ---------------------------------------------------------------- independent reference
const F = s => s.charCodeAt(0) - 97;           // file 0..7
const RK = s => s.charCodeAt(1) - 49;          // rank 0..7
const SQ = (f, r) => (f >= 0 && f < 8 && r >= 0 && r < 8 ? String.fromCharCode(97 + f) + (r + 1) : null);
const ALL = [];
for (let r = 0; r < 8; r++) for (let f = 0; f < 8; f++) ALL.push(SQ(f, r));
const KN = [[1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2]];
const KG = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
const ORTHO = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const DIAG = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
const isL = (a, b) => { const x = Math.abs(F(a) - F(b)), y = Math.abs(RK(a) - RK(b)); return (x === 1 && y === 2) || (x === 2 && y === 1); };
const light = s => (F(s) + RK(s)) % 2 === 1;   // a1 is dark
const cheb = (a, b) => Math.max(Math.abs(F(a) - F(b)), Math.abs(RK(a) - RK(b)));
const knightNbrs = s => KN.map(([a, b]) => SQ(F(s) + a, RK(s) + b)).filter(Boolean);
function bfs(a) {
  const d = { [a]: 0 }, q = [a];
  for (let i = 0; i < q.length; i++) for (const n of knightNbrs(q[i])) if (!(n in d)) { d[n] = d[q[i]] + 1; q.push(n); }
  return d;
}
const DIST = Object.fromEntries(ALL.map(s => [s, bfs(s)]));
// every shortest knight path from a to b
function allShortest(a, b) {
  const db = DIST[b], out = [];
  const walk = path => {
    const cur = path[path.length - 1];
    if (cur === b) { out.push(path); return; }
    for (const n of knightNbrs(cur)) if (db[n] === db[cur] - 1) walk([...path, n]);
  };
  walk([a]);
  return out;
}
const validKnightPath = (p, a, b) => p[0] === a && p[p.length - 1] === b && p.slice(1).every((s, i) => isL(p[i], s));

// A small chess model: map { e4: 'wP', ... } (Board codes)
function attacksFrom(map, from) {
  const c = map[from][0], t = map[from][1], f = F(from), r = RK(from), out = [];
  const step = dirs => { for (const [a, b] of dirs) { const s = SQ(f + a, r + b); if (s) out.push(s); } };
  const slide = dirs => {
    for (const [a, b] of dirs) for (let i = 1; ; i++) { const s = SQ(f + a * i, r + b * i); if (!s) break; out.push(s); if (map[s]) break; }
  };
  if (t === 'N') step(KN);
  else if (t === 'K') step(KG);
  else if (t === 'P') step(c === 'w' ? [[-1, 1], [1, 1]] : [[-1, -1], [1, -1]]);
  else if (t === 'R') slide(ORTHO);
  else if (t === 'B') slide(DIAG);
  else slide([...ORTHO, ...DIAG]);
  return out;
}
const opp = c => (c === 'w' ? 'b' : 'w');
const kingOf = (map, c) => Object.keys(map).find(s => map[s] === c + 'K');
const attackersOf = (map, sq, by) => Object.keys(map).filter(s => map[s][0] === by && attacksFrom(map, s).includes(sq));
function legalTargets(map, from) {      // no castling or en passant: the FENs have neither
  const c = map[from][0], t = map[from][1], cands = [];
  if (t === 'P') {
    const d = c === 'w' ? 1 : -1, f = F(from), r = RK(from), one = SQ(f, r + d);
    if (one && !map[one]) {
      cands.push(one);
      const two = SQ(f, r + 2 * d);
      if (r === (c === 'w' ? 1 : 6) && two && !map[two]) cands.push(two);
    }
    for (const s of attacksFrom(map, from)) if (map[s] && map[s][0] !== c) cands.push(s);
  } else for (const s of attacksFrom(map, from)) if (!map[s] || map[s][0] !== c) cands.push(s);
  return cands.filter(to => {
    const m = { ...map }; m[to] = m[from]; delete m[from];
    return attackersOf(m, kingOf(m, c), opp(c)).length === 0;
  });
}
function pinnedRef(map, x) {           // absolute pin: taking the piece away exposes its king
  const c = map[x][0], k = kingOf(map, c);
  const before = attackersOf(map, k, opp(c));
  const m = { ...map }; delete m[x];
  return attackersOf(m, k, opp(c)).some(s => !before.includes(s));
}
const NAME = { king: 'K', queen: 'Q', rook: 'R', bishop: 'B', knight: 'N', pawn: 'P' };
const NAMES = { kings: 'K', queens: 'Q', rooks: 'R', bishops: 'B', knights: 'N', pawns: 'P' };
// "White: king g1, rooks a1 and f1, pawns f2, g2 and h2." -> entries
function parseSide(text, color) {
  const m = text.match(/^(White|Black): (.+)\.$/);
  assert.ok(m, `side text: ${text}`);
  assert.equal(m[1][0].toLowerCase(), color);
  const out = {};
  for (const grp of m[2].split(/, (?=(?:king|queen|rook|bishop|knight|pawn)s? )/)) {
    const g = grp.match(/^([a-z]+) (.+)$/);
    const t = NAME[g[1]] || NAMES[g[1]];
    assert.ok(t, `piece word in "${grp}"`);
    const squares = g[2].split(/, | and /);
    assert.equal(squares.length > 1, !!NAMES[g[1]], `plural matches count in "${grp}"`);
    for (const s of squares) { assert.match(s, /^[a-h][1-8]$/); assert.ok(!out[s]); out[s] = color + t; }
  }
  return out;
}
const piecePhrase = (map, sq, colour, word) => {
  assert.equal(map[sq], colour[0] + NAME[word], `the ${colour} ${word} is on ${sq}`);
};

// Count helper
const tally = (arr, key) => arr.reduce((o, x) => { const k = key(x); o[k] = (o[k] || 0) + 1; return o; }, {});
const share = (n, total) => n / total;

// ---------------------------------------------------------------- small helpers
test('helpers: rng, lists, route text', () => {
  const a = G.mulberry32(42), b = G.mulberry32(42);
  for (let i = 0; i < 100; i++) { const x = a(); assert.equal(x, b()); assert.ok(x >= 0 && x < 1); }
  assert.equal(G.andList([]), '');
  assert.equal(G.andList(['a1']), 'a1');
  assert.equal(G.andList(['a1', 'b2']), 'a1 and b2');
  assert.equal(G.andList(['a1', 'b2', 'c3']), 'a1, b2 and c3');
  assert.equal(G.pathText(['b1', 'c3', 'e4']), 'b1 → c3 → e4');
  const rng = G.mulberry32(1);
  for (let i = 0; i < 2000; i++) {
    const avoid = ALL.slice(0, 60);
    assert.ok(!avoid.includes(G.newSquare(rng, avoid)));
  }
  const counts = tally(Array.from({ length: 20000 }, () => G.wpick(rng, [['x', 1], ['y', 3]])), v => v);
  assert.ok(Math.abs(share(counts.y, 20000) - 0.75) < 0.02, `weighted pick ${counts.y}`);
});

// ---------------------------------------------------------------- square colour
test('square colour: answers and explanations match coordinate parity and chess.js', () => {
  const rng = G.mulberry32(7), chess = new Chess();
  const seen = new Set();
  let lightN = 0;
  for (let i = 0; i < 5000; i++) {
    const q = G.squareColorQ(rng);
    seen.add(q.sq);
    const want = light(q.sq) ? 'light' : 'dark';
    assert.equal(q.answer, want, q.sq);
    assert.equal(chess.squareColor(q.sq), want, `chess.js agrees on ${q.sq}`);
    const f = F(q.sq) + 1, r = RK(q.sq) + 1;
    assert.equal(q.explain, `${q.sq} is ${want}: ${q.sq[0]} is file ${f}, and ${f} + ${r} = ${f + r} is ${want === 'light' ? 'odd' : 'even'}.`);
    if (want === 'light') lightN++;
  }
  assert.equal(seen.size, 64, 'every square comes up');
  assert.ok(Math.abs(share(lightN, 5000) - 0.5) < 0.04, `light share ${lightN}`);
  // recent squares are avoided
  const avoid = ['e4', 'd5', 'a1'];
  for (let i = 0; i < 500; i++) assert.ok(!avoid.includes(G.squareColorQ(rng, avoid).sq));
});

// ---------------------------------------------------------------- same diagonal
test('same diagonal: answers, explanations, balance and near misses', () => {
  const rng = G.mulberry32(11);
  const qs = [];
  let prev = null;
  for (let i = 0; i < 6000; i++) {
    const q = G.sameDiagonalQ(rng, prev);
    const df = Math.abs(F(q.a) - F(q.b)), dr = Math.abs(RK(q.a) - RK(q.b));
    assert.notEqual(q.a, q.b);
    assert.equal(q.answer, df === dr, `${q.a} ${q.b}`);
    if (prev) assert.ok(!(prev.a === q.a && prev.b === q.b), 'never the same pair twice in a row');
    assert.ok(q.explain.endsWith(q.answer ? 'so yes.' : 'so no.'), q.explain);
    if (df === 0) assert.equal(q.explain, `${q.a} and ${q.b} are on the same file, so no.`);
    else if (dr === 0) assert.equal(q.explain, `${q.a} and ${q.b} are on the same rank, so no.`);
    else {
      const m = q.explain.match(/is (\d) files? and (\d) ranks?, so (yes|no)\.$/);
      assert.ok(m, q.explain);
      assert.deepEqual([+m[1], +m[2]], [df, dr]);
    }
    if (q.kind === 'near' || q.kind === 'near-1') {
      assert.equal(q.answer, false);
      assert.ok(cheb(q.a, q.b) >= 2, 'near misses are not neighbours');
      assert.equal(Math.abs(df - dr), q.kind === 'near' ? 2 : 1, 'a near miss is one or two files or ranks off a diagonal');
      assert.equal(light(q.a) === light(q.b), q.kind === 'near');
    }
    if (q.kind === 'colour') { assert.equal(q.answer, false); assert.equal(light(q.a), light(q.b)); }
    qs.push(q);
    prev = q;
  }
  const yes = qs.filter(q => q.answer).length;
  assert.ok(Math.abs(share(yes, qs.length) - 0.5) < 0.03, `yes share ${yes}/${qs.length}`);
  const kinds = tally(qs.filter(q => !q.answer), q => q.kind);
  const no = qs.length - yes;
  assert.ok(share(kinds.near, no) > 0.45, `near misses ${kinds.near}/${no}`);
  assert.ok(share(kinds['near-1'], no) > 0.12, `one-off near misses ${kinds['near-1']}/${no}`);
  assert.ok(share(kinds.colour, no) > 0.08, `same-colour no-cases ${kinds.colour}/${no}`);
  // diagonal squares share a colour; most no-cases do too, so colour alone does not give the
  // answer away ("same colour, so yes" would be right less than two times in three)
  const noSameColour = qs.filter(q => !q.answer && light(q.a) === light(q.b)).length;
  assert.ok(share(noSameColour, no) > 0.65, `no-cases on the same colour ${noSameColour}/${no}`);
});

// ---------------------------------------------------------------- diagonal end
test('diagonal end: the answer is the last square before the edge', () => {
  const rng = G.mulberry32(5);
  const VEC = { 'up-right': [1, 1], 'up-left': [-1, 1], 'down-right': [1, -1], 'down-left': [-1, -1] };
  const WORDS = { 'up-right': 'up and to the right', 'up-left': 'up and to the left', 'down-right': 'down and to the right', 'down-left': 'down and to the left' };
  const dirs = {}, lens = {};
  let prev = null;
  for (let i = 0; i < 5000; i++) {
    const q = G.diagonalEndQ(rng, prev);
    const [df, dr] = VEC[q.dir];
    const path = [];
    for (let f = F(q.from) + df, r = RK(q.from) + dr; SQ(f, r); f += df, r += dr) path.push(SQ(f, r));
    assert.ok(path.length > 0, `${q.from} is not already on the edge going ${q.dir}`);
    assert.deepEqual(q.path, path);
    assert.equal(q.answer, path[path.length - 1]);
    assert.equal(q.words, WORDS[q.dir]);
    const end = q.answer;
    assert.ok(F(end) === 0 || F(end) === 7 || RK(end) === 0 || RK(end) === 7, 'ends on the edge');
    assert.equal(G.explainDiagonalEnd(q), `${[q.from, ...path].join(' → ')}. The diagonal stops at ${end}.`);
    if (prev) assert.ok(!(prev.from === q.from && prev.dir === q.dir));
    dirs[q.dir] = (dirs[q.dir] || 0) + 1;
    lens[path.length] = (lens[path.length] || 0) + 1;
    prev = q;
  }
  for (const d of Object.keys(VEC)) assert.ok(dirs[d] > 1000, `direction ${d} used (${dirs[d]})`);
  for (let n = 1; n <= 7; n++) assert.ok(lens[n] > 0, `paths of length ${n} occur`);
  assert.ok(share(lens[1], 5000) < 0.2, `one-step answers are not too common (${lens[1]})`);
});

// ---------------------------------------------------------------- knight jump
test('knight jump: answers, balance and near-miss no-cases', () => {
  const rng = G.mulberry32(9);
  const qs = [];
  let prev = null;
  for (let i = 0; i < 6000; i++) {
    const q = G.knightJumpQ(rng, prev);
    assert.notEqual(q.a, q.b);
    assert.equal(q.answer, isL(q.a, q.b), `${q.a} ${q.b}`);
    assert.ok(q.explain.includes(q.answer ? 'so yes.' : 'so no.'), q.explain);
    if (!q.answer && light(q.a) === light(q.b)) assert.ok(q.explain.includes('a knight always changes colour'));
    if (prev) assert.ok(!(prev.a === q.a && prev.b === q.b));
    const df = Math.abs(F(q.a) - F(q.b)), dr = Math.abs(RK(q.a) - RK(q.b));
    // up = towards rank 8: a move down the file never says "up"
    if (df === 0) assert.ok(q.explain.includes(`straight ${RK(q.b) > RK(q.a) ? 'up' : 'down'} the file`), q.explain);
    assert.ok(!/\b(up|down)\b/.test(q.explain) || df === 0, `direction words only for moves along a file: ${q.explain}`);
    const kind = isL(q.a, q.b) ? 'yes' : df === 2 && dr === 2 ? 'diagonal-2' : cheb(q.a, q.b) === 1 ? 'adjacent'
      : (df + dr) % 2 === 0 ? 'same-colour' : 'other';
    assert.equal(q.kind, kind);
    assert.ok(cheb(q.a, q.b) <= 3, 'no-cases stay close: a real near miss');
    qs.push(q);
    prev = q;
  }
  const yes = qs.filter(q => q.answer).length, no = qs.length - yes;
  assert.ok(Math.abs(share(yes, qs.length) - 0.5) < 0.03, `yes share ${yes}`);
  const kinds = tally(qs.filter(q => !q.answer), q => q.kind);
  assert.ok(share(kinds['diagonal-2'], no) > 0.12, `two squares diagonally ${kinds['diagonal-2']}`);
  assert.ok(share(kinds.adjacent, no) > 0.12, `adjacent ${kinds.adjacent}`);
  assert.ok(share(kinds['same-colour'], no) > 0.15, `same colour ${kinds['same-colour']}`);
  // a knight always changes colour, but half the no-cases change colour too
  const noDiff = qs.filter(q => !q.answer && light(q.a) !== light(q.b)).length;
  assert.ok(Math.abs(share(noDiff, no) - 0.5) < 0.06, `no-cases on different colours ${noDiff}/${no}`);
  // every knight move from every square is reachable as a yes-case
  const pairs = new Set(qs.filter(q => q.answer).map(q => q.a + q.b));
  assert.ok(pairs.size > 250, `variety of yes pairs ${pairs.size}`);
  // the direction along a file follows the ranks (the explanation once said "up" for both)
  assert.equal(G.explainKnightJump('e2', 'e1'), 'e2 to e1 is 1 rank straight down the file, not 2 and 1, so no.');
  assert.equal(G.explainKnightJump('h4', 'h1'), 'h4 to h1 is 3 ranks straight down the file, not 2 and 1, so no.');
  assert.equal(G.explainKnightJump('e1', 'e3'), 'e1 to e3 is 2 ranks straight up the file, not 2 and 1, so no. Both squares are the same colour, and a knight always changes colour.');
  assert.equal(G.explainKnightJump('d4', 'b4'), 'd4 to b4 is 2 files along the rank, not 2 and 1, so no. Both squares are the same colour, and a knight always changes colour.');
});

// ---------------------------------------------------------------- knight distance
test('knight distance: BFS distances, shortest example paths, every answer and corner cases', () => {
  // well-known values
  assert.equal(G.knightDistances('a1').b2, 4);
  assert.equal(G.knightDistances('a1').h8, 6);
  assert.equal(G.knightDistances('e4').e5, 3);
  assert.equal(G.knightDistances('d4').e5, 2);
  for (const a of ALL) for (const b of ALL) assert.equal(G.knightDistances(a)[b], DIST[a][b]);
  const rng = G.mulberry32(3);
  const answers = {}, kinds = {};
  let cornerDiag = 0, prev = null;
  for (let i = 0; i < 5000; i++) {
    const q = G.knightDistanceQ(rng, prev);
    assert.notEqual(q.a, q.b);
    assert.equal(q.answer, DIST[q.a][q.b], `${q.a} ${q.b}`);
    assert.ok(q.answer >= 1 && q.answer <= 6);
    assert.ok(validKnightPath(q.path, q.a, q.b), `path ${q.path}`);
    assert.equal(q.path.length - 1, q.answer, 'the example path is a shortest one');
    assert.equal(G.explainKnightDistance(q), `${q.a} to ${q.b} takes ${q.answer} move${q.answer === 1 ? '' : 's'}, for example ${q.path.join(' → ')}.`);
    // the parity rule from the tip holds
    assert.equal(q.answer % 2 === 0, light(q.a) === light(q.b));
    if (prev) assert.ok(!(prev.a === q.a && prev.b === q.b));
    answers[q.answer] = (answers[q.answer] || 0) + 1;
    kinds[q.kind] = (kinds[q.kind] || 0) + 1;
    if (q.kind === 'corner' && cheb(q.a, q.b) === 1 && F(q.a) !== F(q.b) && RK(q.a) !== RK(q.b)) cornerDiag++;
    prev = q;
  }
  for (let n = 1; n <= 6; n++) assert.ok(answers[n] > 100, `answer ${n} comes up (${answers[n]})`);
  assert.ok(Math.max(...Object.values(answers)) / 5000 < 0.35, 'no single answer dominates');
  assert.ok(kinds.corner > 1000, `corner cases ${kinds.corner}`);
  assert.ok(cornerDiag > 200, `a1 → b2 style cases ${cornerDiag}`);
});

// ---------------------------------------------------------------- knight route
test('knight route: questions always ask for the minimum', () => {
  const rng = G.mulberry32(13);
  const ns = {};
  let prev = null;
  for (let i = 0; i < 3000; i++) {
    const q = G.knightRouteQ(rng, prev);
    assert.equal(q.n, DIST[q.a][q.b], `${q.a} ${q.b}`);
    assert.ok(q.n >= 2 && q.n <= 4);
    assert.ok(validKnightPath(q.path, q.a, q.b));
    assert.equal(q.path.length - 1, q.n);
    if (prev) assert.ok(!(prev.a === q.a && prev.b === q.b));
    ns[q.n] = (ns[q.n] || 0) + 1;
    prev = q;
  }
  for (const n of [2, 3, 4]) assert.ok(ns[n] > 400, `routes of ${n} moves (${ns[n]})`);
});

test('knight route: every shortest route is accepted, in every way of typing it', () => {
  const rng = G.mulberry32(17);
  const styles = [
    p => p.join(' '), p => p.join(','), p => p.join(', '), p => p.join('-'), p => p.join(' - '),
    p => p.join(' → '), p => p.join('->'), p => p.join(''), p => p.map(s => 'N' + s).join(' '),
    p => p.map(s => s.toUpperCase()).join(' '), p => `  ${p.join('   ')}  `, p => p.join('; '),
  ];
  let checked = 0;
  for (let i = 0; i < 400; i++) {
    const q = G.knightRouteQ(rng);
    for (const path of allShortest(q.a, q.b)) {
      const hops = path.slice(1);
      for (const style of styles) {
        for (const typed of [hops, path]) {                    // the start square is optional
          const res = G.checkKnightRoute(q.a, q.b, q.n, style(typed));
          assert.equal(res.ok, true, `${q.a}→${q.b} "${style(typed)}": ${res.reason || res.message}`);
          assert.deepEqual(res.squares, hops);
          checked++;
        }
      }
    }
  }
  assert.ok(checked > 10000, `checked ${checked} typed routes`);
});

test('knight route: wrong routes are rejected with the exact reason', () => {
  const rng = G.mulberry32(19);
  for (let i = 0; i < 1500; i++) {
    const q = G.knightRouteQ(rng);
    const hops = q.path.slice(1);
    // 1. one hop replaced by a square that is not a knight move from the previous one
    const k = Math.floor(rng() * (hops.length - 1));         // not the last hop
    const from = k === 0 ? q.a : hops[k - 1];
    const bad = ALL.find(s => s !== from && !isL(from, s) && cheb(from, s) <= 2 && s !== hops[k]);
    const broken = [...hops]; broken[k] = bad;
    let res = G.checkKnightRoute(q.a, q.b, q.n, broken.join(' '));
    assert.equal(res.ok, false);
    assert.equal(res.reason, `${from} to ${bad} is not a knight move.`);
    // 2. a valid knight walk that stops short of the target
    const short = hops.slice(0, -1);
    res = G.checkKnightRoute(q.a, q.b, q.n, short.join(' '));
    assert.equal(res.ok, false);
    assert.equal(res.reason, `Your route ends on ${short[short.length - 1]}, not ${q.b}.`);
    // 3. a valid route to the target that is two moves too long (a detour out and back)
    const out = knightNbrs(q.a).find(s => s !== hops[0]);
    const long = [out, q.a, ...hops];
    res = G.checkKnightRoute(q.a, q.b, q.n, long.join(' '));
    assert.equal(res.ok, false);
    assert.equal(res.reason, `That route takes ${q.n + 2} moves; the shortest takes ${q.n}.`);
    // 4. the same square twice in a row
    res = G.checkKnightRoute(q.a, q.b, q.n, [hops[0], hops[0], ...hops.slice(1)].join(' '));
    assert.equal(res.ok, false);
    assert.match(res.reason, /is listed twice in a row/);
  }
});

test('knight route: unreadable input is a format message, not a wrong answer', () => {
  for (const text of ['', '   ', 'z9', 'c3 xx', 'c3 d', 'c9 d5', 'hello', 'n', 'c3 d5 e']) {
    const res = G.checkKnightRoute('b1', 'e4', 3, text);
    assert.equal(res.format, true, `"${text}"`);
    assert.equal(typeof res.message, 'string');
    assert.ok(res.message.length > 10);
  }
  assert.equal(G.checkKnightRoute('b1', 'e4', 3, 'b1').format, true, 'only the start square');
  assert.match(G.checkKnightRoute('b1', 'e4', 3, 'c3 xx').message, /“xx” is not a square/);
  assert.deepEqual(G.parseRoute('Nc3-Nd5 e3').squares, ['c3', 'd5', 'e3']);
  assert.deepEqual(G.parseRoute('c3d5e3').squares, ['c3', 'd5', 'e3']);
  assert.deepEqual(G.parseRoute('C3, D5; E3').squares, ['c3', 'd5', 'e3']);
  assert.deepEqual(G.parseRoute('b1 → c3 → e4').squares, ['b1', 'c3', 'e4']);
});

// ---------------------------------------------------------------- line of sight
const QRE = {
  attack: /^Does the (white|black) (king|queen|rook|bishop|knight|pawn) on ([a-h][1-8]) (attack|defend) (?:([a-h][1-8])|the (white|black) (king|queen|rook|bishop|knight|pawn) on ([a-h][1-8]))\?$/,
  check: /^Is the (white|black) king in check\?$/,
  legal: /^Can the (white|black) (king|queen|rook|bishop|knight|pawn) on ([a-h][1-8]) legally move to ([a-h][1-8])\?$/,
  pin: /^Is the (white|black) (queen|rook|bishop|knight|pawn) on ([a-h][1-8]) pinned to its king\?$/,
};

function checkLineOfSight(q) {
  const ctx = `${q.words.text} ${q.text}`;
  // the position: the words describe exactly the map, and the FEN matches
  const map = { ...parseSide(q.words.white, 'w'), ...parseSide(q.words.black, 'b') };
  assert.deepEqual(map, q.map, ctx);
  assert.equal(q.words.toMove, `${q.turn === 'w' ? 'White' : 'Black'} to move.`);
  assert.equal(q.words.text, `${q.words.white} ${q.words.black} ${q.words.toMove}`);
  assert.equal(new Chess(q.fen).fen(), q.fen.replace(/ - - 0 1$/, ' - - 0 1'));
  assert.equal(q.fen.split(' ')[1], q.turn);
  // a sensible legal position
  const n = Object.keys(map).length;
  assert.ok(n >= 3 && n <= 6, `3 to 6 pieces: ${ctx}`);
  const wk = kingOf(map, 'w'), bk = kingOf(map, 'b');
  assert.equal(Object.values(map).filter(v => v === 'wK').length, 1);
  assert.equal(Object.values(map).filter(v => v === 'bK').length, 1);
  assert.ok(cheb(wk, bk) >= 2, `kings apart: ${ctx}`);
  for (const [s, v] of Object.entries(map)) if (v[1] === 'P') assert.ok(s[1] !== '1' && s[1] !== '8', `pawn rank: ${ctx}`);
  const toMove = q.turn, waiting = opp(toMove);
  assert.equal(attackersOf(map, kingOf(map, waiting), toMove).length, 0, `side not to move is not in check: ${ctx}`);
  assert.ok(attackersOf(map, kingOf(map, toMove), waiting).length <= 1, `at most one checker: ${ctx}`);
  const anyMove = Object.keys(map).some(s => map[s][0] === toMove && legalTargets(map, s).length > 0);
  assert.ok(anyMove, `side to move has a move: ${ctx}`);
  // the answer, from the independent model
  let m, answer;
  if ((m = q.text.match(QRE.attack))) {
    assert.equal(q.type, 'attack');
    const [, col, word, x, verb, ysq, ycol, yword, ypiece] = m;
    piecePhrase(map, x, col, word);
    const y = ysq || ypiece;
    if (ysq) assert.equal(map[y], undefined, `an empty target is named by its square only: ${ctx}`);
    else {
      piecePhrase(map, y, ycol, yword);
      assert.equal(verb, ycol === col ? 'defend' : 'attack', `attack an enemy piece, defend an own piece: ${ctx}`);
      assert.notEqual(map[y], col[0] + 'K', `never "defend the king": ${ctx}`);
    }
    assert.notEqual(word, 'king', `the attacker is not a king: ${ctx}`);
    assert.equal(pinnedRef(map, x), false, `pinned attackers are not asked about: ${ctx}`);
    answer = attacksFrom(map, x).includes(y);
  } else if ((m = q.text.match(QRE.check))) {
    assert.equal(q.type, 'check');
    assert.equal(m[1][0], toMove, `"in check" asks about the side to move: ${ctx}`);
    answer = attackersOf(map, kingOf(map, toMove), waiting).length > 0;
  } else if ((m = q.text.match(QRE.legal))) {
    assert.equal(q.type, 'legal');
    const [, col, word, x, y] = m;
    piecePhrase(map, x, col, word);
    assert.equal(col[0], toMove, `legal moves are asked for the side to move: ${ctx}`);
    answer = legalTargets(map, x).includes(y);
  } else if ((m = q.text.match(QRE.pin))) {
    assert.equal(q.type, 'pin');
    const [, col, word, x] = m;
    piecePhrase(map, x, col, word);
    answer = pinnedRef(map, x);
  } else assert.fail(`unexpected wording: ${q.text}`);
  assert.equal(q.answer, answer, `answer: ${ctx} (explain: ${q.explain})`);
  assert.ok(q.explain.startsWith(answer ? 'Yes. ' : 'No. '), `explanation agrees: ${q.explain}`);
  assert.ok(q.explain.length > 12);
  // the after-answer board only marks squares of this position
  for (const [s] of q.show.marks) assert.match(s, /^[a-h][1-8]$/);
  for (const [a, b] of q.show.arrows) { assert.match(a, /^[a-h][1-8]$/); assert.match(b, /^[a-h][1-8]$/); }
  return answer;
}

test('line of sight: positions, wording and answers agree with an independent model', () => {
  const rng = G.mulberry32(2024);
  const before = G.losStats.mismatch;
  const byType = {};
  for (let i = 0; i < 3000; i++) {
    const q = G.lineOfSightQ(rng);
    const a = checkLineOfSight(q);
    const t = (byType[q.type] ||= { yes: 0, no: 0 });
    t[a ? 'yes' : 'no']++;
  }
  for (const type of G.LOS_TYPES) {
    const { yes, no } = byType[type];
    assert.ok(yes + no > 300, `${type} questions come up (${yes + no})`);
    assert.ok(Math.abs(share(yes, yes + no) - 0.5) < 0.06, `${type} yes/no balance ${yes}/${no}`);
  }
  // chess.js and the explanation geometry in gen.js never disagreed while generating
  assert.equal(G.losStats.mismatch - before, 0, 'geometry and chess.js agree');
});

test('line of sight: each type on demand, both answers, many seeds', () => {
  for (const type of G.LOS_TYPES) {
    for (const want of [true, false]) {
      const rng = G.mulberry32(type.length * 1000 + (want ? 1 : 2));
      for (let i = 0; i < 250; i++) {
        const q = G.lineOfSightQ(rng, { type, want });
        assert.equal(q.type, type);
        assert.equal(q.answer, want);
        checkLineOfSight(q);
      }
    }
  }
});

test('line of sight: near misses dominate the no-answers', () => {
  const rng = G.mulberry32(77);
  let blockedAttack = 0, attackNo = 0, offlineOrBlockedCheck = 0, checkNo = 0;
  for (let i = 0; i < 1500; i++) {
    const q = G.lineOfSightQ(rng, { type: 'attack', want: false });
    attackNo++;
    if (/is in the way|not a knight jump|diagonally forward|only reaches/.test(q.explain)) blockedAttack++;
    const c = G.lineOfSightQ(rng, { type: 'check', want: false });
    checkNo++;
    if (!/^No\. Nothing/.test(c.explain)) offlineOrBlockedCheck++;
  }
  assert.ok(share(blockedAttack, attackNo) > 0.5, `attack no-cases are close calls (${blockedAttack}/${attackNo})`);
  assert.ok(share(offlineOrBlockedCheck, checkNo) > 0.6, `check no-cases have a piece nearly giving check (${offlineOrBlockedCheck}/${checkNo})`);
});

test('line of sight: describePosition order and wording', () => {
  const map = { h2: 'wP', g1: 'wK', f2: 'wP', a1: 'wR', f1: 'wR', g2: 'wP', e8: 'bK', c6: 'bN', d8: 'bQ' };
  const w = G.describePosition(map, 'b');
  assert.equal(w.white, 'White: king g1, rooks a1 and f1, pawns f2, g2 and h2.');
  assert.equal(w.black, 'Black: king e8, queen d8, knight c6.');
  assert.equal(w.toMove, 'Black to move.');
  assert.equal(G.lineName('e2', 'e7'), 'the e-file');
  assert.equal(G.lineName('a4', 'h4'), 'the 4th rank');
  assert.equal(G.lineName('e8', 'b5'), 'the b5–e8 diagonal');
});

// ---------------------------------------------------------------- drill modules
test('drill modules follow the contract', async () => {
  const ids = ['find-square', 'name-square', 'square-color', 'same-diagonal', 'diagonal-end', 'knight-jump',
    'knight-distance', 'knight-route', 'line-of-sight', 'move-memory', 'recall'];
  assert.deepEqual([...ids].sort(), Object.keys(DRILLS).sort(), 'one module per drill in the curriculum');
  for (const id of ids) {
    const mod = (await import(`../src/drills/${id}.js`)).default;
    assert.equal(mod.id, id);
    for (const fn of ['mount', 'start', 'stop']) assert.equal(typeof mod[fn], 'function', `${id}.${fn}`);
    const keys = new Set();
    for (const o of mod.options || []) {
      assert.ok(!keys.has(o.key), `${id}: option ${o.key} once`);
      keys.add(o.key);
      assert.ok(o.label && /^[A-Z]/.test(o.label), `${id}: option label in sentence case`);
      if (o.type === 'seg') assert.ok(o.choices.some(([v]) => v === o.default), `${id}: ${o.key} default is a choice`);
      else assert.equal(o.type, 'check');
    }
    if (!mod.disabled) {
      assert.match(mod.how, /<kbd>/, `${id}: the how-to line names keys`);
      assert.ok(mod.tip && mod.tip.length > 20, `${id}: a tip`);
      // touch screens show `tap` instead: tap wording, no keys
      assert.match(mod.tap || '', /\btap\b/i, `${id}: a how-to line for touch screens`);
      assert.doesNotMatch(mod.tap, /<kbd>|\b(press|Enter|Space|Backspace|Esc)\b/i, `${id}: no keys on touch screens: ${mod.tap}`);
      assert.match(mod.tap, /^[A-Z]/, `${id}: sentence case`);
    }
  }
});

// ---------------------------------------------------------------- module behaviour (stub DOM)
// Each module runs against a fake api and stand-ins for the elements it builds in mount():
// every selector gets its own stub, so a module can set text and listeners without a browser.
function stub() {
  const kids = new Map(), on = {};
  const el = {
    hidden: false, textContent: '', innerHTML: '', value: '', disabled: false, dataset: {}, offsetWidth: 0,
    style: { setProperty() {}, removeProperty() {} },
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    querySelector: sel => { if (!kids.has(sel)) kids.set(sel, stub()); return kids.get(sel); },
    querySelectorAll: () => [],
    addEventListener: (type, fn) => { (on[type] ||= []).push(fn); },
    removeEventListener() {}, append() {}, replaceChildren() {}, focus() {}, blur() {}, closest: () => null,
    attrs: {}, setAttribute: (k, v) => { el.attrs[k] = String(v); }, getAttribute: k => el.attrs[k] ?? null,
    // fire('keydown', { key: 'Enter' }) → the event, with defaultPrevented once a listener called preventDefault()
    fire: (type, init = {}) => {
      const ev = { target: el, defaultPrevented: false, preventDefault() { ev.defaultPrevented = true; }, ...init };
      for (const fn of on[type] || []) fn(ev);
      return ev;
    },
  };
  return el;
}
function fakeApi(id, opts = {}) {
  const log = { feedback: [], answers: [], boards: [], pick: null, shown: [] };
  const board = o => {
    const b = { orientation: 'white', opts: o, marks: [] };
    return new Proxy(b, {
      get: (t, k) => (k in t ? t[k] : k === 'mark' ? (sq, cls) => t.marks.push([sq, cls])
        : k === 'setOrientation' ? side => { t.orientation = side; } : () => {}),
    });
  };
  const api = {
    id, meta: DRILLS[id], running: true, busy: false, answered: 0, touch: false,
    store: { recordDrill() {} }, speech: { stopSpeaking() {} },
    opt: k => opts[k], say: () => Promise.resolve(), feedback: t => log.feedback.push(t), setStatus() {},
    answer(ok, info) { log.answers.push({ ok, info }); api.answered++; return Promise.resolve(true); },
    end() { api.running = false; }, pause: () => Promise.resolve(true), wait: () => Promise.resolve(true), later() {},
    choices(el, defs, onPick) { log.pick = onPick; return { el: stub(), button() {}, mark() {}, clear() {} }; },
    squareEntry(el, { onSquare }) { log.pick = onSquare; return { reset() {}, show: (...a) => log.shown.push(a) }; },
    board(el, o) { const b = board(o); log.boards.push(b); return b; },
    dock() {}, keys() {}, onKeys: () => () => {}, keepFocus() {},
  };
  return { api, log };
}
const settle = () => new Promise(r => setImmediate(r));

test('name the square: a right answer stays green in the slots a moment, as the next question comes at once', async () => {
  const mod = (await import('../src/drills/name-square.js')).default;
  const { api, log } = fakeApi('name-square', { side: 'white', coords: 'off' });
  mod.mount(stub(), api);
  mod.start(api);
  const target = () => log.boards[0].marks.filter(([, c]) => c === 'focus').pop()[0];
  for (let i = 0; i < 3; i++) {
    const sq = target();
    log.pick(sq);
    await settle();
    const [shown, kind, ms] = log.shown.at(-1);
    assert.deepEqual([shown, kind], [sq, 'good']);
    assert.ok(ms >= 200 && ms <= 600, `held ${ms} ms`);
    assert.equal(log.answers.at(-1).ok, true);
  }
  mod.stop();
});

test('timed and count drills clear the last feedback for each new question, and their reviews do not repeat the question', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });   // the spoken-explanation cap (4–5 s) never holds a test up
  const hadMM = 'matchMedia' in globalThis;
  if (!hadMM) globalThis.matchMedia = () => ({ matches: false });
  try {
    // id → [read the question from the stubs, give a wrong answer]
    const wrong = {
      'square-color': el => { const sq = el.querySelector('#dr-sc-prompt').textContent; return light(sq) ? 'dark' : 'light'; },
      'same-diagonal': el => { const [a, b] = el.querySelector('#dr-sd-prompt').textContent.split(' and '); return Math.abs(F(a) - F(b)) !== Math.abs(RK(a) - RK(b)); },
      'knight-jump': el => { const [a, b] = el.querySelector('#dr-kj-prompt').textContent.split(' → '); return !isL(a, b); },
      'knight-distance': el => { const [a, b] = el.querySelector('#dr-kd-prompt').textContent.split(' → '); const d = DIST[a][b]; return d === 6 ? 5 : d + 1; },
      'diagonal-end': el => /From ([a-h][1-8])/.exec(el.querySelector('#dr-de-prompt').textContent)[1],
      'name-square': (el, log) => { const t = log.boards[0].marks.filter(([, c]) => c === 'focus').pop()[0]; return t === 'a1' ? 'h8' : 'a1'; },
      'find-square': el => (el.querySelector('#dr-fs-prompt').textContent === 'a1' ? 'h8' : 'a1'),
      'line-of-sight': () => true,   // either answer will do here
    };
    for (const id of [...Object.keys(wrong), 'knight-route']) {
      const mod = (await import(`../src/drills/${id}.js`)).default;
      const { api, log } = fakeApi(id, { board: true, side: 'white', coords: 'off' });
      const el = stub();
      mod.mount(el, api);
      mod.start(api);
      const cleared = () => log.feedback.filter(x => x === '').length;
      assert.equal(cleared(), 1, `${id}: the first question starts with an empty feedback line`);
      for (let i = 0; i < 3; i++) {
        if (id === 'knight-route') {
          el.querySelector('#dr-kr-input').value = /to ([a-h][1-8])/.exec(el.querySelector('#dr-kr-prompt').textContent)[1];
          el.querySelector('#dr-kr-input').fire('keydown', { key: 'Enter' });
        } else if (id === 'find-square') log.boards[0].opts.onSquare(wrong[id](el, log));
        else log.pick(wrong[id](el, log));
        await settle();
        t.mock.timers.tick(6000);
        await settle();
        assert.equal(log.answers.length, i + 1, `${id}: answered`);
        assert.equal(cleared(), i + 2, `${id}: the next question clears the feedback line`);
      }
      for (const { ok, info } of log.answers) {
        const body = info.review || info.explain || '';
        if (info.q) assert.ok(!body.startsWith(info.q.replace(/[:.]$/, '')), `${id}: the review repeats the question: ${info.q} | ${body}`);
        if (!ok && ['square-color', 'same-diagonal', 'knight-jump'].includes(id)) {
          assert.equal(info.q, undefined, `${id}: the explanation names the squares`);
          assert.equal(body, `${info.explain} You answered ${info.given}.`, `${id}: the review says what was answered`);
        }
        if (!ok && DRILLS[id].kind === 'count') assert.ok(info.show, `${id}: the explanation board is brought on screen with Continue`);
        // the feedback stays true once the marks on the board are gone: no colours named
        if (!ok && id === 'find-square') assert.equal(info.explain, `You picked ${info.given}. The square was ${info.expected}.`);
        // the explanation boards of timed drills are fitted to the room on screen (api.answer's show)
        if (['square-color', 'same-diagonal', 'knight-jump'].includes(id)) assert.equal(!!info.show, !ok, `${id}: show with a wrong answer only`);
      }
      // boards that must fit on the screen with the run are marked for the framework to size
      assert.match(el.innerHTML, /<div class="[^"]*" id="[^"]+" data-fit[ >]/, `${id}: a data-fit board box`);
      if (id === 'name-square') assert.ok(log.shown.length === 3 && log.shown.every(([sq, kind, ms]) => /^[a-h][1-8]$/.test(sq) && kind === 'bad' && !ms), 'a wrong answer stays red in the slots until the next question');
      mod.stop();
    }
  } finally {
    if (!hadMM) delete globalThis.matchMedia;
  }
});

// Lines of a live region that change together are read in any order, and a question outside it not at all.
test('line of sight: a screen reader gets the position and the question in one piece', async () => {
  const mod = (await import('../src/drills/line-of-sight.js')).default;
  const { api } = fakeApi('line-of-sight', { board: true });
  const el = stub(), text = id => el.querySelector(id).textContent;
  mod.mount(el, api);
  mod.start(api);
  assert.match(text('#dr-los-q'), /\?$/);
  assert.equal(text('#dr-los-live'), ['#dr-los-white', '#dr-los-black', '#dr-los-move', '#dr-los-q'].map(text).join(' '));
  assert.deepEqual(el.innerHTML.match(/<[^>]* aria-live=[^>]*>/g), ['<p class="visually-hidden" id="dr-los-live" aria-live="polite">'], 'and hears it once');
  mod.stop();
});

// Browser globals the answer-box modules use (a key handler on the document, the pointer query),
// and a clock that can be moved on (performance.now), for the tests below.
async function withPage(fn) {
  const realNow = performance.now;
  const clock = { shift: 0 };
  performance.now = () => realNow.call(performance) + clock.shift;
  const globals = {
    matchMedia: () => ({ matches: false }),
    document: { addEventListener() {}, removeEventListener() {}, querySelector: () => null, createElement: () => stub() },
  };
  const saved = {};
  for (const [k, v] of Object.entries(globals)) { saved[k] = Object.getOwnPropertyDescriptor(globalThis, k); globalThis[k] = v; }
  try {
    await fn(clock);
  } finally {
    delete performance.now;
    for (const [k, d] of Object.entries(saved)) { if (d) Object.defineProperty(globalThis, k, d); else delete globalThis[k]; }
  }
}

// A frame sandboxed without allow-forms never fires 'submit' (the browser blocks the submission
// first), so the typed answers of Knight route and Position recall are sent by Enter in their box
// and by their button, which cancel the submission. A 'submit' that still comes (an on-screen
// keyboard's Go) is a fallback that never sends twice.
test('typed answers: Enter and the button send once and cancel the form submission; a submission alone still sends', async () => {
  await withPage(async clock => {
    // Knight route: an unreadable route only shows a message, so every send can be counted
    {
      const mod = (await import('../src/drills/knight-route.js')).default;
      const { api, log } = fakeApi('knight-route', {});
      const el = stub();
      mod.mount(el, api);
      mod.start(api);
      const input = el.querySelector('#dr-kr-input'), form = el.querySelector('#dr-kr-form'), check = el.querySelector('#dr-kr-check');
      const sent = () => log.feedback.filter(Boolean).length;
      input.value = 'zz';
      let ev = input.fire('keydown', { key: 'Enter' });
      assert.equal(ev.defaultPrevented, true, 'Enter cancels the browser\'s submission');
      assert.equal(sent(), 1, 'Enter sends');
      ev = input.fire('keydown', { key: 'Enter', repeat: true });
      assert.equal(ev.defaultPrevented, true);
      assert.equal(sent(), 1, 'a held Enter sends once');
      ev = input.fire('keydown', { key: 'Enter', isComposing: true });
      assert.equal(sent(), 1, 'an Enter that ends a composition is not a send');
      ev = form.fire('submit');
      assert.equal(ev.defaultPrevented, true, 'a submission never leaves the page');
      assert.equal(sent(), 1, 'a submission right after a send does not send again');
      ev = check.fire('click');
      assert.equal(ev.defaultPrevented, true, 'Check cancels the submission');
      assert.equal(sent(), 2, 'Check sends');
      clock.shift += 1000;
      assert.equal(form.fire('submit').defaultPrevented, true);
      assert.equal(sent(), 3, 'a submission on its own sends');
      assert.equal(input.fire('keydown', { key: 'a' }).defaultPrevented, false, 'other keys type');
      // a real answer is counted once, whatever else follows the Enter
      input.value = /to ([a-h][1-8])/.exec(el.querySelector('#dr-kr-prompt').textContent)[1];
      input.fire('keydown', { key: 'Enter' });
      input.fire('keydown', { key: 'Enter', repeat: true });
      form.fire('submit');
      await settle();
      assert.equal(log.answers.length, 1);
      mod.stop();
    }
    // Position recall: Enter in an empty box asks first and checks the second time
    {
      const mod = (await import('../src/drills/recall.js')).default;
      const { bookReady } = await import('../src/data/openings.js');
      const { api, log } = fakeApi('recall', { level: '1' });
      api.board = (bel, o) => new Proxy({ el: stub(), opts: o }, { get: (t, k) => (k in t ? t[k] : () => {}) });
      const el = stub();
      const $ = sel => el.querySelector(sel);
      const phase = () => $('.dr-rc').dataset.phase;
      mod.mount(el, api);
      try {
        mod.idle(api);
        mod.start(api);
        await bookReady();
        await settle();
        assert.equal(phase(), 'study');
        $('#dr-rc-ready').fire('click');
        assert.equal(phase(), 'build');
        const input = $('#dr-rc-input'), form = $('#dr-rc-form'), place = $('#dr-rc-place');
        input.value = '';
        assert.equal(input.fire('keydown', { key: 'Enter' }).defaultPrevented, true);
        assert.match(log.feedback.at(-1), /^You have placed 0 of \d pieces\. Press Enter again to check anyway\.$/);
        input.fire('keydown', { key: 'Enter', repeat: true });
        form.fire('submit');
        assert.equal(phase(), 'build', 'a held Enter, or a submission right after, does not check as well');
        assert.equal(place.fire('click').defaultPrevented, true);
        assert.equal(phase(), 'result', 'the second send checks');
        await settle();
        await settle();
        assert.equal(phase(), 'study', 'Try another position');
        $('#dr-rc-ready').fire('click');
        clock.shift += 1000;
        input.value = 'Ke1 ke8';
        assert.equal(form.fire('submit').defaultPrevented, true);
        assert.equal(log.feedback.at(-1), 'White king on e1, black king on e8.', 'a submission on its own places');
        assert.equal(input.value, '');
      } finally {
        mod.stop();
      }
    }
  });
});

// Move memory's Pause button says what it does ("Pause", "Resume"); a pressed state as well would
// read inverted ("Resume, pressed" while paused), so it has none.
test('move memory: the Pause button changes its label and has no pressed state', async () => {
  await withPage(async () => {
    const mod = (await import('../src/drills/move-memory.js')).default;
    const { api } = fakeApi('move-memory', { level: '1', pace: 'fast' });
    const el = stub();
    mod.mount(el, api);
    assert.match(el.innerHTML, /<button type="button" class="btn" id="dr-mm-pause"><span id="dr-mm-pause-label">Pause<\/span> <kbd>Space<\/kbd><\/button>/);
    // the review's headings come under the runner's h1
    assert.match(el.innerHTML, /<h2>The moves<\/h2>[\s\S]*<h2>Your answers<\/h2>/);
    assert.doesNotMatch(el.innerHTML, /<h[3-6][\s>]/);
    const pause = el.querySelector('#dr-mm-pause'), label = el.querySelector('#dr-mm-pause-label');
    try {
      mod.start(api);
      // the moves: the book's, sometimes continued by the engine (about 0.3 s a move here)
      for (let i = 0; i < 2000 && el.querySelector('.dr-mm').dataset.phase !== 'intro'; i++) await new Promise(r => setTimeout(r, 5));
      assert.equal(el.querySelector('.dr-mm').dataset.phase, 'intro', 'the moves are ready');
      assert.equal(label.textContent, 'Pause');
      pause.fire('click');
      assert.equal(label.textContent, 'Resume');
      assert.equal(pause.getAttribute('aria-pressed'), null);
      pause.fire('click');
      assert.equal(label.textContent, 'Pause');
      assert.equal(pause.getAttribute('aria-pressed'), null);
    } finally {
      mod.stop();
    }
  });
});

// ---------------------------------------------------------------- markup and styles
test('drills markup and styles: Stop shows its key, key hints and red texts keep their contrast, disabled options show in forced colours', async () => {
  const { readFileSync } = await import('node:fs');
  const read = f => readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const html = read('content/drills.html'), css = read('css/drills.css'), mem = read('css/drills-memory.css');
  // Escape does what Stop does, and Stop says so where key hints show
  assert.match(html, /<button type="button" class="btn ghost dr-stop" id="dr-stop">Stop <kbd>Esc<\/kbd><\/button>/);
  const touchAt = css.indexOf('@media(hover:none) and (pointer:coarse){');
  assert.ok(touchAt > 0, 'the touch-screen block');
  const touch = css.slice(touchAt, css.indexOf('\n}', touchAt));
  assert.match(touch, /#v-drills \.dr-stop kbd[^{]*\{display:none\}/, 'no key hint on touch screens');
  for (const [name, text] of [['drills.css', css], ['drills-memory.css', mem]]) {
    // text is never faded with opacity: key hints on buttons (the red ones too), the paused move
    for (const [, sel, body] of text.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (/kbd|-san\b|-words\b|is-paused/.test(sel)) assert.doesNotMatch(body, /opacity/, `${name}: ${sel.trim()} fades its text`);
    }
    // red text uses --accent-text (--accent, and --bad with it, are for fills, rings and marks)
    assert.doesNotMatch(text, /(^|[{;\s])color:\s*var\(--(accent|bad)\)\s*[;}]/m, `${name}: red text in --accent-text`);
  }
  for (const sel of ['.dr-hud-time.low', '.dr-entry-show.bad .dr-slot']) assert.match(css, new RegExp(`${sel.replace(/[.[\]]/g, '\\$&')}\\{[^}]*color:var\\(--accent-text\\)`), sel);
  assert.match(mem, /\.dr-rc-clock\.low b\{color:var\(--accent-text\)\}/);
  // forced colours: the options a run disables are drawn in GrayText, the chosen one too
  const fc = css.slice(css.indexOf('@media (forced-colors:active){'));
  assert.match(fc, /#v-drills \.dr-options button\[disabled\]\{[^}]*color:GrayText/);
  assert.match(fc, /#v-drills \.dr-options button\[disabled\]\[aria-pressed=true\]\{[^}]*color:GrayText[^}]*inset 0 0 0 2px GrayText/);
});

// ---------------------------------------------------------------- the runner (fake DOM)
// Just enough of a document for src/views/drills.js: elements by selector, made on first use.
class FakeEl {
  constructor(tag = 'div') {
    Object.assign(this, { tagName: tag.toUpperCase(), children: [], parentNode: null, hidden: false, dataset: {}, style: { setProperty() {} },
      cls: new Set(), textContent: '', innerHTML: '', on: {}, attrs: {}, kids: new Map() });
  }
  get className() { return [...this.cls].join(' '); }
  set className(v) { this.cls = new Set(String(v).split(/\s+/).filter(Boolean)); }
  get classList() {
    const c = this.cls;
    return { add: (...a) => a.forEach(x => c.add(x)), remove: (...a) => a.forEach(x => c.delete(x)), contains: x => c.has(x),
      toggle: (x, on = !c.has(x)) => { if (on) c.add(x); else c.delete(x); return on; } };
  }
  append(...nodes) {
    for (const n of nodes) {
      if (typeof n !== 'object') continue;
      if (n.parentNode) n.parentNode.children = n.parentNode.children.filter(x => x !== n);
      n.parentNode = this;
      this.children.push(n);
    }
  }
  replaceChildren(...nodes) { this.children = []; this.append(...nodes); }
  querySelector(sel) { if (!this.kids.has(sel)) this.kids.set(sel, new FakeEl()); return this.kids.get(sel); }
  querySelectorAll() { return []; }
  addEventListener(type, fn) { (this.on[type] ||= []).push(fn); }
  removeEventListener() {}
  click() { for (const fn of this.on.click || []) fn({ target: this }); }
  focus() { fakeDoc.activeElement = this; }
  blur() {}
  contains(x) { for (let n = x; n; n = n.parentNode) if (n === this) return true; return false; }
  closest() { return null; }
  getBoundingClientRect() { return { top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0 }; }
  getClientRects() { return []; }
  scrollIntoView() {}
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return this.attrs[k] ?? null; }
  hasAttribute(k) { return k in this.attrs; }
}
const fakeDoc = {
  activeElement: null, els: new Map(), body: null,
  querySelector(sel) { if (sel === '.modal-back') return null; if (!this.els.has(sel)) this.els.set(sel, new FakeEl()); return this.els.get(sel); },
  querySelectorAll: () => [], createElement: tag => new FakeEl(tag), keydown: new Set(),
  addEventListener(type, fn) { if (type === 'keydown') this.keydown.add(fn); }, removeEventListener(type, fn) { if (type === 'keydown') this.keydown.delete(fn); },
};
const FAKE_GLOBALS = {
  document: fakeDoc, window: globalThis, location: { hash: '#drills' }, innerWidth: 1280, innerHeight: 900, scrollY: 0,
  scrollTo() {}, scrollBy() {}, matchMedia: () => ({ matches: false }), getComputedStyle: () => ({ position: 'static', top: 'auto' }),
};

test('drill runner on a fake page', async t => {
  const saved = {};
  for (const [k, v] of Object.entries(FAKE_GLOBALS)) { saved[k] = Object.getOwnPropertyDescriptor(globalThis, k); globalThis[k] = v; }
  const V = await import('../src/views/drills.js');
  Object.assign(V.MODULES, (await import('../src/drills/index.js')).default);   // as main.js does
  const id = 'knight-distance', N = DRILLS[id].questions;
  const real = V.MODULES[id];
  let api = null;
  V.MODULES[id] = { id, mount() {}, start(a) { api = a; }, stop() {} };   // the test answers for it
  const records = [];
  const store = {
    prefs: {}, setPref() {}, onChange() {}, drill: () => ({ best: 0, runs: 0, last: [] }),
    recordDrill(rid, s) { records.push([rid, s]); return { best: s, isBest: true }; },
  };
  const speech = { canSpeak: () => false, stopSpeaking() {}, speak: () => Promise.resolve(), enabled: false };
  const $ = sel => fakeDoc.querySelector(sel);
  try {
    V.init({ store, speech });
    // all but the last answer right; the last one waits on its pause ("See results")
    const playToLast = lastOk => {
      V.show({ id });
      $('#dr-go').click();
      assert.equal(api?.running, true, 'the run started');
      return (async () => {
        for (let i = 0; i < N - 1; i++) assert.equal(await api.answer(true, { wait: 0 }), true);
        return api.answer(lastOk, lastOk ? { wait: 'continue' } : {});   // a right answer can wait too (Line of sight)
      })();
    };
    // play to the last answer's pause; gives the pending answer's promise ({ p }: an async
    // function returning a promise would wait for it)
    const tick = () => new Promise(r => setTimeout(r, 0));
    const reachLast = async lastOk => {
      $('#dr-continue').textContent = '';
      let done = false;
      const p = playToLast(lastOk).then(v => { done = true; return v; });
      for (let i = 0; i < 500 && $('#dr-continue').textContent !== 'See results'; i++) await tick();
      await tick();
      assert.equal($('#dr-continue').textContent, 'See results');
      assert.equal(done, false, 'the last answer waits on its pause');
      return { p };
    };

    await t.test('a count run is recorded once, as soon as its last question is answered, however the learner leaves', async () => {
      const exits = { Stop: () => $('#dr-stop').click(), 'All drills': () => $('#dr-back').click(), 'another view': () => V.hide() };
      for (const [how, leave] of Object.entries(exits)) {
        for (const lastOk of [false, true]) {
          records.length = 0;
          const { p } = await reachLast(lastOk);
          const score = N - 1 + (lastOk ? 1 : 0);
          assert.deepEqual(records, [[id, score]], `recorded with the last answer (${how}, last ${lastOk ? 'right' : 'wrong'})`);
          leave();
          assert.equal(await p, false, `${how} ends the pause`);
          assert.equal(api.running, false, `${how} stops the run`);
          assert.deepEqual(records, [[id, score]], `still recorded once after ${how}`);
        }
      }
      // See results: the end screen uses the same record
      records.length = 0;
      const { p } = await reachLast(false);
      $('#dr-continue').click();
      assert.equal(await p, true);
      api.end();
      assert.deepEqual(records, [[id, N - 1]], 'See results does not record it again');
      assert.match($('#dr-end').innerHTML, /Run complete/);
      assert.match($('#dr-end').innerHTML, /<div class="dr-review"><h2>Review your mistakes<\/h2>/, 'the review heading comes under the runner\'s h1');
      assert.match($('#dr-end').innerHTML, new RegExp(`<b>${N - 1}</b>`));
      // stopped before the last answer: nothing is recorded
      records.length = 0;
      V.show({ id });
      $('#dr-go').click();
      await api.answer(true, { wait: 0 });
      $('#dr-stop').click();
      assert.deepEqual(records, []);
    });

    // a page: the card's top is 700 px down it, the page 4000 px long
    const frames = () => new Promise(r => setTimeout(r, 60));   // nextFrame: 16 ms timeouts here
    const page = card => {
      const calls = [];
      fakeDoc.documentElement = { scrollHeight: 4000 };
      globalThis.scrollTo = o => { calls.push(o.top); globalThis.scrollY = o.top + (page.stray || 0); page.stray = 0; };
      card.getBoundingClientRect = () => { const top = 700 - globalThis.scrollY; return { top, bottom: top + 700, left: 0, right: 360, width: 360, height: 700 }; };
      return calls;
    };
    const unpage = card => {
      $('#dr-stop').click();   // a failed check leaves no run (and no clock) going
      delete card.getBoundingClientRect;
      delete fakeDoc.documentElement;
      globalThis.scrollTo = FAKE_GLOBALS.scrollTo;
      globalThis.scrollY = 0;
    };

    await t.test('Continue brings the card back to the top for the next question, even while the page still scrolls', async () => {
      // 8 px under the bars (none are sticky here), however far showing the feedback scrolled;
      // a smooth scroll still on its way (showing the feedback) moves the page 40 px more after
      // the jump: the next frame puts the card back
      const card = $('#dr-card'), calls = page(card);
      try {
        V.show({ id });
        calls.length = 0;
        $('#dr-go').click();
        assert.deepEqual(calls, [692], 'a run starts with the card at the top');
        const next = api.answer(false);
        assert.equal($('#dr-continue').textContent, 'Next question');
        await frames();
        globalThis.scrollY = 1000;
        calls.length = 0;
        page.stray = 40;
        $('#dr-continue').click();
        assert.equal(await next, true);
        assert.deepEqual(calls, [692]);
        assert.equal(globalThis.scrollY, 732);
        await frames();
        assert.deepEqual(calls, [692, 692], 'checked again on the next frames');
        assert.equal(globalThis.scrollY, 692);
        // already in place: no scrolling at all
        const again = api.answer(false);
        calls.length = 0;
        $('#dr-continue').click();
        assert.equal(await again, true);
        await frames();
        assert.deepEqual(calls, []);
        $('#dr-stop').click();
      } finally {
        unpage(card);
      }
    });

    await t.test('Continue hands the focus on to the card, or to where the next question puts it', async () => {
      V.show({ id });
      $('#dr-go').click();
      for (const own of [null, new FakeEl('input')]) {
        const next = api.answer(false).then(() => own?.focus());
        assert.equal(fakeDoc.activeElement, $('#dr-continue'));
        $('#dr-continue').click();
        assert.equal(fakeDoc.activeElement, $('#dr-card'));
        await next;
        assert.equal(fakeDoc.activeElement, own || $('#dr-card'));
      }
      $('#dr-stop').click();
    });

    await t.test('a screen reader hears each answer and message in one piece, also the same one twice in a row', async () => {
      const { readFile } = await import('node:fs/promises'), html = await readFile(new URL('../src/content/drills.html', import.meta.url), 'utf8'), live = $('#dr-live');
      assert.match(html, /<p class="visually-hidden" id="dr-live" aria-live="polite"><\/p>/);
      assert.match(html, /<p class="feedback dr-feedback" id="dr-feedback"><\/p>/, 'the line itself has a bold first word: two pieces, read in any order');
      V.show({ id });
      $('#dr-go').click();
      assert.equal(live.textContent, '');
      // the same words again get a space at the end, or nothing would have changed for the browser to report
      const said = ['Pick a piece first.', 'Pick a piece first.', 'Pick a piece first.', ''].map(text => { api.feedback(text); return live.textContent; });
      assert.deepEqual(said, ['Pick a piece first.', 'Pick a piece first.\u00a0', 'Pick a piece first.', '']);
      const next = api.answer(false, { explain: 'b5 is a light square.' });
      assert.equal(live.textContent, 'Wrong. b5 is a light square.');
      $('#dr-continue').click(); await next;
      api.answer(true);
      assert.equal(live.textContent, 'Correct.');
      $('#dr-stop').click();
      assert.equal(live.textContent, '', 'nothing stays behind that is no longer on the screen');
    });

    await t.test('a level drill ends with the level passed, of all its levels', () => {
      const lid = 'recall', realL = V.MODULES[lid];
      let lapi = null;
      V.MODULES[lid] = { id: lid, mount() {}, start(a) { lapi = a; }, stop() {} };
      try {
        V.show({ id: lid });
        for (const [level, title] of [[4, 'Level 4 passed'], [1, 'Level 1 passed'], [0, 'No level passed yet']]) {
          $('#dr-go').click();
          lapi.end(level);
          assert.match($('#dr-end').innerHTML, new RegExp(`<p class="dr-end-title">${title}</p>\\s*<p class="dr-end-score"><b>${level}</b> <span>of 6 levels</span></p>`));
        }
      } finally {
        V.MODULES[lid] = realL;
      }
    });

    await t.test('boards marked data-fit are told the room the rest of the run takes (--dr-other)', async () => {
      const card = $('#dr-card');
      page(card);
      const fid = 'name-square', realF = V.MODULES[fid];   // a drill not opened yet: mounted with this module
      let fapi = null;
      const rect = (top, height) => ({ top, bottom: top + height, left: 0, right: 300, width: 300, height });
      const el = (r, attrs = {}) => Object.assign(new FakeEl(), { attrs, getBoundingClientRect: () => rect(...r()), getClientRects: () => [1] });
      const props = {};
      // the card's top is at 700 - scrollY; the board 200 px below it, 300 tall; under it the
      // answer buttons (90 px, after a 10 px gap), and the dock with the feedback (60 px)
      const board = el(() => [700 - globalThis.scrollY + 200, 300], { 'data-fit': '' });
      board.style = { setProperty: (k, v) => { props[k] = v; } };
      const above = el(() => [700 - globalThis.scrollY + 40, 150]);
      const below = el(() => [700 - globalThis.scrollY + 510, 90]);
      const parent = new FakeEl();
      parent.append(above, board, below);
      board.parentElement = parent;
      const dock = $('#dr-dock');
      dock.getBoundingClientRect = () => rect(700 - globalThis.scrollY + 600, 60);
      const hidden = el(() => [0, 0], { 'data-fit': '' });
      hidden.hidden = true;
      hidden.style = { setProperty: () => assert.fail('a hidden board is not measured') };
      V.MODULES[fid] = {
        id: fid, mount(m) { m.querySelectorAll = sel => (sel === '[data-fit]' ? [board, hidden] : []); }, start(a) { fapi = a; }, stop() {},
      };
      try {
        V.show({ id: fid });
        globalThis.scrollY = 300;
        $('#dr-go').click();
        // with the card at the top (8 px down): 8 + 200 above, 160 below (to the dock's bottom), 8 to spare
        assert.equal(props['--dr-other'], '376px');
        // a board shown with an answer is measured where it is on screen when the answer comes
        delete props['--dr-other'];
        globalThis.scrollY = 600;   // the board's top at 300
        const next = fapi.answer(false, { show: board, wait: 'continue' });
        assert.equal(props['--dr-other'], `${300 + 160 + 8}px`);
        $('#dr-continue').click();
        assert.equal(await next, true);
        $('#dr-stop').click();
      } finally {
        V.MODULES[fid] = realF;
        delete dock.getBoundingClientRect;
        unpage(card);
        await frames();
      }
    });

    await t.test('a timed drill\'s "Correct." stays a moment under the next question; other feedback goes at once', async st => {
      const tid = 'square-color', realT = V.MODULES[tid];
      let tapi = null;
      V.MODULES[tid] = { id: tid, mount() {}, start(a) { tapi = a; }, stop() {} };
      const fb = () => $('#dr-feedback').children.map(c => c.textContent).join(' ');
      st.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
      try {
        V.show({ id: tid });
        $('#dr-go').click();
        assert.equal(tapi?.running, true);
        const right = async () => { const p = tapi.answer(true); st.mock.timers.tick(1); assert.equal(await p, true); tapi.feedback(''); };
        await right();
        assert.equal(fb(), 'Correct.', 'the next question does not clear it');
        st.mock.timers.tick(698);
        assert.equal(fb(), 'Correct.');
        st.mock.timers.tick(101);
        assert.equal(fb(), '', 'gone after 800 ms');
        // a second right answer restarts it
        await right();
        st.mock.timers.tick(400);
        await right();
        st.mock.timers.tick(500);
        assert.equal(fb(), 'Correct.', 'the first one\'s time does not clear the second');
        st.mock.timers.tick(300);
        assert.equal(fb(), '');
        // a wrong answer right after a right one: its explanation stays through its pause
        await right();
        const w = tapi.answer(false, { explain: 'b5 is a light square.' });
        assert.equal(fb(), 'Wrong.');
        st.mock.timers.tick(1299);
        assert.equal(fb(), 'Wrong.', 'the right answer\'s time does not clear it');
        st.mock.timers.tick(1);
        assert.equal(await w, true);
        tapi.feedback('');
        assert.equal(fb(), '', 'the next question clears a wrong answer at once');
        // the drill's own message replaces a held "Correct."
        await right();
        tapi.feedback('Paused', 'bad');
        assert.equal($('#dr-feedback').className, 'feedback dr-feedback bad');
        st.mock.timers.tick(800);
        assert.equal($('#dr-feedback').className, 'feedback dr-feedback bad', 'not cleared by the old timer');
        $('#dr-stop').click();
      } finally {
        $('#dr-stop').click();
        st.mock.timers.reset();
        V.MODULES[tid] = realT;
      }
    });

    await t.test('Enter on the chosen option or on a checkbox starts the run, not on another option', () => {
      // focus left on an option after picking it with the mouse
      const option = (tagName, type, pressed, inOptions = true) => {
        const el = { tagName, type, getAttribute: k => (k === 'aria-pressed' ? pressed : null) };
        el.closest = sel => (sel === '#dr-options' ? (inOptions ? {} : null) : tagName === 'BUTTON' && /button/.test(sel) ? el : null);
        return el;
      };
      const enter = target => { for (const fn of fakeDoc.keydown) fn({ key: 'Enter', target, repeat: false, preventDefault() {}, stopImmediatePropagation() {} }); };
      V.show({ id });
      assert.equal(fakeDoc.keydown.size, 1, 'one key handler');
      for (const [what, target, starts] of [
        ['the chosen option of a group', option('BUTTON', 'button', 'true'), true],
        ['a checkbox', option('INPUT', 'checkbox', null), true],
        ['an option not chosen (Enter picks it)', option('BUTTON', 'button', 'false'), false],
        ['a button outside the options', option('BUTTON', 'button', null, false), false],
      ]) {
        api = null;
        enter(target);
        assert.equal(api?.running ?? false, starts, `Enter on ${what}`);
        if (starts) $('#dr-stop').click();
      }
    });

    // a key on the page: { key, target, repeat } → the event after every handler
    const press = (key, target, init = {}) => {
      const ev = { key, target, repeat: false, defaultPrevented: false, preventDefault() { ev.defaultPrevented = true; }, stopImmediatePropagation() {}, ...init };
      for (const fn of fakeDoc.keydown) fn(ev);
      return ev;
    };
    const el = (tagName, type) => ({ tagName, type, closest: () => null, getAttribute: () => null });

    await t.test('Escape: nothing in a text field; in a run what Stop does, once when held; then back to all drills', () => {
      V.show({ id });
      $('#dr-go').click();
      assert.equal(api.running, true);
      for (const target of [el('INPUT', 'text'), el('INPUT', 'search'), el('INPUT', ''), el('TEXTAREA'), el('SELECT'), { tagName: 'DIV', isContentEditable: true, closest: () => null }]) {
        const ev = press('Escape', target);
        assert.equal(ev.defaultPrevented, false, `left to the field (${target.tagName} ${target.type ?? ''})`);
        assert.equal(api.running, true, 'the run goes on');
      }
      fakeDoc.activeElement = null;
      let ev = press('Escape', el('BODY'));
      assert.equal(ev.defaultPrevented, true);
      assert.equal(api.running, false, 'stopped');
      assert.equal($('#dr-runner').hidden, false, 'the drill\'s start screen, as after Stop');
      assert.equal($('#dr-runner').dataset.state, 'idle');
      assert.equal($('#dr-picker').hidden, true);
      assert.equal(fakeDoc.activeElement, $('#dr-go'), 'Start has the focus, as after Stop');
      ev = press('Escape', el('BODY'), { repeat: true });
      assert.equal(ev.defaultPrevented, true);
      assert.equal($('#dr-picker').hidden, true, 'a held Escape does it once');
      // a checkbox or a button is not a text field: Escape there leaves too
      press('Escape', el('INPUT', 'checkbox'));
      assert.equal($('#dr-picker').hidden, false, 'on the start screen: all drills');
      assert.equal($('#dr-runner').hidden, true);
    });

    await t.test('an Enter that an answer box has used does not also press Continue', async () => {
      V.show({ id });
      $('#dr-go').click();
      let done = false;
      const next = api.answer(false).then(v => { done = true; return v; });
      assert.equal($('#dr-continue').textContent, 'Next question');
      press('Enter', el('INPUT', 'text'), { defaultPrevented: true });   // the box's Enter: it sent that answer
      await settle();
      assert.equal(done, false, 'Continue still waits');
      press('Enter', el('INPUT', 'text'));
      assert.equal(await next, true, 'the next Enter presses it');
      $('#dr-stop').click();
    });

    await t.test('after a republish the open drill comes back on its start screen, without taking the focus, on the first route only', async () => {
      V.show({ id });
      const snap = V.snapshot();
      assert.deepEqual(snap, { open: id });
      V.hide();
      assert.deepEqual(V.snapshot(), { open: null }, 'nothing is open while the view is hidden');
      const reopened = () => !$('#dr-runner').hidden && $('#dr-picker').hidden && $('#dr-name').textContent === DRILLS[id].name;
      try {
        // main.js has put the view back in the hash, or could not (an empty hash)
        for (const hash of ['#drills', '']) {
          location.hash = hash;
          fakeDoc.activeElement = null;
          V.restore(snap);
          V.show({});
          assert.ok(reopened(), `reopened (hash "${hash}")`);
          assert.equal($('#dr-runner').dataset.state, 'idle');
          assert.equal(fakeDoc.activeElement, null, 'nothing takes the focus');
          V.hide();
          V.show({});
          assert.equal($('#dr-picker').hidden, false, 'a later visit shows all drills');
          V.hide();
        }
        // another view in the address, an unknown drill, or no route right after: all drills
        location.hash = '#play';
        V.restore(snap);
        location.hash = '#drills';
        V.show({});
        assert.equal($('#dr-picker').hidden, false, 'restored for another view');
        V.hide();
        V.restore({ open: 'no-such-drill' });
        V.show({});
        assert.equal($('#dr-picker').hidden, false, 'an unknown drill');
        V.hide();
        V.restore(snap);
        await new Promise(r => setTimeout(r, 5));
        V.show({});
        assert.equal($('#dr-picker').hidden, false, 'a restore with no route at once is dropped');
        V.hide();
        // opened by the learner (a drill's link): the focus goes to Start
        V.show({ id });
        assert.equal(fakeDoc.activeElement, $('#dr-go'));
      } finally {
        location.hash = '#drills';
      }
    });

    await t.test('the last stage sends the learner to a blind game (the Game tab of Play)', () => {
      V.show({});
      assert.match($('#dr-stages').innerHTML, /<a class="btn" href="#play" data-go="play" data-mode="game">Go to Play blind<\/a>/);
    });
  } finally {
    V.hide();
    V.MODULES[id] = real;
    for (const [k, d] of Object.entries(saved)) { if (d) Object.defineProperty(globalThis, k, d); else delete globalThis[k]; }
  }
});
