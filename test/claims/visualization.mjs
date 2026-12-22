// Claims of site/text/learn/visualization.html, about a line of moves given by data-line.
export default ({ assert, Chess, S, STAGES, OPENINGS, marksOf, colorOf, sanCore, closest, lineOf, listOf, nameOn, SIDE, all, textOf, numberWord }) => {
  const VALUE = { n: 3, b: 3, r: 5, q: 9 };
  const line = ctx => { const at = closest(ctx.el, n => 'data-line' in n.attrs); assert.ok(at, 'no data-line around it'); return lineOf(at); };
  // a capture that is not taken back
  const free = (c, m) => { c.move(m); const back = c.attackers(m.to, c.turn()); c.undo(); return !back.length; };
  return {
    claims: {
      // the line begins like the openings of this name
      'line-of'(ctx, name) {
        const t = name.replace(/_/g, ' '), moves = line(ctx).slice(0, 5);
        assert.ok(OPENINGS.some(o => o.name.startsWith(t) && moves.every((m, i) => o.moves[i] === m)), `no ${t} begins ${moves.join(' ')}`);
        ctx.contains(t);
      },
      // “White planned it up to 5.Nxe5 and counted a pawn won.”: what each side has taken up to this move of the line
      'vz-counted'(ctx, san) {
        const c = new Chess(), moves = line(ctx).slice(0, line(ctx).indexOf(san) + 1), won = { w: 0, b: 0 }, value = { ...VALUE, p: 1 };
        assert.ok(moves.length, `${san} is not in the line`);
        for (const m of moves) { const x = c.move(m); if (x.captured) won[x.color] += value[x.captured]; }
        assert.ok(won.w - won.b === 1 && moves.length % 2, `White has won ${won.w - won.b}`);
        ctx.whole(`White planned it up to ${(moves.length + 1) / 2}.${san} and counted a pawn won.`);
      },
      // the position before a capture of the line: “The position White had to see before taking on c6.”
      'vz-before'(ctx, sq) {
        const board = ctx.board.attrs['data-fen'], moves = lineOf(closest(ctx.board, n => n.tag === 'section' && all(n, x => 'data-line' in x.attrs).length) && all(closest(ctx.board, n => n.tag === 'section'), x => 'data-line' in x.attrs)[0]), c = new Chess(), seen = moves.map(m => c.move(m));
        const at = seen.findIndex(m => m.captured && m.to === sq); assert.ok(at >= 0, `the line has no capture on ${sq}`);
        assert.equal(seen.at(-1).after.split(' ')[0], board.split(' ')[0], 'the board does not show the end of the line');
        ctx.whole(`The position ${SIDE[seen[at].color]} had to see before taking on ${sq}.`);
      },
      // “White to move: win at least a piece.”, after the line above it
      'vz-to-win'(ctx) {
        const section = closest(ctx.el, n => n.tag === 'section'), [given, full] = all(section, n => 'data-line' in n.attrs).map(lineOf), c = new Chess(); given.forEach(m => c.move(m));
        assert.equal(full.length, given.length + 1); ctx.whole(`${SIDE[c.turn()]} to move: win at least a piece.`);
      },
      // “6.Qf3, in words: queen to f3”: the last move of the line
      'vz-in-words'(ctx) {
        const moves = line(ctx), c = new Chess(); let last; for (const m of moves) last = c.move(m);
        assert.ok(moves.length % 2 && !last.captured && !/[+#=O]/.test(last.san)); ctx.whole(`${(moves.length + 1) / 2}.${last.san}, in words: ${nameOn(c, last.to)} to ${last.to}.`);
      },
      // “A ten-minute routine”: the minutes in the points of the list
      'vz-routine'(ctx) {
        const words = [...Array(20).keys()].map(numberWord), parts = all(closest(ctx.el, n => n.tag === 'section'), n => n.tag === 'li').map(li => /^(\w+) minutes of /.exec(textOf(li))?.[1].toLowerCase());
        const sum = parts.reduce((n, w) => n + words.indexOf(w), 0); assert.ok(parts.length > 1 && parts.every(w => words.includes(w)), 'a point of the list does not begin with its minutes');
        ctx.whole(`A ${numberWord(sum)}-minute routine`);
      },
      // a move of the line went from this square to that one: "came dxc6 d7 c6"
      came(ctx, san, from, to) {
        const c = new Chess(), all = line(ctx).map(m => c.move(m));
        const m = all.find(m => sanCore(m.san) === san && m.from === from && m.to === to), name = m && nameOn(new Chess(m.after), to);
        assert.ok(m, `${san} did not go from ${from} to ${to}`);
        ctx.says(`The ${name} on ${to} came from ${from}`, `the ${name} goes from ${from} to ${to} in one move`);
      },
      // "White can’t save both": after every move of the side to move, one of these squares can be taken for nothing
      regains(ctx, ...squares) {
        const c = ctx.chess;
        for (const r of c.moves()) {
          c.move(r);
          assert.ok(c.moves({ verbose: true }).some(m => m.captured && squares.includes(m.to) && free(c, m)), `${r} saves everything`);
          c.undo();
        }
        assert.equal(squares.length, 2);
        ctx.contains(`and ${SIDE[c.turn()]} can’t save both`);
      },
      // "Whatever Black answers costs at least a piece": after every answer a piece can be taken for nothing
      'costs-piece'(ctx) {
        const c = ctx.chess;
        for (const r of c.moves()) {
          c.move(r);
          assert.ok(c.moves({ verbose: true }).some(m => VALUE[m.captured] >= 3 && free(c, m)), `${r} loses nothing`);
          c.undo();
        }
        ctx.contains(`${SIDE[c.turn()]} loses at least a piece, whatever the reply.`);
      },
      // all the squares between two others are named
      'between-all'(ctx, a, b, ...squares) { assert.deepEqual([...S.between(a, b)].sort(), [...squares].sort()); const c = ctx.chess; assert.ok(squares.every(sq => !c.get(sq)), 'not all of them are empty'); ctx.contains(`From ${a} the ${nameOn(c, a)} attacks the ${nameOn(c, b)} on ${b}, because all the squares between them are empty: ${listOf(squares)}.`); },
      'last-stage'(ctx, name) { assert.equal(STAGES.at(-1).name, name.replace(/_/g, ' ')); ctx.contains(`The last one, ${name.replace(/_/g, ' ')},`); },
      // the rings on the board are on the enemy pieces that the piece on this square attacks
      'rings-attacked'(ctx, from) {
        const c = ctx.chess, by = colorOf(c, from), rings = marksOf(ctx.board).filter(m => m.kind === 'hint').map(m => m.sq);
        const hit = S.SQUARES.filter(sq => c.get(sq) && colorOf(c, sq) !== by && c.attackers(sq, by).includes(from));
        assert.ok(rings.length);
        for (const sq of rings) assert.ok(hit.includes(sq), `${from} does not attack ${sq}`);
      },
    },
  };
};
