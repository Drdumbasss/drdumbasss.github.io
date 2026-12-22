// Pure helpers for the Puzzles view (src/views/puzzles.js). No DOM: everything here also runs
// in Node tests. Puzzles follow the schema of src/data/puzzles.json (ARCHITECTURE.md, "Data").
//
//   new Solver(puzzle)            walks a puzzle's tree as the learner plays
//     .classify(move)             what a move would be, without playing it ('tree', 'mate', 'alt',
//                                 'wrong', 'illegal', 'done')
//     .play(move)                 play the learner's move (and the defender's reply) if it is accepted
//     .expected()                 the move the hints and "Show solution" use at this point
//     .reveal()                   play the rest of the solution
//   resolveSan(chess, san)        a SAN from the data -> the legal chess.js move (suffixes ignored)
//   fenAfter(fen, uci)            the FEN after a legal move, without chess.js
//   refutation(after, k, last)    how the defender meets a move that does not force mate in time
//   wrongFeedback(result, side)   what to say about a rejected legal move
//   hintText(chess, move, level)  level 1: which piece type moves; level 2: from which square
//   usable(p) / playable(p)       cheap check when a set is listed / full check when it is opened
//   solvedIn(list, solved)        how many puzzles of a set are solved (only ids still in the set)
//   checkPuzzle(puzzle, setId)    every problem with one puzzle (used by the tests)
//
// Moves given to the Solver are { from, to, promotion? } (what parseMove and click-to-move
// produce). They are matched to the tree by from/to/promotion of the legal moves, so a missing
// or extra '+'/'#' in the data or the input never matters.
//
// Mate goals accept more than the tree: any checkmate at any point, and any move that forces mate
// in the moves left: one after which no reply of the defender stops the mate (each reply checked
// with the engine's exhaustive mateMoves). After such an 'alt' move the defender answers with the
// reply that holds out longest, and the puzzle goes on without the tree: every later move is
// checked by the engine the same way. When a reply does stop the mate, it is what the learner is
// told (refutation). This runs while the learner waits, so it avoids chess.js move lists, which
// build the SAN and the FENs of every legal move: the engine lists the moves and fenAfter plays them.
import { Chess } from 'chess.js';
import { sanToWords } from '../lib/movetext.js';
import { mateMoves, legalMovesUci } from '../lib/engine.js';

export const SET_IDS = ['patterns', 'mate1', 'mate2', 'traps', 'games'];
export const TITLED_SETS = ['patterns', 'traps', 'games'];
export const GOALS = ['mate1', 'mate2', 'mate3', 'win'];
export const STANDARD_START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

const SIDE = { w: 'White', b: 'Black' };
const OTHER = { w: 'b', b: 'w' };
const NAME = { k: 'king', q: 'queen', r: 'rook', b: 'bishop', n: 'knight', p: 'pawn' };
const PLURAL = { k: 'kings', q: 'queens', r: 'rooks', b: 'bishops', n: 'knights', p: 'pawns' };
const VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const WORDS = ['no', 'one', 'two', 'three'];
const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);

// ---------------------------------------------------------------------------- goals and sides

export function mateIn(goal) {
  const m = /^mate([1-9])$/.exec(String(goal || ''));
  return m ? +m[1] : null;
}
export const sideOf = fen => (String(fen || '').trim().split(/\s+/)[1] === 'b' ? 'b' : 'w');
export const sideName = c => SIDE[c] || 'White';
export const otherSide = c => OTHER[c] || 'b';

// 'White to play and mate in 2' / 'Black to play and win'. With movesLeft (mate goals), the
// remaining count after some correct moves: 'White to play and mate in 1'.
export function goalText(goal, side, movesLeft) {
  const n = mateIn(goal);
  const who = sideName(side);
  if (n) return `${who} to play and mate in ${movesLeft ?? n}`;
  return `${who} to play and win`;
}
export function goalShort(goal) {
  const n = mateIn(goal);
  return n ? `Mate in ${n}` : 'Win';
}

// ---------------------------------------------------------------------------- moves

