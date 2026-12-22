// Checks of the trainer's data: src/data/openings.js, puzzles.json and endgames.json.
// The judge is tools/verify-data.mjs: an independent chess.js brute-force mate search, position
// sanity checks and endgame tables built by forward sweeps. The slow parts are sampled here; run
// `node tools/verify-data.mjs` for the full verification (including the engine check of "win"
// puzzles at depth 9).
//
// PUZZLES_JSON / ENDGAMES_JSON may point to other files (for checking generator output).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Chess } from 'chess.js';
import * as V from '../tools/verify-data.mjs';
import { OPENINGS, bookMoves } from '../src/data/openings.js';
import { solveMajor as genMajor, solveKpk as genKpk } from '../tools/gen-endgames.mjs';
import { KPK_POSITIONS } from '../src/views/play-logic.js';

const read = (env, file) => JSON.parse(fs.readFileSync(process.env[env] || new URL(`../src/data/${file}`, import.meta.url), 'utf8'));
const PUZZLES = read('PUZZLES_JSON', 'puzzles.json');
const ENDGAMES = read('ENDGAMES_JSON', 'endgames.json');
const SETS = PUZZLES.sets || {};
const all = () => V.SET_IDS.flatMap(id => (SETS[id] || []).map(p => [id, p]));
const levels = list => { const o = {}; for (const p of list) o[p.level] = (o[p.level] || 0) + 1; return o; };

// ------------------------------------------------------------------------------------------------
// Openings
// ------------------------------------------------------------------------------------------------
test('openings: at least 60 named lines of 8-20 plies that replay legally in chess.js notation', async () => {
  const r = await V.checkOpenings();
  assert.deepEqual(r.errs, []);
  assert.ok(OPENINGS.length >= 60, `${OPENINGS.length} lines`);
  for (const o of OPENINGS) {
    assert.match(o.id, /^[a-z0-9-]+$/);
    assert.ok(o.name.trim().length > 3, o.id);
    assert.ok(Array.isArray(o.moves) && o.moves.length >= 8 && o.moves.length <= 20, o.id);
  }
  const firsts = new Set(OPENINGS.map(o => o.moves[0]));
  for (const m of ['e4', 'd4', 'c4', 'Nf3']) assert.ok(firsts.has(m), `no line starts with 1.${m}`);
  const families = new Set(OPENINGS.map(o => o.name.split(',')[0]));
  assert.ok(families.size >= 30, `${families.size} opening families`);
});

test('openings: bookMoves gives the continuations of every line through a position', () => {
  assert.deepEqual(new Set(bookMoves(V.STANDARD)), new Set(OPENINGS.map(o => o.moves[0])));
  // Keyed on the first four FEN fields: move counters do not matter.
  const c = new Chess();
  c.move('e4'); c.move('c5');
  const fen = c.fen();
  const other = fen.split(' ').slice(0, 4).concat(['7', '30']).join(' ');
  assert.ok(bookMoves(fen).includes('Nf3'));
  assert.deepEqual(bookMoves(other), bookMoves(fen));
  // Every listed move is legal there, and out-of-book positions give [].
  for (const o of OPENINGS.slice(0, 20)) {
    const g = new Chess();
    for (const san of o.moves) {
      for (const b of bookMoves(g.fen())) assert.ok(new Chess(g.fen()).move(b), `${o.id}: ${b}`);
      g.move(san);
    }
  }
  assert.deepEqual(bookMoves('8/8/8/4k3/8/8/8/4K3 w - - 0 1'), []);
  assert.deepEqual(bookMoves('not a fen'), []);
  assert.deepEqual(bookMoves(''), []);
  // The returned list is a copy.
  const list = bookMoves(V.STANDARD);
  list.push('h4');
  assert.ok(!bookMoves(V.STANDARD).includes('h4'));
});

