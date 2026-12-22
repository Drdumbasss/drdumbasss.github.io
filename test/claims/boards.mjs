// The descriptions of the boards (aria-label), which a screen reader reads aloud in place of the picture. checkBoards in
// ../claims.mjs calls describe(board): each wording below is compared with the pieces, rings, shaded squares, arrows
// and numbers of the picture, and a description may use no words but these. A new wording needs a line in WORDINGS.
export default ({ assert, S, Chess, OPENINGS, PUZZLES, NAME, COLOUR, one, all, textOf, closest, marksOf, arrowsOf, labelsOf, lineOf, listOf, numberWord, squaresOn, delta, kingOf, KNIGHT_ADJ, fenToMap, placeOf }) => {
  const SQ = '[a-h][1-8]', LIST = `${SQ}(?:(?:, and |, | and )${SQ})*`, MAN = 'king|queen|rook|bishop|knight|pawn', ENDING = '(?=[.,;:]| and |$)';
  const squares = t => t.match(new RegExp(`\\b${SQ}\\b`, 'g')) || [], same = (a, b) => [...a].sort().join() === [...b].sort().join();
  const CENTRE = ['d4', 'e4', 'd5', 'e5'], small = new Set(['a', 'an', 'the', 'and', 'is', 'are']);
  const box = (a, b) => S.SQUARES.filter(sq => S.fileIdx(sq) >= S.fileIdx(a) && S.fileIdx(sq) <= S.fileIdx(b) && S.rankIdx(sq) >= S.rankIdx(a) && S.rankIdx(sq) <= S.rankIdx(b));
  const plays = (moves, n, fen) => { const c = new Chess(); return moves.length >= n && moves.slice(0, n).every(m => c.move(m)) && c.fen().split(' ').slice(0, 2).join(' ') === fen.split(' ').slice(0, 2).join(' '); };

  // Each wording: a pattern, and what has to be true of the board b. The check returns what is wrong, or nothing.
  const WORDINGS = [
    // --- what kind of picture it is
    ['Pieces shown only as dots', b => !b.dots && 'the board shows pieces, not dots'],
    ['A board with white and black dots for the pieces\\.', b => !(b.dots && ['w', 'b'].every(c => b.men.some(sq => b.map[sq][0] === c))) && 'the board does not show dots of both colours'],
    ['Starting position', b => b.fen.split(' ')[0] !== new Chess().fen().split(' ')[0] && 'this is not the starting position'],
    ['Empty board', b => b.men.length && 'there are pieces on the board'],
    ['Seen from (White|Black)', (b, side) => b.side !== side.toLowerCase() && 'the board is seen from the other side'],
    ['without letters and numbers at its edges\\.', b => b.coords && 'the board shows letters and numbers at its edges'],
    [`(?<!without )The (\\S+) pieces:`, (b, n) => n !== numberWord(b.men.length) && `there are ${numberWord(b.men.length)} pieces`],
    [`The (\\S+) (${MAN})s(?= on)`, (b, n, man) => { const own = b.men.filter(sq => b.name(sq) === man).length; return n !== numberWord(own) && `there are ${numberWord(own)} ${man}s`; }],
    ['every other square shows how many moves the knight needs to reach it', b => !(b.men.length === 1 && b.name(b.men[0]) === 'knight' && b.attrs['data-knight-from'] === b.men[0]) && 'the board does not show the moves of its knight'],
    // --- which position it is
    ['(The Ruy Lopez) line(?= after)|(Italian Game)(?=: )', (b, x, y) => { const name = (x ?? y).replace('The ', ''), line = b.line(); return !OPENINGS.some(o => o.name.startsWith(name) && o.moves.slice(0, 5).every((m, i) => m === line[i])) && `this is not the ${name}`; }],
    ['Position after (\\d+)\\.(\\S+?)(?=,)', (b, n, san) => { const line = b.line(); return !(line.at(-1) === san && Math.ceil(line.length / 2) === +n && line.length % 2) && `the last move was ${Math.ceil(line.length / 2)}.${line.at(-1)}`; }],
    ['Position after (\\S+) moves of the Sicilian Defence', (b, n) => { const line = b.line(); return !(numberWord(line.length) === n && plays(line, line.length, b.fen) && OPENINGS.some(o => o.name.startsWith('Sicilian Defence') && line.every((m, i) => o.moves[i] === m))) && `the line beside the board has ${numberWord(line.length)} moves`; }],
    ['The position after (\\S+) moves\\.', (b, n) => { const line = b.line(); return !(line.length === 2 * [...Array(20).keys()].find(k => numberWord(k) === n) && plays(line, line.length, b.fen)) && `the line beside the board has ${numberWord(line.length / 2)} moves`; }],
    [`after (Black|White)’s (${MAN}) has gone from (${SQ}) to (${SQ})`, (b, side, man, from, to) => !(b.is(to, man, side.toLowerCase()) && !b.map[from] && same(b.marks('last'), [from, to])) && `no ${side.toLowerCase()} ${man} came from ${from} to ${to}`],
    [`The last move, from (${SQ}) to (${SQ}), is marked`, (b, from, to) => !(b.map[to] && !b.map[from] && same(b.marks('last'), [from, to])) && `the board marks ${listOf(b.marks('last'))}`],
    [`The position after the pawn has become a queen on (${SQ})\\.`, (b, sq) => !(b.is(sq, 'queen') && /[18]$/.test(sq)) && `there is no new queen on ${sq}`],
    [`((?!the )\\S+ mate)(?= without the other pieces: |: )|The final position of the (\\S+ smothered mate)(?=: )`, (b, x, y) => {
      if (!b.chess.isCheckmate()) return 'this is not checkmate';
      const name = (x ?? y).replace(/'/g, '’'), figure = textOf(closest(b.el, n => n.tag === 'figure')), near = y ? textOf(closest(b.el, n => n.tag === 'section')) : figure;
      return !near.toLowerCase().includes(name.toLowerCase()) && `the text beside the board does not speak of ${name}`;
    }],
    ['without the other pieces(?=: )', b => !all(closest(b.el, n => n.tag === 'figure'), n => /\bpz-picture \S+ part\b/.test(n.attrs?.['data-claim'] ?? '')).length && 'no claim beside the board says that it shows a part of a position'],
    ['The position after the mate(?=: )', b => !b.chess.isCheckmate() && 'this is not checkmate'],
    // --- who attacks whom
    [`(?:a |the )?(?:white |black )?(${MAN}) on (${SQ}) (?:checks|gives check to) the (?:white |black )?king on (${SQ})`, (b, man, from, to) => !(b.is(from, man) && b.is(to, 'king') && b.hits(from, to)) && `the ${man} on ${from} does not give check`],
    [`The (${MAN}) gives check to the king on (${SQ}), which can go to (${SQ}) or (${SQ})`, (b, man, to, x, y) => {
      if (!b.chess.attackers(to, b.map[to][0] === 'w' ? 'b' : 'w').some(sq => b.name(sq) === man)) return `no ${man} gives check`;
      const can = b.chess.moves({ square: to, verbose: true }).map(m => m.to); return !same(can, [x, y]) && `the king can go to ${listOf(can)}`;
    }],
    [`white bishops on (${LIST}) mate the black king on (${SQ})`, (b, from, to) => !(squares(from).every(sq => b.is(sq, 'bishop', 'white')) && b.is(to, 'king', 'black') && b.chess.isCheckmate()) && 'this is not the mate on the board'],
    [`, (which is shut in by|surrounded by|which is blocked by) its ((?:(?:${MAN})s? on ${LIST}(?: and )?)+)`, (b, how, men) => {
      const king = kingOf(b.chess, b.chess.turn()), around = S.kingMoves(king).filter(sq => b.map[sq]?.[0] === b.map[king][0]), named = squares(men);
      if (!same(around, named)) return `next to the king stand its men on ${listOf(around)}`;
      return how === 'surrounded by' && around.length !== S.kingMoves(king).length ? 'the king is not surrounded' : false;
    }],
    [`protected by a (${MAN}) on (${SQ})`, (b, man, sq) => { const king = kingOf(b.chess, b.chess.turn()), by = b.chess.attackers(king, b.map[sq]?.[0] ?? 'w'); return !(b.is(sq, man) && by.length === 1 && b.hits(sq, by[0])) && `no ${man} on ${sq} protects the piece that gives check`; }],
    [`the (${MAN}) on (${SQ}) covers the sixth rank as far as (${SQ})`, (b, man, from, to) => !(b.is(from, man) && from[1] === '6' && to[1] === '6' && 'ah'.includes(to[0]) && b.hits(from, to)) && `the ${man} on ${from} does not cover the rank as far as ${to}`],
    [`the (${MAN}) on (${SQ}) pins the pawn on (${SQ})`, (b, man, from, at) => { const king = kingOf(b.chess, b.map[at]?.[0] ?? 'b'); return !(b.is(from, man) && b.is(at, 'pawn') && b.hits(from, at) && b.map[from][0] !== b.map[at][0] && same(S.between(from, king).filter(sq => b.map[sq]), [at])) && `there is no pin on ${at}`; }],
    // --- rings, shaded squares, numbers
    [`the four centre squares ringed`, b => !same(b.marks('hint'), CENTRE) && `the board rings ${listOf(b.marks('hint'))}`],
    [`with rings on the (${MAN}) on (${SQ}) and the (${MAN}) on (${SQ})`, (b, m1, s1, m2, s2) => !(b.is(s1, m1) && b.is(s2, m2) && same(b.marks('hint'), [s1, s2])) && `the board rings ${listOf(b.marks('hint'))}`],
    [`the squares up to (${SQ}) are shaded, with (${LIST}) ringed`, (b, to, ringed) => !(same(b.marks('hint'), squares(ringed)) && same([...b.marks('path', 'hint'), ...b.men].filter((x, i, l) => l.indexOf(x) === i), box('a1', to))) && `the shaded or ringed squares are not those up to ${to}`],
    [`The squares from (${SQ}) to (${SQ}) are shaded`, (b, from, to) => !same(b.marks('path'), box(from, to)) && `the shaded squares are not those from ${from} to ${to}`],
    ['with the (\\S+) squares two steps away shaded or ringed; the (\\S+) it can jump to are ringed', (b, n, k) => {
      const [at] = b.men, two = S.SQUARES.filter(sq => Math.max(...delta(at, sq)) === 2), jumps = KNIGHT_ADJ[at];
      return !(b.is(at, 'knight') && same(two, b.marks('path', 'hint')) && same(jumps, b.marks('hint')) && n === numberWord(two.length) && k === numberWord(jumps.length)) && `${two.length} squares are two steps away, and the knight can jump to ${jumps.length}`;
    }],
    [`the new pieces on (${LIST}) are ringed, the empty squares (${LIST}) shaded`, (b, men, empty) => {
      const start = fenToMap(new Chess().fen()), fresh = b.men.filter(sq => start[sq] !== b.map[sq]), left = Object.keys(start).filter(sq => !b.map[sq]);
      return !(same(squares(men), fresh) && same(fresh, b.marks('hint')) && same(squares(empty), left) && same(left, b.marks('last'))) && `new are the pieces on ${listOf(fresh)}, and empty now are ${listOf(left)}`;
    }],
    ['Marked are the pieces that have moved(?=: )', b => { const start = fenToMap(new Chess().fen()), moved = b.men.filter(sq => start[sq] !== b.map[sq]); return !(same(moved, b.marks('last')) && moved.every(sq => squares(b.label).includes(sq))) && `the pieces that have moved are on ${listOf(moved)}`; }],
    [`the squares (${SQ}) to (${SQ}) are numbered (\\d) to (\\d)`, (b, from, to, lo, hi) => {
      const line = squaresOn(from, to); return !(line.length > 1 && line.every((sq, i) => b.labels[sq] === String(+lo + i)) && +hi === +lo + line.length - 1 && Object.keys(b.labels).length === line.length) && `the numbers on the board are ${Object.entries(b.labels).map(x => x.join(' ')).join(', ')}`;
    }],
    ['(\\S+) of its squares are numbered 1 to (\\d)', (b, n, hi) => { const k = Object.keys(b.labels).length; return !(+hi === k && n.toLowerCase() === numberWord(k) && same(Object.values(b.labels), [...Array(k).keys()].map(i => String(i + 1)))) && `${numberWord(k)} squares have a number`; }],
    [`(?<!\\bto )(?:with )?(${LIST})(?: are)? (ringed|shaded)`, (b, list, how) => { const on = how === 'ringed' ? b.marks('hint') : b.marks('path', 'last'); return !same(on, squares(list)) && `${on.length ? listOf(on) : 'no squares'} ${on.length === 1 ? 'is' : 'are'} ${how}`; }],
    // --- arrows; b.arrow notes which are described, and in the end none may be left
    ['(?:with )?arrows along the two long diagonals', b => !(b.arrows.length === 2 && b.arrow('a1', 'h8') && b.arrow('h1', 'a8')) && 'the arrows do not run along the long diagonals'],
    ['(with )?arrows(?= from )', b => b.arrows.length < 2 && 'there are not several arrows'],
    [`and two parallel arrows,(?= from )`, b => { const d = b.arrows.map(({ from, to }) => ['fileIdx', 'rankIdx'].map(f => Math.sign(S[f](to) - S[f](from))).join()); return !(d.length === 2 && d[0] === d[1]) && 'there are not two parallel arrows'; }],
    ['an arrow(?= from )(.* and one from )?', (b, two) => b.arrows.length !== (two ? 2 : 1) && `there ${b.arrows.length === 1 ? 'is one arrow' : `are ${b.arrows.length} arrows`}`, (m, own) => (m[1] ? [[m.index, 8], [m.index + m[0].length - 9, 3]] : own)],
    [`(?<!gone |last move, |squares )from (?:the (${MAN})s? on )?(${LIST})( down| up| diagonally)? to (?:the (${MAN}) on )?(${SQ})`, (b, man, from, way, target, to) => {
      for (const sq of squares(from)) {
        if (!b.arrow(sq, to)) return `there is no arrow from ${sq} to ${to}`;
        if (man && !b.is(sq, man)) return `there is no ${man} on ${sq}`;
        const [df, dr] = delta(sq, to), up = S.rankIdx(to) > S.rankIdx(sq);
        if (way && !{ ' down': !df && !up, ' up': !df && up, ' diagonally': df === dr }[way]) return `the arrow from ${sq} to ${to} does not go${way}`;
      }
      return target && !b.is(to, target) && `there is no ${target} on ${to}`;
    }],
    [`from the (${MAN}) to (${SQ})`, (b, man, to) => { const from = b.men.filter(sq => b.name(sq) === man && b.arrows.some(a => a.from === sq && a.to === to)); return !(from.length === 1 && b.arrow(from[0], to)) && `there is no arrow from a ${man} to ${to}`; }],
    [`with arrows to the (\\S+) ends of its lines, (${LIST})`, (b, n, list) => { const [at] = b.men, ends = S.DIAGONAL_DIRS.map(d => S.rayEnd(at, d)); return !(b.is(at, 'bishop') && same(ends, squares(list)) && n === numberWord(ends.length) && ends.every(sq => b.arrow(at, sq))) && `the ${numberWord(ends.length)} ends of the lines are ${listOf(ends)}`; }],
    [`with arrows along their diagonals to (${LIST})`, (b, list) => { const to = [...new Set(b.arrows.map(a => a.to))]; return !(same(to, squares(list)) && b.arrows.every(a => b.is(a.from, 'bishop') && S.DIAGONAL_DIRS.some(d => S.rayEnd(a.from, d) === a.to) && b.arrow(a.from, a.to))) && `the arrows end on ${listOf(to)}`; }],
    [`two routes to (${SQ}) as arrows, one over (${LIST}), the other over (${LIST})`, (b, to, x, y) => { for (const way of [x, y].map(l => [b.men[0], ...squares(l), to])) for (const [i, sq] of way.slice(1).entries()) if (!KNIGHT_ADJ[way[i]].includes(sq) || !b.arrow(way[i], sq)) return `there is no arrow from ${way[i]} to ${sq}`; return x === y && 'the two routes are the same'; }],
    [`An arrow shows the check on (${SQ})\\.?`, (b, to) => { const [a, more] = b.arrows; if (more || a?.to !== to) return `the arrow leads to ${a?.to}`; b.arrow(a.from, to); const m = b.chess.moves({ verbose: true }).find(x => x.from === a.from && x.to === to); return !m?.san.includes('+') && `the move from ${a.from} to ${to} gives no check`; }],
    [`an arrow shows the king going to (${SQ})`, (b, to) => !(b.arrows.length === 1 && b.men.some(sq => b.is(sq, 'king') && b.arrow(sq, to))) && `no arrow leads from a king to ${to}`],
    [`two arrows show the king going to (${SQ}) and the queen to (${SQ})`, (b, k, q) => !(b.arrows.length === 2 && [['king', k], ['queen', q]].every(([man, to]) => b.men.some(sq => b.is(sq, man) && b.arrow(sq, to)))) && 'the arrows do not show these two moves'],
    // --- the pieces: “a white rook on e8”, “white king c5 and pawn e3” (a colour holds until the next one)
    [`the kings on (${SQ}) and (${SQ}) and their pawns on shaded squares`, (b, x, y) => { const pawns = b.men.filter(sq => b.name(sq) === 'pawn'); return !([x, y].every(sq => b.is(sq, 'king')) && same(b.marks('last'), [x, y, ...pawns])) && `the shaded squares are ${listOf(b.marks('last'))}`; }],
    [`(${LIST}) (nearest to you|further away)`, (b, list, how) => { const near = b.side === 'black' ? 'black' : 'white'; return squares(list).some(sq => (COLOUR[b.map[sq]?.[0]] === near) !== (how === 'nearest to you')) && 'the board is seen from the other side'; }],
  ];
  const PIECES = new RegExp(`\\b(?:(white|black|its) )?(${MAN})(s?)( on)? (${LIST})\\b|\\b(white|black)\\b`, 'gi');

  function describe(el) {
    const label = el.attrs['aria-label'], fen = el.attrs['data-fen'], map = fenToMap(fen), named = new Set(), chess = new Chess(fen, { skipValidation: true });
    const known = new Uint8Array(label.length), take = (from, len) => known.fill(1, from, from + len);
    const fail = m => assert.fail(`${placeOf(el)}: the description of the board (aria-label) says “${label}”, but ${m}`);
    const b = {
      el, label, fen, map, chess, attrs: el.attrs, men: Object.keys(map), arrows: arrowsOf(el), labels: labelsOf(el), dots: el.attrs['data-mode'] === 'dots',
      side: el.attrs['data-orientation'] ?? 'white', coords: el.attrs['data-coords'] !== 'false',
      marks: (...kinds) => marksOf(el).filter(m => kinds.includes(m.kind)).map(m => m.sq),
      name: sq => NAME[map[sq]?.[1].toLowerCase()], is: (sq, man, colour) => b.name(sq) === man.toLowerCase() && (!colour || COLOUR[map[sq][0]] === colour),
      hits: (from, to) => !!map[from] && chess.attackers(to, map[from][0]).includes(from),
      arrow: (from, to) => b.arrows.some(a => a.from === from && a.to === to) && !!named.add(`${from}-${to}`),
      line: () => { const own = closest(el, n => 'data-line' in (n.attrs ?? {})) ?? one(closest(el, n => n.tag === 'section') ?? el, n => 'data-line' in (n.attrs ?? {})), after = /\bafter ([^;]+)/.exec(el.attrs['data-claim'] ?? ''); return after ? after[1].trim().split(' ') : own ? lineOf(own) : []; },
    };
    // the pieces
    let last = null, before = null;
    for (const m of label.matchAll(PIECES)) {
      if (m[6]) { last = m[6][0].toLowerCase(); continue; }
      const [, own, man, more, on, list] = m, its = /its/i.test(own ?? ''), colour = its ? before : own ? own[0].toLowerCase() : on ? null : last;
      if (own && !its) last = own[0].toLowerCase();
      if ((squares(list).length > 1) !== !!more) fail(`“${m[0]}” does not go together: ${more ? 'several' : 'one'} ${man}${more}, ${squares(list).length} squares`);
      for (const sq of squares(list)) {
        if (!b.is(sq, man) || (colour && map[sq][0] !== colour)) fail(map[sq] ? `the piece on ${sq} is a ${COLOUR[map[sq][0]]} ${b.name(sq)}` : `there is no piece on ${sq}`);
        before = map[sq][0];
      }
      take(m.index, m[0].length);
    }
    // the other wordings
    for (const [src, check, where] of WORDINGS) for (const m of label.matchAll(new RegExp(src.startsWith(',') ? src : `(?<![\\w-])(?:${src})`, 'gi'))) {
      const bad = check(b, ...m.slice(1));
      if (bad) fail(bad);
      for (const [from, len] of where?.(m, [[m.index, m[0].length]]) ?? [[m.index, m[0].length]]) take(from, len);
    }
    const words = [...label.matchAll(/[\p{L}\p{N}’'-]+/gu)].filter(m => !small.has(m[0].toLowerCase()) && ![...m[0]].every((_, i) => known[m.index + i])).map(m => `“${m[0]}”`);
    if (words.length) fail(`no check knows ${words.length > 1 ? 'these words' : 'this word'} there: ${words.join(', ')}. The wordings that can be checked are in test/claims/boards.mjs`);
    const left = b.arrows.filter(a => !named.has(`${a.from}-${a.to}`));
    if (/\b(arrows?)\b/i.test(label) && left.length) fail(`it leaves out the arrow${left.length > 1 ? 's' : ''} ${listOf(left.map(a => `${a.from}–${a.to}`))}`);
    if (b.side === 'black' && !/seen from Black/i.test(label)) fail('it does not say that the board is seen from Black');
  }
  return { describe };
};
