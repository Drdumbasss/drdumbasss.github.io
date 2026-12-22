// Claim types and rules for the pages about playing (site/text/play/): Play blind, Queen mate, Rook
// mate, Pawn ending. The format is at the end of test/claims.mjs.
//
// The position is that of the nearest data-position. A line of moves is given in SAN, both sides,
// from that position; a first argument “@1” means the first data-position of the page instead, for a
// game that goes on in a later section; the page must show the moves of such a line, with their numbers.
// The rules are checked over every position they speak about.
import { solveKpk } from '../../tools/gen-endgames.mjs';
import { bestMove } from '../../src/lib/engine.js';
import { pieceList } from '../../src/lib/movetext.js';
import { itemStatus } from '../../src/lib/progress-model.js';

export default ({
  assert, S, Chess, fenToMap, mapToPlacement, parseMove, ENDGAME_DATA, ENDGAMES, GAME_SETUPS, BLIND_LEVELS, STAGES, LEVELS, L, LONGEST, all, textOf, closest,
  marksOf, arrowsOf, numbered, toWin, KNIGHT_ADJ, CORNERS, delta, loneMoves, sanCore, kingOf, numberWord, sourceText,
}) => {
  const PLAY_JS = () => sourceText('src/views/play.js');
  // a long check that does not depend on the text is made once
  const made = new Set(), once = (key, check) => { if (!made.has(key)) { check(); made.add(key); } };

  // ------------------------------------------------------------------------- positions and lines
  const at = (chess, type) => chess.findPiece({ type, color: 'w' })[0];              // White's piece
  const black = chess => kingOf(chess, 'b');
  const kingSteps = chess => chess.moves({ square: black(chess), verbose: true }).map(m => m.to).sort();   // Black to move
  const setUp = (map, turn) => new Chess(`${mapToPlacement(map)} ${turn} - - 0 1`, { skipValidation: true });
  const swapTurn = chess => setUp(fenToMap(chess.fen()), chess.turn() === 'w' ? 'b' : 'w');
  const page = el => { let p = el; while (p.parent) p = p.parent; return p; };
  const positions = el => all(page(el), n => 'data-position' in n.attrs);
  const step = (a, b) => [S.fileIdx(b) - S.fileIdx(a), S.rankIdx(b) - S.rankIdx(a)];
  const facing = chess => delta(at(chess, 'k'), black(chess)).join() === '0,2';      // one square between the kings, on a file
  const same = (a, b, what) => assert.deepEqual([...a].sort(), [...b].sort(), what);
  const list = (a, word = 'and') => (a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} ${word} ${a.at(-1)}`);   // “c5, d5 and e5”
  const pageText = el => textOf(page(el)).replace(/\s+/g, ' ');
  const tableRows = el => all(el, n => n.tag === 'tr' && n.children.some(c => c.tag === 'td')).map(tr => tr.children.filter(c => c.tag === 'td').map(textOf));

  // the position a line starts from, and the line without the “@n”
  function open(ctx, moves) {
    const m = /^@(\d+)$/.exec(moves[0]);
    return m ? [new Chess(positions(ctx.el)[m[1] - 1].attrs['data-position']), moves.slice(1)] : [ctx.chess, moves];
  }
  // the same for a line of moves that the page shows somewhere, in one piece or in several
  function game(ctx, moves) {
    const [chess, line] = open(ctx, moves), words = pageText(ctx.el), played = line.filter(san => san !== '/');
    played.forEach((san, i) => {
      const n = (i >> 1) + 1, ways = i % 2 ? [`${n}.${played[i - 1]} ${san}`, `${n}...${san}`] : [`${n}.${san}`];
      assert.ok(ways.some(w => new RegExp(`(^|[^0-9])${w.replace(/[.+]/g, '\\$&')}($|[^A-Za-z0-9+#=])`).test(words)), `the page does not show ${ways.at(-1)}`);
    });
    return [chess, line];
  }
  // plays the line and calls f(move, chess before it, chess after it)
  function follow(chess, moves, f = () => {}) {
    for (const san of moves) {
      const before = new Chess(chess.fen()), m = chess.move(san);
      assert.equal(m.san, san);
      f(m, before, chess);
    }
    return chess;
  }
  // the squares the black king can come to while White's pieces stay where they are and none is taken
  function roam(chess) {
    const map = fenToMap(chess.fen()), from = black(chess);
    delete map[from];
    const seen = new Set([from]), todo = [from];
    while (todo.length) {
      const c = setUp({ ...map, [todo.pop()]: 'bK' }, 'b');
      for (const to of kingSteps(c)) if (!map[to] && !seen.has(to)) { seen.add(to); todo.push(to); }
    }
    return [...seen].sort();
  }

  // ----------------------------------------------------- the same on squares numbered 0 to 63, for rules
  // over every position. Number i is S.SQUARES[i], as in the tables of tools/gen-endgames.mjs.
  const F = i => i & 7, R = i => i >> 3, I = sq => S.SQUARES.indexOf(sq), N = i => S.SQUARES[i];
  const ALL = S.SQUARES.map((_, i) => i);
  const far = (a, b) => Math.max(Math.abs(F(a) - F(b)), Math.abs(R(a) - R(b)));      // a king's distance
  const NEXT = ALL.map(i => ALL.filter(j => far(i, j) === 1));
  const isCorner = i => (F(i) === 0 || F(i) === 7) && (R(i) === 0 || R(i) === 7);
  const BETWEEN = ALL.map(a => ALL.map(b => S.between(N(a), N(b)).map(I)));
  const REACH = { r: ALL.map(i => new Set(loneMoves('r', N(i)).map(I))), q: ALL.map(i => new Set(loneMoves('q', N(i)).map(I))) };
  // does White's piece on x attack t? Only White's own king can stand in the way.
  const hits = (kind, wk, x, t) => REACH[kind][x].has(t) && !BETWEEN[x][t].includes(wk);
  const flights = (kind, wk, x, bk) => NEXT[bk].filter(t => far(t, wk) > 1 && (t === x ? far(x, wk) > 1 : !hits(kind, wk, x, t)));
  function sameAsChess(kind, wk, x, bk) {   // the short cuts above agree with chess.js
    const c = setUp({ [N(wk)]: 'wK', [N(x)]: 'w' + kind.toUpperCase(), [N(bk)]: 'bK' }, 'b');
    same(kingSteps(c), flights(kind, wk, x, bk).map(N), c.fen());
    assert.equal(c.inCheck(), hits(kind, wk, x, bk), c.fen());
  }

  // ------------------------------------------------------------------------- king and queen
  // The method of the queen page, in its words. queenTo() and queenMethod() do exactly this, against
  // every defence and with every square the words leave open.
  const QUEEN_STEPS = [
    'Look for squares a knight’s move from the black king', 'Choose the smaller part',
    'From now on the queen makes the same step as the king',
    'As soon as the king is on an edge, stop copying. The queen goes to the line beside that edge, as near to the king as she can without standing next to it, and stays there',
    'If the queen cannot reach her square, take another one a knight’s move from the king, unless the king is in a corner. If there is none, take the safe square nearest to the king that gives no check',
    'Then bring your own king and mate',
    'Before every move without check, name a square the black king can still go to',
  ];
  const least = (list, f) => { const m = Math.min(...list.map(f)); return list.filter(x => f(x) === m); };
  const onEdge = k => F(k) % 7 === 0 || R(k) % 7 === 0;
  const onNextLine = (q, k) => [[R, 7, 6], [R, 0, 1], [F, 7, 6], [F, 0, 1]].some(([g, edge, line]) => g(k) === edge && g(q) === line);
  const knightApart = (a, b) => Math.abs(F(a) - F(b)) * Math.abs(R(a) - R(b)) === 2;
  const partSize = (q, k) => ALL.filter(s => [F, R].every(g => g(s) !== g(q) && Math.sign(g(s) - g(q)) === Math.sign(g(k) - g(q)))).length;
  // the squares the method allows the queen when the king has just come from `last` (null at the start);
  // null when she stays where she is and White's king moves
  function queenTo(wk, q, bk, last) {
    const free = [...REACH.q[q]].filter(t => t !== wk && t !== bk && !BETWEEN[q][t].includes(wk) && !BETWEEN[q][t].includes(bk));
    const calm = free.filter(t => far(t, bk) > 1 && !hits('q', wk, t, bk) && flights('q', wk, t, bk).length);
    if (onEdge(bk)) {
      if (onNextLine(q, bk) && far(q, bk) > 1) return null;
      const line = calm.filter(t => onNextLine(t, bk));
      if (line.length) return least(line, t => far(t, bk));
    } else if (last !== null && knightApart(q, last)) {
      const f = F(q) + F(bk) - F(last), r = R(q) + R(bk) - R(last), copy = r * 8 + f;
      if (f >= 0 && f < 8 && r >= 0 && r < 8 && copy !== wk) return [copy];
    }
    const others = calm.filter(t => knightApart(t, bk));
    return others.length ? least(others, t => partSize(t, bk)) : least(calm, t => far(t, bk));
  }
  // moves to mate with the queen waiting on q, White to move, when White's king wastes no move
  const walks = new Map();
  function kingWalk(q) {
    if (walks.has(q)) return walks.get(q);
    const won = new Map(), left = [], key = (wk, bk) => wk * 64 + bk;
    const mates = (wk, bk) => [...REACH.q[q]].some(t => t !== wk && t !== bk && !BETWEEN[q][t].includes(wk) && !BETWEEN[q][t].includes(bk) && hits('q', wk, t, bk) && !flights('q', wk, t, bk).length);
    for (const wk of ALL) for (const bk of ALL) if (wk !== q && bk !== q && far(wk, bk) > 1 && !hits('q', wk, q, bk)) { if (mates(wk, bk)) won.set(key(wk, bk), 1); else left.push([wk, bk]); }
    for (let n = 2, found = true; found; n++) {
      found = false;
      for (const [wk, bk] of left) {
        if (won.has(key(wk, bk))) continue;
        const good = NEXT[wk].some(k => {
          if (k === q || far(k, bk) < 2) return false;
          const to = flights('q', k, q, bk);
          return to.length && !to.includes(q) && to.every(b => won.get(key(k, b)) < n);
        });
        if (good) { won.set(key(wk, bk), n); found = true; }
      }
    }
    walks.set(q, won);
    return won;
  }
  // the most moves to mate, White to move; Infinity when a position can come back
  const took = new Map();
  function queenMethod(wk, q, bk, last = null) {
    const id = ((wk * 64 + q) * 64 + bk) * 65 + (last ?? 64);
    if (took.has(id)) return took.get(id);
    took.set(id, Infinity);
    const to = queenTo(wk, q, bk, last);
    const n = to === null ? kingWalk(q).get(wk * 64 + bk) ?? Infinity : to.length ? Math.max(...to.map(t => queenFrom(wk, t, bk))) : Infinity;
    took.set(id, n);
    return n;
  }
  // the same when the queen goes to q with this move
  function queenFrom(wk, q, bk) { return 1 + Math.max(...flights('q', wk, q, bk).map(b => queenMethod(wk, q, b, bk))); }
  const ids = chess => ['k', 'q', 'r', 'p'].map(t => at(chess, t)).filter(Boolean).concat(black(chess)).map(I);   // White's king, his piece, the black king

  // -------------------------------------------------------------------------- king and rook
  // What the table on the rook page tells White to do while the rook stands on a rank between the kings.
  const ROOK_ROWS = [
    ['Next to your rook', 'Rook to the far end of its rank'],
    ['Two or more ranks beyond the rook', 'Rook to the rank in front of it. If the rook would then stand next to the king, first to the far end'],
    ['On your king’s file, two ranks away: d4 and d6', 'Check with the rook on the black king’s rank'],
    ['On the next file, two ranks away: d4 and e6', 'Wait: rook along its rank, three files or more from the black king, on your king’s side if there is room'],
    ['Anywhere else', 'Your king one step towards it, diagonally if it can, but never onto the rook’s rank'],
  ];
  // every move [white king, rook] that the first row that fits allows
  function tableMoves(wk, x, bk) {
    const files = F(bk) - F(wk), ranks = R(bk) - R(wk), on = (rank, file) => rank * 8 + file;
    const farEnd = [[wk, on(R(x), F(bk) <= 3 ? 7 : 0)]];
    if (far(x, bk) <= 1) return farEnd;
    if (R(bk) - R(x) > 1) { const t = on(R(bk) - 1, F(x)); return far(t, bk) <= 1 ? farEnd : [[wk, t]]; }
    if (files === 0 && ranks === 2) return [[wk, on(R(bk), F(x))]];
    if (Math.abs(files) === 1 && ranks === 2) {
      const wait = ALL.filter(t => t !== x && R(t) === R(x) && Math.abs(F(t) - F(bk)) >= 3), side = wait.filter(t => (F(t) - F(bk)) * files < 0);
      return (side.length ? side : wait).map(t => [wk, t]);
    }
    const may = k => NEXT[wk].includes(k) && R(k) < R(x) && far(k, bk) > 1, up = 8 * Math.sign(ranks), over = Math.sign(files);
    const steps = over && may(wk + up + over) ? [wk + up + over] : [wk + up, over && wk + over].filter(k => k && may(k));
    return steps.map(k => [k, x]);
  }
  const holdsRank = (wk, x, bk) => R(wk) < R(x) && R(x) < R(bk);
  function followsTable(m, before) {
    const [wk, x, bk] = ids(before);
    assert.ok(holdsRank(wk, x, bk), 'the rook holds a rank between the kings');
    const now = m.piece === 'k' ? [I(m.to), x] : [wk, I(m.to)];
    return tableMoves(wk, x, bk).some(([k, r]) => k === now[0] && r === now[1]);
  }
  // The table from every position with the rook on a rank between the kings: with any move it allows and
  // any answer, the rook is not lost, there is no stalemate, the rook stands between the kings again, and
  // no position comes back, so the game ends in mate.
  function tableHolds() {
    const done = new Set(), playing = new Set();
    const play = (wk, x, bk) => {
      const id = (wk * 64 + x) * 64 + bk;
      if (done.has(id)) return;
      assert.ok(!playing.has(id), `the table repeats Kw ${N(wk)}, rook ${N(x)}, Kb ${N(bk)}`);
      playing.add(id);
      const moves = tableMoves(wk, x, bk);
      assert.ok(moves.length);
      for (const [k, r] of moves) {
        const to = flights('r', k, r, bk);
        assert.ok(!to.includes(r), 'the rook is lost');
        if (!to.length) assert.ok(hits('r', k, r, bk), 'stalemate');
        for (const b of to) { assert.ok(holdsRank(k, r, b), 'the rook is not between the kings'); play(k, r, b); }
        if (id % 499 === 0) sameAsChess('r', k, r, bk);
      }
      playing.delete(id); done.add(id);
    };
    for (const wk of ALL) for (const x of ALL) for (const bk of ALL) if (holdsRank(wk, x, bk) && far(wk, bk) > 1) play(wk, x, bk);
    assert.ok(done.size > 20000);
  }
  // The table for a rook on any line: the board seen from each of its four sides, [square there, and back].
  const flip = i => (7 - R(i)) * 8 + F(i), turnOver = i => F(i) * 8 + R(i);
  const VIEWS = [[i => i, i => i], [flip, flip], [turnOver, turnOver], [i => flip(turnOver(i)), i => turnOver(flip(i))]];
  const held = (wk, x, bk) => VIEWS.filter(([to]) => holdsRank(to(wk), to(x), to(bk)));
  const room = (wk, x, bk) => Math.min(...held(wk, x, bk).map(([to]) => (7 - R(to(x))) * 8));   // squares beyond the rook's line; Infinity when it is not between the kings
  const winsIn = (wk, x, bk) => toWin(setUp({ [N(wk)]: 'wK', [N(x)]: 'wR', [N(bk)]: 'bK' }, 'w'));
  // the answers after which the win takes longest: the best defence
  const defence = new Map();
  function answers(wk, x, bk) {
    const id = (wk * 64 + x) * 64 + bk;
    if (!defence.has(id)) { const to = flights('r', wk, x, bk), n = to.map(b => winsIn(wk, x, b)), most = Math.max(...n); defence.set(id, to.filter((_, i) => n[i] === most)); }
    return defence.get(id);
  }
  // Every white move [king, rook] the page allows. At the start of the game (`first`) the rook goes to the line
  // between the kings that leaves the least room, where it is safe, unless it is there already; if it needs two moves for
  // that, to any square from which it gets there next. After that the table, on the line that leaves the least room.
  function rookPlay(wk, x, bk, first) {
    const free = [...REACH.r[x]].filter(t => t !== wk && t !== bk && !BETWEEN[x][t].includes(wk) && !BETWEEN[x][t].includes(bk));
    const safe = free.filter(t => { const to = flights('r', wk, t, bk); return !to.includes(t) && (to.length || hits('r', wk, t, bk)); });
    const now = room(wk, x, bk), best = Math.min(...safe.map(t => room(wk, t, bk)));
    if ((first || now === Infinity) && best < now) return safe.filter(t => room(wk, t, bk) === best).map(t => [wk, t]);
    if (now === Infinity) return safe.filter(t => { const to = answers(wk, t, bk); return to.length && to.every(b => rookReaches(wk, t, b)); }).map(t => [wk, t]);
    return least(held(wk, x, bk), ([to]) => 7 - R(to(x))).flatMap(([to, back]) => tableMoves(to(wk), to(x), to(bk)).map(([k, r]) => [back(k), back(r)]));
  }
  const rookReaches = (wk, x, bk) => room(wk, x, bk) < Infinity || [...REACH.r[x]].some(t => t !== wk && t !== bk && !BETWEEN[x][t].includes(wk) && !BETWEEN[x][t].includes(bk) && far(t, bk) > 1 && room(wk, t, bk) < Infinity);
  // the most moves this takes against the best defence, whichever of the moves the page allows White plays
  const rookTook = new Map();
  function rookGame(wk, x, bk, first = false) {
    const id = ((wk * 64 + x) * 64 + bk) * 2 + first;
    if (rookTook.has(id)) return rookTook.get(id);
    rookTook.set(id, Infinity);   // a position that comes back is no win
    const moves = rookPlay(wk, x, bk, first);
    const n = moves.length ? Math.max(...moves.map(([k, r]) => {
      const to = flights('r', k, r, bk);
      if (to.includes(r) || (!to.length && !hits('r', k, r, bk))) return Infinity;
      return 1 + Math.max(0, ...answers(k, r, bk).map(b => rookGame(k, r, b)));
    })) : Infinity;
    rookTook.set(id, n);
    return n;
  }

  // -------------------------------------------------------------------------- king and pawn
  // Every legal king and pawn position with this side to move, and whether White wins it.
  let KPK;
  const kpk = () => (KPK ??= solveKpk());
  const pawnWins = (turn, wk, p, bk) => kpk()[turn === 'w' ? 'W' : 'B'][(wk * 64 + p) * 64 + bk] >= 0;
  const takesKing = (p, bk) => R(bk) === R(p) + 1 && Math.abs(F(bk) - F(p)) === 1;   // the pawn attacks the king's square
  function pawnPositions(turn, f) {
    for (let p = 8; p < 56; p++) for (const wk of ALL) for (const bk of ALL) {
      if (wk === p || bk === p || far(wk, bk) < 2 || (turn === 'w' && takesKing(p, bk))) continue;
      f({ wk, p, bk, win: pawnWins(turn, wk, p, bk) });
    }
  }
  const bToG = p => F(p) >= 1 && F(p) <= 6;
  // “the three squares”: on the pawn's file and beside it, two ranks ahead of a pawn on the second to fourth
  // rank, one rank ahead of a pawn on the fifth or sixth
  const three = p => [-1, 0, 1].map(d => (R(p) + (R(p) <= 3 ? 2 : 1)) * 8 + F(p) + d);
  const faces = (k, p, bk) => NEXT[bk].includes(k + 16) && !takesKing(p, k + 16);    // the black king can go to the square two ranks beyond White's king
  const runsAlone = (wk, p, bk) => ![wk, bk].some(k => F(k) === F(p) && k > p) && far(bk, 56 + F(p)) > pawnMoves(N(p));
  // The three steps of the pawn page, in its words, and the moves [king, pawn] they leave
  const PAWN_STEPS = [
    'If the pawn can run alone, push it.',
    'Otherwise take the king move that comes nearest to one of the three squares.',
    'If several come equally near, prefer those after which the black king cannot face yours, and of these the one nearest the pawn’s file.',
  ];
  const nearest = (wk, p, bk) => least(NEXT[wk].filter(k => k !== p && far(k, bk) > 1), k => Math.min(...three(p).map(t => far(k, t))));
  function pawnStep(wk, p, bk) {
    if (runsAlone(wk, p, bk)) return [[wk, R(p) === 1 ? p + 16 : p + 8]];
    const near = nearest(wk, p, bk), better = near.filter(k => !faces(k, p, bk));
    return least(near.length > 1 && better.length ? better : near, k => Math.abs(F(k) - F(p))).map(k => [k, p]);
  }
  const hasPawnSteps = el => assert.deepEqual(all(page(el), n => n.tag === 'li').map(textOf), PAWN_STEPS);
  // a rule about pawn positions: `when` picks them, `win` says who should win; there must be some
  function pawnRule(when, win) {
    let n = 0;
    for (const turn of ['w', 'b']) pawnPositions(turn, x => { if (!when(x, turn)) return; n++; assert.equal(x.win, win(x, turn), `Kw ${N(x.wk)}, pawn ${N(x.p)}, Kb ${N(x.bk)}, ${turn} to move`); });
    assert.ok(n > 10, `${n} positions`);
  }
  // The computer at the level that defends the endings, asked in a sample of the drawn positions in which
  // Black could still go wrong, and with a much shorter search than in the app: does it keep the draw?
  function computerHolds() {
    assert.match(PLAY_JS(), /const ENDGAME_LEVEL = 6;/);
    let n = 0, asked = 0;
    pawnPositions('b', ({ wk, p, bk, win }) => {
      if (win || far(bk, p) === 1) return;
      if (!NEXT[bk].some(t => far(t, wk) > 1 && !takesKing(p, t) && pawnWins('w', wk, p, t)) || n++ % 307) return;
      const c = setUp({ [N(wk)]: 'wK', [N(p)]: 'wP', [N(bk)]: 'bK' }, 'b'), { uci } = bestMove(c.fen(), { level: 6, depth: 2 });
      c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4) });
      assert.equal(toWin(c), null, c.fen()); asked++;
    });
    assert.ok(asked > 80, `${asked} positions`);
  }
  const pawnMoves = p => 7 - S.rankIdx(p) - (p[1] === '2' ? 1 : 0);                  // to the last rank, on a free file

  const claims = {
    // --------------------------------------------------------------------- lines of moves
    // “1.Qd4 Ke7 2.Qd5”: the text gives these moves, numbered; they can be played, and no move of White's lets the
    // win go. Moves before a “/” come first and are not in this text: the line goes on from an earlier one.
    'pl-line'(ctx, ...moves) {
      const [chess, line] = game(ctx, moves), cut = line.indexOf('/');
      const before = line.slice(0, Math.max(cut, 0)), shown = line.slice(cut + 1);
      follow(chess, [...before, ...shown], (m, _, now) => { if (m.color === 'w') assert.ok(now.isCheckmate() || toWin(now) !== null, `${m.san} lets the win go`); });
      ctx.contains(numbered(shown, before.length));
    },
    // “as with 3.Kf6”: White's nth move in the line. The black king has just stepped aside from facing White's,
    // the pawn on the file of White's king, and that king goes forward on the other side
    'pl-line-has'(ctx, n, san, ...moves) {
      const [chess, line] = game(ctx, moves);
      const m = follow(chess, line.slice(0, 2 * n - 1)).history({ verbose: true }).slice(-2);
      assert.equal(m[1].san, san); ctx.contains(`go forward on the other side, as with ${n}.${san}`);
      const before = new Chess(m[0].before);
      assert.ok(facing(before)); assert.equal(m[1].from[0], at(before, 'p')[0]);
      const aside = step(m[0].from, m[0].to)[0];
      assert.ok(aside !== 0); assert.deepEqual(step(m[1].from, m[1].to), [-aside, 1]);
    },
    // the position in words is the one after White's nth move and the answer to it, in an earlier line
    'pl-reached'(ctx, n, ...moves) {
      const [chess, line] = game(ctx, moves);
      follow(chess, line.slice(0, 2 * n));
      assert.equal(chess.fen().split(' ')[0], ctx.chess.fen().split(' ')[0]);
      assert.equal(chess.turn(), ctx.chess.turn());
      ctx.contains(`This is the same game after move ${n}`);
    },
    // the numbers of White's moves of one kind in the line, all of them: wait (the rook, not attacked, goes
    // along its rank without check), check (each with the kings facing each other)
    'pl-moves'(ctx, kind, numbers, ...moves) {
      const [chess, line] = game(ctx, moves), found = [];
      let n = 0;
      follow(chess, line, (m, before) => {
        if (m.color !== 'w') return;
        n++;
        const check = /[+#]/.test(m.san), attacked = delta(m.from, black(before)).every(d => d <= 1);
        if (check && kind === 'check') assert.ok(facing(before), m.san);
        if (kind === 'check' ? check : !check && m.piece === 'r' && m.from[1] === m.to[1] && !attacked) found.push(n);
      });
      assert.deepEqual(found, numbers.split(',').map(Number), kind);
      ctx.contains({ wait: `Moves ${list(found)} wait`, check: `The checks on moves ${list(found)} come with the kings facing each other` }[kind]);
    },
    // the only check in the line is the mate at its end
    'pl-one-check'(ctx, ...moves) {
      const [chess, line] = game(ctx, moves);
      follow(chess, line);
      assert.ok(chess.isCheckmate());
      assert.equal(line.filter(m => /[+#]/.test(m)).length, 1);
      ctx.contains('The only check in the game is the mate');
    },
    // after these moves (commas between them) the black king can go to exactly these squares; the text also
    // names the squares it went to before
    'pl-leaves'(ctx, moves, ...squares) {
      const chess = follow(ctx.chess, moves.split(','), m => { if (m.color === 'b') ctx.mention(m.to); });
      assert.equal(chess.turn(), 'b');
      same(kingSteps(chess), squares, `after ${moves}`);
      const san = moves.split(',').at(-1), go = list(squares, 'or');
      const says = ctx.says(`after ${san} the black king has to go back to ${go}.`, `${san} wins: the black king has to go to ${go},`, `${san} is right, because it leaves ${go}, facing your king.`);
      if (/ back to /.test(says)) for (const sq of squares) assert.ok(S.rankIdx(sq) > S.rankIdx(black(chess)));
      if (/facing/.test(says)) assert.deepEqual(squares.map(sq => delta(at(chess, 'k'), sq).join()), ['0,2']);
    },
    // “Wait with Ra5”: a rook move along its rank, without check, that is one of the quickest
    // “a pawn that has not captured is still on its own file, so its rank is all you have to remember”
    'pl-own-file'(ctx) {
      for (const color of ['w', 'b']) for (const file of 'abcdefgh') {
        const c = new Chess(`8/8/8/8/8/8/8/8 ${color} - - 0 1`, { skipValidation: true }), from = file + (color === 'w' ? 2 : 7); c.put({ type: 'p', color }, from);
        const to = c.moves({ square: from, verbose: true }).map(m => m.to); assert.ok(to.length && to.every(sq => sq[0] === file), from);
      }
      ctx.whole('Later, when the dots are gone too, a pawn that has not captured is still on its own file, so its rank is all you have to remember.');
    },
    // the headings of the pawn ending: the ringed squares, the opposition and the steps of the list
    'pl-pawn-heading'(ctx, what) {
      const section = closest(ctx.el, n => n.tag === 'section'), count = tag => all(section, n => n.tag === tag).length, says = { squares: () => {
        const board = all(section, n => 'data-fen' in n.attrs)[0]; return `Send your king to one of ${numberWord(marksOf(board).filter(m => m.kind === 'hint').length)} squares`;
      }, facing: () => {
        const [fen] = all(section, n => 'data-position' in n.attrs).map(n => n.attrs['data-position']), wins = turn => toWin(new Chess(fen.replace(/ [wb] /, ` ${turn} `))) !== null;
        assert.ok(wins('b') !== wins('w'), 'it does not matter who is to move'); return `When the kings face each other, let ${wins('b') ? 'Black' : 'White'} move`;
      }, steps: () => `Find your move in ${numberWord(count('li'))} steps` };
      ctx.whole(says[what]());
    },
    'pl-wait'(ctx, san) {
      const chess = ctx.chess, n = toWin(chess), m = chess.move(san);
      assert.ok(m.piece === 'r' && m.from[1] === m.to[1] && !chess.inCheck()); assert.equal(toWin(chess), n - 1);
      ctx.contains(`Wait with ${san}.`);
    },
    // “A check now is a mistake: after Rh6+ the king steps forward to f5 and is free”: with the check the win
    // takes longer than before it, and the king gets to a square it could not come to
    'pl-mistake'(ctx, san, sq) {
      const chess = ctx.chess, best = toWin(chess), shut = roam(chess);
      chess.move(san);
      assert.ok(chess.inCheck()); assert.ok(toWin(chess) > best);
      assert.ok(kingSteps(chess).includes(sq) && !shut.includes(sq)); assert.ok(S.rankIdx(sq) < S.rankIdx(black(chess)));
      ctx.contains(`A check now is a mistake: after ${san} the king steps forward to ${sq} and is free`);
    },
    // the kings face each other after these moves, and White's king attacks these of the squares the black king
    // could go to: “it faces yours … your king covers c5, d5 and e5”
    'pl-king-takes'(ctx, moves, ...squares) {
      const chess = follow(ctx.chess, moves.split(',')), wk = at(chess, 'k');
      assert.ok(facing(chess)); ctx.contains(`If the king goes to ${black(chess)}, it faces yours, and the check works`);
      same(S.kingMoves(black(chess)).filter(sq => S.kingMoves(wk).includes(sq)), squares);
      ctx.contains(`your king covers ${list(squares)}`);
    },
    // after these moves this one is among the quickest wins: “and Kd7 brings the pawn through”
    'pl-then'(ctx, moves, san) {
      const chess = follow(ctx.chess, moves.split(',')), n = toWin(chess);
      assert.equal(chess.turn(), 'w'); assert.notEqual(n, null);
      chess.move(san);
      assert.ok(chess.isCheckmate() ? n === 1 : toWin(chess) === n - 1, `${san} is not one of the quickest`);
      ctx.contains(`and ${sanCore(san)} brings the pawn through`);
    },
    // “With the black king on f8, e7+ only draws, and Kd7 wins”: the position in words, with that king on another square
    'pl-with-king'(ctx, sq, draws, wins) {
      const map = fenToMap(ctx.chess.fen()), turn = ctx.chess.turn();
      delete map[black(ctx.chess)];
      const after = san => { const c = setUp({ ...map, [sq]: 'bK' }, turn); assert.notEqual(toWin(c), null); c.move(san); return c; };
      assert.equal(toWin(after(draws)), null); assert.notEqual(toWin(after(wins)), null);
      ctx.contains(`With the black king on ${sq}, ${draws} only draws, and ${wins} wins`);
    },
    // “e7 wins”: the move is one of the quickest
    'pl-wins'(ctx, san) {
      const chess = ctx.chess, n = toWin(chess);
      assert.notEqual(n, null); chess.move(san); assert.equal(toWin(chess), n - 1);
      ctx.contains(`${san} wins`);
    },
    // one white move wins and every other move lets the win go
    'pl-only'(ctx, san) {
      const chess = ctx.chess;
      assert.notEqual(toWin(chess), null);
      const good = chess.moves().filter(m => { const c = new Chess(chess.fen()); c.move(m); return c.isCheckmate() || (!c.isGameOver() && toWin(c) !== null); });
      assert.deepEqual(good.map(sanCore), [sanCore(san)]);
      ctx.contains(`Only ${sanCore(san)} wins`);
    },
    // the longest win of all, with best play: for the two mates it is the target too
    'pl-longest'(ctx, id, n) {
      assert.equal(LONGEST(id[1]), +n);
      if (id !== 'kpk') assert.equal(ENDGAMES[id].moveLimit, +n);
      ctx.contains(id === 'kpk' ? `With best play ${n} are always enough` : `The target is one win: mate within ${n} moves, the most that best play ever needs`);
    },
    // the position is one the app starts this ending from, and its move limit is n
    'pl-limit'(ctx, ...args) {
      const [chess, [id, n]] = open(ctx, args), p = ENDGAME_DATA[id].find(x => x.fen.split(' ')[0] === chess.fen().split(' ')[0]);
      assert.ok(p, 'not a starting position');
      assert.equal(p.moves, toWin(chess));
      assert.equal(L.endgameLimit(id, p.moves), +n);
      ctx.contains(`The first position above allows ${n} moves: `);
    },
    // the lowest and the highest move limit of an ending's starts
    'pl-limits'(ctx, id, lo, hi) {
      const limits = ENDGAME_DATA[id].map(p => L.endgameLimit(id, p.moves));
      assert.deepEqual([Math.min(...limits), Math.max(...limits)], [+lo, +hi]);
      assert.equal(ENDGAMES[id].moveLimit, +lo);
      ctx.matches(/^hard starts\b/i); ctx.contains(`allow up to ${hi}`);
    },

    // --------------------------------------------------------------------- king and queen
    // “she can reach two, d4 and g7”: the queen's moves that end a knight's move from the king
    'pl-knight-squares'(ctx, ...squares) {
      const chess = ctx.chess, q = at(chess, 'q');
      same(chess.moves({ square: q, verbose: true }).map(m => m.to).filter(sq => KNIGHT_ADJ[black(chess)].includes(sq)), squares);
      ctx.contains(`From ${q} she can reach ${numberWord(squares.length)}, ${list(squares)}`);
    },
    // “on d4 into the 16 from e5 to h8”: the part of the board beyond the queen's
    // file and rank, which the king cannot leave while she stays there
    'pl-shuts'(ctx, to, n, a, b) {
      const chess = ctx.chess, k = black(chess);
      chess.move({ from: at(chess, 'q'), to });
      const part = S.SQUARES.filter(sq => [S.fileIdx, S.rankIdx].every(g => Math.sign(g(sq) - g(to)) === Math.sign(g(k) - g(to)) && g(sq) !== g(to)));
      for (const sq of roam(chess)) assert.ok(part.includes(sq), `the king gets to ${sq}`);
      assert.deepEqual([part[0], part.at(-1), part.length], [a, b, +n]);
      ctx.says(`On ${to} she shuts the king into the ${n} squares from ${a} to ${b}`, `on ${to} into the ${n} from ${a} to ${b}`);
    },
    // of the squares of pl-knight-squares, the one that leaves the king the smaller part of the board
    'pl-smaller'(ctx, san) {
      const chess = ctx.chess, q = at(chess, 'q'), k = black(chess);
      const size = to => { const c = new Chess(chess.fen()); c.move({ from: q, to }); return roam(c).length; };
      const [best, next] = chess.moves({ square: q, verbose: true }).filter(m => KNIGHT_ADJ[k].includes(m.to)).sort((a, b) => size(a.to) - size(b.to));
      assert.equal(best.san, san); assert.ok(size(best.to) < size(next.to));
      ctx.contains(`Choose the smaller part: ${san}`);
    },
    // each queen move after the first is the step the king has just made, and leaves her a knight's move
    // away; at the end the king is on an edge
    'pl-copies'(ctx, ...moves) {
      const [chess, line] = game(ctx, moves);
      let last = null, n = 0;
      follow(chess, line, (m, before, now) => {
        if (m.color === 'b') { last = step(m.from, m.to); return; }
        assert.equal(m.piece, 'q');
        if (last) { assert.deepEqual(step(m.from, m.to), last, m.san); n++; }
        assert.ok(KNIGHT_ADJ[m.to].includes(black(now)), `${m.san}: not a knight's move away`);
      });
      assert.ok(n > 2); assert.match(black(chess), /[ah]|[18]/);
      ctx.contains('She is a knight’s move away again each time, and the king ends up on the edge');
    },
    // “If it goes one square up to e7, she goes one square up to d5”
    'pl-copy'(ctx, kingFrom, kingTo, queenFrom, queenTo) {
      const d = step(kingFrom, kingTo);
      assert.deepEqual(d, step(queenFrom, queenTo));
      assert.ok(KNIGHT_ADJ[kingFrom].includes(queenFrom));
      ctx.says(`If it then goes to ${kingTo}, she goes to ${queenTo}.`, ...(d.join() === '0,1' ? [`If it goes up to ${kingTo}, she goes up to ${queenTo}.`] : []));
    },
    // the picture: the king's part of the board is marked, two arrows show a step and its copy
    'pl-copy-picture'(ctx) {
      const b0 = ctx.board, map = fenToMap(b0.attrs['data-fen']), sq = code => Object.keys(map).find(s => map[s] === code), q = sq('wQ'), k = sq('bK');
      const part = S.SQUARES.filter(x => [S.fileIdx, S.rankIdx].every(g => g(x) !== g(q) && Math.sign(g(x) - g(q)) === Math.sign(g(k) - g(q))));
      same(marksOf(b0).map(m => m.sq), part);
      assert.ok(b0.attrs['aria-label'].includes(`The squares from ${part[0]} to ${part.at(-1)} are shaded`));
      const [x, y] = [k, q].map(from => arrowsOf(b0).find(r => r.from === from));
      assert.equal(arrowsOf(b0).length, 2);
      assert.deepEqual(step(x.from, x.to), step(y.from, y.to));
      assert.ok(kingSteps(setUp(map, 'b')).includes(x.to));
      ctx.contains(`The king cannot leave the shaded squares. The arrows show 1...K${x.to} and 2.Q${y.to}`);
    },
    // The black king stands on an edge, here or after the line. The one queen move the method allows; while she
    // stays there, the king only ever goes between these squares
    'pl-next-line'(ctx, san, squares, ...moves) {
      const [chess, line] = moves.length ? game(ctx, moves) : [ctx.chess, []];
      follow(chess, line);
      assert.ok(onEdge(I(black(chess))));
      assert.deepEqual(queenTo(...ids(chess), null)?.map(N), [chess.move(san).to]);
      const left = squares.split(',');
      same(roam(chess), left);
      ctx.contains(line.length ? `After ${line.length / 2 + 1}.${san} the king can only move between ${list(left)}` : `${san} is right and leaves ${list(left)}`);
    },
    // “the same game with 6...Kh8”: the position in words is the one after this answer instead of the line's
    'pl-instead'(ctx, n, reply, ...moves) {
      const [chess, line] = game(ctx, moves);
      assert.notEqual(line[2 * n - 1], reply);
      follow(chess, [...line.slice(0, 2 * n - 1), reply]);
      assert.equal(chess.fen().split(' ')[0], ctx.chess.fen().split(' ')[0]);
      ctx.contains(`This is the same game with ${n}...${reply}`);
    },
    // the queen's move is the step with which the king has just come from this square
    'pl-copied'(ctx, san, from) {
      const chess = ctx.chess, m = chess.move(san);
      assert.ok(KNIGHT_ADJ[from].includes(m.from)); assert.deepEqual(step(m.from, m.to), step(from, black(chess)));
      ctx.contains(`Copying the step with ${san} is stalemate`);
    },
    // in n of the starts the black king stands on an edge
    'pl-on-edge'(ctx, id, n, of) {
      const starts = ENDGAME_DATA[id].map(p => new Chess(p.fen));
      assert.deepEqual([starts.filter(c => onEdge(I(black(c)))).length, starts.length], [+n, +of]);
      ctx.contains(`In ${n} of the ${of} starts the king is on an edge already`);
    },
    // “From f6 your king protects the queen: Qg7 is mate with the black king on g8 or h8, Qf7 with it on f8”: the queen waits on
    // q; each move with the squares of the black king it mates on, together all the squares that king can get to
    'pl-mates-on'(ctx, wk, q, ...mates) {
      const at = bk => setUp({ [wk]: 'wK', [q]: 'wQ', [bk]: 'bK' }, 'w'), all = mates.flatMap(m => m.split(':')[1].split(','));
      for (const [san, on] of mates.map(m => m.split(':'))) for (const bk of on.split(',')) {
        const c = at(bk);
        assert.ok(!swapTurn(c).inCheck() && !S.kingMoves(wk).includes(bk), `no position with White to move: king on ${bk}`);
        const m = c.move(san);
        assert.ok(c.isCheckmate(), `${san} with the king on ${bk}`); assert.ok(S.kingMoves(wk).includes(m.to), `${wk} does not protect ${m.to}`);
      }
      same(roam(swapTurn(at(all[0]))), all);
      const [[first, on], [second, there]] = mates.map(m => { const [san, squares] = m.split(':'); return [san, list(squares.split(','), 'or')]; });
      ctx.contains(`From ${wk} your king protects the queen: ${first} is mate with the black king on ${on}, ${second} with it on ${there}`);
    },
    // “after 1.Qd4 you need at most 13”: the method of the page, which begins with this queen move, against every defence
    'pl-queen-method'(ctx, ...args) {
      const [chess, [to, n]] = open(ctx, args), [wk, q, bk] = ids(chess);
      assert.deepEqual(queenTo(wk, q, bk, null).map(N), [to]);
      assert.equal(queenFrom(wk, I(to), bk), +n);
      ctx.contains(`after 1.Q${to} you need at most ${n}, `);
    },
    // “after 1.Qg7 up to 16”: with another first move, more than this start's limit
    'pl-queen-larger'(ctx, ...args) {
      const [chess, [to, n]] = open(ctx, args), [wk, q, bk] = ids(chess);
      assert.ok(chess.moves({ square: N(q), verbose: true }).some(m => m.to === to));
      assert.ok(!queenTo(wk, q, bk, null).map(N).includes(to));
      assert.equal(queenFrom(wk, I(to), bk), +n); assert.ok(n > L.endgameLimit('kqk', toWin(chess)));
      ctx.contains(`, after 1.Q${to} up to ${n}.`);
    },
    // in n of the starts the method keeps the limit against every defence, White's king walking as well as it can
    'pl-queen-starts'(ctx, n, of) {
      const words = pageText(ctx.el);
      for (const step of QUEEN_STEPS) assert.ok(words.includes(step), `the method on the page has no “${step}”`);
      const kept = ENDGAME_DATA.kqk.filter(p => queenMethod(...ids(new Chess(p.fen))) <= L.endgameLimit('kqk', p.moves));
      assert.deepEqual([kept.length, ENDGAME_DATA.kqk.length], [+n, +of]);
      ctx.contains(`If your king wastes no move, the method keeps the limit in ${n} of the ${of} starts, whatever Black does`);
    },
    // “In “king f6, queen e4” the squares are one file and two ranks apart and have different colours, as after every
    // copied step”: so it is after every queen move of the line, and this pair is one of them
    'pl-pair'(ctx, k, q, ...moves) {
      const [chess, line] = game(ctx, moves), pairs = [];
      follow(chess, line, (m, _, now) => { if (m.color === 'w') pairs.push([black(now), m.to]); });
      assert.ok(pairs.some(pair => pair.join() === [k, q].join()), 'not a pair of this game');
      for (const [a, b] of pairs) { assert.deepEqual(delta(a, b), delta(k, q)); assert.ok(KNIGHT_ADJ[a].includes(b)); assert.notEqual(S.isLight(a), S.isLight(b)); }
      ctx.contains(`In “king ${k}, queen ${q}” the squares are ${delta(k, q)[0] === 1 ? 'one file and two ranks apart' : 'two files and one rank apart'} and have different colours, as after every copied step`);
    },

    // --------------------------------------------------------------------- king and rook
    // “the rook holds the fifth rank, and the black king has the three ranks beyond it”
    'pl-holds'(ctx, rank, n) {
      const chess = ctx.chess, r = S.rankIdx(at(chess, 'r'));
      assert.ok(S.rankIdx(at(chess, 'k')) < r && r < S.rankIdx(black(chess)));
      const ranks = [...new Set(roam(chess).map(S.rankIdx))].sort();
      assert.deepEqual(ranks, ALL.slice(0, 8).filter(i => i > r));
      assert.equal(ranks.length, +n);
      assert.equal(['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth'][r], rank);
      ctx.contains(`The rook holds the ${rank} rank, so the black king has only the ${numberWord(+n)} ranks beyond it`);
    },
    // the picture: the kings face each other, the arrow is a check, the squares White's king takes and
    // those left to the black king are marked in two ways
    'pl-facing-picture'(ctx, ...left) {
      const b = ctx.board, chess = new Chess(b.attrs['data-fen']), [{ from, to }] = arrowsOf(b), k = black(chess), wk = at(chess, 'k');
      assert.ok(facing(chess));
      const m = chess.move({ from, to });
      assert.ok(/\+/.test(m.san));
      same(kingSteps(chess), left);
      const kinds = kind => marksOf(b).filter(x => x.kind === kind).map(x => x.sq);
      same(kinds('hint'), left); same(kinds('path'), S.kingMoves(k).filter(sq => S.kingMoves(wk).includes(sq)));
      ctx.contains(`The kings face each other. Your king covers the shaded squares, so ${m.san} leaves only the ringed ones`);
    },
    // the table on this page has the rows of ROOK_ROWS, and the line, from the first position, follows it with every white move
    'pl-rook-table'(ctx, ...moves) {
      assert.deepEqual(tableRows(page(ctx.el)), ROOK_ROWS);
      const [chess, line] = game(ctx, moves);
      assert.equal(rookPlay(...ids(chess), true).length, tableMoves(...ids(chess)).length, 'the rook is on the best line already');
      follow(chess, line, (m, before) => { if (m.color === 'w') assert.ok(followsTable(m, before), `${m.san} does not follow the table`); });
      assert.ok(chess.isCheckmate());
      assert.equal(moves[0], '@1');
      ctx.contains('This win from the first position follows the table');
    },
    // tableHolds: the two statements about the table
    'pl-table-safe'(ctx) {
      assert.deepEqual(tableRows(page(ctx.el)), ROOK_ROWS); once('table', tableHolds);
      ctx.contains('Whatever Black replies, the table never loses the rook or gives stalemate');
    },
    'pl-table-between'(ctx) {
      assert.deepEqual(tableRows(page(ctx.el)), ROOK_ROWS); once('table', tableHolds);
      ctx.contains('With the table, the rook stands between the kings after every black move');
    },
    // in n of the starts the table, with the first move of the page, keeps the limit against the best defence, whichever
    // of the moves it allows White plays
    'pl-rook-starts'(ctx, n, of) {
      assert.deepEqual(tableRows(page(ctx.el)), ROOK_ROWS);
      const words = pageText(ctx.el);
      for (const step of ['Start by bringing the rook between the kings, to a safe square on the rank or file that leaves the black king the least room', 'With the rook on a rank, compare the kings’ squares before each move and play the first row that fits', 'If the rook holds a file, read files for ranks and ranks for files']) assert.ok(words.includes(step), `the page does not say “${step}”`);
      const kept = ENDGAME_DATA.krk.filter(p => rookGame(...ids(new Chess(p.fen)), true) <= L.endgameLimit('krk', p.moves));
      assert.deepEqual([kept.length, ENDGAME_DATA.krk.length], [+n, +of]);
      assert.ok(n > of / 2); assert.ok(words.includes('The table keeps the limit in most starts'));
      ctx.contains(`Against the best defence it keeps the limit in ${n} of the ${of} starts`);
    },
    // “The target is one win: mate within 10 moves”: the app counts an ending as done after one win within its
    // move limit, at any level of blindness
    'pl-one-win'(ctx, id) {
      const after = games => itemStatus({ games: () => games }, ['endgame', id]).done;
      assert.equal(after([]), false); assert.equal(after([{ kind: 'endgame', id, result: 'loss' }]), false);
      for (const blind of BLIND_LEVELS.keys()) assert.equal(after([{ kind: 'endgame', id, result: 'win', blind }]), true);
      ctx.contains(`The target is one win: ${id === 'kpk' ? 'promote' : 'mate'} within ${ENDGAMES[id].moveLimit} moves`);
    },
    // after White's move the black king has no square: these are taken by the rook
    'pl-rook-takes'(ctx, san, ...squares) {
      const chess = ctx.chess, m = chess.move(san);
      same(kingSteps(chess), []);
      for (const sq of squares) assert.ok(chess.attackers(sq, 'w').includes(m.to), `${m.to} does not attack ${sq}`);
      same(S.kingMoves(black(chess)).filter(sq => sq !== m.to), squares);
      assert.ok(S.kingMoves(at(chess, 'k')).includes(m.to), 'White’s king guards the rook');
      ctx.contains(`the rook covers ${list(squares)}, your king guards it, and there is no check`);
    },

    // --------------------------------------------------------------------- king and pawn
    // “the three squares two ranks ahead of the pawn, on and beside its file: d5, e5 and f5”
    'pl-three'(ctx, ...squares) {
      const p = I(at(ctx.chess, 'p'));
      assert.ok(R(p) <= 3); same(three(p).map(N), squares);
      ctx.contains(`Look at the three squares two ranks ahead of the pawn, on and beside its file: ${list(squares)}`);
    },
    // the king move goes to one of the three squares, and no other move gets there
    'pl-puts'(ctx, san) {
      const chess = ctx.chess, goals = three(I(at(chess, 'p'))).map(N);
      assert.deepEqual(chess.moves({ verbose: true }).filter(m => m.piece === 'k' && goals.includes(m.to)).map(m => m.san), [san]);
      ctx.contains(`Only ${san} wins, because it puts your king on one of them`);
    },
    // The three steps on the page leave one first move in every start, the only one that wins
    'pl-first-move'(ctx, n) {
      const starts = ENDGAME_DATA.kpk;
      assert.equal(starts.length, +n); hasPawnSteps(ctx.el);
      for (const { fen } of starts) {
        const good = new Chess(fen).moves({ verbose: true }).filter(m => m.promotion || toWin(new Chess(m.after, { skipValidation: true })) !== null);
        const [wk, p] = ids(new Chess(fen)), found = pawnStep(...ids(new Chess(fen)));
        assert.deepEqual(good.map(m => m.from + m.to), found.map(([k, q]) => (k === wk ? N(p) + N(q) : N(wk) + N(k))), fen);
        assert.equal(good.length, 1, fen);
      }
      ctx.contains(`In each of the ${n} starts exactly one first move wins, and these steps find it`);
    },
    // From every start with the pawn on the second to fifth rank, whatever Black answers: the steps keep the win
    // until White's king stands on one of the three squares, and no position comes back on the way
    'pl-keep-on'(ctx) {
      hasPawnSteps(ctx.el);
      const starts = ENDGAME_DATA.kpk.map(x => ids(new Chess(x.fen))).filter(([, p]) => R(p) <= 4), done = new Set(), now = new Set();
      const walk = (wk, p, bk) => {
        const id = (wk * 64 + p) * 64 + bk;
        assert.ok(!now.has(id), `goes round in a circle: Kw ${N(wk)}, pawn ${N(p)}, Kb ${N(bk)}`);
        if (done.has(id) || (three(p).includes(wk) && !runsAlone(wk, p, bk))) return;
        now.add(id);
        for (const [k, q] of pawnStep(wk, p, bk)) {
          if (R(q) === 7) { const c = setUp({ [N(k)]: 'wK', [N(q)]: 'wQ', [N(bk)]: 'bK' }, 'b'); assert.ok(!c.isStalemate() && !kingSteps(c).includes(N(q)), c.fen()); continue; }
          assert.ok(pawnWins('b', k, q, bk), `Kw ${N(wk)}, pawn ${N(p)}, Kb ${N(bk)}: the win goes with ${N(k)} ${N(q)}`);
          for (const b of NEXT[bk]) if (far(b, k) > 1 && !takesKing(q, b)) { assert.notEqual(b, q); walk(k, q, b); }
        }
        now.delete(id); done.add(id);
      };
      starts.forEach(start => walk(...start));
      assert.ok(starts.length > 20 && done.size > 100);
      ctx.contains('Repeat them until your king stands on one of the three squares. If the pawn starts on the second to fifth rank, you never lose the win on the way');
    },
    // “Kd4 and Kd5 come within one step of e5”: the nearest king moves, and one of the three squares
    'pl-equal-steps'(ctx, a, b, goal) {
      const [wk, p, bk] = ids(ctx.chess);
      assert.ok(!runsAlone(wk, p, bk)); assert.ok(three(p).includes(I(goal)));
      same(nearest(wk, p, bk).map(N), [a, b]);
      for (const k of [a, b]) assert.equal(far(I(k), I(goal)), 1);
      ctx.contains(`K${a} and K${b} come within one step of ${goal}`);
    },
    // “After Kd4 the black king faces yours from d6”
    'pl-can-face'(ctx, san, sq) {
      const [, p, bk] = ids(ctx.chess), k = I(san.slice(1));
      follow(ctx.chess, [san, `K${sq}`]);
      assert.ok(faces(k, p, bk)); assert.equal(I(sq), k + 16);
      ctx.contains(`After ${san} the black king faces yours from ${sq}`);
    },
    // every start of the pawn ending has its pawn on one of the files from b to g; the page says once that
    // its rules are for such pawns, and the rules below are checked for these
    'pl-scope'(ctx) {
      for (const { fen } of ENDGAME_DATA.kpk) assert.ok(bToG(I(at(new Chess(fen), 'p'))), fen);
      ctx.contains('The rules here are for pawns on the b- to g-files, as in every start');
    },
    // the picture: the marked squares are the three squares, and the arrow is a king move to one of them
    'pl-ahead-picture'(ctx, ...squares) {
      const b = ctx.board, map = fenToMap(b.attrs['data-fen']), sq = code => Object.keys(map).find(x => map[x] === code), p = sq('wP'), [{ from, to }] = arrowsOf(b);
      same(S.SQUARES.filter(x => S.rankIdx(x) === S.rankIdx(p) + 2 && Math.abs(S.fileIdx(x) - S.fileIdx(p)) <= 1), squares);
      same(marksOf(b).map(m => m.sq), squares);
      assert.equal(from, sq('wK')); assert.ok(S.kingMoves(from).includes(to) && squares.includes(to));
      same(three(I(p)).map(N), squares);
      ctx.contains(`The three squares for a pawn on ${p}`);
    },
    // after the line White's king stands on sq and guards every square the pawn still has to pass; whatever
    // Black does, the pawn goes on with every move until it promotes
    'pl-escort'(ctx, sq, ...moves) {
      const [chess, line] = game(ctx, moves);
      follow(chess, line);
      const p = at(chess, 'p'), way = S.SQUARES.filter(x => x[0] === p[0] && S.rankIdx(x) > S.rankIdx(p));
      assert.equal(at(chess, 'k'), sq);
      for (const x of way) assert.ok(S.kingMoves(sq).includes(x), x);
      const run = c => {   // Black to move
        for (const m of c.moves()) {
          const now = new Chess(c.fen()); now.move(m);
          const push = now.moves({ square: at(now, 'p'), verbose: true })[0];
          assert.ok(push, `${m} stops the pawn`);
          now.move(push.promotion ? push.san.replace(/=./, '=Q') : push.san);
          if (!push.promotion) { assert.ok(!now.isStalemate()); run(now); }
        }
      };
      run(chess);
      ctx.contains(`From ${sq} your king guards ${list(way)}, and the pawn goes through`);
    },
    // the kings face each other: “With Black to move, White wins; with White to move, it is a draw”
    'pl-turn'(ctx) {
      const chess = ctx.chess, other = swapTurn(chess), [w, b] = chess.turn() === 'w' ? [chess, other] : [other, chess];
      assert.equal(toWin(w), null); assert.notEqual(toWin(b), null);
      assert.ok(facing(chess));
      ctx.contains('The kings are on one file with one square between them (the opposition), and the side to move has to give way. With Black to move, White wins; with White to move, it is a draw');
    },
    // “With the pawn on e2 instead, you have a move to spare: e3 leaves Black to move”: the push gives the
    // position in words, with Black to move, and wins
    'pl-spare'(ctx, from, to) {
      const map = fenToMap(ctx.chess.fen()), p = at(ctx.chess, 'p');
      assert.equal(ctx.chess.turn(), 'w'); assert.equal(p, to);
      delete map[p];
      const chess = setUp({ ...map, [from]: 'wP' }, 'w');
      chess.move(to);
      assert.equal(chess.fen().split(' ')[0], ctx.chess.fen().split(' ')[0]); assert.equal(chess.turn(), 'b'); assert.notEqual(toWin(chess), null);
      ctx.contains(`With the pawn on ${from} instead, you have a move to spare: ${to} leaves Black to move`);
    },
    // “The pawn needs four moves to g8. The black king is five files and two ranks away and needs five”
    'pl-race'(ctx, moves, files, ranks) {
      const chess = ctx.chess, p = at(chess, 'p'), last = p[0] + '8', many = (n, what) => `${numberWord(n)} ${what}${n === 1 ? '' : 's'}`;
      assert.deepEqual([pawnMoves(p), ...delta(black(chess), last)], [+moves, +files, +ranks]);
      ctx.contains(`The pawn needs ${many(+moves, 'move')} to ${last}. The black king is ${many(+files, 'file')} and ${many(+ranks, 'rank')} away and needs ${numberWord(Math.max(+files, +ranks))}, the larger number`);
    },
    'pl-computer-holds'(ctx) {
      once('computer', computerHolds);
      ctx.contains('If you let the win go, it does not come back: the computer never gives a drawn position away');
    },

    // --------------------------------------------------------------------- the game page
    // “18 pieces of two kinds”: what stands on the board at the start with this starting position
    'pl-men'(ctx, setup, n, kinds) {
      const men = Object.values(fenToMap(GAME_SETUPS[setup].fen));
      assert.deepEqual([men.length, new Set(men.map(p => p[1])).size], [+n, +kinds]);
      ctx.contains(setup === 'full' ? `in a full game ${n} pieces of ${numberWord(+kinds)}` : `The board then holds ${n} pieces of ${numberWord(+kinds)} kinds`);
    },
    // with this starting position everything that is not a pawn is a king: at Dots only the two kings are hidden
    'pl-only-kings'(ctx, setup) {
      const men = Object.values(fenToMap(GAME_SETUPS[setup].fen)).filter(p => p[1] !== 'P');
      assert.deepEqual(men.sort(), ['bK', 'wK']);
      assert.ok(textOf(closest(ctx.el, n => n.tag === 'p')).includes(`the starting position “${GAME_SETUPS[setup].name}” and the level “${BLIND_LEVELS[1].name}”`));
      ctx.contains(`At “${BLIND_LEVELS[1].name}” you only have to know which two dots are the kings`);
    },
    // every ending starts with this many pieces, and the course has the endings before the game
    'pl-ending-men'(ctx, n) {
      for (const p of Object.values(ENDGAME_DATA).flat()) assert.equal(Object.keys(fenToMap(p.fen)).length, +n, p.fen);
      const kinds = STAGES.flatMap(st => st.items.map(([kind]) => kind));
      assert.ok(kinds.lastIndexOf('endgame') < kinds.indexOf('game')); assert.equal(kinds.filter(k => k === 'endgame').length, Object.keys(ENDGAMES).length);
      ctx.contains('If a whole game is too much, start with the endings, as the course does'); ctx.contains(`${list(Object.values(ENDGAMES).map(e => e.name))} have only ${numberWord(+n)} pieces each`);
    },
    // the numbers of computer levels, as on their buttons, with their names: “from 1, “First steps”, to 8, …”
    'pl-computer'(ctx, ...levels) {
      assert.deepEqual(levels.map(Number), [1, LEVELS.length]);
      ctx.contains(`from ${levels.map(n => `${n}, “${LEVELS[+n - 1].name}”`).join(', to ')}`);
    },
    // from this level on the computer searches at full strength, each level for longer than the one before
    'pl-full-strength'(ctx, n) {
      const secs = LEVELS.map(l => +(/^Full-strength search for about ([\d.]+) seconds a move\.$/.exec(l.desc)?.[1] ?? 0));
      assert.ok(secs.every((s, i) => (i < n - 1 ? s === 0 : s > (secs[i - 1] ?? 0))), secs.join(' '));
      ctx.contains(`From level ${n}, “${LEVELS[n - 1].name}”, upwards it plays at full strength, and each level thinks longer than the one before`);
    },
    // the table of the levels of blindness: its rows are these, and the app shows and hides just this
    'pl-levels'(ctx) {
      const rows = tableRows(ctx.el);
      assert.deepEqual(rows, [
        ['Full board', 'The board with all the pieces', 'Nothing'],
        ['Dots', 'White and black dots where the pieces stand', 'What each dot is'],
        ['Empty board', 'The squares, with the last move marked', 'Where every piece stands'],
        ['Move list only', 'The moves so far, but no board', 'The whole position'],
        ['Fully blind', 'Only the last move', 'The whole position and the moves'],
      ]);
      assert.deepEqual(all(ctx.el, x => x.tag === 'th').map(textOf).slice(0, 3), ['Level', 'On the screen', 'In your head']);
      assert.deepEqual(rows.map(r => r[0]), BLIND_LEVELS.map(b => b.name));
      ctx.whole(ctx.text);
      assert.deepEqual(BLIND_LEVELS.map((_, b) => { const v = L.viewFor(b); return [v.veil ? 'no board' : v.mode, v.moveList]; }),
        [['pieces', true], ['dots', true], ['blank', true], ['no board', true], ['no board', false]]);
      assert.match(PLAY_JS(), /if \(last\) board\.setLastMove\(last\.from, last\.to\);/);
    },
    // the target of the blind games: a win counts with every starting position, at this level of blindness and above
    'pl-any-setup'(ctx) {
      const done = g => itemStatus({ games: () => [{ kind: 'game', result: 'win', ...g }] }, ['game', 'blind']).done;
      for (const setup of Object.keys(GAME_SETUPS)) for (const blind of BLIND_LEVELS.keys()) assert.equal(done({ setup, id: setup, blind }), blind >= 3, `${setup} ${blind}`);
      ctx.contains('with any of the four starting positions');
    },
    // the picture: a game at Dots after these moves, the last move marked, and where the kings stand
    'pl-dots-picture'(ctx, setup, moves) {
      const b = ctx.board, chess = follow(new Chess(GAME_SETUPS[setup].fen), moves.split(',')), last = chess.history({ verbose: true }).at(-1);
      assert.equal(b.attrs['data-mode'], 'dots');
      assert.equal(b.attrs['data-fen'].split(' ')[0], chess.fen().split(' ')[0]);
      assert.deepEqual(marksOf(b).map(m => [m.sq, m.kind]), [[last.from, 'last'], [last.to, 'last']]);
      assert.deepEqual([at(chess, 'k'), black(chess), last.color], ['e1', 'e8', 'b']);
      ctx.contains(`A game at “${BLIND_LEVELS[1].name}”. Black’s last move went from ${last.from} to ${last.to}, and the kings still stand on e1 and e8`);
    },
    // while a board is shown, a move can be made by clicking the two squares
    'pl-click'(ctx) {
      for (const b of BLIND_LEVELS.keys()) assert.equal(L.viewFor(b).clickable, !L.viewFor(b).veil);
      ctx.contains('As long as a board is shown, you can click the square of the piece and then the square it goes to');
    },
    // after the computer's move, which is spoken, the cursor is back in the move box (not on a touch screen)
    'pl-cursor'(ctx) {
      assert.match(PLAY_JS(), /say\(announcement\(g, ply\)\); if \(asked\) revealEntry\(\); focusInput\(\); \}/);
      assert.match(PLAY_JS(), /if \(coarse\(\) && document\.activeElement !== els\.input\) return;/);
      ctx.contains('On a laptop or desktop the cursor is back in the move box after every reply');
    },
    // the button Speak is hidden where the browser cannot listen, and listens for one move at a time
    'pl-speak'(ctx) {
      assert.match(PLAY_JS(), /listen = speech\.canListen\(\);/); assert.match(PLAY_JS(), /els\.mic\.hidden = !listen;/);
      assert.match(sourceText('src/lib/speech.js'), /recog\.continuous = false;/);
      ctx.contains('If your browser can recognize speech, there is also a button named Speak'); ctx.contains('Press it before each move and say the move');
    },
    // an unfinished game is kept, and the setup offers to go on with it
    'pl-resume'(ctx) {
      // stored as play.current, by itself or through the helper save()
      assert.ok(/store\.setPref\('play\.current', snapshotOf\(\w+\)\)/.test(PLAY_JS()) || (/function save\((\w+)\) \{ store\.setPref\('play\.current', \1\);/.test(PLAY_JS()) && /function persist\(\) \{[^}]*\bsave\(snapshotOf\(\w+\)\);/.test(PLAY_JS())),
        'src/views/play.js no longer stores the unfinished game (play.current) where this check looks. If the sentence is still true, bring the check in test/claims/play.mjs up to date');
      assert.match(PLAY_JS(), /els\.resumeGo\.addEventListener\('click', resumeGame\);/); assert.match(PLAY_JS(), /els\.resume\.hidden = !s;/);
      ctx.contains('If you get tired, stop: the page keeps an unfinished game, and Resume takes you back to it');
    },
    // a typed move that is not legal is counted, and it is still the player's turn
    'pl-counted'(ctx) {
      assert.match(PLAY_JS(), /if \(res\.code === 'illegal'\) \{ g\.counters\.illegal\+\+/);
      assert.match(PLAY_JS(), /\['Illegal tries', String\(c\.illegal\)\]/);
      ctx.contains('If you type a move that is not legal, it is still your turn, and the result counts it under “Illegal tries”');
    },
    // The answer to a move that cannot be played, in a game with this starting position after these moves:
    // the reason, up to Empty board. Black's last move took White's pawn on the file of the move typed.
    'pl-refused'(ctx, setup, moves, typed) {
      const chess = follow(new Chess(GAME_SETUPS[setup].fen), moves.split(',')), res = parseMove(chess, typed), last = chess.history({ verbose: true }).at(-1);
      assert.equal(res.code, 'illegal');
      assert.deepEqual([last.color, last.captured, last.to[0]], ['b', 'p', typed[0]]);
      for (const b of BLIND_LEVELS.keys()) assert.equal(L.refusalText(res, { blind: b }).text === res.message, b <= 2, `level ${b}`);
      ctx.contains(`Suppose that in “${GAME_SETUPS[setup].name}”, after ${numbered(moves.split(','))}, you type ${typed}. The answer is “${res.message}”`);
    },
    // the player's pawns after these moves, from the a-file to the h-file, and the one that is gone: Black took it with the last move
    'pl-pawns-left'(ctx, setup, moves, ...squares) {
      const chess = follow(new Chess(GAME_SETUPS[setup].fen), moves.split(',')), last = chess.history({ verbose: true }).at(-1);
      const pawns = chess.findPiece({ type: 'p', color: 'w' }).sort();
      assert.deepEqual(pawns, squares); assert.equal(pawns.length, 7);
      assert.deepEqual([last.color, last.captured], ['b', 'p']); assert.ok(!pawns.some(sq => sq[0] === last.to[0]));
      ctx.contains(`Say your pawns from the a-file to the h-file: ${squares.join(', ')}. The pawn on ${last.to} is missing, because Black took it with the last move`);
    },
    // from Move list only on, the answer to a move that is not legal tells the reason of none of these
    'pl-refused-blind'(ctx) {
      const tries = [[new Chess(), 'Bc4'], [new Chess(), 'Nd4'], [new Chess(), 'exd5'], [new Chess('4k3/8/8/8/8/8/4r3/4K2R w K - 0 1'), 'Rh8'],
        [new Chess('4k3/8/8/8/4r3/8/8/4K2R w K - 0 1'), 'O-O'], [new Chess('4k3/8/8/8/4r3/8/8/4K2R w K - 0 1'), 'Rh2'], [new Chess('4k3/4r3/8/8/8/8/4N3/4K3 w - - 0 1'), 'Nf4']];
      const answers = new Set();
      for (const [chess, typed] of tries) {
        const res = parseMove(chess, typed);
        assert.equal(res.code, 'illegal', typed);
        for (const b of BLIND_LEVELS.keys()) {
          const { text, full } = L.refusalText(res, { blind: b, inCheck: chess.inCheck() });
          assert.equal(text === res.message, b < 3, `${typed} at level ${b}`); assert.equal(full, b < 3 ? null : res.message);
          if (b >= 3) answers.add(text);
        }
      }
      assert.deepEqual([...answers].sort(), ['That move isn’t legal here.', 'That move isn’t legal here. You are in check.']);
      ctx.contains(`At “${BLIND_LEVELS[3].name}” and “${BLIND_LEVELS[4].name}” the answer does not give the reason`);
    },
    // the button Explain, there from Move list only on, gives the reason of the refused move
    'pl-explain'(ctx) {
      const res = parseMove(new Chess(), 'Bc4');
      for (const b of BLIND_LEVELS.keys()) { assert.equal(L.aidsFor(b).explain, b >= 3); assert.equal(L.refusalText(res, { blind: b }).full, b >= 3 ? res.message : null); }
      ctx.contains('If you still do not find the mistake, press Explain, which gives the reason');
    },
    // the board check: on at the start, after every tenth move, from Empty board up, about the square of one of the player's pieces
    'pl-board-check'(ctx) {
      assert.match(PLAY_JS(), /const QUIZ_EVERY = 10;/); assert.match(PLAY_JS(), /quiz: p\['play\.quiz'\] !== false,/);
      assert.match(PLAY_JS(), /g\.blind < 2[^\n]*return false/);
      for (const { fen } of Object.values(GAME_SETUPS)) for (const side of ['w', 'b']) for (let i = 0; i < 20; i++) {
        const q = L.quizQuestion(fen, side, { rng: () => i / 20 });
        assert.match(q.text, /^Where is (your|one of your) /); for (const sq of q.squares) assert.equal(new Chess(fen).get(sq).color, side);
      }
      ctx.says(`Leave “Board check every 10 moves” on: from “${BLIND_LEVELS[2].name}” upwards the app then asks where one of your pieces stands`,
        `In a game at “${BLIND_LEVELS[2].name}” or harder, the app also stops every ten moves and asks you where one of your pieces stands, unless you switch “Board check every 10 moves” off before you start`);
    },
    // how long Peek shows the board
    'pl-peek'(ctx, seconds) { assert.equal(+/const PEEK_MS = (\d+);/.exec(PLAY_JS())[1] / 1000, +seconds); ctx.contains(`Peek shows the board for ${seconds} seconds`); },
    // My pieces and All pieces open a list: each piece with its square, for the player's side or for both
    'pl-lists'(ctx) {
      assert.match(PLAY_JS(), /const pl = pieceList\(g\.chess\.fen\(\)\)/);
      for (const { fen } of Object.values(GAME_SETUPS)) {
        const pl = pieceList(fen), all = Object.entries(fenToMap(fen)).map(([sq, p]) => p[0] + (p[1] === 'P' ? '' : p[1]) + sq);
        same(['w', 'b'].flatMap(c => pl[c].map(x => c + x)), all);
      }
      ctx.contains('My pieces and All pieces list the pieces with their squares');
    },
  };

  const rules = {
    // she gives no check, is not next to the king, and wherever White's king stands, the black king's next
    // step leaves it on its side of her file and of her rank
    'pl-queen-safe'() {
      for (const k of ALL) for (const q of KNIGHT_ADJ[N(k)].map(I)) {
        assert.ok(!REACH.q[q].has(k) && far(q, k) > 1);
        for (const wk of ALL) {
          if (wk === q || far(wk, k) < 2) continue;
          for (const to of flights('q', wk, q, k)) for (const g of [F, R]) assert.equal(Math.sign(g(to) - g(q)), Math.sign(g(k) - g(q)), `${N(wk)} ${N(q)} ${N(k)}-${N(to)}`);
          if ((k * 64 + wk) % 37 === 0) sameAsChess('q', wk, q, k);
        }
      }
    },
    'pl-queen-corner'() {
      let n = 0;
      for (const c of CORNERS) for (const q of KNIGHT_ADJ[c]) for (const wk of S.SQUARES) {
        if (wk === q || wk === c || S.kingMoves(c).includes(wk)) continue;
        assert.ok(setUp({ [wk]: 'wK', [q]: 'wQ', [c]: 'bK' }, 'b').isStalemate(), `${wk} ${q} ${c}`); n++;
      }
      assert.ok(n > 400);
    },
    // both ways along a file; ranks and files are alike on a board without pawns
    'pl-rook-facing'() {
      let mates = 0;
      for (const wk of ALL) for (const d of [-16, 16]) {
        const bk = wk + d;
        if (bk < 0 || bk > 63) continue;
        for (const x of ALL) {
          if (R(x) !== R(bk) || far(x, bk) < 2) continue;
          assert.ok(hits('r', wk, x, bk));
          const to = flights('r', wk, x, bk);
          for (const t of to) assert.equal(R(t) - R(bk), Math.sign(d));
          assert.equal(to.length === 0, R(bk) === 0 || R(bk) === 7);
          if (!to.length) mates++;
          if (x % 5 === 0) sameAsChess('r', wk, x, bk);
        }
      }
      assert.ok(mates > 50);
    },
    'pl-rook-corner'() {
      let corner = 0;
      for (const bk of ALL) for (const wk of ALL) for (const x of ALL) {
        if (wk === x || wk === bk || x === bk || far(wk, bk) < 2) continue;
        if (!hits('r', wk, x, bk) && !flights('r', wk, x, bk).length) { assert.ok(isCorner(bk), `${N(wk)} ${N(x)} ${N(bk)}`); corner++; }
        if ((bk * 4096 + wk * 64 + x) % 911 === 0) sameAsChess('r', wk, x, bk);
      }
      assert.ok(corner > 20);
    },
    // The pawn on a file from b to g (pl-scope), on the second to fifth rank, and White's king on one of the three
    // squares: a win, except when Black can take the pawn with his move
    'pl-pawn-three'() {
      pawnRule(({ wk, p }) => bToG(p) && R(p) <= 4 && three(p).includes(wk), ({ wk, p, bk }, turn) => turn === 'w' || far(bk, p) > 1 || far(wk, p) === 1);
    },
    // the kings facing each other, White's on any rank ahead of the pawn, Black to move
    'pl-pawn-face'() { pawnRule(({ wk, p, bk }, turn) => turn === 'b' && bToG(p) && R(wk) > R(p) && bk === wk + 16, () => true); },
    // from such a position: the black king goes straight back, and White's follows it; or it goes to another
    // file while the pawn is on the file of White's king, and that king goes diagonally forward on the other side
    'pl-pawn-round'() {
      const n = { back: 0, aside: 0 };
      pawnPositions('b', ({ wk, p, bk }) => {
        if (!bToG(p) || R(wk) <= R(p) || bk !== wk + 16) return;
        for (const to of NEXT[bk]) {
          if (far(to, wk) < 2 || takesKing(p, to)) continue;
          const side = F(to) - F(bk), k = wk + 8 - side;
          if (side && F(wk) !== F(p)) continue;
          assert.ok(far(k, wk) === 1 && far(k, to) > 1 && pawnWins('b', k, p, to), `Kw ${N(wk)}, pawn ${N(p)}, Kb ${N(bk)}-${N(to)}`);
          n[side ? 'aside' : 'back']++;
        }
      });
      assert.ok(n.back > 100 && n.aside > 100);
    },
    // any file, White's king not in front of the pawn. The pawn goes on with every move and reaches the last rank:
    // wherever the black king goes, it does not come next to the pawn or in front of it. And White wins, the pawn
    // not yet on the seventh rank: from there a queen can give stalemate at once
    'pl-pawn-race'() {
      let n = 0;
      for (let p = 8; p < 56; p++) for (const bk of ALL) {
        if (bk === p || far(bk, 56 + F(p)) <= pawnMoves(N(p))) continue;
        assert.ok(!(F(bk) === F(p) && bk > p)); n++;
        for (let q = p, where = new Set([bk]); q < 56;) {
          q += R(q) === 1 ? 16 : 8;
          assert.ok(![...where].some(b => far(b, q) <= 1), `pawn ${N(p)}, king ${N(bk)}: stopped on ${N(q)}`);
          where = new Set([...where].flatMap(b => NEXT[b]));
        }
      }
      assert.ok(n > 1000);
      pawnRule(({ wk, p, bk }, turn) => turn === 'w' && R(p) < 6 && runsAlone(wk, p, bk), () => true);
    },
  };
  for (const [name, check] of Object.entries(rules)) rules[name] = () => once(name, check);

  const ruleText = {
    'pl-queen-safe': ['Look for squares a knight’s move from the black king. There the queen gives no check and cannot be taken, and the king cannot cross her file or her rank'],
    'pl-queen-corner': ['is stalemate, as always when the queen is a knight’s move from a king in the corner'],
    'pl-rook-facing': ['When the kings face each other like this, a safe check from the side leaves the black king only squares one rank further back. On the edge there is none, and the check is mate'],
    'pl-rook-corner': ['In this ending, stalemate is only possible when the black king is in a corner'],
    'pl-pawn-three': ['With a pawn on the fifth or sixth rank, the three squares are only one rank ahead. With a pawn on the second to fifth rank, a king on one of them wins, whoever is to move, unless the black king can take the pawn at once'],
    'pl-pawn-face': ['With your king ahead of the pawn, the kings facing each other and Black to move, you always win'],
    'pl-pawn-round': ['If the black king goes straight back, follow it. If it steps aside and the pawn is on your king’s file, go forward on the other side'],
    'pl-pawn-race': ['With you to move on a free file, the pawn gets there alone if the black king needs more moves'],
  };

  return { claims, rules, ruleText };
};