// ------------------------------------------------------------------------------------------------
// Puzzles
// ------------------------------------------------------------------------------------------------
test('puzzles.json: sets, sizes, levels and unique ids', () => {
  assert.equal(PUZZLES.version, 1);
  assert.deepEqual(Object.keys(SETS).sort(), [...V.SET_IDS].sort());
  const ids = all().map(([, p]) => p.id);
  assert.equal(new Set(ids).size, ids.length, 'duplicate ids');
  const n = id => SETS[id].length;
  assert.ok(n('patterns') >= 12 && n('patterns') <= 16, `patterns ${n('patterns')}`);
  assert.ok(n('traps') >= 12 && n('traps') <= 18, `traps ${n('traps')}`);
  for (const level of [1, 2, 3]) assert.ok(levels(SETS.mate1)[level] >= 40, `mate1, level ${level}`);
  assert.ok(n('mate2') >= 80, `mate2 ${n('mate2')}`);
  assert.ok(levels(SETS.mate2)[1] < levels(SETS.mate2)[3], 'mate2 has fewer level-1 puzzles');
  assert.ok(n('games') >= 40, `games ${n('games')}`);
  for (const id of V.SET_IDS) assert.deepEqual(V.checkSetRules(id, SETS[id]), [], id);
});

test('puzzles.json: every set climbs from level 1 to 3 (first unsolved and Next follow list order)', () => {
  for (const id of V.SET_IDS) {
    const lv = SETS[id].map(p => p.level).join('');
    assert.equal(lv, [...lv].sort().join(''), `${id}: ${lv}`);
    assert.equal(lv[0], '1', id);
  }
});

test('puzzles.json: no exercise comes twice, not even mirrored or with the colours swapped', () => {
  const key = fen => V.exerciseKeys(fen)[0];
  // The pair once in mate in one: the same squares with the colours swapped, Rf8# both times.
  assert.ok(V.exerciseKeys('7K/5r2/6k1/8/8/8/8/8 b - - 15 83').includes(key('7k/5R2/6K1/8/8/8/8/8 w - - 0 1')));
  // With pawns: mirrored left to right, or turned round with the colours swapped, is the same;
  // turned round alone is not (the pawns would run backwards).
  const pawns = '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1';
  assert.ok(V.exerciseKeys(pawns).includes(key('1k6/ppp5/8/8/8/8/PPP5/1K2R3 w - - 0 1')));
  assert.ok(V.exerciseKeys(pawns).includes(key('3r2k1/5ppp/8/8/8/8/5PPP/6K1 b - - 0 1')));
  assert.ok(!V.exerciseKeys(pawns).includes(key('3R2K1/5PPP/8/8/8/8/5ppp/6k1 w - - 0 1')));
  // Castling rights or an en passant square: no mirror is the same.
  assert.deepEqual(V.exerciseKeys(V.STANDARD), [V.STANDARD.split(' ').slice(0, 4).join(' ')]);
  const seen = new Map();
  for (const [id, p] of all()) {
    const twin = V.exerciseKeys(p.fen).map(k => seen.get(k)).find(Boolean);
    assert.equal(twin, undefined, `${id}/${p.id} is the same exercise as ${twin}`);
    seen.set(key(p.fen), `${id}/${p.id}`);
  }
});

