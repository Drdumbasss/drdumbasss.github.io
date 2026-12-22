// Claim types and rules for the pages about squares and lines (site/text/drills/): Find the square,
// Name the square, Same diagonal?, Diagonal ends, Line of sight. The format is at the end of
// test/claims.mjs; every name here starts with sq-. Most types work out the words from the squares
// and ask for exactly those words, so the text cannot say anything else than what was checked.
import { sameDiagonalQ, mulberry32 } from '../../src/drills/gen.js';

export default ({
  assert, S, Chess, fenToMap, OPENINGS, DRILLS, all, one, textOf, closest, hasClass, arrowsOf, labelsOf, marksOf, PAIRS, CORNERS, BISHOP_REACH, delta, loneMoves, kingOf, colorOf, numberWord, sourceText,
}) => {
  const NAME = { k: 'king', q: 'queen', r: 'rook', b: 'bishop', n: 'knight', p: 'pawn' };
  const COLOUR = { w: 'white', b: 'black' }, OWNER = { w: 'White', b: 'Black' };
  const list = a => (a.length > 1 ? `${a.slice(0, -1).join(', ')} and ${a.at(-1)}` : a[0]);   // 'c4, d5 and e6'
  const count = (n, word) => `${numberWord(n)} ${word}${n === 1 ? '' : 's'}`;                  // 'two files'
  const cells = tr => tr.children.filter(n => n.tag === 'td');
  const headings = tr => all(one(closest(tr, n => n.tag === 'table'), n => n.tag === 'thead'), n => n.tag === 'th').map(textOf);
  const pageOf = n => (n.parent ? pageOf(n.parent) : n);
  const sectionOf = n => closest(n, x => x.tag === 'section');
  const boardsIn = n => all(n, x => hasClass(x, 'static-board'));
  const sideOf = board => board.attrs['data-orientation'] ?? 'white';

  const turned = sq => S.sqName(7 - S.fileIdx(sq), 7 - S.rankIdx(sq));              // the square at the same place from the other side
  const seenByBlack = sq => ({ col: 7 - S.fileIdx(sq), row: 7 - S.rankIdx(sq) });   // columns from the left, rows from the bottom
  const fromEdge = i => Math.min(i, 7 - i) + 1;                                     // 1 = the edge
  const fromMiddle = i => (i < 4 ? 4 - i : i - 3);                                  // 1 = next to the middle line
  const toEdges = (sq, dir) => { const [df, dr] = S.DIRS[dir]; return [df > 0 ? 7 - S.fileIdx(sq) : S.fileIdx(sq), dr > 0 ? 7 - S.rankIdx(sq) : S.rankIdx(sq)]; };
  const turnTo = (chess, color) => (chess.turn() === color ? chess : new Chess(chess.fen().replace(/ [wb] /, ` ${color} `).replace(/ [a-h][36] /, ' - ')));
  const START = new Chess(), START_BLACK = turnTo(START, 'b');
  const startSquare = (type, color) => START.findPiece({ type, color });
  // 'one file to the right and one rank up'
  const stepWords = (df, dr) => [df && `${count(Math.abs(df), 'file')} to the ${df > 0 ? 'right' : 'left'}`, dr && `${count(Math.abs(dr), 'rank')} ${dr > 0 ? 'up' : 'down'}`].filter(Boolean).join(' and ');
  // 'a4–e8': a diagonal from edge to edge, with these squares on it
  const wholeLine = (line, ...on) => {
    const [a, b] = line.split('–'), all = [a, ...S.between(a, b), b];
    for (const [x, y] of [[a, b], [b, a]]) assert.ok(BISHOP_REACH[x].has(y) && S.DIAGONAL_DIRS.some(d => S.rayEnd(x, d) === y), `${line} is not a whole diagonal`);
    for (const sq of on) assert.ok(all.includes(sq), `${sq} is not on ${line}`);
  };
  // left, right, top and bottom in this list are White's: the paragraph before it ends with these words
  const seenFromWhite = el => {
    const ul = closest(el, x => x.tag === 'ul'), blocks = ul.parent.children.filter(x => x.tag);
    assert.match(textOf(blocks[blocks.indexOf(ul) - 1]), /Seen from White:$/);
  };

  // [the queen, rook or bishop, the king behind] for the piece on sq when it is pinned to its king
  const pins = (chess, sq) => {
    const c = new Chess(chess.fen()), color = colorOf(c, sq), king = kingOf(c, color), them = color === 'w' ? 'b' : 'w';
    const hits = () => c.attackers(king, them).filter(x => 'qrb'.includes(c.get(x).type)), before = hits();
    c.remove(sq);
    const by = hits().filter(x => !before.includes(x));
    assert.equal(by.length, 1, `${sq} is not pinned`);
    return [by[0], king];
  };

  // --------------------------------------------------------------------------------- one square or pair
  const claims = {
    // "g4: from f3, one file to the right and one rank up."
    'sq-from'(ctx, from, to) {
      seenFromWhite(ctx.el);
      ctx.contains(`${to}: from ${from}, ${stepWords(S.fileIdx(to) - S.fileIdx(from), S.rankIdx(to) - S.rankIdx(from))}.`);
    },
    // the same step from Black's side: "from f3 to g4 it is now one file to the left and one rank down."
    'sq-step-turned'(ctx, from, to) {
      const a = seenByBlack(from), b = seenByBlack(to);
      ctx.contains(`from ${from} to ${to} it is now ${stepWords(b.col - a.col, b.row - a.row)}.`);
    },
    // "c7 is on the queenside bishop’s file and the rank of Black’s pawns.", "h4 is on the kingside rook’s
    // file and the rank a white pawn reaches with a double step."
    'sq-start-place'(ctx, sq) {
      const type = START.get(sq[0] + '1').type;
      assert.ok('rnb'.includes(type), `${sq[0]}: only the files with two of a kind need a side`);
      assert.equal(START.get(sq[0] + '8').type, type);
      const side = (S.fileIdx(sq) >= 4) === (S.fileIdx(startSquare('k', 'w')[0]) >= 4) ? 'kingside' : 'queenside';
      const p = START.get(sq), double = [START, START_BLACK].find(c => c.moves({ verbose: true }).some(m => m.piece === 'p' && m.to === sq && Math.abs(m.to[1] - m.from[1]) === 2));
      const rank = p?.type === 'p' ? `the rank of ${OWNER[p.color]}’s pawns` : double && `the rank a ${COLOUR[double.turn()]} pawn reaches with a double step`;
      assert.ok(rank, `nothing to say about rank ${sq[1]}`);
      ctx.contains(`${sq} is on the ${side} ${NAME[type]}’s file and ${rank}.`);
    },
    // a from White's side and b from Black's side are at the same place on the screen; in a table row,
    // each stands under its own heading
    'sq-half-turn'(ctx, a, b) {
      const see = seenByBlack(b);
      assert.equal(turned(a), b); assert.deepEqual([see.col, see.row], [S.fileIdx(a), S.rankIdx(a)]);
      if (ctx.el.tag === 'tr') {
        const heads = headings(ctx.el), at = sq => heads[cells(ctx.el).findIndex(td => textOf(td) === sq)];
        assert.equal(at(a), 'Seen from White', `the column of ${a}`); assert.equal(at(b), 'Seen from Black', `the column of ${b}`);
        ctx.mention(a, b);
        return;
      }
      assert.ok(a[0] !== b[0] && a[1] !== b[1] && S.isLight(a) === S.isLight(b));
      ctx.says(`${b} instead of ${a}: you looked from the wrong side, so letter and number are both turned round.`,
        `The check does not find every mistake: ${b}, the name of ${a} from the other side, is ${S.colorName(b)} as well.`);
    },
    // b is on the rank of a, its file counted from the other edge
    'sq-wrong-edge'(ctx, a, b) {
      assert.equal(S.rankIdx(a), S.rankIdx(b)); assert.equal(S.fileIdx(a), 7 - S.fileIdx(b));
      ctx.contains(`${b} instead of ${a}: the rank is right, but you counted the file from the wrong edge`);
    },
    'sq-one-rank-off'(ctx, a, b) { assert.deepEqual(delta(a, b), [0, 1]); ctx.contains(`${b} instead of ${a}: the file is right and the rank is one off`); },
    // "Number 1 in the picture is light, and so is g6. The wrong names f6, g5, b6 and g3 are all dark.": the
    // four slips from a square: one file off, one rank off, the file or the rank from the wrong edge
    'sq-slips'(ctx, n, sq, file, rank, fileEdge, rankEdge) {
      claims['sq-label'](ctx, n, sq);
      assert.deepEqual([delta(sq, file), delta(sq, rank)], [[1, 0], [0, 1]]);
      assert.equal(fileEdge, turned(sq)[0] + sq[1]); assert.equal(rankEdge, sq[0] + turned(sq)[1]);
      for (const x of [file, rank, fileEdge, rankEdge]) assert.notEqual(S.isLight(x), S.isLight(sq), x);
      ctx.contains(`Number ${n} in the picture is ${S.colorName(sq)}, and so is ${sq}. The wrong names ${list([file, rank, fileEdge, rankEdge])} are all ${S.colorName(file)}.`);
    },

    // --- pictures
    // on a board: its description for those who do not see it names every piece with its square, every ring
    // and the ends of the arrows, and nothing else. A board seen from Black says so.
    'sq-described'(ctx) {
      const c = ctx.chess, label = ctx.el.attrs['aria-label'], cut = label.search(/\barrows?\b/), before = cut < 0 ? label : label.slice(0, cut), after = cut < 0 ? '' : label.slice(cut);
      const men = {}, rings = [], arrows = arrowsOf(ctx.el), squares = s => s.match(/\b[a-h][1-8]\b/g) || [];
      let color, type;
      for (const [w] of before.matchAll(/\b(?:white|black|king|queen|rook|bishop|knight|pawn)(?=s?\b)|\b[a-h][1-8]\b/gi)) {
        const x = w.toLowerCase();
        if (x.length === 2) { if (type) men[x] = { color, type }; else rings.push(x); } else if (/white|black/.test(x)) color = x[0]; else type = x;
      }
      for (const sq of Object.keys(men)) assert.ok(c.get(sq), `the description has a ${men[sq].type} on ${sq}, but ${sq} is empty in the picture`);
      for (const sq of S.SQUARES.filter(sq => c.get(sq))) assert.ok(men[sq], `the description leaves out the ${NAME[c.get(sq).type]} on ${sq}`);
      for (const [sq, m] of Object.entries(men)) assert.ok(NAME[c.get(sq).type] === m.type && (!m.color || c.get(sq).color === m.color), `there is no ${m.type} on ${sq}`);
      const marked = marksOf(ctx.el).map(m => m.sq);
      for (const sq of rings) assert.ok(marked.includes(sq), `${sq} is not marked`);
      for (const sq of [...marked, ...arrows.flatMap(x => [x.from, x.to])]) assert.ok(squares(label).includes(sq), `the description leaves out ${sq}`);
      for (const { to } of arrows) assert.ok(squares(after).includes(to), `the description leaves out the arrow to ${to}`);
      for (const sq of squares(after)) assert.ok(arrows.some(x => x.from === sq || x.to === sq), `no arrow has ${sq} as an end`);
      assert.equal(/seen from black/i.test(label), sideOf(ctx.el) === 'black');
    },
    // the caption names both ends of every arrow, the start first
    'sq-arrows'(ctx) {
      const arrows = arrowsOf(ctx.board);
      assert.ok(arrows.length, 'no arrows');
      for (const { from, to } of arrows) { ctx.mention(from, to); assert.ok(ctx.text.indexOf(from) < ctx.text.lastIndexOf(to), `${to} is named before ${from}`); }
    },
    // the caption of a board with one arrow: "Seen from White, the arrow leads from the knight on f3 to
    // g4." `turned`: the arrow lies at the same place as in the picture before, seen from the other side
    'sq-arrow'(ctx, how) {
      const arrows = arrowsOf(ctx.board), [{ from, to }] = arrows, side = sideOf(ctx.board), place = how === 'turned' ? 'at the same place ' : '';
      assert.equal(arrows.length, 1);
      if (place) {
        const boards = boardsIn(pageOf(ctx.el)), before = boards[boards.indexOf(ctx.board) - 1];
        assert.notEqual(sideOf(before), side);
        assert.deepEqual(arrowsOf(before).map(x => [turned(x.from), turned(x.to)]), [[from, to]]);
      }
      ctx.contains(`Seen from ${side === 'black' ? 'Black' : 'White'}, the arrow ${place}leads from the ${NAME[ctx.chess.get(from).type]} on ${from} to ${to}.`);
    },
    // "The rook’s line stops at e5, the bishop’s at f7.": each arrow runs from this piece to the first
    // piece on its line, and the picture shows the position of the text beside it
    'sq-stops'(ctx) {
      const c = ctx.chess, arrows = arrowsOf(ctx.board);
      assert.equal(ctx.board.attrs['data-fen'], one(sectionOf(ctx.el), x => 'data-position' in x.attrs).attrs['data-position']);
      for (const { from, to } of arrows) assert.ok(c.get(to) && 'qrb'.includes(c.get(from).type) && c.attackers(to, colorOf(c, from)).includes(from), `${from} ${to}`);
      ctx.contains(arrows.map(({ from, to }, i) => `the ${NAME[c.get(from).type]}’s ${i ? '' : 'line stops '}at ${to}`).join(', ').replace(/^t/, 'T') + '.');
    },
    // on a board without letters: its squares are numbered 1, 2, 3 …, as many as the caption and the
    // description say, and the next section has a table row for each of them
    'sq-labels'(ctx) {
      const board = ctx.board, caption = textOf(one(closest(board, x => x.tag === 'figure'), x => x.tag === 'figcaption'));
      const n = Object.values(labelsOf(board)).map(Number).sort((x, y) => x - y), sections = all(pageOf(board), x => x.tag === 'section');
      assert.deepEqual(n, n.map((x, i) => i + 1)); assert.equal(board.attrs['data-coords'], 'false');
      assert.ok(board.attrs['aria-label'].includes(`numbered 1 to ${n.length}`));
      assert.ok(caption.includes(`the ${numberWord(n.length)} squares are in the next section`), caption);
      assert.equal(caption.includes('seen from White'), sideOf(board) === 'white');
      const rows = all(sections[sections.indexOf(sectionOf(board)) + 1], x => x.tag === 'tr' && cells(x).length);
      assert.deepEqual(rows.map(r => +textOf(cells(r)[0])), n);
    },
    // "Number 1 in the picture …": the board of the page has this number on this square
    'sq-label'(ctx, n, sq) {
      const boards = boardsIn(pageOf(ctx.el)).filter(b => labelsOf(b)[sq] === n);
      assert.equal(boards.length, 1, `no picture has ${n} on ${sq}`);
      if (ctx.el.tag === 'tr') { assert.deepEqual(cells(ctx.el).slice(0, 2).map(textOf), [n, sq]); ctx.mention(n, sq); }
      else { ctx.mention(sq); ctx.contains(`Number ${n} in the picture`); }
    },
    // "… is on the second file from the right edge and the second rank above the middle, so it is g6."
    'sq-edge-place'(ctx, sq) {
      const ORD = ['', 'first', 'second'];
      const say = (i, word, [lo, hi], [below, above]) => {
        const e = fromEdge(i), m = fromMiddle(i);
        return e <= 2 ? `${ORD[e]} ${word} from the ${i < 4 ? lo : hi}` : `${ORD[m]} ${word} ${i < 4 ? below : above} the middle`;
      };
      const file = say(S.fileIdx(sq), 'file', ['left edge', 'right edge'], ['left of', 'right of']);
      const rank = say(S.rankIdx(sq), 'rank', ['bottom', 'top'], ['below', 'above']);
      ctx.contains(`is on the ${file} and the ${rank}, so it is ${sq}.`);
    },

    // --- headings that give a number
    'sq-lines-heading'(ctx) { ctx.whole(`A bishop’s lines have up to ${numberWord(Math.max(...S.SQUARES.map(sq => S.DIAGONAL_DIRS.filter(d => S.ray(sq, d).length).length)))} ends`); },
    'sq-close-heading'(ctx, ...near) {
      assert.ok(S.SQUARES.every(sq => near.some(n => Math.max(...delta(n, sq)) <= 2)), 'not every square is close to one of them');
      ctx.whole(`Learn ${numberWord(near.length)} squares that are close to all the others`);
    },
    // “It jumps, so pieces in between do not matter.”: with pieces all round it, a knight attacks the same squares
    'sq-jumps'(ctx) {
      for (const sq of S.SQUARES) {
        const c = new Chess('8/8/8/8/8/8/8/8 w - - 0 1', { skipValidation: true }); c.put({ type: 'n', color: 'w' }, sq);
        for (const by of S.kingMoves(sq)) c.put({ type: 'p', color: 'w' }, by);
        assert.deepEqual(S.SQUARES.filter(to => c.attackers(to, 'w').includes(sq)).sort(), loneMoves('n', sq).sort(), sq);
      }
      ctx.whole('It jumps, so pieces in between do not matter.');
    },
    'sq-colour-not-enough'(ctx) {
      assert.ok(S.SQUARES.some(a => S.SQUARES.some(b => a !== b && S.isLight(a) === S.isLight(b) && !BISHOP_REACH[a].has(b))));
      ctx.whole('The same colour is not enough for a yes');
    },
    'sq-no-count'(ctx) {
      for (const a of S.SQUARES) for (const b of BISHOP_REACH[a]) assert.equal(S.isLight(a), S.isLight(b), `${a} ${b}`);
      ctx.whole(`In ${DRILLS['same-diagonal'].name} you can then answer no without counting.`);
    },
    // “If it stands on a light square, no light square is one jump away.”
    'sq-knight-lands'(ctx) {
      for (const sq of S.SQUARES) assert.ok(loneMoves('n', sq).every(to => S.isLight(to) !== S.isLight(sq)), sq);
      ctx.contains('If it stands on a light square, no light square is one jump away.');
    },
    // “White’s bishop from f1 starts on a light square and stays on light squares for the whole game.”
    'sq-bishop-stays'(ctx, sq) {
      const man = START.get(sq), colour = S.colorName(sq);
      assert.equal(man?.type, 'b', `no bishop starts on ${sq}`);
      for (const [a, b] of PAIRS) if (BISHOP_REACH[a].has(b)) assert.equal(S.isLight(a), S.isLight(b), `${a} ${b}`);
      ctx.contains(`${OWNER[man.color]}’s bishop from ${sq} starts on a ${colour} square and stays on ${colour} squares for the whole game.`);
    },

    // --- the clock
    // "two seconds for each square": the time of a run divided by its target
    'sq-seconds-each'(ctx, id) {
      const each = DRILLS[id].seconds / DRILLS[id].target, say = { 1.5: 'one and a half seconds', 2: 'two seconds' }[each];
      assert.ok(say, `${each} seconds`);
      ctx.says(...['is', 'leaves'].map(is => `That ${is} ${say} for each ${id === 'same-diagonal' ? 'pair' : 'square'}`));
    },
    // what a wrong answer costs in a timed run: the drill shows the right answer for PAUSE while the clock runs on
    'sq-wrong-costs'(ctx, id) {
      const src = sourceText(`src/drills/${id}.js`), ms = +src.match(/const PAUSE = (\d+);/)[1];
      assert.match(src, /wait: ok \? 0 : PAUSE/);
      assert.equal((sourceText('src/views/drills.js').match(/timer\??\.(?!start\b)\w+/g) || []).join(), 'timer?.stop');   // in stopRun, at the end of a run
      const say = ms > 1000 && ms < 1500 ? 'costs more than a second' : ms === 2000 ? 'costs two more' : null;
      assert.ok(say, `${ms} ms`);
      ctx.says(`A wrong ${id === 'find-square' ? 'click' : 'answer'} ${say}`);
    },

    // --- diagonals
    // a row of worked pairs: the two squares, their colours, how many files and ranks they are apart, the
    // answer. No counts when the colours differ.
    'sq-pair-row'(ctx, a, b) {
      assert.deepEqual(headings(ctx.el), ['Squares', 'Colours', 'Files apart', 'Ranks apart', 'Answer']);
      const [ca, cb] = [a, b].map(S.colorName), counts = ca === cb ? delta(a, b).map(String) : ['no need to count'];
      assert.deepEqual(cells(ctx.el).map(textOf), [`${a}, ${b}`, ca === cb ? `both ${ca}` : `${ca}, ${cb}`, ...counts, BISHOP_REACH[a].has(b) ? 'yes' : 'no']);
      ctx.whole(ctx.text);
    },
    // Two squares of one colour, each on one of the two arrows of the section's picture. The arrows run
    // along whole diagonals in the same direction. In the text: "c3 and f8 are both dark, and no diagonal
    // runs through both." In the caption: "c3 is on a1–h8, f8 on a3–f8, and the two lines are parallel."
    'sq-parallel'(ctx, a, b) {
      const board = one(sectionOf(ctx.el), x => hasClass(x, 'static-board')), arrows = arrowsOf(board);
      const step = ({ from, to }) => [S.fileIdx(to) - S.fileIdx(from), S.rankIdx(to) - S.rankIdx(from)].map(Math.sign);
      const line = ({ from, to }) => [from, ...S.between(from, to), to];
      assert.ok(!BISHOP_REACH[a].has(b)); assert.equal(S.isLight(a), S.isLight(b)); assert.equal(arrows.length, 2);
      for (const x of arrows) { assert.ok(BISHOP_REACH[x.from].has(x.to)); for (const end of [x.from, x.to]) assert.ok(/[ah18]/.test(end), `${x.from}–${x.to} is not a whole diagonal`); }
      assert.deepEqual(step(arrows[0]), step(arrows[1]));
      assert.deepEqual([a, b].map(sq => arrows.map(x => line(x).includes(sq))), [[true, false], [false, true]]);
      assert.deepEqual(marksOf(board).map(m => m.sq).sort(), [a, b].sort());
      const [first, second] = arrows.map(x => `${x.from}–${x.to}`);
      ctx.contains(closest(ctx.el, x => x.tag === 'figcaption') ? `${a} is on ${first}, ${b} on ${second}, and the two lines are parallel.`
        : `${a} and ${b} are both ${S.colorName(a)}, and no diagonal runs through both.`);
    },
    // "From c3 you come to d4, e5, f6, g7 and h8, and never to f8.": the diagonal that goes towards it
    'sq-step-along'(ctx, a, b) {
      const dir = S.DIAGONAL_DIRS.find(d => S.DIRS[d][0] === Math.sign(S.fileIdx(b) - S.fileIdx(a)) && S.DIRS[d][1] === Math.sign(S.rankIdx(b) - S.rankIdx(a))), ray = S.ray(a, dir);
      assert.ok(ray.every(sq => BISHOP_REACH[a].has(sq)) && !BISHOP_REACH[a].has(b));
      ctx.contains(`From ${a} you come to ${list(ray)}, and never to ${b}.`);
    },
    // "The fourteen in this section cover about six in ten of the pairs whose answer is yes.": the lines
    // named in the section (a1–h8) and those in its picture, counted in the drill's own questions
    'sq-known-lines'(ctx) {
      const section = sectionOf(ctx.el), named = [...textOf(section).matchAll(/\b([a-h][1-8])–([a-h][1-8])\b/g)].map(m => [m[1], m[2]]);
      const lines = new Map([...named, ...boardsIn(section).flatMap(arrowsOf).map(x => [x.from, x.to])].map(([a, b]) => [[a, b].sort().join(), [a, ...S.between(a, b), b]]));
      for (const l of lines.values()) wholeLine(`${l[0]}–${l.at(-1)}`);
      const rng = mulberry32(20261222);
      let yes = 0, known = 0, prev = null;
      for (let i = 0; i < 20000; i++) { const q = prev = sameDiagonalQ(rng, prev); if (!q.answer) continue; yes++; if ([...lines.values()].some(l => l.includes(q.a) && l.includes(q.b))) known++; }
      assert.ok(yes > 9000 && Math.abs(10 * known / yes - Math.round(10 * known / yes)) < 0.4, `${known} of ${yes}`);
      ctx.contains(`The ${numberWord(lines.size)} in this section cover about ${numberWord(Math.round(10 * known / yes))} in ten of the pairs whose answer is yes.`);
    },
    // "From c to f it is 3 files. Go 3 ranks up from c3 as well and you are on f6, so f8 is not on the diagonal."
    'sq-one-count'(ctx, a, b, there) {
      const files = Math.abs(S.fileIdx(b) - S.fileIdx(a)), up = S.rankIdx(b) > S.rankIdx(a);
      assert.equal(there, S.sqName(S.fileIdx(b), S.rankIdx(a) + (up ? files : -files)));
      assert.ok(BISHOP_REACH[a].has(there) && !BISHOP_REACH[a].has(b));
      ctx.contains(`From ${a[0]} to ${b[0]} it is ${files} files.`);
      ctx.contains(`Go ${files} ranks ${up ? 'up' : 'down'} from ${a} as well and you are on ${there}, so ${b} is not on the diagonal.`);
    },
    // "On an empty board, the bishops from c1 and f8 both reach a3 and h6, and those from f1 and c8 both
    // reach a6 and h3."
    'sq-both-reach'(ctx, ...sqs) {
      const say = ([a, b, x, y]) => {
        for (const from of [a, b]) { assert.equal(START.get(from)?.type, 'b', from); for (const to of [x, y]) assert.ok(loneMoves('b', from).includes(to), `${from} ${to}`); }
        return `from ${a} and ${b} both reach ${x} and ${y}`;
      };
      assert.equal(new Set(sqs).size, 8);
      ctx.contains(`On an empty board, the bishops ${say(sqs.slice(0, 4))}, and those ${say(sqs.slice(4))}.`);
    },
    // the lines of the bishops in the picture meet, two by two, on these squares
    'sq-meet'(ctx, ...ends) {
      const arrows = arrowsOf(ctx.board), from = [...new Set(arrows.map(x => x.from))];
      assert.deepEqual([...new Set(arrows.map(x => x.to))].sort(), [...ends].sort());
      for (const end of ends) assert.equal(arrows.filter(x => x.to === end).length, 2, end);
      for (const x of arrows) { assert.equal(ctx.chess.get(x.from)?.type, 'b', x.from); assert.ok(S.DIAGONAL_DIRS.some(d => S.rayEnd(x.from, d) === x.to), `${x.from} ${x.to}`); }
      ctx.contains(`The lines of the bishops from ${list(from)} meet on ${list(ends)}.`);
    },
    // "a4–e8, where a bishop on b5 can pin a knight on c6 to the king on e8.": a knight's first square,
    // between the bishop and the first square of the king or queen
    'sq-can-pin'(ctx, line, from, sq, behind) {
      const p = START.get(behind);
      wholeLine(line, from, sq, behind);
      assert.ok(BISHOP_REACH[from].has(behind) && S.between(from, behind).includes(sq) && 'kq'.includes(p.type));
      assert.ok(turnTo(START, p.color).moves({ verbose: true }).some(m => m.piece === 'n' && m.to === sq));
      ctx.contains(`${line}, where a bishop on ${from} can pin a knight on ${sq} to the ${NAME[p.type]} on ${behind}.`);
    },
    // "b1–h7, where a bishop on d3 and a queen on c2 aim at h7.", "a7–g1, where a bishop on c5 aims at f2 and
    // at a king on g1 behind it."
    'sq-aims'(ctx, line, from, sq, other) {
      wholeLine(line, from, sq, other);
      if (S.between(other, sq).includes(from)) ctx.contains(`${line}, where a bishop on ${from} and a queen on ${other} aim at ${sq}.`);
      else { assert.ok(S.between(from, other).includes(sq)); ctx.contains(`${line}, where a bishop on ${from} aims at ${sq} and at a king on ${other} behind it.`); }
    },
    // "e1–h4, where a queen on h4 gives check to the king on e1 once the pawn on f2 has moved.": from the
    // starting position
    'sq-once-open'(ctx, line, from, king, pawn) {
      wholeLine(line, from, king, pawn);
      const c = new Chess(START.fen()), color = START.get(king).color, them = color === 'w' ? 'b' : 'w', checks = () => c.attackers(king, them).includes(from);
      assert.ok(START.get(king).type === 'k' && START.get(pawn).type === 'p' && START.get(pawn).color === color && c.put({ type: 'q', color: them }, from));
      assert.ok(!checks()); c.remove(pawn); assert.ok(checks());
      ctx.contains(`${line}, where a queen on ${from} gives check to the king on ${king} once the pawn on ${pawn} has moved.`);
    },

    // --- diagonal ends
    // "Go up and to the left from g3. With every step the letter goes back by one and the number up by
    // one: f4, e5, d6, c7, b8. There is no higher rank, so b8 is the end."
    'sq-walk'(ctx, from, dir) {
      const [df, dr] = S.DIRS[dir], ray = S.ray(from, dir), end = ray.at(-1);
      for (const sq of ray) assert.ok(BISHOP_REACH[from].has(sq));
      assert.equal(end[1], dr > 0 ? '8' : '1');
      ctx.contains(`Go ${dir.replace('-', ' and to the ')} from ${from}. With every step the letter goes ${df < 0 ? 'back' : 'on'} by one and the number ${dr > 0 ? 'up' : 'down'} by one: ${ray.join(', ')}. There is no ${dr > 0 ? 'higher' : 'lower'} rank, so ${end} is the end.`);
    },
    // "From g3 it is 6 files to the a-file and 5 ranks to the 8th rank. After 5 steps you are on the 8th
    // rank, 5 files to the left of g: b8."
    'sq-count'(ctx, from, dir) {
      const [df, dr] = S.DIRS[dir], [files, ranks] = toEdges(from, dir), steps = Math.min(files, ranks), end = S.rayEnd(from, dir);
      assert.notEqual(files, ranks);
      assert.ok(BISHOP_REACH[from].has(end) && S.ray(from, dir).length === steps);
      const side = `${df > 0 ? 'h' : 'a'}-file`, top = `${dr > 0 ? '8th' : '1st'} rank`;
      const there = files < ranks ? `on the ${side}, ${steps} ranks ${dr > 0 ? 'above' : 'below'} ${from[1]}` : `on the ${top}, ${steps} files to the ${df > 0 ? 'right' : 'left'} of ${from[0]}`;
      const before = all(closest(ctx.el, x => x.tag === 'ul'), x => (x.attrs['data-claim'] || '').startsWith('sq-count ')).map(x => x.attrs['data-claim'].split(' ')[2]);
      const again = before.length > 1 && before.every(x => x === dir) && ctx.text.includes('in the same direction');
      ctx.contains(`From ${from} ${again ? 'in the same direction ' : ''}it is ${files} files to the ${side} and ${ranks} ranks to the ${top}. After ${steps} steps you are ${there}: ${end}.`);
    },
    // "… ends in a corner, as from f3 to a8"
    'sq-into-corner'(ctx, from, corner) { assert.ok(CORNERS.includes(corner) && S.DIAGONAL_DIRS.some(d => S.rayEnd(from, d) === corner)); ctx.contains(`in a corner, as from ${from} to ${corner}.`); },
    // a square whose name shows that it is not on the edge
    'sq-not-on-edge'(ctx, sq) { assert.ok(fromEdge(S.fileIdx(sq)) > 1 && fromEdge(S.rankIdx(sq)) > 1, sq); ctx.contains(`${sq} has none of these, so the diagonal does not end there.`); },
    // "b8 is dark, like g3. a8 is light, so it would be wrong.": the end of a diagonal and a slip
    'sq-end-colour'(ctx, from, end, slip) {
      assert.ok(S.DIAGONAL_DIRS.some(d => S.rayEnd(from, d) === end) && S.isLight(slip) !== S.isLight(from) && !BISHOP_REACH[from].has(slip));
      ctx.contains(`${end} is ${S.colorName(from)}, like ${from}. ${slip} is ${S.colorName(slip)}, so it would be wrong.`);
    },
    // "From g3, b8 is 5 files and 5 ranks away. d8 is dark and on the edge, but 3 files and 5 ranks away.":
    // only the counts tell the wrong square from the end
    'sq-both-counts'(ctx, from, end, wrong) {
      const edge = sq => /[ah18]/.test(sq), away = sq => delta(from, sq).map((n, i) => `${n} ${['files', 'ranks'][i]}`).join(' and ') + ' away';
      assert.ok(edge(end) && edge(wrong) && S.isLight(wrong) === S.isLight(from) && BISHOP_REACH[from].has(end) && !BISHOP_REACH[from].has(wrong));
      ctx.contains(`From ${from}, ${end} is ${away(end)}. ${wrong} is ${S.colorName(wrong)} and on the edge, but ${away(wrong)}.`);
    },
    // a table row: the square of a bishop, then the ends of its lines in the directions of the headings
    'sq-ends-row'(ctx, sq) {
      const heads = headings(ctx.el), row = cells(ctx.el).map(textOf);
      assert.equal(row[0], sq); assert.equal(row.length, 5);
      const dirs = heads.slice(1).map(x => x.toLowerCase().replace(' ', '-'));
      assert.deepEqual([...dirs].sort(), [...S.DIAGONAL_DIRS].sort());
      dirs.forEach((d, i) => { assert.equal(row[i + 1], S.rayEnd(sq, d), `${sq} ${d}`); assert.ok(BISHOP_REACH[sq].has(row[i + 1])); });
      ctx.whole(ctx.text);
    },
    // "The picture shows d3.": the bishop in the picture of this section stands there, and all its arrows
    // start there
    'sq-pictured'(ctx, sq) {
      const board = one(sectionOf(ctx.el), x => hasClass(x, 'static-board')), men = Object.keys(fenToMap(board.attrs['data-fen']));
      assert.deepEqual(men, [sq]); assert.ok(arrowsOf(board).length && arrowsOf(board).every(x => x.from === sq));
      ctx.contains(`The picture shows ${sq}.`);
    },
    // "From d3 the lines of a bishop end on a6, h7, b1 and f1.": all of them, ringed in the picture
    'sq-ends'(ctx, sq, ...ends) {
      for (const found of [S.DIAGONAL_DIRS.map(d => S.rayEnd(sq, d)).filter(Boolean), marksOf(ctx.board).map(m => m.sq)]) assert.deepEqual(found.sort(), [...ends].sort());
      assert.equal(ctx.chess.get(sq)?.type, 'b'); assert.deepEqual(arrowsOf(ctx.board).map(x => [x.from, x.to]).sort(), ends.map(end => [sq, end]).sort());
      ctx.contains(`From ${sq} the lines of a bishop end on ${list(ends)}.`);
    },
    // each is one of the five squares White's bishops go to most often in the opening lines of the app
    'sq-bishops-often'(ctx, ...sqs) {
      const n = {};
      for (const o of OPENINGS) { const c = new Chess(); for (const san of o.moves) { const m = c.move(san); if (m.color === 'w' && m.piece === 'b') n[m.to] = (n[m.to] || 0) + 1; } }
      const top = Object.entries(n).sort((x, y) => y[1] - x[1]).slice(0, 5).map(x => x[0]);
      for (const sq of sqs) assert.ok(top.includes(sq), `${sq}: ${n[sq]}, not among ${top}`);
      ctx.contains(`White’s bishops often go to ${list(sqs)}.`);
    },

    // --- positions (data-position, data-line or the board of the figure)
    // "From g5 the line up and to the left passes f6 and e7 and ends on d8, where the black queen stands."
    'sq-line-passes'(ctx, from, dir) {
      const c = ctx.chess, ray = S.ray(from, dir), p = c.get(ray.at(-1));
      assert.equal(c.get(from)?.type, 'b');
      ctx.contains(`From ${from} the line ${dir.replace('-', ' and to the ')} passes ${list(ray.slice(0, -1))} and ends on ${ray.at(-1)}, where the ${COLOUR[p.color]} ${NAME[p.type]} stands.`);
    },
    // "If the knight on f6 moves, the bishop attacks the queen.": it can move, and only it is in the way
    'sq-uncovers'(ctx, sq, from, to) {
      const c = ctx.chess, color = colorOf(c, from), hits = () => c.attackers(to, color).includes(from), [mover, by, target] = [sq, from, to].map(x => NAME[c.get(x).type]);
      assert.ok(turnTo(c, colorOf(c, sq)).moves({ square: sq }).length && colorOf(c, to) !== color && !hits());
      c.remove(sq); assert.ok(hits());
      ctx.contains(`If the ${mover} on ${sq} moves, the ${by} attacks the ${target}.`);
    },
    // "Attacked by a pawn on h6, the bishop can go to h4, or back over f4, e3 and d2 to c1.": the pawn
    // can go there at once; the two lines back of a white bishop are empty, and they are all the squares
    // it can go to without capturing
    'sq-lines-back'(ctx, from, pawn) {
      const c = ctx.chess, move = c.moves({ verbose: true }).find(m => m.piece === 'p' && m.to === pawn), [short, long] = [S.ray(from, 'down-left'), S.ray(from, 'down-right')].sort((x, y) => x.length - y.length);
      assert.ok(move, `no pawn can go to ${pawn}`); c.move(move.san);
      assert.ok(c.attackers(from, move.color).includes(pawn) && c.get(from).type === 'b' && colorOf(c, from) === 'w');
      assert.equal(short.length, 1); assert.ok(long.length > 2);
      assert.deepEqual(c.moves({ square: from, verbose: true }).filter(m => !m.captured).map(m => m.to).sort(), [...short, ...long].sort());
      ctx.contains(`Attacked by a pawn on ${pawn}, the bishop can go to ${short[0]}, or back over ${list(long.slice(0, -1))} to ${long.at(-1)}.`);
    },
    // "From e1 it looks along the e-file and the first rank. The only other piece there is the knight on
    // e5. The rook attacks it and does not reach e8 behind it."
    'sq-rook'(ctx, from, sq, behind) {
      const c = ctx.chess, ORD = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth'], color = colorOf(c, from), p = c.get(sq);
      const hits = x => c.attackers(x, color).includes(from);
      assert.equal(c.get(from).type, 'r');
      assert.deepEqual(S.SQUARES.filter(x => x !== from && c.get(x) && (x[0] === from[0] || x[1] === from[1])), [sq]);
      assert.ok(hits(sq) && p.color !== color && S.between(from, behind).includes(sq) && !hits(behind));
      ctx.contains(`From ${from} it looks along the ${from[0]}-file and the ${ORD[from[1] - 1]} rank. The only other piece there is the ${NAME[p.type]} on ${sq}. The rook attacks it and does not reach ${behind} behind it.`);
    },
    // "From b3 its long line goes over c4, d5 and e6 to the pawn on f7 and stops there. So the king on g8
    // is not in check.": the longest line of a bishop, the empty squares on it up to the first piece,
    // and the king further along
    'sq-bishop'(ctx, from, to, king) {
      const c = ctx.chess, color = colorOf(c, from), over = S.between(from, to), rays = S.DIAGONAL_DIRS.map(d => S.ray(from, d)).sort((x, y) => y.length - x.length);
      assert.equal(c.get(from).type, 'b'); assert.ok(rays[0].length > rays[1].length && rays[0].includes(to) && rays[0].indexOf(king) > rays[0].indexOf(to));
      assert.ok(over.length && over.every(sq => !c.get(sq)) && c.attackers(to, color).includes(from));
      assert.ok(c.get(king).type === 'k' && colorOf(c, king) !== color && !c.isAttacked(king, color));
      ctx.contains(`From ${from} its long line goes over ${list(over)} to the ${NAME[c.get(to).type]} on ${to} and stops there. So the king on ${king} is not in check.`);
    },
    // "From e5 it attacks d3 and f3, for example, and defends the pawn on f7.": empty squares, then a piece of its own side
    'sq-knight'(ctx, from, a, b, own) {
      const c = ctx.chess, color = colorOf(c, from);
      assert.equal(c.get(from).type, 'n');
      for (const sq of [a, b, own]) assert.ok(c.attackers(sq, color).includes(from), sq);
      assert.ok(!c.get(a) && !c.get(b) && colorOf(c, own) === color);
      ctx.contains(`From ${from} it attacks ${a} and ${b}, for example, and defends the ${NAME[c.get(own).type]} on ${own}.`);
    },
    // "A black pawn attacks diagonally down the board: from f7 the squares e6 and g6, but not f6 in front of it."
    'sq-pawn'(ctx, from) {
      const c = ctx.chess, color = colorOf(c, from), hits = S.SQUARES.filter(sq => c.attackers(sq, color).includes(from)), front = from[0] + (+from[1] + (color === 'w' ? 1 : -1));
      assert.equal(c.get(from).type, 'p'); assert.equal(hits.length, 2); assert.ok(!hits.includes(front));
      ctx.contains(`A ${COLOUR[color]} pawn attacks diagonally ${color === 'w' ? 'up' : 'down'} the board: from ${from} the squares ${list(hits.sort())}, but not ${front} in front of it.`);
    },
    // "From g8 it covers every square next to it, f8, h8, g7, h7 and f7. So it defends the pawn too.": the
    // squares in any order, the last with a piece of its own that another piece defends as well
    'sq-king'(ctx, from, ...sqs) {
      const c = ctx.chess, color = colorOf(c, from), own = sqs.at(-1);
      assert.equal(kingOf(c, color), from); assert.deepEqual([...sqs].sort(), S.kingMoves(from).sort());
      assert.equal(colorOf(c, own), color); assert.ok(c.attackers(own, color).length > 1);
      ctx.contains(`From ${from} it covers every square next to it, ${list(sqs)}. So it defends the ${NAME[c.get(own).type]} too.`);
    },
    // "White has no knight, so look along the file, the rank and the diagonals of the king on e5. The rook
    // on a5 is on its rank, and b5, c5 and d5 are empty, so the king is in check."
    'sq-in-check'(ctx, from, king) {
      const c = ctx.chess, color = colorOf(c, from), over = S.between(from, king);
      assert.equal(c.findPiece({ color, type: 'n' }).length, 0);
      assert.ok(S.sameRank(from, king) && c.get(from).type === 'r' && c.get(king).type === 'k' && c.turn() !== color && c.isCheck());
      assert.ok(over.length > 1 && over.every(sq => !c.get(sq)));
      ctx.contains(`${OWNER[color]} has no knight, so look along the file, the rank and the diagonals of the king on ${king}. The rook on ${from} is on its rank, and ${list(over)} are empty, so the king is in check.`);
    },
    // "d5 is on the line of the rook on a5, and so is f5 once the king has left e5. e4 and f4 are next to
    // the white king. That leaves d4, d6, e6 and f6.": every square next to a king in check from a rook
    'sq-king-moves'(ctx, king, by) {
      const c = ctx.chess, us = colorOf(c, king), them = us === 'w' ? 'b' : 'w', next = S.kingMoves(king).sort(), other = kingOf(c, them);
      const hit = () => next.filter(sq => c.attackers(sq, them).includes(by)), legal = turnTo(c, us).moves({ square: king, verbose: true }).map(m => m.to).sort();
      assert.ok(c.get(by).type === 'r' && next.every(sq => !c.get(sq)));
      const on = hit(); c.remove(king);
      const behind = hit().filter(sq => !on.includes(sq)), near = next.filter(sq => S.kingMoves(other).includes(sq)), left = next.filter(sq => ![...on, ...behind, ...near].includes(sq));
      assert.deepEqual([on.length, behind.length], [1, 1]); assert.deepEqual(left, legal);
      ctx.contains(`${on[0]} is on the line of the rook on ${by}, and so is ${behind[0]} once the king has left ${king}. ${list(near)} are next to the ${COLOUR[them]} king. That leaves ${list(left)}.`);
    },
    // Without the piece on sq its king would be in check from a queen, rook or bishop, so the move is not
    // legal: "Without the pawn on f7, the bishop on b3 attacks the king on g8. So the pawn is pinned, and
    // the move f6 is not legal."
    'sq-pinned'(ctx, sq, san) {
      const c = ctx.chess, type = NAME[c.get(sq).type], [by, king] = pins(c, sq);
      const free = new Chess(c.fen()); free.remove(by);
      assert.ok(!c.moves().includes(san) && free.moves({ square: sq }).includes(san), `${san} is not ruled out by the pin`);
      ctx.contains(`Without the ${type} on ${sq}, the ${NAME[c.get(by).type]} on ${by} attacks the king on ${king}. So the ${type} is pinned, and the move ${san} is not legal.`);
    },
    // "The rook on c8 can only block the line, on c5.": its king is in check, and this is its one legal move,
    // between the king and the piece that gives check
    'sq-only-block'(ctx, from, to) {
      const c = ctx.chess, color = c.turn(), king = kingOf(c, color), by = c.attackers(king, color === 'w' ? 'b' : 'w'), moves = c.moves({ square: from, verbose: true });
      assert.ok(c.isCheck() && by.length === 1 && S.between(by[0], king).includes(to));
      assert.deepEqual(moves.map(m => [m.to, m.captured]), [[to, undefined]]);
      ctx.contains(`The ${NAME[c.get(from).type]} on ${from} can only block the line, on ${to}.`);
    },
  };

  // ----------------------------------------------------------------------- every square, every pair
  const straight = (a, b) => { const [df, dr] = delta(a, b); return df + dr === 1; };
  const near = (a, b) => Math.max(...delta(a, b));
  const file = f => S.fileIdx(f + '1');
  const rules = {
    'sq-start-files'() {
      for (const color of 'wb') {
        const on = Object.fromEntries('rnbqk'.split('').map(type => [type, startSquare(type, color).map(sq => sq[0]).sort().join('')]));
        assert.deepEqual(on, { r: 'ah', n: 'bg', b: 'cf', q: 'd', k: 'e' });
      }
    },
    'sq-start-ranks'() {
      for (const sq of S.SQUARES) {
        const p = START.get(sq), want = { 1: 'w', 2: 'wp', 7: 'bp', 8: 'b' }[sq[1]];
        assert.equal(p ? p.color + (p.type === 'p' ? 'p' : '') : undefined, want, sq);
      }
      for (const [c, over, to] of [[START, '3', '4'], [START_BLACK, '6', '5']]) {
        const double = c.moves({ verbose: true }).filter(m => m.piece === 'p' && Math.abs(m.to[1] - m.from[1]) === 2);
        assert.equal(double.length, 8);
        for (const m of double) { assert.equal(m.to[1], to); assert.equal((+m.from[1] + +m.to[1]) / 2, +over); }
      }
    },
    // the first move of each of the four knights in the app's openings, and every square of the board
    'sq-near-four'() {
      const usual = { b1: 'c3', g1: 'f3', b8: 'c6', g8: 'f6' }, first = { b1: [], g1: [], b8: [], g8: [] };
      for (const o of OPENINGS) {
        const c = new Chess(), gone = new Set();
        for (const san of o.moves) { const m = c.move(san); if (m.piece === 'n' && first[m.from] && !gone.has(m.from)) { gone.add(m.from); first[m.from].push(m.to); } }
      }
      for (const [from, to] of Object.entries(usual)) {
        const all = first[from].length, there = first[from].filter(x => x === to).length;
        assert.ok(all > 50 && there / all > 0.75, `${from}–${to}: ${there} of ${all}`);
      }
      assert.equal(Math.max(...S.SQUARES.map(sq => Math.min(...Object.values(usual).map(x => near(sq, x))))), 2);
    },
    'sq-black-side'() {
      const king = startSquare('k', 'b')[0], queen = startSquare('q', 'b')[0];
      assert.ok(seenByBlack(king).col < seenByBlack(queen).col);
      for (const f of 'efgh') assert.ok(seenByBlack(f + '8').col < 4);
      assert.deepEqual(['f6', 'c6', 'f3', 'c3'].map(seenByBlack).map(p => [p.col < 4, p.row < 4]), [[true, true], [false, true], [true, false], [false, false]]);
    },
    'sq-b-and-g'() {
      const king = file(startSquare('k', 'w')[0]) >= 4;   // the king's half of the files
      assert.deepEqual([...'bg'].map(f => [fromEdge(file(f)), (file(f) >= 4) === king]), [[2, false], [2, true]]);
    },
    'sq-halves'() { for (const sq of S.SQUARES) assert.equal(+sq[1] <= 4, 7 - S.rankIdx(sq) > S.rankIdx(sq)); assert.ok(START.get('a1').color === 'w'); },
    'sq-edge-or-middle'() { for (let i = 0; i < 8; i++) assert.ok(fromEdge(i) <= 2 || fromMiddle(i) <= 2, i); },
    'sq-count-files'(ctx) {
      seenFromWhite(ctx.el);
      assert.deepEqual([...'ab'].map(f => file(f) + 1), [1, 2]); assert.deepEqual([...'hg'].map(f => 8 - file(f)), [1, 2]);
      assert.deepEqual([...'decf'].map(f => fromMiddle(file(f))), [1, 1, 2, 2]);
    },
    'sq-count-ranks'(ctx) { seenFromWhite(ctx.el); assert.deepEqual([8, 7].map(r => 9 - r), [1, 2]); assert.deepEqual([4, 5, 3, 6].map(r => fromMiddle(r - 1)), [1, 1, 2, 2]); },
    'sq-turned-board'() {
      for (const sq of S.SQUARES) assert.equal(S.isLight(sq), S.isLight(turned(sq)), sq);
      assert.deepEqual(seenByBlack('h8'), { col: 0, row: 0 });
    },
    'sq-turned-names'() {
      for (const sq of S.SQUARES) { const t = turned(sq); assert.ok(['ah', 'bg', 'cf', 'de'].includes([sq[0], t[0]].sort().join(''))); assert.equal(+sq[1] + +t[1], 9); }
    },
    'sq-slip-colour'() {
      for (const [a, b] of PAIRS) if (straight(a, b)) assert.notEqual(S.isLight(a), S.isLight(b), `${a} ${b}`);
      for (const sq of S.SQUARES) for (const x of [turned(sq)[0] + sq[1], sq[0] + turned(sq)[1]]) assert.notEqual(S.isLight(sq), S.isLight(x), `${sq} ${x}`);
    },
    'sq-neighbour-colours'() {
      for (const [a, b] of PAIRS) if (near(a, b) === 1) assert.equal(S.isLight(a) === S.isLight(b), !straight(a, b), `${a} ${b}`);
    },
    'sq-equal-counts'() { for (const [a, b] of PAIRS) { const [df, dr] = delta(a, b); assert.equal(BISHOP_REACH[a].has(b), df === dr, `${a} ${b}`); } },
    'sq-same-colour-counts'() {
      const seen = { true: new Set(), false: new Set() };
      for (const [a, b] of PAIRS) { const [df, dr] = delta(a, b); seen[S.isLight(a) === S.isLight(b)].add(Math.abs(df - dr)); }
      assert.deepEqual([...seen.true].sort(), [0, 2, 4, 6]); assert.ok([...seen.false].every(n => n % 2));
    },
    // the questions of Same diagonal?, from its own generator
    'sq-near-misses'() {
      const rng = mulberry32(20261222);
      let no = 0, same = 0, prev = null;
      for (let i = 0; i < 20000; i++) { const q = prev = sameDiagonalQ(rng, prev); if (!q.answer) { no++; if (S.isLight(q.a) === S.isLight(q.b)) same++; } }
      assert.ok(no > 9000 && same / no > 0.62 && same / no < 0.71, `${same} of ${no}`);
    },
    'sq-long-diagonals'() {
      const on = (a, b) => [a, ...S.between(a, b), b], sum = sq => file(sq[0]) + 1 + +sq[1];
      assert.deepEqual(S.SQUARES.filter(sq => file(sq[0]) + 1 === +sq[1]).sort(), on('a1', 'h8').sort());
      assert.deepEqual(S.SQUARES.filter(sq => sum(sq) === 9).sort(), on('h1', 'a8').sort());
      for (const [x, y, a, b] of [['c3', 'f6', 'a1', 'h8'], ['c6', 'f3', 'h1', 'a8']]) assert.ok(on(a, b).includes(x) && on(a, b).includes(y));
    },
    'sq-equal-corner'() {
      for (const sq of S.SQUARES) for (const dir of S.DIAGONAL_DIRS) { const [files, ranks] = toEdges(sq, dir); if (Math.min(files, ranks)) assert.equal(CORNERS.includes(S.rayEnd(sq, dir)), files === ranks, `${sq} ${dir}`); }
    },
    'sq-smaller-number'() {
      for (const sq of S.SQUARES) for (const dir of S.DIAGONAL_DIRS) assert.equal(S.ray(sq, dir).filter(x => BISHOP_REACH[sq].has(x)).length, Math.min(...toEdges(sq, dir)), `${sq} ${dir}`);
    },
    'sq-edge-names'() {
      for (const sq of S.SQUARES) for (const dir of S.DIAGONAL_DIRS) S.ray(sq, dir).forEach((x, i, ray) => assert.equal(/[ah18]/.test(x), i === ray.length - 1, `${sq} ${dir} ${x}`));
    },
    'sq-as-many'() { for (const sq of S.SQUARES) for (const dir of S.DIAGONAL_DIRS) if (S.rayEnd(sq, dir)) { const [df, dr] = delta(sq, S.rayEnd(sq, dir)); assert.ok(df === dr && df > 0, `${sq} ${dir}`); } },
    'sq-line-colour'() { for (const [a, b] of PAIRS) if (BISHOP_REACH[a].has(b)) assert.equal(S.isLight(a), S.isLight(b), `${a} ${b}`); },
    'sq-four-ends'() {
      let four = 0;
      for (const sq of S.SQUARES) {
        const ends = new Set(S.DIAGONAL_DIRS.map(d => S.rayEnd(sq, d)).filter(Boolean)).size;
        assert.equal(ends, CORNERS.includes(sq) ? 1 : /[ah18]/.test(sq) ? 2 : 4, sq);
        if (ends === 4) four++;
      }
      assert.ok(four > 32);
    },
  };

  const ruleText = {
    'sq-start-files': ['The rooks start on the a- and h-files, the knights on b and g, the bishops on c and f, the queens on d and the kings on e.'],
    'sq-start-ranks': ['White’s pieces and pawns start on ranks 1 and 2, Black’s on 8 and 7. A double step takes a white pawn over rank 3 to rank 4, and a black pawn over rank 6 to rank 5.'],
    'sq-near-four': ['White’s knights usually go first to c3 and f3, Black’s to c6 and f6.', 'No square is more than two files or two ranks from the nearest of these four.'],
    'sq-black-side': ['When you play Black, your king stands to the left of your queen, so the kingside is on your left. Of the four squares, f6 and c6 are now near you, f6 on the left and c6 on the right.'],
    'sq-b-and-g': ['b and g are second from an edge, b on the queenside, g on the kingside.'],
    'sq-halves': ['Rank 4 is in White’s half, rank 5 in Black’s.'],
    'sq-edge-or-middle': ['Every file and every rank is first or second from an edge of the board or from its middle, so you never have to count further than two.'],
    'sq-count-files': ['a and b are first and second from the left edge, h and g from the right. d and e touch the middle, and c and f are second from it.'],
    'sq-count-ranks': ['1 and 2 are first and second from the bottom, 8 and 7 from the top. 4 and 5 touch the middle, and 3 and 6 are second from it.'],
    'sq-turned-board': ['Without letters and pieces, a board looks the same from both sides. Only the names change: for Black the left edge is the h-file and the bottom row is rank 8.'],
    'sq-turned-names': ['The letters change in pairs, a with h, b with g, c with f and d with e, and the two ranks always add up to 9.'],
    'sq-slip-colour': ['A name that is one file or one rank off has the wrong colour, and so has a name whose file or rank you counted from the wrong edge.'],
    'sq-neighbour-colours': ['the squares beside, above and below it have the other colour.'],
    'sq-equal-counts': ['The answer is yes when both counts are equal.'],
    'sq-same-colour-counts': ['For two squares of the same colour, the two counts are equal or differ by 2, 4 or 6.', 'If you get 3 and 4 for two dark squares, count again.'],
    'sq-near-misses': ['In this drill, the colours match in about two thirds of the pairs whose answer is no,'],
    'sq-long-diagonals': ['With a = 1 to h = 8, letter and number are equal on a1–h8, as in c3 and f6, and add up to 9 on h1–a8, as in c6 and f3.'],
    'sq-equal-corner': ['If the two numbers are equal, the diagonal ends in a corner'],
    'sq-smaller-number': ['count the files to the side edge and the ranks to the top or bottom edge. The smaller number is the number of steps.'],
    'sq-edge-names': ['The last square has an a, an h, a 1 or an 8 in its name.'],
    'sq-as-many': ['The last square is as many files as ranks away.'],
    'sq-line-colour': ['The last square has the colour of the first.'],
    'sq-four-ends': ['From most squares, the lines of a bishop have four ends, from a square on the edge two and from a corner one.'],
  };

  return { claims, rules, ruleText };
};
