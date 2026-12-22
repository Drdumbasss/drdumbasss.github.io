// Claims of the puzzle pages (site/text/puzzles/), all named pz-…. The format is described at the end
// of ../claims.mjs. What a text says about one position is worked out from src/data/puzzles.json with
// chess.js; what it says about a set, from every puzzle in it.
//
// Three types take another claim to a position that is not written out next to it. `this` is the
// table of all claim types, so <type> can be any of them, one of these three included:
//   pz-at <set/id>[@n] <type> <args>    a puzzle the page shows (@puzzle), gives in words or names by
//                                       its title; with @n, after n half-moves of its moves
//   pz-solved <set/id> <type> <args>    the same puzzle after its solution
//   pz-after <san,san> <type> <args>    after these moves from the position at hand
// The moves the text itself names belong to them: “After Kd5” needs Kd5 among the moves of pz-after, and
// “5.Qe2” is move 5 of the puzzle of pz-at. Every type asks for the words around what it works out.
import { readFileSync, readdirSync } from 'node:fs';
import { mateMoves, bestMove } from '../../src/lib/engine.js';
import * as LOGIC from '../../src/views/puzzle-logic.js';
import { CHAPTER_SLUGS } from '../../src/lib/routes.js';

const DIR = new URL('../../site/text/puzzles/', import.meta.url);
const VIEW = readFileSync(new URL('../../src/views/puzzles.js', import.meta.url), 'utf8');