// Saved progress is stored under puzzle ids, so a puzzle that leaves its set leaves solved and
// tried marks behind that no longer match anything. The ids of the data before the duplicate check
// was added (tools/gen-puzzles.mjs --keep keeps them when the sets are generated again); only the
// duplicate went.
const EARLIER_IDS = {
  patterns: ['pat-', `
    anastasia arabian back-rank blackburne boden damiano epaulette greco hook legal lolli morphy
    opera pillsbury smothered
  `],
  mate1: ['m1-', `
    006qzc4 00dc1eo 00ky2cq 00pc3fo 00sx8r1 01axcm2 026axbg 02hiqaw 02mjtaj 05pctko 05t7bt9
    05vcq1a 060rdwm 067hgdz 0715ufj 07d31t6 084bsxr 088dhg8 08hccg6 08iog6q 09600un 09p5jwo
    0dfu2xs 0dp7cin 0dqev1w 0dyzsc5 0eayae6 0es1q3x 0fq38xm 0fvb48v 0ggpjhq 0gi4duf 0gth7fv
    0hlx9u4 0hm17jv 0idjcl9 0iigw32 0kx4uol 0l2zco9 0m4m0yc 0mad2xt 0mon81k 0mudv54 0o1dx4p
    0patcbx 0qdvoh3 0qww46h 0rsp5vi 0tiesoh 0to39ve 0u25s3s 0uwy007 0vg3kow 0wb5j5t 0wow1mi
    0x6b6rb 0xbadmt 0y2y00g 0z0g7l0 10ehiyd 10jtntf 11iva38 12o5nhz 13ner3m 13r51ml 14c9bpg
    15gjqlt 15zxpvf 165l25h 18raj9o 19ig9jd 1clzg4r 1db2f5d 1e1hjnv 1ecy04v 1eur0c3 1ewe3gn
    1fyln5d 1h032ab 1haka41 1izgnru 1jh5gvq 1jva8u2 1kkqn2f 1lgp3hh 1lh68oq 1lv9hte 1m0nmxd
    1m7re7e 1mxug9j 1n6twwo 1nor6qx 1nw2dsz 1oheqmc 1pd0a82 1ptclfh 1puak8g 1q6ppjp 1qltt6t
    1r7grde 1r7k1oa 1rntnsb 1rzh0aq 1say043 1sfswrn 1szgvf6 1tir9n8 1u1gmrf 1ufz39k 1uybtkf
    1vnhot8 1w5sfkr 1wals5b 1wlbqwr 1x266b2 1xf5act 1xkwfff 1xlk4lp 1yfrc3v 1yl3h1a
  `],
  mate2: ['m2-', `
    0016hov 00f4ejz 02lkie1 04eegre 04l2wtg 05ijt84 07crsc5 08046ea 0a6werf 0atyle6 0bhe4s1
    0bos32p 0e90zmd 0flhk2i 0fmzyy8 0gj92tt 0if1x8c 0if50yg 0kggqvl 0kteo1k 0lmtk2n 0lo0efd
    0pt8twg 0qanm0c 0r60h3y 0rkidjl 0rnsyb3 0sg5et6 0spk97u 0t4x229 0tdfkl1 0tqin3n 0ubr02n
    0ujjpi2 0usru5p 0v3bvfr 0w3d48i 0wnioz8 0y56q99 0z7mf1u 11elicr 140n6ck 14g5kva 14v3dah
    17iin2d 18nfnh9 18qb2k6 191wv73 198zqbx 1b49zea 1bfjtac 1cjf5bb 1d3mtpc 1dqehol 1ed6kqm
    1ep0qo7 1fcycgl 1gtye2g 1hkxw8n 1hpjzw1 1hzibuy 1ish19g 1j03ydb 1koehns 1m6t84x 1mca1u3
    1myv5kk 1nc8yrc 1nlgpqe 1nx9338 1p9vip1 1qs0cpd 1r76cnr 1rlfehu 1ssulc7 1uujh8a 1vd1apl
    1vq35xu 1vt6szm 1ymuf7d
  `],
  traps: ['tr-', `
    blackburne-shilling caro-kann-smothered englund fools-mate from-gambit kieninger lasker
    lasker-thomas legals-mate opera-game petrov reti-tartakower scholars-mate siberian stafford
  `],
  games: ['gm-', `
    01b5mh5 02e4lqj 07l2mrj 08ht2oj 08ifqlr 08jmjcv 08s5eur 0b48qej 0c76hxa 0da4rd6 0djsje2
    0dpf6if 0eosbf6 0fjc4a2 0m0m32v 0tg8uuh 0u1h96z 0yggju0 0z6p7t3 0zcua3w 11fpqzl 14awdur
    19d2etf 19jhoch 19rq4uz 1c04oox 1fblq5q 1fjk2i2 1gz2y0j 1j87ptc 1jpz1y2 1mxs9g7 1o0ld4u
    1piwacx 1rghiqj 1sitwcc 1u8p9ze 1uqc177 1vp0vb6 1x5xv4b
  `],
};
const RETIRED = { 'm1-026axbg': 'the same exercise as m1-15gjqlt, with the colours swapped' };

test('puzzles.json: every earlier puzzle is still in its set, except a duplicate taken out', () => {
  let n = 0;
  for (const [id, [prefix, text]] of Object.entries(EARLIER_IDS)) {
    const now = new Set(SETS[id].map(p => p.id));
    const earlier = text.trim().split(/\s+/).map(s => prefix + s);
    n += earlier.length;
    assert.deepEqual(earlier.filter(x => !now.has(x) && !RETIRED[x]), [], `${id}: puzzles that left the set`);
  }
  assert.equal(n, 270);
  for (const x of Object.keys(RETIRED)) assert.ok(!all().some(([, p]) => p.id === x), `${x} is back: ${RETIRED[x]}`);
});

