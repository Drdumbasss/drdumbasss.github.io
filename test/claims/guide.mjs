// Claims of single sentences of the guide (src/content/learn.html), and of what the site says about it: all named
// gd-…. The format is described at the end of ../claims.mjs. Each type works out the facts of its sentence and
// then asks for the whole sentence.
import { itemStatus } from '../../src/lib/progress-model.js';
import { moveWords } from '../../src/drills/move-memory.js';

export default ({ assert, S, Chess, L, sourceText, marksOf, arrowsOf, colorOf, kingOf, nameOn, listOf, lastMoveOf, numberWord, loneMoves, squaresOn, delta, BISHOP_REACH, KNIGHT_ADJ, CORNERS, parseMove, numbered, closest, one, textOf, STAGES, BLIND_LEVELS, DRILLS, NAME, sanToWords }) => {
  const START = new Chess();
  const nextTo = sq => S.kingMoves(sq);
  const wholeDiagonal = (a, b) => assert.ok(BISHOP_REACH[a].has(b) && S.DIAGONAL_DIRS.some(d => S.rayEnd(a, d) === b) && S.DIAGONAL_DIRS.some(d => S.rayEnd(b, d) === a), `${a}–${b} is not a diagonal from end to end`);
  const colour = sq => { const c = S.colorName(sq); assert.equal(new Chess().squareColor(sq), c); return c; };
  // a mate on the board of the figure: the king, the pieces that give check, and its own pieces around it
  const mate = ctx => {
    const c = ctx.chess, king = kingOf(c, c.turn());
    assert.ok(c.isCheckmate(), 'not checkmate');
    return { c, king, by: c.attackers(king, 'w'), own: nextTo(king).filter(sq => colorOf(c, sq) === 'b') };
  };
  const has = (c, sq, type, color) => assert.ok(c.get(sq)?.type === type && c.get(sq)?.color === color, `${sq}: not the piece the sentence names`);

  // the year and the heading of each entry in the history, from docs/research-notes.md
  const ENTRIES = {
    'Philidor, London': '1783', 'Paul Morphy, Paris': '1858', 'Alfred Binet’s survey': '1893–94', 'Harry Nelson Pillsbury': '1900–02', 'A ban in the USSR': '1930', 'Alexander Alekhine, Chicago': '1933',
    'George Koltanowski, Edinburgh': '1937', 'Miguel Najdorf, São Paulo': '1947', 'The Amber tournament': '1992–2011', 'Marc Lang, Sontheim an der Brenz': '2011', 'Timur Gareyev, Las Vegas': '2016', 'Axel Smith, Lund': '2026',
  };
  const capital = s => s[0].toUpperCase() + s.slice(1);
  const LAYERS = { board: [1, 2], pieces: [3, 4, 5], play: [4, 5, 6] };
  const RADIO = ['alpha', 'bravo', 'charlie', 'delta', 'echo', 'foxtrot', 'golf', 'hotel'];

  return {
    claims: {
      // the year beside an entry of the history
      'gd-entry'(ctx) {
        const title = textOf(one(closest(ctx.el, n => n.tag === 'li'), n => n.tag === 'h3'));
        assert.ok(ENTRIES[title], `the history has no entry “${title}”: a new one belongs in test/claims/guide.mjs, with its year from docs/research-notes.md`);
        ctx.whole(ENTRIES[title]);
      },
      // --- notation
      'gd-files-ranks'(ctx) {
        assert.equal(S.SQUARES.length, 64); assert.deepEqual([...new Set(S.SQUARES.map(sq => sq[0]))].sort().join(''), 'abcdefgh');
        const ranks = color => [...new Set(S.SQUARES.filter(sq => START.get(sq)?.color === color).map(sq => sq[1]))].sort(); assert.deepEqual([ranks('w'), ranks('b')], [['1', '2'], ['7', '8']]);
        ctx.whole('Files are the columns a to h, from White’s left to right. Ranks are the rows 1 to 8, counted from White’s side. A square is its file then its rank: e4. White starts on ranks 1 and 2, Black on 7 and 8.');
      },
      // the signs of the notation, each from a position in which chess.js writes the move of the example
      'gd-san'(ctx, what) {
        const after = (moves, fen) => { const c = new Chess(fen); let m; for (const x of moves.split(' ')) m = c.move(x); return { ...m, c, passant: m.isEnPassant(), kingside: m.isKingsideCastle(), queenside: m.isQueensideCastle() }; };
        const says = {
          pieces: () => `Pieces are capital letters: ${[...'KQRBN'].map(x => `${x} ${NAME[x.toLowerCase()]}`).join(', ')}.`,
          capture: () => {
            const a = after('e4 e5 Nf3 Nc6 Nxe5'), b = after('e4 d5 exd5'); assert.ok(a.captured && b.captured && b.san[0] === b.from[0] && !after('e4 e5 Nf3').captured);
            return `x marks a capture: ${a.san}. A pawn capture names the file the pawn left: ${b.san}.`;
          },
          check: () => {
            const a = after('e4 f6 Qh5+'), b = after('e4 e5 Bc4 Nc6 Qh5 Nf6 Qxf7#'); assert.ok(a.c.isCheck() && !a.c.isCheckmate() && b.c.isCheckmate());
            return `+ is check and # is checkmate: ${a.san}, ${b.san}.`;
          },
          castle: () => {
            const [a, b] = ['O-O', 'O-O-O'].map(x => after(x, 'r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1')); assert.ok(a.kingside && b.queenside);
            return `${a.san} castles kingside, ${b.san} queenside.`;
          },
          promotion: () => { const m = after('e8=Q', '8/4P3/8/8/8/8/k7/7K w - - 0 1'); assert.equal(m.promotion, 'q'); return `= marks a promotion: ${m.san}.`; },
          passant: () => { const m = after('d5 exd6', '4k3/3p4/8/4P3/8/8/8/4K3 b - - 0 1'); assert.ok(m.passant); return `En passant is written like any pawn capture, ${m.san}, sometimes followed by e.p.`; },
          two: () => {
            const file = after('Nbd7', 'rnbqkb1r/ppp2ppp/4pn2/3p4/3P4/4PN2/PPP2PPP/RNBQKB1R b KQkq - 0 1'), rank = after('R1e2', '6k1/8/8/4R3/8/8/8/K3R3 w - - 0 1'); assert.ok(file.san[1] === file.from[0] && rank.san[1] === rank.from[1]);
            return `When two pieces of the same kind can reach the square, add the file the moving one starts from, ${file.san}, or its rank if they share a file, ${rank.san}.`;
          },
        };
        ctx.whole(says[what]());
      },
      'gd-pawns-forward'(ctx) {
        for (const color of ['w', 'b']) for (const sq of S.SQUARES.filter(sq => !/[18]/.test(sq))) {
          const c = new Chess(`8/8/8/8/8/8/8/8 ${color} - - 0 1`, { skipValidation: true }); c.put({ type: 'p', color }, sq);
          const all = c.moves({ square: sq, verbose: true }); assert.ok(all.length, sq);
          for (const m of all) assert.ok(color === 'w' ? m.to[1] > sq[1] : m.to[1] < sq[1], `${m.san} goes backwards`);
        }
        ctx.whole('They move rarely and never backwards.');
      },
      'gd-promotes'(ctx) {
        assert.deepEqual(new Chess('8/4P3/8/8/8/8/k7/7K w - - 0 1').moves({ square: 'e7', verbose: true }).map(m => m.promotion).sort(), ['b', 'n', 'q', 'r']);
        ctx.whole('A pawn vanishes and a new piece appears, and it is not always a queen.');
      },
      // the level Dots in the words of the app
      'gd-dots'(ctx) {
        const level = BLIND_LEVELS.find(x => x.name === 'Dots'), plain = s => s.toLowerCase().replace(/\bthe\b|[(),.]/g, '').replace(/\s+/g, ' ').trim();
        assert.equal(plain(ctx.text), plain(level.desc)); ctx.whole(ctx.text);
      },
      'gd-numbers'(ctx) {
        ctx.whole(`Moves are numbered in pairs, ${numbered(['e4', 'e5', 'Nf3', 'Nc6'])}, and ${numbered(['Nf6'], 2 * 12 - 1)} is Black’s 12th move.`);
      },
      'gd-radio'(ctx, words, san) {
        for (const [i, name] of RADIO.entries()) { assert.equal(name[0], S.SQUARES.map(sq => sq[0]).sort()[i * 8]); assert.equal(parseMove(new Chess(), `${name} four`).move?.san, `${name[0]}4`, name); }
        const said = words.replace(/_/g, ' '); assert.equal(parseMove(new Chess(), said).move?.san, san);
        ctx.whole(`Several file letters rhyme: b, c, d, e and g all end in an “ee” sound. When a letter is misheard, use the radio alphabet: ${RADIO.join(', ')}. Voice input in this app understands it too, so ${said} plays ${san}.`);
      },
      // --- squares and pieces
      'gd-weak-points'(ctx, black, white) {
        for (const [sq, king] of [[black, 'e8'], [white, 'e1']]) assert.deepEqual(START.attackers(sq, START.get(sq).color), [king], sq);
        ctx.whole(`${black} and ${white} are the weak points`);
      },
      'gd-knight-lines'(ctx) {
        for (const a of S.SQUARES) for (const b of KNIGHT_ADJ[a]) { const [df, dr] = delta(a, b); assert.ok(df && dr && df !== dr, `${a} ${b}`); }
        ctx.contains('A knight does not move along a line, so you cannot trace it.');
      },
      // “A square on both lists gives a two-move route; a jump from one list to the other gives three.”
      'gd-two-lists'(ctx) {
        for (const a of S.SQUARES) for (const b of S.SQUARES) {
          if (a === b) continue;
          const [near, far] = [KNIGHT_ADJ[a], KNIGHT_ADJ[b]], both = near.some(sq => far.includes(sq)), jump = near.some(sq => KNIGHT_ADJ[sq].some(to => far.includes(to)));
          assert.equal(S.knightDistance(a, b) === 2, both, `${a} ${b}`); if (S.knightDistance(a, b) === 3) assert.ok(jump, `${a} ${b}`);
        }
        ctx.whole('A square on both lists gives a two-move route; a jump from one list to the other gives three.');
      },
      // what disappears and where the capturing pawn lands, for every pair of files and both sides
      'gd-en-passant-fix'(ctx) {
        for (const [turn, from, over, to] of [['w', '7', '6', '5'], ['b', '2', '3', '4']]) for (let f = 0; f < 8; f++) for (const g of [f - 1, f + 1]) {
          if (g < 0 || g > 7) continue;
          const [file, mine] = ['abcdefgh'[f], 'abcdefgh'[g]], c = new Chess('4k3/8/8/8/8/8/8/4K3 w - - 0 1');
          c.put({ type: 'p', color: turn === 'w' ? 'b' : 'w' }, file + from); c.put({ type: 'p', color: turn }, mine + to);
          const before = new Chess(c.fen().replace(' w ', turn === 'w' ? ' b ' : ' w ')); before.move({ from: file + from, to: file + to });
          const m = before.move({ from: mine + to, to: file + over }); assert.ok(m.isEnPassant() && !before.get(file + to), m.san);
        }
        ctx.whole('First take off the pawn that just moved two squares, then put the capturing pawn on the square it skipped.');
      },
      'gd-names-stay'(ctx) {
        for (const sq of S.SQUARES) assert.equal(S.colorName(sq), new Chess().squareColor(sq), sq);
        ctx.whole('Names and colours do not change, only where they sit in your view.');
      },
      // --- the stages of the course
      'gd-stages'(ctx) { assert.ok(STAGES.every(st => st.items.length)); ctx.whole(`${capital(numberWord(STAGES.length))} stages, each with a target to reach`); },
      // the three layers and the stages that build them: the first needs no pieces, and together they are all the stages
      'gd-layers'(ctx) { ctx.whole(`${capital(numberWord(Object.keys(LAYERS).length))} layers to build`); assert.deepEqual([...new Set(Object.values(LAYERS).flat())], STAGES.map(st => st.id)); },
      'gd-layer'(ctx, name) {
        const is = LAYERS[name], empty = ['find-square', 'name-square', 'square-color', 'same-diagonal', 'diagonal-end', 'knight-jump', 'knight-distance', 'knight-route'];
        if (name === 'board') assert.deepEqual(STAGES.filter(st => st.items.every(([kind, id]) => kind === 'drill' && empty.includes(id))).map(st => st.id), is);
        ctx.whole(`Stages ${is.length === 2 ? is.join(' and ') : `${is[0]} to ${is.at(-1)}`}`);
      },
      'gd-all-squares'(ctx) { ctx.whole(`all ${S.SQUARES.length} squares`); },

      // “The bishop on c4 and the knight on g5 both attack f7”
      'gd-both-attack'(ctx, a, b, sq) {
        const c = ctx.chess, by = colorOf(c, a);
        assert.deepEqual(c.attackers(sq, by).sort(), [a, b].sort(), `what attacks ${sq}`); assert.notEqual(colorOf(c, sq), by);
        ctx.contains(`The ${nameOn(c, a)} on ${a} and the ${nameOn(c, b)} on ${b} both attack ${sq}`);
      },
      // the left-hand and the right-hand corner of each player, who sits at rank 1 or rank 8
      'gd-left-corner'(ctx, white, black) {
        assert.deepEqual([white, black], ['a1', 'h8']); assert.ok([white, black].every(sq => colour(sq) === 'dark'));
        ctx.contains(`Each player has a dark square in the left-hand corner: ${white} for White, ${black} for Black.`);
      },
      'gd-right-corner'(ctx, white, black) {
        assert.deepEqual([white, black], ['h1', 'a8']); assert.ok([white, black].every(sq => colour(sq) === 'light'));
        ctx.contains(`Light on the right: the right-hand corners, ${white} for White and ${black} for Black, are light.`);
      },
      // two corners that the board of the figure rings
      'gd-ringed-corners'(ctx, a, b) {
        const ringed = marksOf(ctx.board).filter(m => m.kind === 'hint').map(m => m.sq);
        for (const sq of [a, b]) assert.ok(CORNERS.includes(sq) && ringed.includes(sq), `${sq} is not a ringed corner`);
        assert.ok(colour(a) === colour(b)); ctx.contains(`The ringed corners ${a} and ${b} are ${colour(a)}.`);
      },
      'gd-queens-stand'(ctx, white, black) {
        const c = ctx.chess; has(c, white, 'q', 'w'); has(c, black, 'q', 'b');
        ctx.contains(`The white queen stands on ${colour(white)} ${white}, the black queen on ${colour(black)} ${black}.`);
      },
      // the two long diagonals: their colours, their crossing in the centre, and the arrows along them
      'gd-long-diagonals'(ctx, what) {
        const dark = squaresOn('a1', 'h8'), light = squaresOn('h1', 'a8'), centre = ['d4', 'e5', 'e4', 'd5'];
        assert.ok(dark.length === 8 && light.length === 8 && dark.every(sq => colour(sq) === 'dark') && light.every(sq => colour(sq) === 'light'));
        assert.ok(['d4', 'e5'].every(sq => dark.includes(sq)) && ['e4', 'd5'].every(sq => light.includes(sq)) && new Set(centre.map(sq => sq[0])).size === 2);
        if (what === 'arrows') assert.deepEqual(arrowsOf(ctx.board).map(a => `${a.from}-${a.to}`).sort(), ['a1-h8', 'h1-a8']);
        ctx.whole({ colours: 'The long diagonals each have one colour: a1–h8 is all dark, h1–a8 all light.', centre: 'They cross in the centre: d4 and e5 are dark, e4 and d5 light.', arrows: 'The arrows follow the two long diagonals: a1–h8, all dark, and h1–a8, all light.' }[what]);
      },
      // the four diagonals of the sentence: the two with eight squares, one with a square on it and one that a bishop starts on
      'gd-diagonal-names'(ctx) {
        for (const [a, b, ...on] of [['a1', 'h8'], ['h1', 'a8'], ['a2', 'g8', 'c4', 'f7'], ['c1', 'h6']]) { wholeDiagonal(a, b); for (const sq of on) assert.ok(squaresOn(a, b).includes(sq), sq); }
        assert.deepEqual(['a1', 'h1'].map(a => Math.max(...S.DIAGONAL_DIRS.map(d => S.ray(a, d).length))), [7, 7]);
        has(START, 'c1', 'b', 'w'); assert.equal(colour('c1'), 'dark');
        ctx.contains('Players name a diagonal by its two end squares: the long diagonals a1–h8 and h1–a8, the a2–g8 diagonal that a bishop on c4 uses against f7, the c1–h6 diagonal of White’s dark-squared bishop.');
      },
      // a bishop on the edge: its two diagonals and how far away the end of the first is
      'gd-two-diagonals'(ctx, from, far, near) {
        wholeDiagonal(from, far); wholeDiagonal(from, near); has(ctx.chess, from, 'b', 'w');
        assert.equal(S.DIAGONAL_DIRS.filter(d => S.ray(from, d).length).length, 2);
        const [df, dr] = delta(from, far), c = colour(from);
        for (const sq of [...squaresOn(from, far), ...squaresOn(from, near)]) assert.equal(colour(sq), c, sq);
        ctx.contains(`A bishop on ${from} sits on two diagonals, ${from}–${far} and ${from}–${near}, both ${c} like ${from}. Each step moves one file and one rank, so ${far} is ${df} files and ${dr} ranks away.`);
      },
      // a queen's knight that goes over to the other wing: b1–d2–f1–g3
      'gd-regroup'(ctx, ...route) {
        route.slice(1).forEach((sq, i) => assert.ok(KNIGHT_ADJ[route[i]].includes(sq), `${route[i]}–${sq} is not a knight move`));
        has(START, route[0], 'n', 'w'); assert.ok(route[0][0] < 'e' && route.at(-1)[0] >= 'e');
        ctx.contains(`A well-known regrouping in closed positions takes ${numberWord(route.length - 1)} moves, ${route.join('–')}, and brings the queen’s knight to the kingside.`);
      },
      // the last move of the line in the caption
      'gd-moved'(ctx, from, to) {
        const m = lastMoveOf(ctx.el);
        assert.deepEqual([m.from, m.to], [from, to], 'the last move'); assert.equal(new Chess(m.after).get(to).type, ctx.chess.get(to).type);
        ctx.contains(`What moved: the ${nameOn(ctx.chess, to)}, from ${from} to ${to}.`);
      },
      // the square that the last move's piece attacked from where it stood, and does not attack any more
      'gd-guards-no-more'(ctx, sq) {
        const m = lastMoveOf(ctx.el), before = new Chess(m.before);
        assert.ok(before.attackers(sq, m.color).includes(m.from) && !ctx.chess.attackers(sq, m.color).includes(m.to), sq);
        ctx.whole(`the ${nameOn(ctx.chess, sq)} on ${sq}, because from ${m.to} the ${nameOn(ctx.chess, m.to)} does not reach it.`);
      },
      // the squares between two squares on a diagonal
      'gd-between-diagonal'(ctx, a, b) {
        const bt = S.between(a, b), [df, dr] = delta(a, b); assert.ok(Math.abs(df) === Math.abs(dr) && bt.length > 1, `${a} ${b}`);
        ctx.whole(`from ${a} to ${b}, that is the ${bt.length} squares ${listOf(bt)}.`);
      },
      // where the rule of the two colours is two moves short, for every pair of squares that the facts before it leave
      'gd-knight-exceptions'(ctx, a, b, c, d) {
        for (const x of S.SQUARES) for (const y of S.SQUARES) {
          const [p, q] = delta(x, y).map(Math.abs).sort((m, n) => n - m), n = S.knightDistance(x, y);
          if (p + q < 2 || n === 1 || (p === 2 && q === 2) || (p === 1 && q === 1) || (p === 7 && q === 7)) continue;
          const same = (p + q) % 2 === 0, rule = same ? (p <= 4 ? 2 : 4) : 3, late = same ? p === 4 && q === 4 : p === 7 || (p === 6 && q === 5);
          assert.equal(n, rule + (late ? 2 : 0), `${x} ${y}`);
        }
        assert.deepEqual([S.knightDistance(a, b), S.knightDistance(c, d)], [4, 5]); assert.deepEqual([delta(a, b).join(), delta(c, d).map(Math.abs).join()], ['4,4', '7,0']);
        ctx.whole(`The exceptions take two moves more: 4 for squares four steps apart on a diagonal, like ${a} and ${b}, and 5 for squares of different colours that are seven files or seven ranks apart, or six and five, like ${c} and ${d}.`);
      },
      'gd-knight-squares'(ctx, a, b) {
        assert.deepEqual(START.findPiece({ type: 'n', color: 'w' }).sort(), [a, b]); assert.ok(a[0] < 'e' && b[0] >= 'e');
        ctx.contains(`the knight on ${a} starts on the queen’s side, the one on ${b} on the king’s side`);
      },
      // a bishop near the edge: where its diagonal ends, and the corner next to that square
      'gd-near-edge'(ctx, from, end, corner) {
        const dir = S.DIAGONAL_DIRS.find(d => S.rayEnd(from, d) === end), other = CORNERS.find(c => BISHOP_REACH[corner].has(c) && c !== corner);
        assert.ok(dir && delta(end, corner).join() === '0,1' && !BISHOP_REACH[from].has(corner), `${end} ${corner}`); wholeDiagonal(other, corner);
        ctx.contains(`Near the edge a diagonal easily ends a square early or late in your head: a bishop on ${from} reaches ${end}, not ${corner}, which belongs to the long diagonal ${other}–${corner}.`);
      },

      // --- the four mates, each from the board of its figure
      'gd-back-rank'(ctx) {
        const { c, king, by, own } = mate(ctx), [rook] = by;
        assert.ok(by.length === 1 && c.get(rook).type === 'r' && rook[1] === '8' && king[1] === '8');
        const ahead = nextTo(king).filter(sq => sq[1] === '7'); assert.deepEqual([...own].sort(), ahead.sort()); for (const sq of own) has(c, sq, 'p', 'b');
        // a queen on the same square would give the same mate
        c.put({ type: 'q', color: 'w' }, rook); assert.ok(new Chess(c.fen()).isCheckmate(), 'not with a queen');
        ctx.contains(`A rook or queen checks along the back rank, and the king’s own pawns block its escape: here a rook on ${rook} against a king on ${king} behind pawns on ${listOf([...own].sort())}.`);
      },
      'gd-smothered'(ctx) {
        const { c, king, by, own } = mate(ctx), [knight] = by;
        assert.ok(by.length === 1 && c.get(knight).type === 'n' && own.length === nextTo(king).length);
        const pawns = own.filter(sq => c.get(sq).type === 'p').sort(), [rook] = own.filter(sq => c.get(sq).type !== 'p'); has(c, rook, 'r', 'b');
        ctx.contains(`A knight checks a king whose every flight square is taken by its own pieces: the king on ${king}, a rook on ${rook}, pawns on ${listOf(pawns)}, the knight on ${knight}.`);
      },
      'gd-arabian'(ctx) {
        const { c, king, by, own } = mate(ctx), [rook] = by, [knight] = c.findPiece({ type: 'n', color: 'w' });
        assert.ok(by.length === 1 && c.get(rook).type === 'r' && nextTo(king).includes(rook) && CORNERS.includes(king) && !own.length);
        const others = nextTo(king).filter(sq => sq !== rook), covers = p => others.filter(sq => c.attackers(sq, 'w').includes(p));
        assert.ok(c.attackers(rook, 'w').includes(knight)); assert.deepEqual([...covers(rook), ...covers(knight)].sort(), others.sort());
        ctx.contains(`Rook and knight against a king in the corner on ${king}: the rook on ${rook} checks from the square next to it and covers ${listOf(covers(rook))}, and the knight on ${knight} guards both the rook and ${listOf(covers(knight))}.`);
      },
      'gd-two-bishops'(ctx) {
        const { c, king, by, own } = mate(ctx), [bishop] = by, [other] = c.findPiece({ type: 'b', color: 'w' }).filter(sq => sq !== bishop);
        assert.ok(by.length === 1 && king === 'c8', 'where the king castles on the queenside'); has(c, bishop, 'b', 'w');
        const [rook, knight] = ['r', 'n'].map(type => own.find(sq => c.get(sq).type === type)); assert.ok(own.length === 2 && rook && knight);
        const [between] = S.between(bishop, king), rest = nextTo(king).filter(sq => !own.includes(sq) && sq !== between);
        assert.equal(S.between(bishop, king).length, 1); for (const sq of rest) assert.ok(c.attackers(sq, 'w').includes(other), sq);
        const [d1, d2] = [[bishop, king], [other, rest.find(sq => sq[1] === '7')]].map(([a, b]) => (S.fileIdx(b) - S.fileIdx(a)) * (S.rankIdx(b) - S.rankIdx(a)) > 0);
        assert.notEqual(d1, d2, 'the diagonals do not cross');
        ctx.contains(`Two bishops on crossing diagonals mate a king boxed in by its own pieces, often after it castled queenside: here the king on ${king}, hemmed in by its rook on ${rook} and knight on ${knight}. The bishop on ${bishop} checks along ${between}, and the one on ${other} covers ${listOf(rest.sort())}.`);
      },

      // which moves the app reads with the word “pawn”: a game says “e4”, the drill Follow the moves “Pawn e4”
      'gd-pawn-word'(ctx) {
        assert.equal(sanToWords('e4'), 'e4'); assert.equal(moveWords('e4'), 'Pawn e4');
        ctx.contains(`The drill ${DRILLS['move-memory'].name} also says “pawn” before the move of a pawn`);
      },
      // an ending that is won counts, however much of the board was to be seen
      'gd-win-any'(ctx, id) {
        for (const { id: blind, name } of BLIND_LEVELS) assert.ok(itemStatus({ games: () => [{ kind: 'endgame', id, blind, result: 'win' }] }, ['endgame', id]).done, `a win at “${name}” does not count`);
        ctx.contains('The app counts a win at any setting');
      },

      // --- on other pages
      // how much time the plan of the guide asks for: “20 to 25 minutes”, “five or six days a week”, “four weeks”
      'gd-plan'(ctx, what) {
        const found = /Practise (\S+ or \S+ days a week), (\d+ to \d+ minutes) at a time/.exec(sourceText('src/content/learn.html'));
        assert.ok(found, 'the plan in the guide does not say how often to practise');
        const weeks = new Set(sourceText('src/content/learn.html').match(/\bWeek \d+\b/g)).size;
        ctx.whole({ days: found[1], minutes: found[2], weeks: `${numberWord(weeks)} weeks`, heading: `${capital(numberWord(weeks))} weeks of short daily sessions` }[what]);
      },
    },
  };
};