export default t => {
  const { assert, S, Chess, PUZZLES, PUZZLE_SETS, STAGES, OPENINGS, ENDGAME_DATA, sourceText, positionToText, all, textOf, closest, arrowsOf, marksOf, kingOf, colorOf, sanCore, loneMoves, numberWord, numbered, listOf, phrase, CORNERS } = t;

  const NAME = { k: 'king', q: 'queen', r: 'rook', b: 'bishop', n: 'knight', p: 'pawn' };
  const ORDINAL = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth'];
  const other = c => (c === 'w' ? 'b' : 'w');
  const onEdge = sq => /^[ah]|[18]$/.test(sq);
  const same = (a, b, what) => assert.deepEqual([...a].sort(), [...b].sort(), what);
  const loose = fen => new Chess(fen, { skipValidation: true });
  const play = (chess, sans) => { const c = loose(chess.fen()); for (const m of sans) c.move(m); return c; };
  const squaresOf = c => S.SQUARES.filter(sq => c.get(sq));
  const without = (c, sq) => { const d = loose(c.fen()); d.remove(sq); return d; };
  // the same position with the other side to move
  const turned = c => { const [board, turn, castling, , ...rest] = c.fen().split(' '); return loose([board, other(turn), castling, '-', ...rest].join(' ')); };
  const START = new Chess();

  // ------------------------------------------------------------------------- positions
  const strip = html => html.replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
  const PAGES = readdirSync(DIR).filter(f => f.endsWith('.html')).map(f => readFileSync(new URL(f, DIR), 'utf8')).map(html => ({ html, text: strip(html) }));
  const rootOf = el => { let n = el; while (n.parent) n = n.parent; return n; };
  const sectionOf = el => closest(el, n => n.tag === 'section') ?? rootOf(el);
  // the claims written on an element and on everything in it, each split into words
  const claimsIn = el => [el, ...all(el, () => true)].filter(n => n.attrs && 'data-claim' in n.attrs).flatMap(n => n.attrs['data-claim'].split(';')).map(x => x.trim().split(/\s+/));

  // The puzzle a claim is about. The reader knows it too: the page shows it with @puzzle or gives its
  // position in words, or its title is in the section.
  function puzzleOf(ctx, ref) {
    const [, set, id, n] = /^(\w+)\/([\w-]+)(?:@(\d+))?$/.exec(ref) || [];
    const p = PUZZLES.sets[set]?.find(x => x.id === id);
    assert.ok(p, `no puzzle ${ref}`);
    const page = textOf(rootOf(ctx.el)), here = PAGES.find(x => x.text === page);
    const shown = (here ? [here] : PAGES).some(x => x.html.includes(`@puzzle ${set}/${id} `));
    const given = page.includes(positionToText(p.fen).words.replace(/ (White|Black) to move\.$/, ''));
    assert.ok(shown || given || (p.title && textOf(sectionOf(ctx.el)).includes(p.title)), `the page neither shows nor names ${ref}`);
    return { p, n: n === undefined ? null : +n };
  }
  const positionOf = ({ p, n }) => (n === null ? new Chess(p.fen) : play(START, p.moves.slice(0, n)));
  // the same words, another position (elsewhere: true); before: the one the moves of pz-after began from
  const on = (ctx, make, before, puzzle) => Object.create(ctx, { chess: { get: make }, elsewhere: { value: true }, ...(before && { before: { get: before } }), ...(puzzle && { puzzle: { value: puzzle } }) });

  // a number as a text writes it: in digits or as a word
  const forms = n => [String(n), numberWord(+n)].filter(Boolean);
  const SIDES = { w: 'White', b: 'Black' }, COLOURS = { w: 'white', b: 'black' };
  const sideToMove = c => SIDES[c.turn()], theirs = c => SIDES[other(c.turn())];
  const manOn = (c, sq) => `${NAME[c.get(sq)?.type]} on ${sq}`;                       // “rook on e6”
  const menOf = (c, squares) => {                                                      // “the king on g1, a rook on f1 and knights on d7 and f6”
    const types = [...new Set(squares.map(sq => c.get(sq).type))];
    return listOf(types.map(x => { const at = squares.filter(sq => c.get(sq).type === x); return at.length > 1 ? `${NAME[x]}s on ${listOf(at)}` : `${'kq'.includes(x) ? 'the' : 'a'} ${NAME[x]} on ${at[0]}`; }));
  };
  const lastSan = c => c.history().at(-1);
  // “After c8=Q Kd5”, “The position after Nb7”: the moves named there are among those the claim plays, side by side.
  const SAN = '(?:[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h]x[a-h][1-8]|[a-h][1-8]|O-O(?:-O)?)(?:=[QRBN])?';
  const saysAfter = (ctx, sans) => {
    const played = sans.map(sanCore);
    for (const [, said] of ctx.text.matchAll(new RegExp(`\\bafter ((?:${SAN} )*${SAN})`, 'gi'))) {
      const list = said.split(' ');
      assert.ok(played.some((_, i) => list.every((m, k) => m === played[i + k])), `the text says “after ${said}”, the claim plays ${played.join(' ') || 'nothing'}`);
      ctx.find(phrase(`after ${said}`, 'i'));
    }
  };
  // “4…Nd7”, “6.Nd6”: a move with its number is that move of the puzzle's line, its solution included.
  // “After 5.Qe2” is the position the claim is about, and “the last move” the one before the puzzle.
  const saysMoves = (ctx, { p, n }) => {
    if (!p.moves) return;
    const line = [...p.moves, ...p.line].map(sanCore);
    for (const [, how = '', no, dots, san] of ctx.text.matchAll(new RegExp(`(\\bafter |\\blast move, )?\\b(\\d+)(\\.|…) ?(${SAN})`, 'gi'))) {
      const i = (no - 1) * 2 + (dots === '…' ? 1 : 0);
      assert.equal(line[i], san, `move ${no}${dots} of ${p.id}`);
      if (/after/i.test(how)) assert.equal(i + 1, n ?? p.moves.length, `the claim is not about the position after ${no}${dots}${san}`);
      if (/last/i.test(how)) assert.equal(i + 1, p.moves.length, `${no}${dots}${san} is not the last move`);
      ctx.find(phrase(`${no}${dots}${san}`));
    }
  };
  // whose pieces a sentence is about: named in it, or alone in its list item or paragraph
  const side = (ctx, color) => {
    const say = c => (c === 'w' ? /\bwhite\b/i : /\bblack\b/i), own = say('w').test(ctx.text) || say('b').test(ctx.text);
    const text = own ? ctx.text : textOf(closest(ctx.el, n => n.tag === 'li' || n.tag === 'p') ?? ctx.el);
    assert.ok(say(color).test(text) && (own || !say(other(color)).test(text)), `the text does not say whose pieces: “${text}”`);
  };
  // the enemy king does not hide the squares behind it: it could not step back along the line
  const covered = (c, from) => { const d = without(c, kingOf(c, other(colorOf(c, from)))); return S.SQUARES.filter(sq => d.attackers(sq, colorOf(c, from)).includes(from)); };
  const nextTo = sq => S.kingMoves(sq);
  const inWords = squares => listOf(squares);   // c4, c5, c6 and e6
  // the same square for the other side: the file stays, the two ranks add up to 9
  const mirror = sq => sq[0] + (9 - sq[1]);

  // ------------------------------------------------------------------------- whole sets
  const endOf = p => play(new Chess(p.fen), p.line);
  const mated = p => { const c = endOf(p); assert.ok(c.isCheckmate(), p.id); return { c, king: kingOf(c, c.turn()), side: c.turn() }; };
  const LAST = { mate1: 1, mate2: 2, mate3: 3 };
  // squares next to the king of the side not to move that hold no piece of its own and are not attacked
  function freeSquares(fen) {
    const c = new Chess(fen), side = other(c.turn()), king = kingOf(c, side), d = without(c, king);
    return nextTo(king).filter(sq => colorOf(c, sq) !== side && !d.attackers(sq, c.turn()).length);
  }
  // Are k pieces besides the kings enough for the mate? First pieces are taken off for as long as it stays
  // mate, the farthest from the king first. If more than k are left, every choice of at most k is tried.
  function enough(p, k) {
    const { c, king, side } = mated(p);
    const far = sq => Math.max(Math.abs(S.fileIdx(sq) - S.fileIdx(king)), Math.abs(S.rankIdx(sq) - S.rankIdx(king)));
    const order = squaresOf(c).filter(sq => c.get(sq).type !== 'k').sort((a, b) => far(b) - far(a) || (c.get(a).type === 'p') - (c.get(b).type === 'p'));
    let left = c;
    for (const sq of order) { const d = loose(without(left, sq).fen()); if (d.isCheckmate()) left = d; }
    if (squaresOf(left).length - 2 <= k) return true;
    const bare = loose(c.fen());
    for (const sq of order) bare.remove(sq);
    const hits = sq => { bare.put(c.get(sq), sq); const yes = bare.isAttacked(king, other(side)); bare.remove(sq); return yes; };
    const checks = order.filter(sq => colorOf(c, sq) !== side && hits(sq));   // one of these has to be among them
    const pick = (from, chosen) => {
      if (chosen.some(sq => checks.includes(sq))) {
        for (const sq of chosen) bare.put(c.get(sq), sq);
        const mate = bare.isAttacked(king, other(side)) && loose(bare.fen()).isCheckmate();
        for (const sq of chosen) bare.remove(sq);
        if (mate) return true;
      }
      if (chosen.length === k) return false;
      for (let i = from; i < order.length; i++) if (pick(i + 1, [...chosen, order[i]])) return true;
      return false;
    };
    return pick(0, []);
  }
  const first = p => { const c = new Chess(p.fen), m = c.move(p.line[0]); return { c, m, kind: c.inCheck() ? 'check' : m.captured ? 'capture' : 'quiet' }; };
  // A quiet first move after which every reply is met by a mate that was a check from the start,
  // and which the king could then have answered by moving.
  function prepared(p) {
    const { c, kind } = first(p);
    if (kind !== 'quiet') return false;
    const early = new Chess(p.fen).moves({ verbose: true }).filter(m => m.san.endsWith('+') && play(new Chess(p.fen), [m.san]).moves({ verbose: true }).some(r => r.piece === 'k')).map(m => m.from + m.to);
    return c.moves().every(r => play(c, [r]).moves({ verbose: true }).some(m => m.san.endsWith('#') && early.includes(m.from + m.to)));
  }
  // The side that is mated had another last move after which there is no mate in the same number of moves.
  function avoidable(p) {
    const c = play(START, p.moves.slice(0, -1));
    return c.moves().some(m => m !== p.moves.at(-1) && !mateMoves(play(c, [m]).fen(), LAST[p.goal]).length);
  }

  // The mate was a threat before the last move: had it been the other side's turn there, the first move of the
  // solution would have forced mate in the same number of moves.
  function threatened(p) {
    const c = play(START, p.moves.slice(0, -1)), m = new Chess(p.fen).move(p.line[0]);
    return !c.inCheck() && mateMoves(turned(c).fen(), LAST[p.goal]).includes(m.from + m.to + (m.promotion ?? ''));
  }

  // What the first move of the solution gains with best play on both sides, in pawns (the engine's line).
  function gain(p) {
    const VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 }, c = new Chess(p.fen), side = c.turn();
    const balance = () => c.board().flat().filter(Boolean).reduce((n, x) => n + (x.color === side ? 1 : -1) * VALUE[x.type], 0);
    const before = balance();
    c.move(p.line[0]);
    for (let i = 0; i < 8 && !c.isGameOver(); i++) { const { uci } = bestMove(c.fen(), { depth: 4 }); c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }); }
    return balance() - before;
  }

  // What can be counted in a set: [the puzzles it is true of, the sentence]. A sentence that begins with “In 6 of the 40”
  // or “In all 15 puzzles” is given by what follows; any other by a function of the number n, its forms (“11”, “eleven”)
  // and the list it is counted in.
  const each = (n, words) => forms(n).map(words);
  const COUNT = {
    mates: (l, k) => [p => p.goal === `mate${k}`, [`it is mate in ${numberWord(+k)}`]],
    mate: () => [p => p.goal !== 'win', n => each(n, x => `${x} mates`).concat(each(n, x => `of the ${x}`))],
    win: () => [p => p.goal === 'win', n => each(n, x => `${x} ways to win material`)],
    moves: () => [p => p.moves, n => each(n, x => `a list, in ${x} puzzle${n > 1 ? 's' : ''} the moves`)],                              // given as moves, not as a list
    turn: (l, c) => [p => p.fen.split(' ')[1] === c, [`${SIDES[c]} is to move`, ...(l.every(p => p.goal !== 'win') ? [`${SIDES[c]} gives mate`] : [])]],
    avoidable: () => [p => p.goal !== 'win' && avoidable(p), ['a different last move would have prevented it']],
    threatened: () => [p => p.goal !== 'win' && threatened(p), ['the mate was already a threat']],
    'gives-check': l => [p => first(p).kind === 'check', [l.every(p => p.goal !== 'win') ? 'the mate begins with a check' : 'the punishing move gives check']],   // the first move of the solution
    // where more than one move is needed; a capture that gives check counts as a check
    first: (l, kind) => [p => p.goal !== 'mate1' && first(p).kind === kind, { check: ['the first move is a check'], capture: n => each(n, x => `Captures without check begin another ${x}`),
      quiet: (n, list, level) => (level ? (n * 2 > list.length ? each(n, x => `At level ${level} most first moves are quiet, ${x} of the ${list.length}`) : []) : each(n, x => `The other ${x} puzzles begin with a quiet move`)) }[kind]],
    prepared: () => [prepared, ['you mate after every reply with a check that was possible from the start but left the king a way out']],
    outside: () => [p => onEdge(mated(p).king), ['the king is on the edge or in a corner'], 'Its square. '],   // the mated king
    beside: () => [p => { const { c, king, side } = mated(p); return nextTo(king).some(sq => colorOf(c, sq) === side); }, ['one or more of them block a square next to the king'], 'Its own pieces. '],
    enough: (l, k) => [p => enough(p, +k), [`the two kings and ${numberWord(+k)} others are enough for the mate`]],
    free: (l, k) => [p => freeSquares(p.fen).length <= +k, [`no more than ${numberWord(+k)} are free`]],
    by: (l, letters) => [p => letters.includes(new Chess(p.fen).move(p.line[0]).piece), n => ['give mate', 'do it'].flatMap(does => each(n, x => `${listOf([...letters].map(x => `the ${NAME[x]}${x === 'q' ? '' : 's'}`))}, which ${does} in ${x}${does === 'do it' ? '' : ' of the puzzles'}`))],
    promotes: () => [p => new Chess(p.fen).move(p.line[0]).promotion, n => each(n, x => `${x} times by promoting`)],
  };
  const NOUNS = { games: 'games', traps: 'lines', patterns: 'mates' };
  // What is true of every puzzle of a set: [the check, the sentence].
  const ALWAYS = {
    // every game begins with the full line of the opening it is named after
    book: [p => OPENINGS.some(o => o.name.replace(/'/g, '’') === p.title && o.moves.every((m, i) => p.moves[i] === m)), 'Each game begins with the moves of the opening in its title'],
    // no earlier position of the game has a mate in one or two for the side to move
    stops: [p => {
      const c = new Chess();
      return LAST[p.goal] <= 2 && p.moves.every(m => { const none = !mateMoves(c.fen(), 2).length; c.move(m); return none; });
    }, 'cut at the first position in which the side to move can force mate in at most two moves'],
    // the app says so above each game
    computer: [p => p.intro.includes('between two computer players'), 'These are games between two computer players'],
    // the list of pieces, whoever is to move
    'white-first': [p => positionToText(p.fen).words.startsWith('White:'), 'The list still names White’s pieces first'],
  };

  // What the texts say about the puzzle screen: [the check, the sentence]. The answers come
  // from the app's own logic; what only the screen does is read from src/views/puzzles.js.
  const solvers = () => Object.values(PUZZLES.sets).flat().map(p => new LOGIC.Solver(p));
  const inView = (...code) => () => { for (const x of code) assert.ok(VIEW.includes(x), `src/views/puzzles.js no longer has ${x}. If the sentence is still true, bring the check in test/claims/puzzles.mjs up to date`); };
  const APP = {
    hints: [() => {
      for (const s of solvers()) {
        const { move } = s.expected();
        assert.match(s.hint(1), new RegExp(`\\b${NAME[move.piece]}s?\\b`)); assert.doesNotMatch(s.hint(1), /[a-h][1-8]/);
        assert.ok(s.hint(2).includes(move.from), s.hint(2));
      }
    }, 'the first hint names the kind of piece that moves, and the second its square'],
    // every wrong move in some puzzles of both sets with a mate goal: a way out, a reply or a stalemate
    why: [() => {
      for (const [set, step] of [['mate1', 24], ['mate2', 27]]) for (const p of PUZZLES.sets[set].filter((_, i) => i % step === 0)) {
        const s = new LOGIC.Solver(p);
        for (const m of new Chess(p.fen).moves({ verbose: true })) {
          const r = s.classify(m);
          if (r.kind === 'wrong') assert.match(LOGIC.wrongFeedback(r, s.side).text, /but not mate: \w+ can answer|not mate\. It isn’t even a check|is stalemate|there is no mate next move|mates with|is drawn/, `${p.id} ${m.san}`);
        }
      }
    }, 'in a mate puzzle the app says why your move does not mate'],
    // the reply that stops the mate, or that they all do
    stops: [() => {
      for (const p of PUZZLES.sets.mate2.filter((_, i) => i % 27 === 0)) {
        const s = new LOGIC.Solver(p);
        for (const m of new Chess(p.fen).moves({ verbose: true })) {
          const r = s.classify(m);
          if (r.kind !== 'wrong' || r.stalemate) continue;
          const { text } = LOGIC.wrongFeedback(r, s.side), replies = play(new Chess(p.fen), [m.san]).moves().map(sanCore);
          if (/whatever/.test(text)) assert.ok(play(new Chess(p.fen), [m.san]).moves().every(x => !mateMoves(play(new Chess(p.fen), [m.san, x]).fen(), 1).length), `${p.id} ${m.san}`);
          else assert.ok(replies.some(x => text.includes(x)), `${p.id} ${m.san}: ${text}`);
        }
      }
    }, 'the app names a reply that stops the mate, unless they all do'],
    // a solved puzzle is marked as solved, and no hint, peek or other help plays a part in that
    counts: [() => {
      const [, when] = /if \(solved([^()]*)\) store\.markPuzzle\(setId, c\.p\.id, true\);/.exec(sourceText('src/views/puzzles.js')) ?? [];
      assert.ok(when !== undefined, 'src/views/puzzles.js no longer has the line this check reads: if (solved …) store.markPuzzle(setId, c.p.id, true);');
      assert.doesNotMatch(when, /aids|hint|peek|pieces|wrong/i, `in src/views/puzzles.js a solved puzzle now counts only if “solved${when}”`);
    }, 'A puzzle counts as solved even with a hint or a peek'],
    'one-reply': [() => { for (const s of solvers()) { const r = s.play(s.expected().move); assert.ok(r.ok && (r.done || r.reply)); } }, 'The app plays only one reply'],
    // the card keeps the pieces of the first position, and below them the moves played since
    'list-stays': [inView('html += piecesHtml(p.fen);', 'Played since</span>'), 'the list on the screen still shows the first position, with the two moves below it'],
    'moves-stay': [inView("'The moves from the start'"), 'the moves stay on the screen after the reading'],
    'marks-moves': [inView('const m = cur.seqInfo.moves[cur.li]; board.setLastMove(m.from, m.to);'), 'The view “Empty board” marks the two squares of each move'],
    peek: [inView('const PEEK_MS = 3000;', 'await board.peek(PEEK_MS);'), 'the board for three seconds'],
  };

  const claims = {
    // a statement about the app: APP has the check and the words
    'pz-app'(ctx, what) { const [check, words] = APP[what]; check(); ctx.says(words); },
    'pz-at'(ctx, ref, type, ...args) { const q = puzzleOf(ctx, ref); saysMoves(ctx, q); this[type](on(ctx, () => positionOf(q), null, q.p), ...args); },
    'pz-solved'(ctx, ref, type, ...args) { const q = puzzleOf(ctx, ref); this[type](on(ctx, () => endOf(q.p), null, q.p), ...args); },
    // “a rook sacrifice on h7, then …”: the solution begins with a man on a square where the reply takes it, and goes on
    'pz-sacrifice'(ctx, ref, sq) {
      const { p } = puzzleOf(ctx, ref), c = new Chess(p.fen), first = c.move(p.line[0]), reply = c.move(p.line[1]);
      assert.deepEqual([first.to, reply.to], [sq, sq]); assert.ok(p.line.length > 2, 'nothing follows');
      ctx.contains(`a ${NAME[first.piece]} sacrifice on ${sq}, then`);
    },
    // the section gives all the moves
    'pz-after'(ctx, sans, type, ...args) {
      saysAfter(ctx, sans.split(','));
      const moves = sans.split(','), c = ctx.chess;
      const said = textOf(sectionOf(ctx.el));
      for (const m of moves) assert.ok(said.includes(sanCore(m)), `the section does not give the move ${m}`);
      this[type](on(ctx, () => play(c, moves), () => c), ...args);
    },

    // --- one position
    // whose move it is: “White to move.”
    'pz-one-to-try'(ctx) { ctx.whole(`One to try with ${ctx.chess.turn() === 'w' ? 'White' : 'Black'} to move`); },
    'pz-to-move'(ctx) { ctx.contains(`${ctx.chess.turn() === 'w' ? 'White' : 'Black'} to move`); },
    // a legal move of the side to move: “White can play Rd1 with check”
    'pz-can'(ctx, san) {
      const c = ctx.chess, m = c.moves().find(x => x === san);
      assert.ok(m, `${san} is not legal`);
      ctx.contains(`${c.turn() === 'w' ? 'White' : 'Black'} can play ${sanCore(san)}${/[+#]$/.test(m) ? ' with check' : ''}`);
    },
    // “its pawn on h7 blocks one square”: every piece of its own next to the king of a colour
    'pz-blocks'(ctx, color, ...squares) {
      const c = ctx.chess;
      same(nextTo(kingOf(c, color)).filter(sq => colorOf(c, sq) === color), squares, 'its own pieces next to the king');
      ctx.says(...each(squares.length, x => `its ${listOf(squares.map(sq => manOn(c, sq)))} block${squares.length > 1 ? '' : 's'} ${x} square${squares.length > 1 ? 's' : ''}`));
    },
    // “The sixth rank stays open”: nothing stands between two squares of it
    'pz-open'(ctx, a, b) {
      assert.ok(a[1] === b[1] && S.between(a, b).length && S.between(a, b).every(sq => !ctx.chess.get(sq)), `${a}-${b}`);
      ctx.says(...['stays', 'is'].map(is => `The ${ORDINAL[a[1] - 1]} rank ${is} open`));
    },
    // every legal move there is: “Black has two replies, Kd5 and Ke7”, “Black plays Kxa6”
    'pz-replies'(ctx, ...sans) {
      const c = ctx.chess;
      same(c.moves().map(sanCore), sans, 'the legal moves');
      ctx.says(...(sans.length > 1 ? each(sans.length, x => `${sideToMove(c)} has ${x} replies, ${listOf(sans)}`) : [`${sideToMove(c)} plays ${sans[0]}`]));
    },
    // after every reply there is a mate, and none of them fits two replies: “each one needs its own mate”
    'pz-each-own'(ctx) {
      const c = ctx.chess, mates = c.moves().map(r => play(c, [r]).moves().filter(m => m.endsWith('#')));
      assert.ok(mates.length > 1 && mates.every(m => m.length)); assert.equal(new Set(mates.flat()).size, mates.flat().length);
      ctx.says('each needs its own mate');
    },
    // how many moves give check: “White has three checks”; with `left`, how many legal moves the king
    // has after each of them, and nothing else: “one check, and it leaves the king one square”
    'pz-checks'(ctx, n, left) {
      const c = ctx.chess, list = c.moves().filter(m => /[+#]$/.test(m));
      assert.equal(list.length, +n);
      const has = `${sideToMove(c)} has`, checks = +n === 1 ? 'check' : 'checks';
      if (left === undefined) { ctx.says(...each(n, x => `${has} ${x} ${checks}`)); ctx.find(phrase(`In this one ${has}`)); return; }
      for (const m of list) { const r = play(c, [m]).moves({ verbose: true }); assert.equal(r.length, +left, m); assert.ok(r.every(x => x.piece === 'k'), m); }
      assert.equal(+n, 1);
      ctx.says(...each(left, x => `${has} one check, and it leaves the king ${x} square${+left === 1 ? '' : 's'}`));
    },
    // Pieces by name: “a white pawn on f6”, “king g8”, “white bishops b2 and d3”, “a rook on the g-file”. pz-stands f6 wP g wR.
    // A colour in front of the piece must be its own. “the one you have to mate”: that king; “far away”: from the other king.
    'pz-stands'(ctx, ...pairs) {
      const c = ctx.chess, kings = [kingOf(c, 'w'), kingOf(c, 'b')], [df, dr] = [S.fileIdx, S.rankIdx].map(f => Math.abs(f(kings[0]) - f(kings[1])));
      for (let i = 0; i < pairs.length; i += 2) {
        const [at, code] = [pairs[i], pairs[i + 1]], [color, type] = [code[0], code[1].toLowerCase()], name = NAME[type];
        const squares = at.length === 1 ? S.SQUARES.filter(sq => sq[0] === at) : [at];
        assert.ok(squares.some(sq => c.get(sq)?.type === type && c.get(sq)?.color === color), `there is no ${COLOURS[color]} ${name} on ${at.length === 1 ? `the ${at}-file` : at}`);
        const on = at.length === 1 ? `${name}s? on the ${at}-file` : `${name}s?(?: stands| is)? (?:on )?((?:[a-h][1-8], )*[a-h][1-8] and )?${at}(?!\\d)`;
        assert.ok(!new RegExp(`\\b${COLOURS[other(color)]} ${on}`, 'i').test(ctx.text), `the ${name} on ${at} is ${COLOURS[color]}`);
        if (type === 'k') {
          const [its, it] = [`The ${COLOURS[color]} king`, 'The king'];
          if (color !== c.turn() && ctx.find(phrase(`${its}, the one you have to mate, is on ${at}`))) continue;
          if (Math.max(df, dr) >= 5 && ctx.find(phrase(`${its} is far away on ${at}`))) continue;
          if (CORNERS.includes(at) && ctx.find(phrase(`${it} is in the corner on ${at}`))) continue;
        }
        assert.ok(ctx.find(new RegExp(`\\b(?:${COLOURS[color]} )?${on}`, 'i')), `the text does not say “${name} on ${at}”: “${ctx.text}”`);
      }
    },
    // “The white pawns on f6 and g6 attack e7, f7 and g7”: of the squares next to the king of a colour, those that these
    // pieces attack. pz-near-king b f6 g6 : e7 f7 g7
    'pz-near-king'(ctx, color, ...args) {
      const c = ctx.chess, from = args.slice(0, args.indexOf(':')), squares = args.slice(from.length + 1), { type, color: by } = c.get(from[0]);
      assert.ok(from.every(sq => c.get(sq).type === type && c.get(sq).color === by) && by !== color);
      same(nextTo(kingOf(c, color)).filter(sq => c.attackers(sq, by).some(x => from.includes(x))), squares, 'the squares next to the king that they attack');
      ctx.contains(`The ${COLOURS[by]} ${NAME[type]}s on ${listOf(from)} attack ${listOf(squares)}`);
    },
    // “The white king on b3 covers b4 and guards the pawn on a4, which covers b5”
    'pz-guard-line'(ctx, from, empty, guarded, next) {
      const c = ctx.chess, by = colorOf(c, from);
      for (const [a, b] of [[from, empty], [from, guarded], [guarded, next]]) assert.ok(c.attackers(b, by).includes(a), `${a} does not reach ${b}`);
      assert.ok(!c.get(empty) && !c.get(next) && colorOf(c, guarded) === by);
      ctx.contains(`The ${COLOURS[by]} ${manOn(c, from)} covers ${empty} and guards the ${manOn(c, guarded)}, which covers ${next}`);
    },
    // “… but can take neither, because they guard each other”: two pieces next to the enemy king
    'pz-mutual'(ctx, a, b) {
      const c = ctx.chess, by = colorOf(c, a), king = kingOf(c, other(by));
      assert.ok(colorOf(c, b) === by && c.attackers(a, by).includes(b) && c.attackers(b, by).includes(a), `${a} and ${b} do not guard each other`);
      assert.ok(nextTo(king).includes(a) && nextTo(king).includes(b));
      ctx.says('but can take neither, because they guard each other');
    },
    // “The pawn on c7 can promote with check, and from c8 the queen also covers d7”
    'pz-promotes'(ctx, from, to, also) {
      const c = ctx.chess, side = c.turn(), m = c.moves({ verbose: true }).find(x => x.from === from && x.to === to && x.promotion === 'q');
      assert.ok(m && c.get(from).type === 'p' && /[+#]$/.test(m.san), `no check by promoting on ${to}`);
      const now = play(c, [m.san]);
      assert.ok(covered(now, to).includes(also) && !covered(c, from).includes(also) && colorOf(now, to) === side, `the queen does not cover ${also}`);
      ctx.contains(`The pawn on ${from} can promote with check, and from ${to} the queen also covers ${also}`);
    },
    // “In the game above, Black’s bishop goes from f8 to c5 and then to b6”: all the moves of that piece
    'pz-travels'(ctx, ref, ...squares) {
      const { p } = puzzleOf(ctx, ref), all = play(START, p.moves).history({ verbose: true }), path = [squares[0]];
      let man = null;
      for (const m of all) { if (m.from === path.at(-1) && (man === null || m.color === man.color)) { man ??= m; path.push(m.to); } else assert.ok(m.to !== path.at(-1), `the piece on ${m.to} is taken`); }
      assert.deepEqual(path, squares, 'where the piece goes');
      assert.equal(squares.length, 3);
      const page = PAGES.find(x => x.text === textOf(rootOf(ctx.el)));
      if (page) assert.ok(page.html.indexOf(`@puzzle ${ref} `) >= 0 || page.html.includes('data-line'), 'the game is not on this page');
      ctx.contains(`In the game above, ${SIDES[man.color]}’s ${NAME[man.piece]} goes from ${squares[0]} to ${squares[1]} and then to ${squares[2]}.`);
    },
    // “White’s bishop takes on c6, and a pawn takes it on the same square”: two moves that follow each other
    'pz-retakes'(ctx, ref, sq) {
      const { p } = puzzleOf(ctx, ref), all = play(START, p.moves).history({ verbose: true }), i = all.findIndex((m, k) => m.to === sq && m.captured && all[k + 1]?.to === sq && all[k + 1].captured);
      assert.ok(i >= 0, `nothing is taken twice on ${sq}`);
      ctx.contains(`${SIDES[all[i].color]}’s ${NAME[all[i].piece]} takes on ${sq}, and a ${NAME[all[i + 1].piece]} takes it on the same square.`);
    },
    // “The last move, 5...Ngf6, attacks the knight on e4 and overlooks the threat”: the move before the puzzle, and the mate
    // it does not prevent had been threatened
    'pz-attacks'(ctx, from, to) {
      const c = ctx.chess, p = ctx.puzzle, last = p.moves.at(-1), n = p.moves.length;
      assert.ok(c.attackers(to, colorOf(c, from)).includes(from), `${from} does not attack ${to}`);
      assert.equal(play(START, p.moves).history({ verbose: true }).at(-1).to, from); assert.ok(p.goal !== 'win' && threatened(p), 'there was no threat');
      ctx.contains(`The last move, ${Math.ceil(n / 2)}${n % 2 ? '.' : '...'}${last}, attacks the ${manOn(c, to)} and overlooks the threat`);
    },
    // the squares next to one: “For f8 they are e7, e8, f7, g7 and g8, and all five are empty”, “Next to the king on
    // a5 are a4, a6, b4, b5 and b6”
    'pz-around'(ctx, sq, ...squares) {
      same(nextTo(sq), squares, `the squares next to ${sq}`);
      const x = ctx.chess.get(sq), empty = squares.every(s => !ctx.chess.get(s));
      ctx.matches(new RegExp(`\\bNext to the ${NAME[x?.type]} on ${sq} are ${inWords(squares)}\\.${empty ? `|\\bFor ${sq} they are ${inWords(squares)}, and all ${numberWord(squares.length)} are empty\\b` : ''}`));
    },
    // “The rook on a6 can go up the a-file to a8, because a7 is empty”
    'pz-goes'(ctx, from, to) {
      const c = ctx.chess, between = S.between(from, to);
      assert.ok(from[0] === to[0] && between.length && c.attackers(to, colorOf(c, from)).includes(from), `${from}-${to}`);
      ctx.contains(`${NAME[c.get(from).type]} on ${from} can go ${to[1] > from[1] ? 'up' : 'down'} the ${from[0]}-file to ${to}, because ${between.join(' and ')} ${between.length > 1 ? 'are' : 'is'} empty`);
    },
    // “the queen on g7, guarded by the pawn”: pz-guarded g7 f6
    'pz-guarded'(ctx, sq, by) {
      const c = ctx.chess;
      assert.ok(c.attackers(sq, colorOf(c, sq)).includes(by), `${by} does not guard ${sq}`);
      ctx.contains(`${NAME[c.get(sq).type]} on ${sq}, guarded by the ${NAME[c.get(by).type]}`);
    },
    // squares a piece attacks, the ones behind the enemy king on its line too: that king cannot go there.
    // “the rook on g1 covers the other two, g7 and g8”, “Ra8 gives check and covers e8 and g8”
    'pz-covers'(ctx, from, ...squares) {
      const c = ctx.chess, list = covered(c, from), { type } = c.get(from);
      for (const sq of squares) assert.ok(list.includes(sq), `${from} does not cover ${sq}`);
      ctx.matches(new RegExp(`\\b(?:${NAME[type]}(?: on ${from})?|${type.toUpperCase()}${from} gives check and) (?:still |also )?covers (?:the other ${numberWord(squares.length)}, )?${inWords(squares)}\\b`));
      if (new RegExp(`\\b${type.toUpperCase()}${from} gives check`).test(ctx.text)) assert.ok(c.attackers(kingOf(c, other(colorOf(c, from))), colorOf(c, from)).includes(from), `the piece on ${from} gives no check`);
      const said = new RegExp(`\\b(white|black) ${NAME[type]} covers\\b`, 'i').exec(ctx.text)?.[1];   // “the white king covers”
      if (said) { assert.equal(said[0].toLowerCase(), colorOf(c, from), `the piece on ${from} is not ${said}`); ctx.find(phrase(`${said} ${NAME[type]} covers`)); }
    },
    // no piece of its own colour stands behind it: “puts the rook on a square that nothing guards”
    'pz-unguarded'(ctx, sq) {
      const x = ctx.chess.get(sq); same(ctx.chess.attackers(sq, x.color), [], `what guards ${sq}`);
      assert.equal(ctx.chess.history({ verbose: true }).at(-1).to, sq);
      ctx.contains(`${lastSan(ctx.chess)} puts the ${NAME[x.type]} on a square that nothing guards`);
    },
    // no enemy piece attacks it: “nothing can take the knight”, “Black can neither take the rook nor …”
    'pz-untaken'(ctx, sq) {
      const x = ctx.chess.get(sq); same(ctx.chess.attackers(sq, other(x.color)), [], `what attacks ${sq}`);
      ctx.says(`nothing can take the ${NAME[x.type]}`, ...(ctx.chess.isCheckmate() ? [`${SIDES[other(x.color)]} can neither take the ${NAME[x.type]} nor put a piece in between`] : []));
    },
    // the side that has just moved would mate if it could move again: “After 5.Qe2 White threatens mate with Nd6”
    'pz-threat'(ctx, san) {
      const c = turned(ctx.chess);
      assert.ok(play(c, [san]).isCheckmate(), `${san} is not mate`);
      ctx.contains(`${sideToMove(c)} threatens mate with ${sanCore(san)}`);
    },
    // “Black’s own pieces fill all five squares around the king: d7, d8, e7, f7 and f8”
    'pz-boxed'(ctx, color, ...squares) {
      const c = ctx.chess, around = nextTo(kingOf(c, color));
      for (const sq of around) assert.equal(colorOf(c, sq), color, `${sq} holds none of its own pieces`);
      same(squares, around, 'the squares around the king');
      ctx.contains(`${SIDES[color]}’s own pieces fill all ${numberWord(around.length)} squares around the king: ${listOf(squares)}`);
    },
    // “The king on e6 can go to d5, d7 and e7”, “the king can go only to e8 and g8”: every square the king of a
    // colour can move to, in the words of the text
    'pz-king-to'(ctx, color, ...squares) {
      const c = ctx.chess.turn() === color ? ctx.chess : turned(ctx.chess), king = kingOf(c, color);
      same(c.moves({ square: king, verbose: true }).map(m => m.to), squares, 'where the king can go');
      ctx.matches(new RegExp(`\\bking(?: on ${king})? can go (?:only )?to ${squares.slice(0, -1).join(', ')} (?:and|or) ${squares.at(-1)}\\b`));
    },
    // “The king is next to the queen on e8 and the rook on f8”: the king of a colour and the squares
    'pz-next'(ctx, color, ...squares) {
      const c = ctx.chess, around = nextTo(kingOf(c, color));
      for (const sq of squares) assert.ok(around.includes(sq), `the king is not next to ${sq}`);
      ctx.contains(`The king is next to ${listOf(squares.map(sq => `the ${manOn(c, sq)}`))}`);
    },
    // “The queen on e2 pins the pawn on e7”, “the pawn on e7 is pinned”: only that piece stands between it and the king behind
    'pz-pins'(ctx, from, pinned) {
      const c = ctx.chess, by = colorOf(c, from), king = kingOf(c, other(by));
      assert.equal(colorOf(c, pinned), other(by));
      assert.ok(S.between(from, king).includes(pinned) && !c.attackers(king, by).includes(from) && without(c, pinned).attackers(king, by).includes(from), `${from} does not pin ${pinned}`);
      ctx.says(`The ${manOn(c, from)} pins the ${manOn(c, pinned)}`, `the ${manOn(c, pinned)} is pinned`, `because the ${manOn(c, pinned)} is then pinned`);
    },
    // the only piece on a rank (8) or a file (g)
    'pz-alone'(ctx, line, sq) {
      same(squaresOf(ctx.chess).filter(x => x.includes(line)), [sq], `pieces on ${line}`);
      const c = ctx.chess, where = /\d/.test(line) ? `the ${ORDINAL[line - 1]} rank` : `the ${line}-file`;
      ctx.contains(`To check ${where}, look in the list for squares that ${/\d/.test(line) ? 'end in' : 'begin with'} ${line}: the ${manOn(c, sq)} is the only piece there`);
    },
    // What stands between two squares of a line: “Only the knight on e4 and the pawn on e7 stand between the
    // queen on e2 and the king on e8”, “the knight on c6 stands between the rook on e6 and a6”
    'pz-between'(ctx, a, b, ...squares) {
      const c = ctx.chess;
      same(S.between(a, b).filter(sq => c.get(sq)), squares, `pieces between ${a} and ${b}`);
      const at = sq => (c.get(sq) ? `the ${manOn(c, sq)}` : sq), men = listOf(squares.map(at)), between = `between ${at(a)} and ${at(b)}`;
      ctx.says(`Only ${men} stand${squares.length > 1 ? '' : 's'} ${between}`, ...(c.history().length && c.history({ verbose: true }).at(-1).to === squares[0] ? [`${lastSan(c)} closes the ${NAME[c.get(a)?.type]}’s line. ${men[0].toUpperCase()}${men.slice(1)} stands ${between}`] : []));
    },
    // no pawn of a colour (- for both) on a file: “Black’s g-pawn is gone”, “no pawn on the d-file”
    'pz-no-pawn'(ctx, color, file) {
      const c = ctx.chess, pawns = squaresOf(c).filter(sq => sq[0] === file && c.get(sq).type === 'p' && (color === '-' || c.get(sq).color === color));
      same(pawns, [], `pawns on the ${file}-file`);
      if (color === '-') { ctx.contains(`There is no pawn on the ${file}-file`); return; }
      if (!ctx.find(phrase(`no ${COLOURS[color]} ${file}-pawn`))) { ctx.contains(`The ${file}-pawn is gone`); side(ctx, color); }
    },
    // every piece of a colour that is not where it (or one like it) stood at the start of the game
    'pz-away'(ctx, color, ...squares) {
      const c = ctx.chess, home = sq => { const x = START.get(sq), y = c.get(sq); return x && x.type === y.type && x.color === y.color; };
      same(squaresOf(c).filter(sq => colorOf(c, sq) === color && !home(sq)), squares, 'pieces away from their starting squares');
      ctx.contains(`${SIDES[color]} has ${menOf(c, squares)}`);
    },
    // “Everything else is still where it began”: the section gives the pieces that have moved and the
    // ones that are gone, for both sides, with pz-away and pz-lost, which allow no gap
    'pz-rest'(ctx) {
      const lists = claimsIn(sectionOf(ctx.el));
      for (const what of ['pz-away', 'pz-lost']) same(lists.filter(([type]) => type === what).map(([, color]) => color), ['w', 'b'], `the lists of ${what}`);
      ctx.says('Everything else is still where it began', 'All the other pieces are still where they started');
    },
    // the pieces a colour has lost since the start: pz-lost w q b p
    'pz-lost'(ctx, color, ...types) {
      const count = c => { const n = {}; for (const sq of squaresOf(c)) if (colorOf(c, sq) === color) n[c.get(sq).type] = (n[c.get(sq).type] || 0) + 1; return n; };
      const now = count(ctx.chess), before = count(START);
      same(Object.keys(before).flatMap(k => Array(before[k] - (now[k] || 0)).fill(k)), types, 'what is gone');
      const men = listOf(types.map(k => `${k === 'q' ? 'the' : 'a'} ${NAME[k]}`));
      if (types.join() === 'p' && ctx.find(/\bThe [a-h]-pawn is gone\b/)) side(ctx, color);   // which one: pz-no-pawn
      else ctx.says(`${SIDES[color]} has lost ${men}`, `${SIDES[color]} ${men}`);
    },
    // Everything the moves of pz-after changed: “the pawn on c7 has become a queen on c8, and the king has
    // gone from e6 to d5. Everything else is where it was.”
    'pz-changed'(ctx, ...squares) {
      const now = ctx.chess, was = ctx.before, at = (c, sq) => { const x = c.get(sq); return x ? x.color + x.type : ''; };
      same(S.SQUARES.filter(sq => at(now, sq) !== at(was, sq)), squares, 'what has changed');
      const [from, to] = [squares.filter(sq => !now.get(sq)), squares.filter(sq => now.get(sq))], went = (sq, k) => now.get(to[k]).color === was.get(sq).color;
      assert.ok(from.length === to.length && from.every(went), 'one square after the other: where a piece was, and where it is now');
      const parts = from.map((sq, k) => { const [a, b] = [was.get(sq), now.get(to[k])].map(x => NAME[x.type]); return a === b ? `the ${a} has gone from ${sq} to ${to[k]}` : `the ${a} on ${sq} has become a ${b} on ${to[k]}`; });
      ctx.contains(`${parts.join(', and ')}. Everything else is where the list puts it.`);
    },
    // The final position with the colours changed: “the white king on h1, a black bishop on f3”. Every
    // square named is the mirror image of one that matters: same file, ranks that add up to 9.
    'pz-reversed'(ctx, ...pairs) {
      const c = ctx.chess, men = [];
      for (let i = 0; i < pairs.length; i += 2) {
        const [sq, code] = [pairs[i], pairs[i + 1]], x = c.get(mirror(sq));
        assert.ok(x && x.type === code[1].toLowerCase() && x.color === other(code[0]), `no ${code} on ${sq} with the colours changed`);
        men.push(`a ${COLOURS[code[0]]} ${NAME[x.type]} on ${sq}`);
      }
      ctx.contains(`${ctx.puzzle.title} then has ${listOf(men)}.`);
    },
    // The board of the figure shows the position given in words or moves in its section (or by pz-at or
    // pz-solved), after these moves (- for none); “part”: only some of its pieces. Its arrows are
    // attacks or legal moves.
    'pz-picture'(ctx, sans, part) {
      let from = ctx.elsewhere && ctx.chess;
      if (!from) {
        const at = all(sectionOf(ctx.el), n => 'data-position' in n.attrs || 'data-line' in n.attrs)[0];
        assert.ok(at, 'the section gives no position');
        from = 'data-position' in at.attrs ? new Chess(at.attrs['data-position']) : play(START, at.attrs['data-line'].trim().split(/\s+/));
      }
      // “The position after Nb7”, “The position after eight moves”
      const moves = sans === '-' ? [] : sans.split(','), whole = Math.ceil((from.history().length + moves.length) / 2);
      saysAfter(ctx, moves);
      ctx.says(...(moves.length ? [`The position after ${moves.map(sanCore).join(' ')}`] : from.history().length ? each(whole, x => `The position after ${x} moves`) : []), ...(part && ctx.puzzle ? [`${ctx.puzzle.title} without the other pieces`] : []), ...(ctx.puzzle && from.isGameOver() ? ['The final position'] : []));
      const want = play(from, moves), got = loose(ctx.board.attrs['data-fen']);
      assert.equal(got.turn(), want.turn(), 'the side to move');
      for (const sq of S.SQUARES) {
        const a = got.get(sq), b = want.get(sq);
        if (a || (b && !part)) assert.deepEqual(a, b, sq);
      }
      for (const { from: f, to } of arrowsOf(ctx.board)) {
        const legal = got.moves({ verbose: true }).some(m => m.from === f && m.to === to);
        assert.ok(legal || (got.get(f) && covered(got, f).includes(to)), `the arrow ${f}-${to} is neither an attack nor a move`);
      }
      for (const { sq, kind } of marksOf(ctx.board)) if (kind === 'check') assert.equal(got.get(sq)?.type, 'k', `${sq} is marked as a king in check`);
      const marked = 'The pieces that have moved are marked';
      if (ctx.text.includes(marked)) {
        same(marksOf(ctx.board).map(m => m.sq), squaresOf(got).filter(sq => { const x = START.get(sq), y = got.get(sq); return !x || x.type !== y.type || x.color !== y.color; }), 'the marks');
        ctx.contains(marked);
      }
    },

    // --- one set
    // “In 43 of the 80 puzzles the first move is a check”: pz-set mate2 43 first check. A level comes
    // before the number: pz-set mate2:1 11 first quiet
    'pz-set'(ctx, ref, n, what, ...args) {
      const [set, level] = ref.split(':');
      const list = PUZZLES.sets[set].filter(p => !level || p.level === +level);
      const [test, words, head] = COUNT[what](list, ...args), found = list.filter(test);
      assert.equal(found.length, +n, `${set}${level ? `, level ${level}` : ''}: ${what} ${args.join(' ')} is true of ${found.length}, not of ${n}`);
      if (typeof words === 'function') { ctx.says(...words(+n, list, level)); return; }
      // “in 10 of the 15”: all of them, or those that another pz-set of the same paragraph or item counts (“of the 11 lines that end in mate”)
      const near = closest(ctx.el, x => x.tag === 'p' || x.tag === 'li') ?? ctx.el;
      const wholes = [[list.length, ''], ...claimsIn(near).filter(x => x[0] === 'pz-set' && x[1] === ref).map(([, , , w, ...a]) => [w, list.filter(COUNT[w](list, ...a)[0])])
        .filter(([, l]) => l.length > found.length && found.every(p => l.includes(p))).map(([w, l]) => [l.length, w === 'mate' ? ' that end in mate' : ''])];
      const starts = forms(n).flatMap(x => [...wholes.flatMap(([w, more]) => forms(w).flatMap(y => ['', ' puzzles', ` ${NOUNS[set] ?? 'puzzles'}`].map(noun => `In ${x} of the ${y}${noun}${noun && more}${more && noun ? ',' : ''}`))), `In ${x} of the puzzles`,
        ...(+n === list.length ? [`In all ${x}`, `In all ${x} puzzles`] : [])]);
      ctx.says(...starts.flatMap(x => words.map(w => `${head ?? ''}${x} ${w}`)));
    },
    // “Six pieces are enough for most of these mates”, the kings included: more than half of a set
    'pz-most-enough'(ctx, set, n) {
      const list = PUZZLES.sets[set];
      assert.ok(list.filter(p => enough(p, n - 2)).length > list.length / 2, set);
      ctx.says(...each(n, x => `${x} pieces are enough for most of these mates`));
    },
    // “The three levels”: how many a set has
    'pz-levels'(ctx, set, n) { assert.equal(new Set(PUZZLES.sets[set].map(p => p.level)).size, +n); ctx.says(...each(n, x => `The ${x} levels`)); ctx.find(/\blevels and the target\b/); },
    // “The three levels have as many pieces as in Blind mate in one: 3 to 6, 7 to 10 and 12 to 18”
    'pz-same-pieces'(ctx, set, like, ...numbers) {
      const spans = numbers.flatMap((n, i) => (i % 2 ? [] : [`${n} to ${numbers[i + 1]}`]));
      for (const x of [set, like]) assert.deepEqual([...new Set(PUZZLES.sets[x].map(p => p.level))].sort().map(level => {
        const n = PUZZLES.sets[x].filter(p => p.level === level).map(p => squaresOf(new Chess(p.fen)).length);
        return `${Math.min(...n)} to ${Math.max(...n)}`;
      }), spans, `the pieces at the levels of ${PUZZLE_SETS[x].name}`);
      ctx.contains(`The ${numberWord(spans.length)} levels have as many pieces as in ${PUZZLE_SETS[like].name}: ${listOf(spans)}.`);
    },
    // “Level 1 has only four lines, so at least four must come from level 2 or 3”: what the target of a set
    // asks for besides everything at its first level
    'pz-beyond'(ctx, set, n) {
      const list = PUZZLES.sets[set], easy = list.filter(p => p.level === 1).length;
      assert.equal(PUZZLE_SETS[set].target - easy, +n);
      ctx.contains(`Level 1 has only ${numberWord(easy)} ${NOUNS[set] ?? 'puzzles'}, so at least ${numberWord(+n)} must come from level 2 or 3`);
      assert.equal(Math.max(...list.map(p => p.level)), 3);
    },
    // the number a heading gives of what its section lists: “Clues to six other mates”
    'pz-items'(ctx, n) {
      const items = all(sectionOf(ctx.el), x => x.tag === 'li' || (x.tag === 'tr' && !!closest(x, y => y.tag === 'tbody')));
      assert.equal(items.length, +n, 'items in the section'); ctx.says(...each(n, x => `Clues to ${x} other mates`), ...each(n, x => `A worked example with ${x} checks`));
    },
    // The fewest and the most pieces or moves at one level, with the level named: “Level 2 has 7 to 10 pieces”,
    // pz-level pieces mate1 2 7 10; pz-level length traps 1 2 5; or in a sentence that names the set
    'pz-level'(ctx, type, set, level, lo, hi) {
      const { name } = PUZZLE_SETS[set], from = `level ${level} of ${name}`, sentence = type === 'pieces' ? `take ${from} first, with ${PUZZLES.sets[set].filter(p => p.level === +level).length} puzzles of ${lo} to ${hi} pieces` : `start with ${from}, where you follow ${lo} to ${hi} moves`;
      this[type](Object.create(ctx, { sentence: { value: `${type === 'pieces' ? '' : 'Then '}${sentence}` } }), set, level, lo, hi);
    },
    // “The next puzzle is of this kind”: it has what the paragraph before counted last, and it is the next one shown
    'pz-kind'(ctx, ref, what, ...args) {
      const { p } = puzzleOf(ctx, ref), [test] = COUNT[what]([], ...args), phrase = 'The next puzzle is of this kind';
      assert.ok(test(p), `${ref} is not ${what}`);
      ctx.contains(phrase);
      const paragraphs = all(sectionOf(ctx.el), x => x.tag === 'p'), before = paragraphs[paragraphs.indexOf(closest(ctx.el, x => x.tag === 'p')) - 1];
      const [, , , ...kind] = claimsIn(before).filter(x => x[0] === 'pz-set').at(-1) ?? [];
      assert.deepEqual(kind, [what, ...args], 'what the paragraph before counts last');
      const page = PAGES.find(x => x.html.includes(phrase))?.html ?? '';
      assert.equal(/@puzzle (\S+)/.exec(page.slice(page.indexOf(phrase)))?.[1], ref, 'the next puzzle on the page');
    },
    // All puzzles of a set with one kind of task, by title, in the order of the text: a list with a heading for each kind,
    // or “The set also has …” with those that no other text of the page names.
    'pz-names'(ctx, set, goal, ...titles) {
      const list = PUZZLES.sets[set].filter(p => (goal === 'win') === (p.goal === 'win')), all = titles.map(x => x.replace(/_/g, ' '));
      same(all, list.map(p => p.title), `${set} ${goal}`);
      if (goal === 'win') for (const p of list) assert.ok(gain(p) >= 3, `${p.title} wins no material`);
      if (/\bset also has\b/.test(ctx.text)) {
        const elsewhere = textOf(rootOf(ctx.el)).replace(ctx.text, '');
        ctx.contains(`The set also has ${listOf(all.filter(x => !elsewhere.includes(x)))}`);
        return;
      }
      const game = x => /\(.*\d{4}\)$/.test(x), part = (head, l, more = '') => ctx.contains(`${head}: ${listOf(l)}.${more}`);   // “Opera Game (Morphy, Paris 1858)”
      if (goal !== 'win') { part('Traps that end in mate', all.filter(x => !game(x))); part('Short games that end in mate', all.filter(game)); return; }
      assert.ok(list.every(p => p.line.length === 1), 'more than one move to find');
      part('Traps that win material', all, ' Here you have to find only one move.');
    },
    // “… Opera mate and Légal’s mate, where you follow the moves”: the only puzzle of a set that gives moves
    'pz-by-moves'(ctx, ref) {
      const { p } = puzzleOf(ctx, ref);
      assert.deepEqual(PUZZLES.sets[ref.split('/')[0]].filter(x => x.moves), [p]);
      ctx.contains(`${p.title}, where you follow the moves`);
    },
    // “The set also has Back-rank mate, … and Légal’s mate. The guide’s chapter explains the first seven of them”
    'pz-guide'(ctx, n) {
      const guide = sourceText('src/content/learn.html'), list = /\bset also has (.+?)(?:, where .+?)?\. /.exec(ctx.text)[1].split(/, | and /).map(x => x.replace(/ \(.*\)/, ''));
      assert.ok(list.length > +n);
      list.forEach((x, i) => assert.equal(guide.includes(x), i < +n, `${x} in the guide`));
      const chapter = CHAPTER_SLUGS.patterns.replace(/-/g, ' ').replace(/^./, c => c.toUpperCase());   // “Mating patterns”, as in its address
      ctx.contains(`The guide’s chapter ${chapter} explains the first ${numberWord(+n)} of them.`);
    },
    // the order of the sets in the course: “Mating patterns is the first of the sets” (pz-course first
    // patterns), “the sets with moves come last” (pz-course moves-last)
    'pz-course'(ctx, what, id) {
      const order = STAGES.flatMap(s => s.items).map(([, x]) => x).filter(x => x in PUZZLE_SETS);
      same(order, Object.keys(PUZZLES.sets), 'the sets in the course');
      if (what === 'first') { assert.equal(order[0], id); ctx.contains(`In the course, ${PUZZLE_SETS[id].name} is the first of the ${numberWord(order.length)} sets`); return; }
      assert.equal(what, 'moves-last');
      const list = order.map(x => PUZZLES.sets[x].every(p => p.moves)), from = list.indexOf(true);
      assert.ok(from > 0 && list.slice(from).every(Boolean), order.join(' '));
      ctx.contains(`The ${numberWord(list.length - from)} sets with moves come last.`);
    },
    'pz-always'(ctx, set, what) {
      const [test, words] = ALWAYS[what];
      for (const p of PUZZLES.sets[set]) assert.ok(test(p), `${p.id}: not ${what}`);
      ctx.says(words);
    },
    // a line of moves on this page is a puzzle's: “One of the lines is 1.e4 c6 …”, or (begins) “One of the
    // games begins like this”. “Go back one move, to the position after 5.Qe2” counts from its end.
    'pz-line'(ctx, ref, begins) {
      const [set, id] = ref.split('/'), p = PUZZLES.sets[set].find(p => p.id === id), { moves } = p;
      const noun = NOUNS[set], back = `In the line above, go back one move, to the position after ${numbered([moves.at(-2)], moves.length - 2).replace('...', '…')}`;
      saysMoves(ctx, { p, n: moves.length - (ctx.text.includes('go back one move') ? 1 : 0) });
      const lines = all(rootOf(ctx.el), n => 'data-line' in n.attrs).map(n => n.attrs['data-line'].trim().split(/\s+/));
      assert.ok(lines.some(l => l.every((m, i) => m === moves[i]) && (l.length === moves.length) === !begins), `no line of the page is that of ${ref}`);
      ctx.says(...(begins ? [`One of the ${noun} begins like this`] : [`One of the ${noun} is ${numbered(moves)}`, back]));
    },
    // “Queen mate … only three pieces”: every start position of an ending
    'pz-ending'(ctx, id, n) { for (const p of ENDGAME_DATA[id]) assert.equal(squaresOf(loose(p.fen)).length, +n, p.fen); ctx.says(...each(n, x => `which has only ${x} pieces`)); },
    // the most replies there are to a first move of this kind: “after a check never more than six”
    'pz-most-replies'(ctx, kind, n) {
      const k = PUZZLES.sets.mate2.map(first).filter(f => f.kind === kind).map(f => f.c.moves().length);
      assert.equal(Math.max(...k), +n, 'the most replies');
      ctx.says(...each(n, x => ({ check: `the first move is a check, with at most ${x} replies`, quiet: `A quiet first move, neither check nor capture, leaves up to ${x} replies` })[kind]));
    },
  };

  // ------------------------------------------------------------------------- rules
  const rules = {
    'pz-king-squares': () => { for (const sq of S.SQUARES) assert.equal(loneMoves('k', sq).length, CORNERS.includes(sq) ? 3 : onEdge(sq) ? 5 : 8, sq); },
    // Every check by a lone queen, rook or bishop: the king may not go to the square behind it.
    'pz-behind-king': () => {
      let n = 0;
      for (const type of ['q', 'r', 'b']) for (const from of S.SQUARES) for (const king of loneMoves(type, from)) {
        const step = (a, b) => Math.sign(b - a);
        const back = S.ray(king, [step(S.fileIdx(from), S.fileIdx(king)), step(S.rankIdx(from), S.rankIdx(king))])[0];
        if (!back) continue;
        const home = S.SQUARES.find(sq => ![from, king, back].includes(sq) && !S.between(from, king).includes(sq) && !nextTo(king).includes(sq) && !nextTo(back).includes(sq));
        const c = new Chess();
        c.clear();
        c.put({ type, color: 'w' }, from); c.put({ type: 'k', color: 'b' }, king); c.put({ type: 'k', color: 'w' }, home);
        c.setTurn('b');
        assert.ok(c.inCheck(), `${type}${from} ${king}`);
        assert.ok(!c.moves({ square: king, verbose: true }).some(m => m.to === back), `${type}${from}: the king goes from ${king} to ${back}`);
        n++;
      }
      assert.ok(n > 2000, `${n} checks`);
    },
    // moves of a pawn on every square, alone and with something to take on every other square
    'pz-pawn-files': () => {
      for (const sq of S.SQUARES.filter(x => !/[18]$/.test(x))) {
        for (const to of loneMoves('p', sq)) assert.equal(to[0], sq[0], `${sq}-${to}`);
        const c = new Chess();
        c.clear();
        c.put({ type: 'p', color: 'w' }, sq);
        for (const x of S.SQUARES) if (x !== sq) c.put({ type: 'n', color: 'b' }, x);
        const takes = c.moves({ square: sq, verbose: true });
        assert.ok(takes.length && takes.every(m => m.captured && m.to[0] !== sq[0]), sq);
      }
    },
    // every named mate is still mate with the colours changed and each piece on the mirrored square
    'pz-turn-round': () => {
      for (const p of PUZZLES.sets.patterns) {
        const c = endOf(p), d = new Chess();
        d.clear();
        for (const sq of squaresOf(c)) d.put({ type: c.get(sq).type, color: other(c.get(sq).color) }, mirror(sq));
        d.setTurn(other(c.turn()));
        assert.ok(c.isCheckmate() && d.isCheckmate(), p.id);
      }
    },
  };
  const ruleText = {
    'pz-pawn-files': ['A pawn changes files only by capturing.'],
    'pz-king-squares': ['A king in a corner has three squares next to it, one on the edge five and any other king eight.'],
    'pz-behind-king': ['A queen, rook or bishop that gives check also covers the square behind the king on the same line.'],
    'pz-turn-round': ['To turn a position round, keep the file of each square and subtract the rank from 9.'],
  };

  return { claims, rules, ruleText };
};