test('puzzles.json: mate in one and two vary the material from the first puzzle on', () => {
  // 'KRP v KP', the solving side first; every mate of a bare king is one kind.
  const men = (pl, white) => [...pl.replace(/[^a-zA-Z]/g, '')].filter(c => (c === c.toUpperCase()) === white)
    .map(c => c.toUpperCase()).sort((a, b) => 'KQRBNP'.indexOf(a) - 'KQRBNP'.indexOf(b)).join('');
  const kind = fen => {
    const [pl, turn] = fen.split(' ');
    const def = men(pl, turn !== 'w');
    return def === 'K' ? 'bare king' : `${men(pl, turn === 'w')} v ${def}`;
  };
  for (const id of ['mate1', 'mate2']) {
    const list = SETS[id];
    const first = list.slice(0, 8).map(p => kind(p.fen));
    assert.ok(new Set(first).size >= 4, `${id} starts with ${first.join(', ')}`);
    for (let i = 1; i < list.length; i++) {
      if (list[i].level !== list[i - 1].level) continue;
      assert.notEqual(kind(list[i].fen), kind(list[i - 1].fen), `${id}: ${list[i - 1].id} and ${list[i].id} in a row`);
    }
  }
});

test('puzzles.json: mate in one is mostly White to move, about 70/30', () => {
  const w = SETS.mate1.filter(p => p.fen.split(' ')[1] === 'w').length;
  assert.ok(w >= 0.6 * SETS.mate1.length && w <= 0.8 * SETS.mate1.length, `${w} of ${SETS.mate1.length}`);
});

test('puzzles.json: positions read as a piece list carry no hidden castling or en passant rights', () => {
  for (const id of ['mate1', 'mate2']) {
    for (const p of SETS[id]) {
      const f = p.fen.split(' ');
      assert.equal(f[2], '-', `${p.id} castling`);
      assert.equal(f[3], '-', `${p.id} en passant`);
    }
  }
});

test('puzzles.json: every mate in one, pattern, trap and game passes the chess.js brute-force check', () => {
  for (const [id, p] of all()) {
    if (id === 'mate2' || p.goal === 'mate2' || p.goal === 'mate3') continue;   // below, sampled
    assert.deepEqual(V.checkPuzzle(p, id), [], `${id}/${p.id}`);
  }
});

test('puzzles.json: mate in two and three (sample): tree keys are exactly the moves that force mate', () => {
  const list = all().filter(([, p]) => p.goal === 'mate2' || p.goal === 'mate3');
  // Every 4th mate in two plus every mate in three (a few seconds).
  const sample = list.filter(([, p], i) => p.goal === 'mate3' || i % 4 === 0);
  assert.ok(sample.length >= 20);
  for (const [id, p] of sample) assert.deepEqual(V.checkPuzzle(p, id), [], `${id}/${p.id}`);
});

test('puzzles.json: sequence puzzles replay from the start position to their fen', () => {
  for (const [id, p] of all()) {
    if (!p.moves) continue;
    const r = V.replay(p.start || V.STANDARD, p.moves);
    assert.ok(r.ok, `${id}/${p.id}: ${r.error}`);
    assert.equal(r.fen, p.fen, `${id}/${p.id}`);
  }
  for (const p of SETS.traps) assert.equal(p.start, V.STANDARD, p.id);
  for (const p of SETS.games) {
    assert.ok(p.moves.length >= 14 && p.moves.length <= 50, p.id);
    assert.equal(p.level, p.moves.length <= 25 ? 1 : p.moves.length <= 37 ? 2 : 3, p.id);
  }
});

test('puzzles.json: titles, intros and notes are plain text', () => {
  for (const [id, p] of all()) {
    if (['patterns', 'traps', 'games'].includes(id)) assert.ok(p.title && p.title.trim(), `${p.id} title`);
    for (const k of ['title', 'intro', 'note']) {
      if (p[k] === undefined) continue;
      assert.equal(typeof p[k], 'string');
      assert.ok(!/[<>]/.test(p[k]), `${p.id} ${k} has markup`);
      assert.equal(p[k], p[k].trim());
    }
  }
  for (const p of [...SETS.patterns, ...SETS.traps]) {
    assert.ok(p.intro && p.note, `${p.id} intro and note`);
    // The intro must not give the solution away.
    assert.ok(!p.intro.includes(p.line[0]), `${p.id} intro names the key move`);
  }
  // Greco’s mate: a2–g8 is not a long diagonal, and g8 is beside the cornered king, not in front.
  const greco = SETS.patterns.find(p => p.id === 'pat-greco');
  assert.ok(greco && !/\blong\b|in front/.test(greco.intro) && /covers g8 beside/.test(greco.intro), greco?.intro);
});