// SAN without check, mate and annotation marks; 0-0 written as O-O.
export function stripSan(san) {
  return String(san ?? '').trim()
    .replace(/\s*(?:e\.p\.|ep)$/i, '')
    .replace(/[+#!?]+$/, '')
    .replace(/^0-0-0$/, 'O-O-O').replace(/^0-0$/, 'O-O');
}

export const sameMove = (a, b) => !!a && !!b && a.from === b.from && a.to === b.to && (a.promotion || '') === (b.promotion || '');

// A SAN from the data -> the matching legal chess.js move in chess's position, or null. `legal`
// (optional): chess.moves({ verbose: true }) for that position, when the caller already has it.
export function resolveSan(chess, san, legal = null) {
  if (typeof san !== 'string' || !san.trim()) return null;
  if (!legal) { try { legal = chess.moves({ verbose: true }); } catch { return null; } }
  const want = stripSan(san);
  const hit = legal.find(m => stripSan(m.san) === want);
  if (hit) return hit;
  // Over- or under-disambiguated SAN (Nbd7 for Nd7) and other spellings chess.js accepts.
  try {
    const c = new Chess(chess.fen());
    const m = c.move(san.trim());
    return legal.find(x => sameMove(x, m)) || null;
  } catch { return null; }
}

// The legal move a { from, to, promotion? } stands for (a promotion with no piece is a queen).
export function legalMove(chess, move, legal = null) {
  if (!move || !move.from || !move.to) return null;
  const cands = (legal || chess.moves({ verbose: true })).filter(m => m.from === move.from && m.to === move.to);
  if (!cands.length) return null;
  if (cands.some(m => m.promotion)) return cands.find(m => m.promotion === (move.promotion || 'q')) || null;
  return cands[0];
}

// Entries of one tree level that resolve to legal moves: [{ key, move, child }].
export function nodeMoves(chess, tree, legal = null) {
  if (!isObj(tree)) return [];
  const out = [];
  for (const [key, child] of Object.entries(tree)) {
    if (!legal) { try { legal = chess.moves({ verbose: true }); } catch { return []; } }
    const move = resolveSan(chess, key, legal);
    if (move) out.push({ key, move, child: isObj(child) ? child : {} });
  }
  return out;
}

// One of the defender's moves after a check that is not mate, to explain how it escapes:
// a king move first, then a capture, then anything (a block).
export function escapeMove(chessAfter) {
  const moves = chessAfter.moves({ verbose: true });
  return moves.find(m => m.piece === 'k' && !m.captured) || moves.find(m => m.piece === 'k')
    || moves.find(m => m.captured) || moves[0] || null;
}

const fromUci = u => ({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] || undefined });

// Every first move that forces mate in at most k moves (UCI), from the engine. [] if unknown.
// The results are kept for the positions used most recently (the oldest one goes first).
const mateCache = new Map();
const MATE_CACHE_SIZE = 1000;
export function forcedMates(fen, k) {
  if (!(k >= 1 && k <= 3)) return [];
  const key = `${k} ${fen}`;
  let r = mateCache.get(key);
  if (r) mateCache.delete(key);
  else {
    try { r = mateMoves(fen, k) || []; } catch { r = []; }
    if (mateCache.size >= MATE_CACHE_SIZE) mateCache.delete(mateCache.keys().next().value);
  }
  mateCache.set(key, r);
  return r;
}

// ---------------------------------------------------------------------------- positions

const FILE_LETTERS = 'abcdefgh';
const sqIndex = sq => (8 - +sq[1]) * 8 + FILE_LETTERS.indexOf(sq[0]);   // a8 = 0 … h1 = 63
function squaresOf(placement) {
  const out = [];
  for (const ch of placement) {
    if (ch === '/') continue;
    if (ch >= '1' && ch <= '8') for (let i = +ch; i > 0; i--) out.push('');
    else out.push(ch);
  }
  return out;
}

// The FEN after a legal move in UCI ('e2e4', 'e7e8q'; castling as the king's move, 'e1g1'), worked
// out from the FEN alone: chess.js builds every legal move with its SAN and FENs to play one. The
// en passant square is given after every double pawn step (chess.js leaves it out when no pawn
// can take): the same position, and the engine and chess.js read it the same way.
export function fenAfter(fen, uci) {
  const [placement, turn, castling = '-', , half = '0', full = '1'] = String(fen).trim().split(/\s+/);
  const b = squaresOf(placement);
  const from = uci.slice(0, 2), to = uci.slice(2, 4), promo = uci[4];
  const f = sqIndex(from), t = sqIndex(to), piece = b[f], type = piece.toLowerCase(), white = piece !== type;
  let taken = b[t];
  if (type === 'p' && from[0] !== to[0] && !taken) {   // en passant: the pawn beside the one moving
    const e = sqIndex(to[0] + from[1]);
    taken = b[e];
    b[e] = '';
  }
  b[t] = promo ? (white ? promo.toUpperCase() : promo.toLowerCase()) : piece;
  b[f] = '';
  const df = FILE_LETTERS.indexOf(to[0]) - FILE_LETTERS.indexOf(from[0]);
  if (type === 'k' && Math.abs(df) === 2) {   // castling: the rook jumps over the king
    const r = sqIndex((df > 0 ? 'h' : 'a') + from[1]), rt = sqIndex((df > 0 ? 'f' : 'd') + from[1]);
    b[rt] = b[r];
    b[r] = '';
  }
  let rights = castling === '-' ? '' : castling;
  if (type === 'k') rights = rights.replace(white ? /[KQ]/g : /[kq]/g, '');
  for (const sq of [from, to]) rights = rights.replace({ a1: 'Q', h1: 'K', a8: 'q', h8: 'k' }[sq] || '_', '');
  const ep = type === 'p' && Math.abs(+to[1] - +from[1]) === 2 ? `${from[0]}${(+from[1] + +to[1]) / 2}` : '-';
  const rows = [];
  for (let r = 0; r < 8; r++) {
    let row = '', empty = 0;
    for (const p of b.slice(r * 8, r * 8 + 8)) {
      if (!p) { empty++; continue; }
      if (empty) { row += empty; empty = 0; }
      row += p;
    }
    rows.push(row + (empty || ''));
  }
  const halfmove = type === 'p' || taken ? 0 : (parseInt(half, 10) || 0) + 1;
  const fullmove = (parseInt(full, 10) || 1) + (turn === 'b' ? 1 : 0);
  return `${rows.join('/')} ${turn === 'b' ? 'w' : 'b'} ${rights || '-'} ${ep} ${halfmove} ${fullmove}`;
}

// The legal moves of the side to move in fen, each with the position after it and how the game
// stands then: [{ uci, from, to, piece, captured, fen, mate, draw }]. mate: the move mates; draw:
// the game is drawn after it (stalemate, too little material to mate, or the fifty-move rule, as
// chess.js counts them).
function movesWithResults(fen) {
  const b = squaresOf(fen.split(' ')[0]);
  return legalMovesUci(fen).map(uci => {
    const from = uci.slice(0, 2), to = uci.slice(2, 4), piece = b[sqIndex(from)].toLowerCase();
    let captured = b[sqIndex(to)].toLowerCase() || undefined;
    if (!captured && piece === 'p' && from[0] !== to[0]) captured = 'p';
    const next = fenAfter(fen, uci);
    let mate = false, draw = false;
    if (!legalMovesUci(next).length) {
      mate = new Chess(next).inCheck();
      draw = !mate;
    } else {
      const [placement, , , , half] = next.split(' ');
      draw = +half >= 100 || (!/[pqr]/i.test(placement) && new Chess(next).isInsufficientMaterial());
    }
    return { uci, from, to, piece, captured, fen: next, mate, draw };
  });
}

// How the defender (to move in `after`) meets a move when the attacker had k moves left (k = 2 or
// 3, the move just played included): the replies that stop a mate in the k - 1 moves after them,
// because the game ends or the attacker cannot force it any more. -> null when no reply does (the
// move forces mate in k) or k is out of range, else { san, mate, draw, all, only, striking } for the
// most telling of those replies: a mate, a draw, taking the piece that just moved (`last`), another
// capture, a king move out of check; then, with two moves left, one after which there is no mate in
// two either (a real defence, not a delay). Among equals: the capture with the least valuable piece,
// a piece move before a pawn push, the move that ends nearest the defender's king, the first in UCI
// order. only = it is the defender's only legal move; striking = a mate, a draw or taking the piece
// that just moved; all = with two moves left and no striking reply: every reply stops the mate
// (with three moves left that takes a mate-in-two search for every reply, too slow to wait for).
// The replies are searched in that order and the search stops as soon as the answer is known, so
// a wrong move costs a few of the engine's mate searches, not one or two for every reply.
export function refutation(after, k, last = null) {
  if (!(k >= 2 && k <= 3)) return null;
  const fen = after.fen(), inCheck = after.inCheck();
  const replies = movesWithResults(fen);
  const king = squaresOf(fen.split(' ')[0]).indexOf(after.turn() === 'w' ? 'K' : 'k');
  const near = sq => { const i = sqIndex(sq); return Math.max(Math.abs((i >> 3) - (king >> 3)), Math.abs((i & 7) - (king & 7))); };
  for (const r of replies) {
    r.score = r.mate ? 1000 : r.draw ? 500 : 0;
    if (r.captured) r.score += (last && r.to === last.to ? 100 : 20) + VALUE[r.captured];
    if (inCheck && r.piece === 'k') r.score += 10;
    r.tie = [r.captured ? VALUE[r.piece] : 0, !r.captured && r.piece === 'p' ? 1 : 0, near(r.to)];
  }
  const order = replies.sort((a, b) => b.score - a.score || a.tie[0] - b.tie[0] || a.tie[1] - b.tie[1]
    || a.tie[2] - b.tie[2] || (a.uci < b.uci ? -1 : 1));
  const stops = r => (r.stops ??= r.mate || r.draw || !forcedMates(r.fen, k - 1).length);
  let best = order.find(stops);
  if (!best) return null;
  const only = order.length === 1, striking = best.score >= 100;
  let all = false;
  if (k === 2 && !striking && !only) {
    all = order.every(stops);
    if (!all) best = order.find(r => stops(r) && !forcedMates(r.fen, 2).length) || best;
  }
  const san = new Chess(fen).move(fromUci(best.uci)).san;
  return { san, mate: best.mate, draw: best.draw, all, only, striking };
}

// The defender's reply that holds out longest when the side that just moved forces mate in at
// most k more moves. null when there is no legal reply.
export function stubbornReply(chess, k) {
  let best = null, bestD = -1;
  for (const r of chess.moves({ verbose: true })) {
    const c = new Chess(chess.fen());
    c.move({ from: r.from, to: r.to, promotion: r.promotion });
    let d = 1;
    while (d < k && !forcedMates(c.fen(), d).length) d++;
    if (d > bestD) { best = r; bestD = d; }
  }
  return best;
}

// ---------------------------------------------------------------------------- solving

export class Solver {
  constructor(puzzle) {
    this.puzzle = puzzle;
    this.goal = puzzle.goal;
    this.mateN = mateIn(puzzle.goal);
    this.chess = new Chess(puzzle.fen);
    this.startFen = this.chess.fen();
    this.side = this.chess.turn();
    this.tree = isObj(puzzle.tree) ? puzzle.tree : {};
    this.line = Array.isArray(puzzle.line) ? puzzle.line : [];
    this.played = [];      // [{ san, from, to, promotion, piece, color, by:'me'|'them', fen, check, mate }]
    this.steps = 0;        // the learner's moves so far
    this.done = false;
    this.onLine = true;    // every move so far follows puzzle.line
  }

  get fen() { return this.chess.fen(); }
  // Moves the learner still has to make for a mate goal (null for 'win').
  get movesLeft() { return this.mateN ? Math.max(1, this.mateN - this.steps) : null; }
  get finalStep() { return this.mateN ? this.movesLeft === 1 : false; }

  // chess.moves({ verbose: true }) for the current position, made once per position (chess.js
  // builds the SAN and FENs of every move, which takes milliseconds in a full position).
  legal() {
    const fen = this.chess.fen();
    if (this._legal?.fen !== fen) this._legal = { fen, moves: this.chess.moves({ verbose: true }) };
    return this._legal.moves;
  }

  options() { return this.done ? [] : nodeMoves(this.chess, this.tree, this.legal()); }

  // The move hints and "Show solution" use: the main line's move while the learner is on it,
  // otherwise the first accepted move of this tree level.
  expected() {
    if (this.done) return null;
    const opts = this.options();
    if (opts.length) {
      if (this.onLine) {
        const want = resolveSan(this.chess, this.line[this.played.length], this.legal());
        const hit = want && opts.find(o => sameMove(o.move, want));
        if (hit) return hit;
      }
      return opts[0];
    }
    // Off the tree after an 'alt' move: the engine's quickest mate.
    if (!this.mateN) return null;
    for (let d = 1; d <= this.movesLeft; d++) {
      for (const u of forcedMates(this.fen, d)) {
        const m = legalMove(this.chess, fromUci(u));
        if (m) return { key: m.san, move: m, child: {} };
      }
    }
    return null;
  }

  // { kind:'tree'|'mate'|'alt'|'wrong'|'illegal'|'done', move, entry?, check, mate, stalemate, escape?, final,
  //   left?, refute? }. A 'wrong' move of a mate goal before the last step carries left (the
  //   moves the learner had left) and refute (see refutation()); one on the last step that gives
  //   check carries escape (a way out of the check).
  classify(move) {
    if (this.done) return { kind: 'done' };
    const m = legalMove(this.chess, move, this.legal());
    if (!m) return { kind: 'illegal' };
    const after = new Chess(m.after);
    const check = after.inCheck(), over = !legalMovesUci(m.after).length;
    const mate = over && check, stalemate = over && !check;
    const entry = this.options().find(o => sameMove(o.move, m));
    if (entry) return { kind: 'tree', move: m, entry, check, mate, stalemate: false };
    if (mate) return { kind: 'mate', move: m, check, mate };
    const final = this.finalStep;
    const res = { kind: 'wrong', move: m, check, mate: false, stalemate, final, escape: null };
    if (final) {
      if (check) res.escape = escapeMove(after)?.san || null;
      return res;
    }
    if (!this.mateN || stalemate) return res;
    // Before the last move of a mate goal: the move is accepted when no reply of the defender stops
    // the mate in the moves left (in the tree or not); otherwise the reply that does is the answer.
    const k = this.movesLeft;
    const refute = refutation(after, k, m);
    if (!refute && k <= 3) return { kind: 'alt', move: m, check, mate: false, stalemate: false };
    res.left = k;
    res.refute = refute;
    return res;
  }

  // Plays an accepted move and the reply. -> { ok:true, kind, mine, reply?, done }
  //                                          | { ok:false, ...classify() }
  play(move) {
    const c = this.classify(move);
    if (c.kind !== 'tree' && c.kind !== 'mate' && c.kind !== 'alt') return { ok: false, ...c };
    const lineMove = this.onLine ? resolveSan(this.chess, this.line[this.played.length]) : null;
    this.onLine = !!lineMove && sameMove(lineMove, c.move);
    const mine = this._push(c.move, 'me');
    this.steps++;
    if (c.kind === 'mate' || mine.mate) { this.done = true; return { ok: true, kind: c.kind, mine, done: true }; }
    if (c.kind === 'alt') {
      this.onLine = false;
      this.tree = {};
      const rm = stubbornReply(this.chess, this.movesLeft);
      if (!rm) { this.done = true; return { ok: true, kind: 'alt', mine, done: true, broken: true }; }
      const reply = this._push(rm, 'them');
      return { ok: true, kind: 'alt', mine, reply, done: false };
    }
    const child = c.entry.child;
    if (!child.reply) { this.done = true; return { ok: true, kind: 'tree', mine, done: true }; }
    const rm = resolveSan(this.chess, child.reply);
    if (!rm) { this.done = true; return { ok: true, kind: 'tree', mine, done: true, broken: true }; }
    const lineReply = this.onLine ? resolveSan(this.chess, this.line[this.played.length]) : null;
    this.onLine = !!lineReply && sameMove(lineReply, rm);
    const reply = this._push(rm, 'them');
    this.tree = isObj(child.next) ? child.next : {};
    if (!Object.keys(this.tree).length) { this.done = true; return { ok: true, kind: 'tree', mine, reply, done: true, broken: true }; }
    return { ok: true, kind: 'tree', mine, reply, done: false };
  }

  // The remaining solution from here, without changing anything: [{ san, by }].
  rest() {
    const s = this.clone();
    s.reveal();
    return s.played.slice(this.played.length).map(({ san, by }) => ({ san, by }));
  }

  // Play the rest of the solution. Returns the records added.
  reveal() {
    const from = this.played.length;
    for (let guard = 0; !this.done && guard < 40; guard++) {
      const e = this.expected();
      if (!e) break;
      this.play(e.move);
    }
    this.done = true;
    return this.played.slice(from);
  }

  clone() {
    const s = new Solver(this.puzzle);
    for (const p of this.played) if (p.by === 'me') s.play(p);
    return s;
  }

  hint(level) {
    const e = this.expected();
    return e ? hintText(this.chess, e.move, level) : '';
  }

  _push(m, by) {
    const mv = this.chess.move({ from: m.from, to: m.to, promotion: m.promotion });
    const rec = { san: mv.san, from: mv.from, to: mv.to, piece: mv.piece, color: mv.color, by,
      fen: this.chess.fen(), check: this.chess.inCheck(), mate: this.chess.isCheckmate() };
    if (mv.promotion) rec.promotion = mv.promotion;
    this.played.push(rec);
    return rec;
  }
}

// ---------------------------------------------------------------------------- feedback texts

// A rejected legal move (classify kind 'wrong'): { text, say }. The texts are about the learner's
// move and the other side's answer to it, never about the solution (whether it checks, takes or
// is a quiet move), so they give nothing away.
export function wrongFeedback(res, side) {
  const other = sideName(otherSide(side));
  const san = res.move?.san || 'That move';
  if (res.stalemate) {
    return { text: `${san} is stalemate: ${other} has no legal move and is not in check, so the game is drawn.`,
      say: 'Stalemate. That is a draw.' };
  }
  if (res.final) {
    if (res.check) {
      return { text: `${san} is check, but not mate: ${other} can answer ${res.escape}.`,
        say: `Check, but not mate. ${other} can answer ${sanToWords(res.escape)}.` };
    }
    return { text: `${san} is not mate. It isn’t even a check.`, say: 'Not mate. Not even a check.' };
  }
  if (res.left) {
    // A mate goal before the last move: the answer that stops the mate.
    const r = res.refute, n = res.left - 1;
    if (!r) return { text: `${san} isn’t the solution.`, say: 'Not the solution.' };
    const noMate = n === 1 ? 'there is no mate next move' : `there is no forced mate in the ${WORDS[n]} moves left`;
    if (r.all && !r.only && !r.striking) {
      return { text: `After ${san}, whatever ${other} plays, ${noMate}.`, say: `Not the solution. Whatever ${other} plays, ${noMate}.` };
    }
    const words = sanToWords(r.san);
    if (r.mate) return { text: `After ${san}, ${other} mates with ${r.san}.`, say: `Not the solution. ${other} answers ${words}.` };
    if (r.draw) {
      return { text: `After ${san}, ${other} plays ${r.san} and the game is drawn.`,
        say: `Not the solution. ${other} answers ${words}, and the game is drawn.` };
    }
    return { text: `After ${san}, ${other} plays ${r.san} and ${noMate}.`, say: `Not the solution. ${other} answers ${words}, and ${noMate}.` };
  }
  // A 'win' goal: every move outside the tree scores far below the best one (checkWin in
  // tools/verify-data.mjs). Whether this move wins anything at all is not known here.
  return { text: `${san} isn’t the solution: there is a much stronger move.`, say: 'Not the solution. There is a much stronger move.' };
}

// Hint level 1: which piece type moves. Level 2: from which square.
export function hintText(chess, move, level) {
  if (!move) return '';
  const t = move.piece;
  if (level >= 2) return `Move the ${NAME[t]} on ${move.from}.`;
  if (t === 'k') return 'Move your king.';
  let n = 0;
  for (const row of chess.board()) for (const p of row) if (p && p.color === move.color && p.type === t) n++;
  if (n <= 1) return `Move your ${NAME[t]}.`;
  return t === 'p' ? 'Move one of your pawns.' : `Move one of your ${PLURAL[t]}.`;
}

// ---------------------------------------------------------------------------- move numbers

function fenNumbers(fen) {
  const t = String(fen || '').trim().split(/\s+/);
  return { turn: t[1] === 'b' ? 'b' : 'w', num: Math.max(1, parseInt(t[5], 10) || 1) };
}

// Colour and move number of ply i (0-based) played from fen.
export function plyInfo(fen, ply) {
  const { turn, num } = fenNumbers(fen);
  const off = (turn === 'w' ? 0 : 1) + ply;
  return { color: off % 2 === 0 ? 'w' : 'b', num: num + Math.floor(off / 2) };
}

// '3. Qh5' / '3… Nf6'
export function moveLabel(fen, ply, san) {
  const { color, num } = plyInfo(fen, ply);
  return color === 'w' ? `${num}. ${san}` : `${num}… ${san}`;
}

// Numbered pairs for display: [{ num, w:{ san, ply } | null, b:{ san, ply } | null }].
export function movePairs(fen, sans) {
  const rows = [];
  (sans || []).forEach((san, ply) => {
    const { color, num } = plyInfo(fen, ply);
    let row = rows[rows.length - 1];
    if (!row || row.num !== num || (color === 'w' && row.w) || row.b) { row = { num, w: null, b: null }; rows.push(row); }
    row[color] = { san, ply };
  });
  return rows;
}

// The puzzle's main line in chess.js SAN when the learner's line differs from it, else null.
export function otherLine(p, playedSans) {
  if (!Array.isArray(p?.line) || !p.line.length) return null;
  const r = replay(p.fen, p.line);
  if (!r.ok) return null;
  const main = r.moves.map(m => m.san);
  const same = main.length === playedSans.length && main.every((san, i) => stripSan(san) === stripSan(playedSans[i]));
  return same ? null : main;
}

// '1. e4 e5 2. Nf3' or '12… Kg8 13. Qg7#'
export function numberedLine(fen, sans) {
  return movePairs(fen, sans).map(r =>
    r.w ? `${r.num}. ${r.w.san}${r.b ? ' ' + r.b.san : ''}` : `${r.num}… ${r.b.san}`).join(' ');
}

// Whose moves a line of n single moves has: 19 are '10 for White, 9 for Black'.
export function sidesText(fen, n) {
  const first = Math.ceil(n / 2), side = fen.split(' ')[1];
  return n % 2 ? `${first} for ${sideName(side)}, ${n - first} for ${sideName(otherSide(side))}` : `${first} for each side`;
}

// Spoken form: '1. e4. e5. 2. Knight f3.'
export function spokenLine(fen, sans) {
  return (sans || []).map((san, ply) => {
    const { color, num } = plyInfo(fen, ply);
    return (color === 'w' || ply === 0 ? `${num}. ` : '') + sanToWords(san) + '.';
  }).join(' ');
}

// Play SANs from a FEN. -> { ok, fens:[after each], moves:[chess.js moves], fen, error?:{ ply, san } }
export function replay(startFen, sans) {
  const out = { ok: true, fens: [], moves: [], fen: null };
  let c;
  try { c = new Chess(startFen); } catch { return { ...out, ok: false, error: { ply: -1, san: null } }; }
  for (let i = 0; i < (sans || []).length; i++) {
    const m = resolveSan(c, sans[i]);
    if (!m) return { ...out, ok: false, fen: c.fen(), error: { ply: i, san: sans[i] } };
    out.moves.push(c.move({ from: m.from, to: m.to, promotion: m.promotion }));
    out.fens.push(c.fen());
  }
  out.fen = c.fen();
  return out;
}

const fenKey = fen => String(fen || '').trim().split(/\s+/).slice(0, 4).join(' ');
export const isStandardStart = fen => { try { return fenKey(new Chess(fen).fen()) === fenKey(STANDARD_START); } catch { return false; } };
export const isSequence = p => Array.isArray(p?.moves) && p.moves.length > 0;
export const startOf = p => p.start || STANDARD_START;

// Cheap check before a puzzle is listed: an id, a FEN that loads and a tree with a move in it.
// Resolving the tree's moves takes chess.js far longer (every legal move with its FENs), so that
// waits until the puzzle is opened (playable); the data tests replay every tree beforehand.
export function usable(p) {
  if (!isObj(p) || typeof p.id !== 'string' || !p.id || typeof p.fen !== 'string') return false;
  if (!isObj(p.tree) || !Object.keys(p.tree).some(k => k.trim())) return false;
  try { new Chess(p.fen); return true; } catch { return false; }
}

// Full check when a puzzle is opened: usable, and a move of the tree is legal in the position.
export function playable(p) {
  if (!usable(p)) return false;
  try { return nodeMoves(new Chess(p.fen), p.tree).length > 0; } catch { return false; }
}

// ---------------------------------------------------------------------------- sets

export function levelsOf(list) {
  return [...new Set((list || []).map(p => p.level).filter(l => [1, 2, 3].includes(l)))].sort((a, b) => a - b);
}

// [1,2,3] -> 'Levels 1–3', [1,3] -> 'Levels 1 and 3', [2] -> 'Level 2'
export function levelsLabel(levels) {
  if (!levels?.length) return '';
  if (levels.length === 1) return `Level ${levels[0]}`;
  const contiguous = levels.every((l, i) => i === 0 || l === levels[i - 1] + 1);
  if (levels.length > 2 && contiguous) return `Levels ${levels[0]}–${levels[levels.length - 1]}`;
  return `Levels ${levels.slice(0, -1).join(', ')} and ${levels[levels.length - 1]}`;
}

// filter: { level: 0 (all) | 1 | 2 | 3, unsolved: bool }; solved: { [id]: time }
export function matches(p, filter, solved) {
  if (filter?.level && p.level !== filter.level) return false;
  if (filter?.unsolved && solved?.[p.id]) return false;
  return true;
}
export function filteredIndices(list, filter, solved) {
  const out = [];
  (list || []).forEach((p, i) => { if (matches(p, filter, solved)) out.push(i); });
  return out;
}

// The puzzle to open with a set: the first unsolved one that fits the level filter,
// else the first one that fits, else the first one.
export function firstIndex(list, filter, solved) {
  const lv = { level: filter?.level || 0 };
  const fits = (list || []).map((p, i) => i).filter(i => matches(list[i], lv, null));
  const unsolved = fits.find(i => !solved?.[list[i].id]);
  if (unsolved !== undefined) return unsolved;
  return fits.length ? fits[0] : (list?.length ? 0 : -1);
}

// The next puzzle after index `from` (wrapping round, never `from` itself) that fits the level
// filter, preferring unsolved ones. -1 when there is none.
export function nextIndex(list, from, filter, solved) {
  const n = list?.length || 0;
  const lv = { level: filter?.level || 0 };
  const order = [];
  for (let k = 1; k < n; k++) order.push((from + k) % n);
  const fits = order.filter(i => matches(list[i], lv, null));
  const unsolved = fits.find(i => !solved?.[list[i].id]);
  if (unsolved !== undefined) return unsolved;
  if (filter?.unsolved) return -1;
  return fits.length ? fits[0] : -1;
}

// Neighbours in the filtered order, for the previous / next buttons.
export function stepIndex(list, from, dir, filter, solved) {
  const idx = filteredIndices(list, filter, solved);
  if (!idx.includes(from)) {
    const after = dir > 0 ? idx.find(i => i > from) : [...idx].reverse().find(i => i < from);
    return after ?? -1;
  }
  const k = idx.indexOf(from) + dir;
  return k >= 0 && k < idx.length ? idx[k] : -1;
}

// How many puzzles of the list are solved. Ids of puzzles no longer in the set (saved progress
// outlives a puzzle that was taken out) do not count.
export function solvedIn(list, solved) {
  let n = 0;
  if (solved) for (const p of list || []) if (p && solved[p.id]) n++;
  return n;
}

export function stateOf(id, progress) {
  if (progress?.solved?.[id]) return 'solved';
  if (progress?.tried?.[id]) return 'tried';
  return 'new';
}

// ---------------------------------------------------------------------------- typed commands

const COMMANDS = [
  ['hint', /^(hint|clue|give me a hint|help)$/],
  ['peek', /^(peek|look|show( the)? board)$/],
  ['read', /^(read|read( it)?( aloud| out)?|say( it)? again|repeat)$/],
  ['solution', /^(solution|show( the)? solution|give up|i give up)$/],
  ['pieces', /^(pieces|piece list|show( the)? pieces|position)$/],
  ['replay', /^(replay|replay( the)? moves|moves again|listen again)$/],
];
export function parseCommand(text) {
  const t = String(text || '').toLowerCase().replace(/\s+/g, ' ').trim().replace(/[.!,]+$/, '');
  for (const [cmd, re] of COMMANDS) if (re.test(t)) return cmd;
  return null;
}

// ---------------------------------------------------------------------------- validation

// Every problem with one puzzle, as short strings ([] = fine). Walks the whole tree: each key
// must be legal, a reply legal and followed by a next level, and every leaf must reach the goal
// (checkmate for mate goals, within the move count).
export function checkPuzzle(p, setId) {
  const errs = [];
  const err = s => errs.push(s);
  if (!isObj(p)) return ['not an object'];
  if (typeof p.id !== 'string' || !p.id.trim()) err('missing id');
  if (!GOALS.includes(p.goal)) err(`bad goal ${p.goal}`);
  if (![1, 2, 3].includes(p.level)) err(`bad level ${p.level}`);
  if (TITLED_SETS.includes(setId) && (typeof p.title !== 'string' || !p.title.trim())) err('missing title');
  for (const k of ['title', 'intro', 'note']) if (p[k] !== undefined && typeof p[k] !== 'string') err(`${k} is not text`);
  let base;
  try { base = new Chess(p.fen); } catch (e) { err(`bad fen: ${e.message}`); return errs; }
  if (base.isGameOver()) err('the position is already over');
  if (p.moves !== undefined || p.start !== undefined) {
    if (!Array.isArray(p.moves) || !p.moves.length) err('start given without moves');
    else {
      const r = replay(startOf(p), p.moves);
      if (!r.ok) err(r.error.ply < 0 ? 'bad start fen' : `move ${r.error.ply + 1} (${r.error.san}) is illegal`);
      else if (fenKey(r.fen) !== fenKey(base.fen())) err(`moves end in ${r.fen}, not in fen`);
      else if (fenNumbers(r.fen).num !== fenNumbers(base.fen()).num) err('fen move number differs from the moves');
    }
  }
  const n = mateIn(p.goal);
  if (!isObj(p.tree) || !Object.keys(p.tree).length) { err('empty tree'); return errs; }
  // Walk the tree.
  const walk = (chess, tree, depth, path) => {
    for (const [key, child] of Object.entries(tree)) {
      const where = [...path, key].join(' ');
      const m = resolveSan(chess, key);
      if (!m) { err(`illegal tree move ${where}`); continue; }
      if (!isObj(child)) { err(`tree node is not an object at ${where}`); continue; }
      const c = new Chess(chess.fen());
      c.move({ from: m.from, to: m.to, promotion: m.promotion });
      if (n && depth > n) err(`too deep for ${p.goal} at ${where}`);
      if (c.isCheckmate()) {
        if (child.reply || child.next) err(`reply after mate at ${where}`);
        continue;
      }
      if (!child.reply) {
        if (n) err(`leaf without mate at ${where}`);
        if (child.next) err(`next without reply at ${where}`);
        continue;
      }
      const r = resolveSan(c, child.reply);
      if (!r) { err(`illegal reply ${child.reply} at ${where}`); continue; }
      c.move({ from: r.from, to: r.to, promotion: r.promotion });
      if (!isObj(child.next) || !Object.keys(child.next).length) { err(`reply without next at ${where}`); continue; }
      walk(c, child.next, depth + 1, [...path, key, child.reply]);
    }
  };
  walk(base, p.tree, 1, []);
  // The main line must be a path through the tree that ends at a leaf.
  if (!Array.isArray(p.line) || !p.line.length) err('empty line');
  else {
    const s = new Solver(p);
    for (let i = 0; i < p.line.length; i++) {
      if (i % 2 === 0) {
        const m = resolveSan(s.chess, p.line[i]);
        const res = m && s.play(m);
        if (!res || !res.ok) { err(`line move ${i + 1} (${p.line[i]}) is not accepted`); break; }
        if (res.reply && p.line[i + 1] !== undefined && !sameMove(res.reply, resolveSan(new Chess(res.mine.fen), p.line[i + 1]))) {
          err(`line reply ${i + 2} (${p.line[i + 1]}) differs from the tree (${res.reply.san})`); break;
        }
        if (res.reply && p.line[i + 1] === undefined) { err('line stops before the reply'); break; }
        if (res.done && i + (res.reply ? 2 : 1) < p.line.length) { err('line goes on after the goal'); break; }
      }
    }
    if (!s.done) err('line does not reach the goal');
    if (n && s.done && !s.chess.isCheckmate()) err('line does not end in mate');
    if (n && s.steps !== n) err(`line mates in ${s.steps}, goal is ${p.goal}`);
  }
  return errs;
}