test('puzzles.json: a position given on its own starts at move 1, and notes number their moves like the puzzle', () => {
  let lines = 0;
  for (const [id, p] of all()) {
    if (!p.moves) assert.match(p.fen, / 0 1$/, `${id}/${p.id}`);
    // 'Other defences lose too: 1… Kh7 2. Qg7#, 1… Kh5 2. Qh8#.'
    for (const [, text] of (p.note || '').matchAll(/([^:,]+#)(?=[,.]|$)/g)) {
      if (!/^Other defences/.test(p.note)) break;
      const c = new Chess(p.fen);
      c.move(p.line[0]);
      for (const word of text.trim().split(/\s+/)) {
        const n = /^(\d+)[.…]$/.exec(word);
        if (n) assert.equal(+n[1], c.moveNumber(), `${id}/${p.id}: ${text}`);
        else c.move(word);
      }
      assert.ok(c.isCheckmate(), `${id}/${p.id}: ${text}`);
      lines++;
    }
  }
  assert.ok(lines > 60, `${lines} defences checked`);
});

test('puzzles.json: "win" puzzles: the main line move is the engine\u2019s choice (quick depth)', async () => {
  const { bestMove } = await import('../src/lib/engine.js');
  for (const [id, p] of all()) {
    if (p.goal !== 'win') continue;
    assert.ok(Object.keys(p.tree).includes(p.line[0]), p.id);
    for (const node of Object.values(p.tree)) assert.deepEqual(node, {}, p.id);
    const r = bestMove(p.fen, { depth: 6 });
    const san = new Chess(p.fen).move({ from: r.uci.slice(0, 2), to: r.uci.slice(2, 4), promotion: r.uci[4] }).san;
    assert.ok(Object.keys(p.tree).includes(san), `${id}/${p.id}: engine plays ${san}`);
  }
});

// ------------------------------------------------------------------------------------------------
// Endgames
// ------------------------------------------------------------------------------------------------
const tables = {};
test('endgames.json: 40 positions each; values match an independent solver; optimal lines replay (sample)', () => {
  for (const k of ['kqk', 'krk', 'kpk']) assert.equal(ENDGAMES[k].length, 40, k);
  const r = V.checkEndgames(ENDGAMES, { sample: 8, tables });
  assert.deepEqual(r.errs, []);
  assert.equal(r.stats.kqk.maxInTable, 10);
  assert.equal(r.stats.krk.maxInTable, 16);
  assert.ok(ENDGAMES.kqk.filter(e => e.moves >= 8).length >= 5, 'hard queen mates');
  assert.ok(ENDGAMES.krk.filter(e => e.moves >= 12).length >= 5, 'hard rook mates');
  assert.ok(ENDGAMES.kqk.some(e => e.moves <= 3) && ENDGAMES.krk.some(e => e.moves <= 3), 'easy ones too');
  for (const e of ENDGAMES.kpk) assert.ok(e.moves >= 4, e.fen);
});

test('endgames: the generator\u2019s retrograde tables equal the verifier\u2019s forward-sweep tables', () => {
  const pairs = [['kqk', genMajor('q')], ['krk', genMajor('r')], ['kpk', genKpk()]];
  for (const [k, g] of pairs) {
    const v = tables[k] || (k === 'kpk' ? V.solveKpk() : V.solveMajor(k[1]));
    let diff = 0;
    for (let i = 0; i < g.W.length; i++) if (g.W[i] !== v.W[i]) diff++;
    assert.equal(diff, 0, `${k}: ${diff} positions differ`);
  }
});

test('endgames: the KPK table agrees with the hand-picked positions of the play view', () => {
  const kp = tables.kpk || V.solveKpk();
  const sq = s => (+s[1] - 1) * 8 + (s.charCodeAt(0) - 97);
  for (const p of KPK_POSITIONS) {
    let wk, pawn, bk;
    for (const row of new Chess(p.fen).board()) for (const x of row) {
      if (!x) continue;
      if (x.type === 'p') pawn = sq(x.square);
      else if (x.color === 'w') wk = sq(x.square);
      else bk = sq(x.square);
    }
    assert.equal(kp.W[kp.idx(wk, pawn, bk)], p.moves, p.fen);
  }
});
