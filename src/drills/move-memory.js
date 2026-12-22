// Follow the moves (move-memory): a level drill with no board.
//
// An opening sequence is shown one half-move at a time in big notation ("3. Bb5", "3... a6")
// with the words under it ("Bishop b5"), read aloud when the Read-aloud option is on, at the
// chosen pace (Slow 3.5 s, Medium 2.2 s, Fast 1.3 s, or Manual: Space / Next). Pause and
// Restart are available while the moves run. Then three questions about the final position,
// answered by keyboard or touch, with ground truth from chess.js:
//   1. "What stands on e4?"  a square the moves touched (occupied or vacated); Empty or a piece.
//   2. "Where is the white queen?"  only for a colour and type with exactly one piece on the
//      board; "Name a square with a white knight" (any correct square) when every such piece
//      has moved; otherwise "Where is the knight that started on g1?" (one piece, tracked).
//   3. A yes/no question, varied: open file, castled, a clear line ("Can the bishop on c4 see
//      f7 (nothing in between)?"), a piece on a square, captures, an attacked piece. A wording
//      is asked only where it has both a yes and a no case, at even odds, so it never gives
//      the answer away. "Is the white king in check?" and "Has anything been captured yet?"
//      have one answer in a position, so they come only when no wording has both.
// The questions never give each other away: a later question avoids squares and pieces that
// an earlier question's feedback revealed. The opening name, the move list and the final
// position (asked squares marked) are shown only after the questions.
//
// Levels 1–6 use 4, 6, 8, 12, 16, 20 half-moves: the start of a book line from
// src/data/openings.js, or (when few unplayed lines are left, when no line is long enough, and
// now and then for variety) a line cut short and continued with bookMoves() continuations and
// then computer moves (createEngine, level 5).
//
// SCORING RULE (api.end): one run plays one level, chosen by the Level option ("Next" = one
// above store.drill('move-memory').best, at most 6). Three right answers pass the level: the
// review opens and "See results" ends the run with api.end(level). A miss shows the review and
// "Try again" plays the same level with new moves inside the same run. A run stopped before a
// pass records nothing (api.end is never called with 0). store.recordDrill keeps the maximum,
// so best is always the highest level ever passed. If a run is stopped while its "passed"
// review is still open, that pass is recorded directly with store.recordDrill (once) so it is
// never lost. "Again" on the results screen then starts the next level (with Level = Next).
import { Chess } from 'chess.js';
import { OPENINGS, bookMoves, bookLines, bookReady } from '../data/openings.js';
import { sanToWords } from '../lib/movetext.js';
import { fenToMap } from '../lib/board.js';
import { FILES, ray, isSquare } from '../lib/squares.js';
import { esc } from '../lib/ui.js';
import { rpick, rint, wpick, andList } from './gen.js';

export const PLIES = [4, 6, 8, 12, 16, 20];
export const PACES = { slow: 3500, medium: 2200, fast: 1300, manual: 0 };
export const LEVEL_CHOICES = [['next', 'Next'], ['1', '1'], ['2', '2'], ['3', '3'], ['4', '4'], ['5', '5'], ['6', '6']];
// What a passed level leads to: the next one, unless the learner has set a level.
export const afterPass = (level, setting, next) => (level === 6 ? 'That was the top level.'
  : (setting || 'next') === 'next' ? `Next: level ${level + 1}, ${next}.` : 'To go on, set “Level” to “Next”.');   // that is the level after the best one, not always the one after this

const R = Math.random;
const NAME = { k: 'king', q: 'queen', r: 'rook', b: 'bishop', n: 'knight', p: 'pawn' };
const PLURAL = { k: 'kings', q: 'queens', r: 'rooks', b: 'bishops', n: 'knights', p: 'pawns' };
const COLOUR = { w: 'white', b: 'black' };
const SIDE = { w: 'White', b: 'Black' };
const other = c => (c === 'w' ? 'b' : 'w');
const cap1 = s => s.charAt(0).toUpperCase() + s.slice(1);
const typeOf = code => code[1].toLowerCase();
export const pieceName = code => `${COLOUR[code[0]]} ${NAME[typeOf(code)]}`;   // 'white knight'

// ------------------------------------------------------------------------------- notation
// ply 0 -> "1. e4", ply 1 -> "1... e5"
export const moveNumber = ply => `${Math.floor(ply / 2) + 1}${ply % 2 ? '...' : '.'}`;
export const moveLabel = (ply, san) => `${moveNumber(ply)} ${san}`;
// Words shown under the notation and spoken: sanToWords, with "Pawn" in front of a bare
// pawn push so that "e4" is not shown twice.
export function moveWords(san) {
  const w = sanToWords(san);
  return /^[a-h][1-8]\b/.test(w) && /^[a-h][1-8]/.test(san) ? `Pawn ${w}` : w;
}

// ------------------------------------------------------------------------------- sequences
const lineCache = new WeakMap();
// Opening lines replayed with chess.js (SAN normalised, final FEN); a line stops at its first
// illegal move. The book's own lines come from its replay (bookLines, src/data/openings.js),
// which the drills build in idle moments (bookReady) before they need it.
export function legalLines(openings = OPENINGS) {
  if (openings === OPENINGS) return bookLines();
  if (!Array.isArray(openings)) return [];
  let out = lineCache.get(openings);
  if (out) return out;
  out = [];
  for (const o of openings) {
    const c = new Chess();
    const moves = [];
    for (const san of o?.moves || []) {
      let m = null;
      try { m = c.move(san); } catch { m = null; }
      if (!m) break;
      moves.push(m.san);
    }
    if (moves.length) out.push({ id: o.id, name: String(o.name || ''), moves, fen: c.fen() });
  }
  lineCache.set(openings, out);
  return out;
}

function tryMove(chess, mv) {
  try { return chess.move(mv); } catch { return null; }
}

// Book continuations for the position, as legal SANs (bookMoves may be a stub returning []).
function bookSans(book, chess) {
  let list = [];
  try { list = book ? book(chess.fen()) || [] : []; } catch { list = []; }
  const out = [];
  for (const san of list) {
    const t = new Chess(chess.fen());
    const m = tryMove(t, san);
    if (m && !out.includes(m.san)) out.push(m.san);
  }
  return out;
}

const PIECE_VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
// A plausible move when no engine is available: no king walks, no piece dropped on a square an
// enemy pawn covers, captures of higher value preferred.
export function sensibleMove(chess, rng = R) {
  const moves = chess.moves({ verbose: true });
  if (!moves.length) return null;
  const them = other(chess.turn());
  const pawnHits = sq => {
    const f = sq.charCodeAt(0) - 97, r = +sq[1];
    const dr = them === 'w' ? -1 : 1;   // a white pawn on rank r-1 attacks rank r
    return [f - 1, f + 1].some(x => {
      const s = x >= 0 && x < 8 ? FILES[x] + (r + dr) : null;
      const p = s && isSquare(s) ? chess.get(s) : null;
      return p && p.type === 'p' && p.color === them;
    });
  };
  const scored = moves.map(m => {
    let w = 1;
    if (m.piece === 'k' && !/[kq]/.test(m.flags)) w *= 0.05;
    if (/[kq]/.test(m.flags)) w *= 3;
    if (m.piece !== 'p' && pawnHits(m.to)) w *= 0.1;
    if (m.captured) w *= 1 + PIECE_VALUE[m.captured];
    if (m.piece === 'q' && chess.history().length < 12) w *= 0.3;
    return [m.san, w];
  });
  return wpick(rng, scored);
}

const withTimeout = (p, ms) => Promise.race([p, new Promise(res => setTimeout(() => res(null), ms))]);

async function engineSan(chess, engineMove, rng, history) {
  if (engineMove) {
    try {
      const r = await withTimeout(Promise.resolve(engineMove(chess.fen(), history)), 6000);
      const uci = typeof r === 'string' ? r : r?.uci;
      if (uci && /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(uci)) {
        const t = new Chess(chess.fen());
        const m = tryMove(t, { from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
        if (m) return m.san;
      }
    } catch { /* fall back below */ }
  }
  return sensibleMove(chess, rng);
}

// A sequence of exactly `plies` half-moves from the start position.
//   1. the first `plies` moves of a book line, not one of the recent sequences (`avoid`); or,
//      when fewer than FRESH_MIN such prefixes are left (and now and then anyway, for variety),
//   2. a book line cut a few moves short, then a different book move where the book has one,
//      then engine moves; or, when no line is long enough, one of the longest lines continued
//      with book continuations (bookMoves) and then engine moves.
// -> { moves:[san], sources:['book'|'engine'], key }
const FRESH_MIN = 6, VARY = 0.2;
export async function buildSequence(plies, { rng = R, openings = OPENINGS, book = bookMoves, engineMove = null, avoid = [] } = {}) {
  if (openings === OPENINGS || book === bookMoves) await bookReady();   // the replay, in idle slices
  const lines = legalLines(openings);
  const avoidSet = new Set(avoid);
  const prefixes = new Map();
  for (const l of lines) {
    if (l.moves.length < plies) continue;
    const k = l.moves.slice(0, plies).join(' ');
    if (!prefixes.has(k)) prefixes.set(k, l.moves.slice(0, plies));
  }
  const all = [...prefixes.entries()];
  const fresh = all.filter(([k]) => !avoidSet.has(k));
  const bookSeq = list => { const [key, moves] = rpick(rng, list); return { moves: [...moves], sources: moves.map(() => 'book'), key }; };
  if (fresh.length >= FRESH_MIN && rng() >= VARY) return bookSeq(fresh);
  // Bases to continue from: long lines cut short, or (no line long enough) the longest lines.
  const long = lines.filter(l => l.moves.length >= plies);
  const bases = long.length ? long.map(l => [l, 1])
    : [...lines].sort((a, b) => b.moves.length - a.moves.length).slice(0, Math.max(6, Math.ceil(lines.length / 4))).map(l => [l, l.moves.length ** 2]);
  let spare = null;
  for (let attempt = 0; attempt < 6; attempt++) {
    let base = bases.length ? wpick(rng, bases).moves : [];
    let leave = null;                  // cut for variety: the line's own next move is avoided
    if (base.length >= plies) {
      const cut = Math.max(2, plies - rint(rng, 2, 6));
      leave = base[cut];
      base = base.slice(0, cut);
    }
    const c = new Chess();
    const moves = [], sources = [], fens = [c.fen()];
    for (const san of base.slice(0, plies)) { c.move(san); moves.push(san); sources.push('book'); fens.push(c.fen()); }
    let ok = true;
    while (moves.length < plies) {
      if (c.isGameOver()) { ok = false; break; }
      let cont = [];
      if (!leave || moves.length === base.length) cont = bookSans(book, c).filter(x => x !== leave);
      let san, src;
      if (cont.length) { san = rpick(rng, cont); src = 'book'; }
      else { san = await engineSan(c, engineMove, rng, fens.slice(0, -1)); src = 'engine'; }
      const m = san && tryMove(c, san);
      if (!m) { ok = false; break; }
      moves.push(m.san); sources.push(src); fens.push(c.fen());
    }
    if (!ok) continue;
    const key = moves.join(' ');
    const seq = { moves, sources, key };
    if (!avoidSet.has(key)) return seq;
    spare ||= seq;
  }
  if (fresh.length) return bookSeq(fresh);
  if (spare) return spare;
  if (all.length) return bookSeq(all);
  // Last resort (no data, engine failing): plausible moves from the start position.
  for (;;) {
    const c = new Chess();
    const moves = [];
    while (moves.length < plies && !c.isGameOver()) moves.push(c.move(sensibleMove(c, rng)).san);
    if (moves.length === plies) return { moves, sources: moves.map(() => 'engine'), key: moves.join(' ') };
  }
}

// The opening the moves belong to, for the review after the questions.
//   kind 'is': the longest book line the moves contain (they may go on after it)
//   kind 'starts': the moves are the first moves of one or more lines (families listed)
//   kind 'branch': the moves follow lines for a while (two moves at least), then leave them
//   kind 'none': no book line matches
// matched: how many of the moves are the named line's ('is', 'branch').
export function openingName(moves, openings = OPENINGS) {
  const lines = legalLines(openings);
  const isPrefix = (a, b) => a.length <= b.length && a.every((s, i) => s === b[i]);
  const families = list => {
    const out = [];
    for (const l of list) {
      const fam = l.name.split(/[:,]/)[0].trim();
      if (fam && !out.includes(fam)) out.push(fam);
    }
    return out;
  };
  let best = null;
  for (const l of lines) if (isPrefix(l.moves, moves) && (!best || l.moves.length > best.moves.length)) best = l;
  if (best) return { kind: 'is', name: best.name, names: [best.name], matched: best.moves.length };
  const ahead = families(lines.filter(l => isPrefix(moves, l.moves)));
  if (ahead.length) return { kind: 'starts', name: ahead[0], names: ahead, matched: moves.length };
  let n = 0, near = [];
  for (const l of lines) {
    let k = 0;
    while (k < l.moves.length && k < moves.length && l.moves[k] === moves[k]) k++;
    if (k > n) { n = k; near = []; }
    if (k === n) near.push(l);
  }
  const fams = n >= 2 ? families(near) : [];
  if (fams.length) return { kind: 'branch', name: fams[0], names: fams, matched: n };
  return { kind: 'none', name: '', names: [], matched: 0 };
}

// ------------------------------------------------------------------------------- analysis
// Replays the moves with chess.js and tracks every piece from its starting square, and every
// square a move touched (vacated, reached, castling rook squares, en passant victims).
export function analyse(moves) {
  const chess = new Chess();
  const at = {};                       // square -> tracked piece
  const pieces = [];
  for (const [sq, code] of Object.entries(fenToMap(chess.fen()))) {
    const p = { origin: sq, code, square: sq, path: [sq], plies: [], captured: null, capturedOn: null };
    at[sq] = p;
    pieces.push(p);
  }
  const touches = new Map();           // square -> [{ ply, role }]
  const touch = (sq, ply, role) => { if (!touches.has(sq)) touches.set(sq, []); touches.get(sq).push({ ply, role }); };
  const history = [];
  moves.forEach((san, ply) => {
    const m = chess.move(san);         // throws on an illegal move: callers pass checked sequences
    history.push(m);
    const mover = at[m.from];
    const capSq = m.flags.includes('e') ? m.to[0] + m.from[1] : m.captured ? m.to : null;
    if (capSq) {
      const victim = at[capSq];
      if (victim) { victim.square = null; victim.captured = ply; victim.capturedOn = capSq; }
      delete at[capSq];
      if (capSq !== m.to) touch(capSq, ply, 'ep');
    }
    delete at[m.from];
    mover.square = m.to; mover.path.push(m.to); mover.plies.push(ply);
    if (m.promotion) mover.code = m.color + m.promotion.toUpperCase();
    at[m.to] = mover;
    touch(m.from, ply, 'from');
    touch(m.to, ply, m.captured ? 'capture' : 'to');
    if (m.flags.includes('k') || m.flags.includes('q')) {
      const r = m.color === 'w' ? '1' : '8';
      const [rf, rt] = m.flags.includes('k') ? ['h' + r, 'f' + r] : ['a' + r, 'd' + r];
      const rook = at[rf];
      delete at[rf];
      rook.square = rt; rook.path.push(rt); rook.plies.push(ply);
      at[rt] = rook;
      touch(rf, ply, 'rook-from');
      touch(rt, ply, 'rook-to');
    }
  });
  const board = {};
  for (const [sq, p] of Object.entries(at)) board[sq] = p.code;
  return { chess, fen: chess.fen(), moves: history.map(m => m.san), history, pieces, at, board, touches };
}

const lab = (A, ply) => moveLabel(ply, A.history[ply].san);
const isCastle = m => /[kq]/.test(m.flags);
const kingSq = (A, c) => Object.keys(A.board).find(s => A.board[s] === c + 'K');
const fmtList = items => andList(items);

// Squares and facts an answered question has revealed (its feedback names them).
function revealedBy(q, A) {
  const squares = new Set(q.squares);
  let captures = false;
  for (const ply of q.mentions || []) {
    const m = A.history[ply];
    squares.add(m.from); squares.add(m.to);
    if (m.captured) captures = true;
  }
  return { squares, codes: new Set(q.code ? [q.code] : []), captures };
}
function mergeRevealed(a, b) {
  return { squares: new Set([...a.squares, ...b.squares]), codes: new Set([...a.codes, ...b.codes]), captures: a.captures || b.captures };
}
const NONE = () => ({ squares: new Set(), codes: new Set(), captures: false });

// ---- question 1: what stands on a square the moves touched
function explainSquare(A, sq) {
  const ts = A.touches.get(sq) || [];
  const t = ts[ts.length - 1];
  const code = A.board[sq];
  if (!t) return code ? `${sq} has a ${pieceName(code)}.` : `${sq} is empty.`;
  const m = A.history[t.ply];
  const by = isCastle(m) ? `when ${SIDE[m.color]} castled (${lab(A, t.ply)})` : `with ${lab(A, t.ply)}`;
  if (code) {
    if (t.role === 'capture') return `${sq} has a ${pieceName(code)}: it captured there ${by}.`;
    return `${sq} has a ${pieceName(code)}: it arrived ${by}.`;
  }
  if (t.role === 'ep') return `${sq} is empty: the ${pieceName(other(m.color) + 'P')} there was taken en passant (${lab(A, t.ply)}).`;
  const mover = t.role === 'rook-from' ? m.color + 'R' : m.color + (m.piece === 'p' ? 'P' : m.piece.toUpperCase());
  return `${sq} is empty: the ${pieceName(mover)} left it ${by}.`;
}

export function pieceQuestion(A, rng = R) {
  const last = A.history.length - 1;
  const cands = [...A.touches.entries()].map(([sq, ts]) => {
    let w = 1 + (ts.length - 1) * 0.6;
    if (ts.some(t => t.ply === last)) w *= 0.3;              // the last move is still fresh
    return { sq, content: A.board[sq] || null, w, ply: ts[ts.length - 1].ply };
  });
  const empty = cands.filter(c => !c.content), full = cands.filter(c => c.content);
  const pool = empty.length && (!full.length || rng() < 0.38) ? empty : full;
  const c = wpick(rng, pool.map(x => [x, x.w]));
  return {
    kind: 'piece', type: c.content ? 'occupied' : 'empty', sq: c.sq,
    text: `What stands on ${c.sq}?`,
    answer: c.content || 'empty',
    answerText: c.content ? pieceName(c.content) : 'empty',
    explain: explainSquare(A, c.sq),
    squares: [c.sq], mentions: [c.ply],
  };
}

// ---- question 2: where is a piece
const SQ_FORMS = { unique: 1, any: 1, origin: 0.8 };
export function squareQuestion(A, rng = R, ex = NONE()) {
  const groups = new Map();
  for (const p of A.pieces) if (p.square) { if (!groups.has(p.code)) groups.set(p.code, []); groups.get(p.code).push(p); }
  const cands = [];
  const movesOf = p => p.plies.map(ply => lab(A, ply));
  for (const [code, list] of groups) {
    const sqs = list.map(p => p.square).sort();
    if (list.length === 1) {
      const p = list[0];
      if (ex.squares.has(p.square)) continue;
      const moved = p.plies.length > 0;
      cands.push({
        type: 'unique', code, accept: [p.square], text: `Where is the ${pieceName(code)}?`,
        explain: `The ${pieceName(code)} is on ${p.square}.` + (moved ? ` Its ${p.plies.length === 1 ? 'move' : 'moves'}: ${movesOf(p).join(', ')}.` : ' It has not moved.'),
        mentions: p.plies, w: moved ? 3 + Math.min(p.plies.length, 3) : 0.15,
      });
      continue;
    }
    const allMoved = list.every(p => p.plies.length);
    if (allMoved && !sqs.some(s => ex.squares.has(s))) {
      cands.push({
        type: 'any', code, accept: sqs, text: `Name a square with a ${pieceName(code)}.`,
        explain: `${cap1(COLOUR[code[0]])} ${PLURAL[typeOf(code)]} stand on ${fmtList(sqs)}.`,
        mentions: list.flatMap(p => p.plies), w: 2.5,
      });
    }
    for (const p of list) {
      if (!p.plies.length || ex.squares.has(p.square)) continue;
      if (p.code !== startCode(p)) continue;                  // promoted: "the queen from e2" reads oddly
      cands.push({
        type: 'origin', code, accept: [p.square], text: `Where is the ${NAME[typeOf(code)]} that started on ${p.origin}?`,
        explain: `The ${pieceName(code)} from ${p.origin} is on ${p.square}. Its ${p.plies.length === 1 ? 'move' : 'moves'}: ${movesOf(p).join(', ')}.`,
        mentions: p.plies, w: 1.5 + Math.min(p.plies.length, 3) * 0.5,
      });
    }
  }
  // Leaks: the answer must not be on a square an earlier question named.
  let pool = cands.filter(c => !c.accept.some(s => ex.squares.has(s)));
  if (!pool.length) pool = cands;
  if (!pool.length) {   // cannot happen with two kings on the board, but never throw
    const k = kingSq(A, 'w');
    pool = [{ type: 'unique', code: 'wK', accept: [k], text: 'Where is the white king?', explain: `The white king is on ${k}.`, mentions: [], w: 1 }];
  }
  // The form first, so that the many "started on" candidates do not crowd out the others
  // (a form whose candidates are all weak, such as an unmoved queen, stays unlikely).
  const forms = [...new Set(pool.map(x => x.type))];
  const sumW = f => pool.reduce((t, x) => t + (x.type === f ? x.w : 0), 0);
  const form = wpick(rng, forms.map(f => [f, SQ_FORMS[f] * Math.min(1, sumW(f) / 3)]));
  const c = wpick(rng, pool.filter(x => x.type === form).map(x => [x, x.w]));
  return {
    kind: 'square', type: c.type, code: c.code, text: c.text, accept: c.accept,
    answerText: c.accept.join(' or '), explain: c.explain, squares: c.accept, mentions: c.mentions,
  };
}
const START = fenToMap('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR');
const startCode = p => START[p.origin];

// ---- question 3: yes or no
function pawnsText(A, pawns) {
  const by = c => pawns.filter(s => A.board[s][0] === c);
  const parts = [];
  for (const c of ['w', 'b']) {
    const s = by(c);
    if (s.length === 1) parts.push(`a ${COLOUR[c]} pawn on ${s[0]}`);
    else if (s.length > 1) parts.push(`${COLOUR[c]} pawns on ${fmtList(s)}`);
  }
  return fmtList(parts);
}

function ynOpenFile(A, ex) {
  const pawnFiles = new Set();
  for (const m of A.history) if (m.piece === 'p' || m.captured === 'p') { pawnFiles.add(m.from[0]); pawnFiles.add(m.to[0]); }
  const out = [];
  for (const f of FILES) {
    const pawns = Object.keys(A.board).filter(s => s[0] === f && A.board[s][1] === 'P').sort();
    const open = !pawns.length;
    if (!open && !pawnFiles.has(f)) continue;
    if (pawns.some(s => ex.squares.has(s))) continue;
    out.push({
      type: 'open-file', text: `Is the ${f}-file open?`, answer: open,
      explain: open ? `Yes. No pawns stand on the ${f}-file.`
        : `No. A file is open only when no pawns stand on it, and the ${f}-file has ${pawnsText(A, pawns)}.`,
      squares: pawns, w: open ? 1.3 : 1,
    });
  }
  return out;
}

function ynCastled(A, ex) {
  const out = [];
  for (const c of ['w', 'b']) {
    const k = kingSq(A, c);
    if (!k || ex.squares.has(k)) continue;
    const ply = A.history.findIndex(m => m.color === c && isCastle(m));
    const m = A.history[ply];
    out.push({
      type: 'castled', text: `Has ${SIDE[c]} castled?`, answer: ply >= 0,
      explain: ply >= 0 ? `Yes. ${SIDE[c]} castled ${m.flags.includes('k') ? 'kingside' : 'queenside'} with ${lab(A, ply)}.`
        : `No. The ${COLOUR[c]} king is on ${k}${k === (c === 'w' ? 'e1' : 'e8') ? ', where it started' : ''}.`,
      squares: [k], w: ply >= 0 ? 1.3 : 0.7,
    });
  }
  return out;
}

const SLIDE_DIRS = {
  b: ['up-right', 'up-left', 'down-right', 'down-left'],
  r: ['up', 'down', 'left', 'right'],
  q: ['up-right', 'up-left', 'down-right', 'down-left', 'up', 'down', 'left', 'right'],
};
function ynSees(A, ex) {
  const out = [];
  for (const [sq, code] of Object.entries(A.board)) {
    const t = typeOf(code);
    if (!SLIDE_DIRS[t]) continue;
    const moved = A.at[sq].plies.length > 0;
    for (const d of SLIDE_DIRS[t]) {
      const line = ray(sq, d);
      for (let i = 1; i < line.length && i <= 5; i++) {
        const target = line[i];
        const mid = line.slice(0, i);
        const blockers = mid.filter(s => A.board[s]);
        if (blockers.length > 1) break;
        if ([sq, target, ...mid].some(s => ex.squares.has(s))) continue;
        const clear = blockers.length === 0;
        let w = (moved ? 1.6 : 0.4) * (A.board[target] ? (A.board[target][0] !== code[0] ? 2.2 : 1.4) : 0.8);
        if (!clear && mid.length > 3) w *= 0.5;
        out.push({
          type: 'sees', text: `Can the ${NAME[t]} on ${sq} see ${target} (nothing in between)?`, answer: clear,
          explain: clear ? `Yes. ${fmtList(mid)} ${mid.length === 1 ? 'is' : 'are'} empty, so the ${NAME[t]} on ${sq} sees ${target}.`
            : `No. The ${pieceName(A.board[blockers[0]])} on ${blockers[0]} stands in between.`,
          squares: [sq, target, ...blockers], w,
        });
      }
    }
  }
  return out;
}

function ynCheck(A, ex) {
  const c = A.chess.turn(), k = kingSq(A, c);
  if (!k || ex.squares.has(k)) return [];
  const checkers = A.chess.attackers(k, other(c));
  const inCheck = A.chess.inCheck();
  return [{
    type: 'check', text: `Is the ${COLOUR[c]} king in check?`, answer: inCheck,
    explain: inCheck ? `Yes. The ${pieceName(A.board[checkers[0]])} on ${checkers[0]} gives check.`
      : `No. No ${COLOUR[other(c)]} piece attacks the ${COLOUR[c]} king on ${k}.`,
    squares: [k, ...checkers], w: inCheck ? 0.9 : 0.5,
  }];
}

function ynPieceOn(A, ex) {
  const out = [];
  const say = (code, sq, yes, why) => ({
    type: 'piece-on', text: `Is there a ${pieceName(code)} on ${sq}?`, answer: yes, explain: why, squares: [sq], code,
  });
  const content = sq => (A.board[sq] ? `${sq} has a ${pieceName(A.board[sq])}` : `${sq} is empty`);
  for (const p of A.pieces) {
    if (ex.codes.has(p.code)) continue;
    if (p.square && p.plies.length) {
      const last = p.plies[p.plies.length - 1];
      if (!ex.squares.has(p.square)) out.push({ ...say(p.code, p.square, true, `Yes. The ${pieceName(p.code)} went to ${p.square} with ${lab(A, last)}.`), w: 1.3 });
      for (const s of p.path.slice(0, -1)) {
        if (A.board[s] === p.code || ex.squares.has(s)) continue;
        out.push({ ...say(p.code, s, false, `No. ${content(s)}: the ${pieceName(p.code)} moved on to ${p.square}.`), w: 1 });
      }
      if (typeOf(p.code) === 'p') {
        for (const dr of [1, -1]) {
          const s = p.square[0] + (+p.square[1] + dr);
          if (!isSquare(s) || /[18]$/.test(s) || A.board[s] === p.code || ex.squares.has(s)) continue;
          out.push({ ...say(p.code, s, false, `No. ${content(s)}. The ${pieceName(p.code)} is on ${p.square}.`), w: 0.8 });
        }
      }
    } else if (p.captured != null) {
      const s = p.capturedOn;
      if (A.board[s] === p.code || ex.squares.has(s)) continue;
      out.push({ ...say(p.code, s, false, `No. ${content(s)}: the ${pieceName(p.code)} was captured with ${lab(A, p.captured)}.`), w: 1.2 });
    }
  }
  return out;
}

function ynCaptured(A, ex) {
  const caps = A.history.map((m, ply) => ({ m, ply })).filter(x => x.m.captured);
  if (ex.captures || caps.some(x => ex.squares.has(x.m.to))) return [];
  const what = list => list.slice(0, 2).map(x => `${lab(A, x.ply)} took a ${NAME[x.m.captured]}`).join(', and ')
    + (list.length > 2 ? `, and ${list.length - 2} more ${list.length - 2 === 1 ? 'capture' : 'captures'} followed` : '');
  const out = [{
    type: 'captured', form: 'captured-any', text: 'Has anything been captured yet?', answer: caps.length > 0,
    explain: caps.length ? `Yes. ${cap1(what(caps))}.` : 'No. All 32 pieces and pawns are still on the board.',
    squares: caps.map(x => x.m.to), w: 1,
  }];
  for (const c of ['w', 'b']) {
    const mine = caps.filter(x => x.m.color === c);
    out.push({
      type: 'captured', text: `Has ${SIDE[c]} captured anything?`, answer: mine.length > 0,
      explain: mine.length ? `Yes. ${cap1(what(mine))}.` : `No. ${SIDE[c]} has not captured anything.`,
      squares: mine.map(x => x.m.to), w: 1,
    });
  }
  return out;
}

function ynAttacked(A, ex) {
  const out = [];
  // Pawns the side to move can take en passant: the capture lands behind the pawn, so chess.js
  // (and the rules' wording) do not count it as an attack, but "No, nothing attacks it" would
  // mislead. Such a pawn is only asked about when something else attacks it (answer yes).
  const epTargets = new Set(A.chess.moves({ verbose: true }).filter(m => m.flags.includes('e')).map(m => m.to[0] + m.from[1]));
  for (const [sq, code] of Object.entries(A.board)) {
    if (typeOf(code) === 'k') continue;
    const o = other(code[0]);
    const att = A.chess.attackers(sq, o).sort();
    if (!att.length && epTargets.has(sq)) continue;
    if ([sq, ...att].some(s => ex.squares.has(s))) continue;
    const moved = A.at[sq].plies.length > 0;
    const names = att.slice(0, 2).map(s => `the ${pieceName(A.board[s])} on ${s}`);
    out.push({
      type: 'attacked', text: `Is the ${pieceName(code)} on ${sq} attacked?`, answer: att.length > 0,
      explain: att.length ? `Yes. ${cap1(fmtList(names))} ${att.length === 1 ? 'attacks' : 'attack'} it${att.length > 2 ? `, and ${att.length - 2} more` : ''}.`
        : `No. No ${COLOUR[o]} piece attacks ${sq}.`,
      squares: [sq, ...att], w: (moved ? 1.4 : 0.6) * (typeOf(code) === 'p' ? 0.8 : 1),
    });
  }
  return out;
}

export const YN_KINDS = { 'open-file': 1, castled: 0.8, sees: 1.3, check: 0.45, 'piece-on': 1.2, captured: 0.7, attacked: 1 };
const YN_GEN = [ynOpenFile, ynCastled, ynSees, ynCheck, ynPieceOn, ynCaptured, ynAttacked];

export function yesNoCandidates(A, ex = NONE()) {
  return YN_GEN.flatMap(g => g(A, ex));
}

// The wording first (a kind, then a form of it), then yes or no at even odds within it. Only
// forms that have both a yes and a no candidate in this position are asked (others only when
// no form has both), so the wording never gives the answer away: "in check?" or "open file?"
// is nearly always no in an opening, and "Has anything been captured yet?" has one answer in
// a position (with only White having captured, "Has Black captured anything?" is its no).
// A candidate's form is its wording without the squares, pieces and sides: c.form, or its kind.
// want (true/false) asks for that answer.
export const ynForm = c => c.form || c.type;
export function yesNoQuestion(A, rng = R, ex = NONE(), { level = 1, recent = [], want } = {}) {
  let all = yesNoCandidates(A, ex);
  if (!all.length) all = yesNoCandidates(A, NONE());   // everything excluded: allow repeats of a square
  const forms = [...new Set(all.map(ynForm))];
  const has = (f, yes) => all.some(c => ynForm(c) === f && c.answer === yes);
  let ok = forms.filter(f => has(f, true) && has(f, false));
  if (!ok.length && want != null) ok = forms.filter(f => has(f, want));
  if (!ok.length) ok = forms;
  const asked = all.filter(c => ok.includes(ynForm(c)));
  const kw = k => YN_KINDS[k] * (recent.includes(k) ? 0.25 : 1) * (k === 'attacked' ? 0.6 + level * 0.15 : 1);
  const kind = wpick(rng, [...new Set(asked.map(c => c.type))].map(k => [k, kw(k)]));
  const kindForms = [...new Set(asked.filter(c => c.type === kind).map(ynForm))];
  const form = kindForms.length > 1 ? rpick(rng, kindForms) : kindForms[0];
  const wantYes = want ?? rng() < 0.5;
  let pool = asked.filter(x => ynForm(x) === form && x.answer === wantYes);
  if (!pool.length) pool = asked.filter(x => ynForm(x) === form);
  const c = wpick(rng, pool.map(x => [x, x.w || 1]));
  return { kind: 'yesno', type: c.type, text: c.text, answer: c.answer, answerText: c.answer ? 'yes' : 'no', explain: c.explain, squares: c.squares, mentions: [] };
}

// The three questions for a sequence (A = analyse(moves)), in the order they are asked.
export function makeQuestions(A, { rng = R, level = 1, recent = [] } = {}) {
  const q1 = pieceQuestion(A, rng);
  const ex1 = revealedBy(q1, A);
  const q2 = squareQuestion(A, rng, ex1);
  const ex2 = mergeRevealed(ex1, revealedBy(q2, A));
  const q3 = yesNoQuestion(A, rng, ex2, { level, recent });
  return [q1, q2, q3];
}

export function isRight(q, value) {
  if (q.kind === 'square') return q.accept.includes(value);
  return value === q.answer;
}
export function answerText(q, value) {
  if (q.kind === 'piece') return value === 'empty' ? 'empty' : pieceName(value);
  if (q.kind === 'yesno') return value ? 'yes' : 'no';
  return String(value);
}

// ===================================================================================== UI
const PICK_ORDER = ['K', 'Q', 'R', 'B', 'N', 'P'];
const QUESTIONS = 3;
const COUNTDOWN_MS = 650;
const SPEECH_GRACE_MS = 4500;   // longest wait for speech beyond the pace
let api, E = {}, board, S = null, token = 0, keyFn = null, pendingPass = 0;
let recentSeqs = [], recentKinds = [], prefetched = null, enginePromise = null;

function getEngine() {
  if (!enginePromise) enginePromise = import('../lib/engine-client.js').then(m => m.createEngine()).catch(() => null);
  return enginePromise;
}
async function browserEngineMove(fen, history) {
  const e = await getEngine();
  if (!e) return null;
  try { return await e.bestMove(fen, { level: 5, history }); } catch { return null; }
}

function levelToPlay() {
  const v = api.opt('level');
  if (v && v !== 'next') return Math.min(6, Math.max(1, Math.round(+v) || 1));
  return Math.min(6, Math.max(1, (api.store.drill('move-memory').best || 0) + 1));
}

function sequenceFor(level) {
  if (prefetched && prefetched.level === level) {
    const p = prefetched.promise;
    prefetched = null;
    return p.then(seq => (seq && !recentSeqs.includes(seq.key) ? seq : build(level)));
  }
  return build(level);
}
function build(level) {
  return buildSequence(PLIES[level - 1], { avoid: recentSeqs, engineMove: browserEngineMove }).catch(() => null);
}
function prefetch(level) {
  if (prefetched?.level === level) return;
  prefetched = { level, promise: build(level) };
}

// ----- keys: bound per phase; Space/Enter on a focused button keep their native action
function bindKeys(map) {
  unbindKeys();
  keyFn = e => {
    if (!api.running || e.metaKey || e.ctrlKey || e.altKey) return;
    if (document.querySelector('.modal-back')) return;
    const t = e.target;
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(t?.tagName) || t?.isContentEditable) return;
    if ((e.key === ' ' || e.key === 'Enter') && t?.closest?.('button, a[href], summary, [role=button]')) return;
    const fn = map[e.key];
    if (!fn) return;
    e.preventDefault();
    if (e.repeat && e.key !== 'Backspace') return;
    fn(e);
  };
  document.addEventListener('keydown', keyFn);
}
function unbindKeys() {
  if (keyFn) document.removeEventListener('keydown', keyFn);
  keyFn = null;
}
const both = (keys, fn) => Object.fromEntries(keys.flatMap(k => [[k, fn], [k.toUpperCase(), fn]]));

function setPhase(p) {
  E.root.dataset.phase = p;
  E.stage.hidden = !['prep', 'intro', 'moves'].includes(p);
  E.quiz.hidden = p !== 'quiz';
  E.review.hidden = p !== 'review';
  api.dock(p === 'review' ? E.dockReview : p === 'quiz' ? E.dockQuiz : E.dockStage);
}

function setTop(left, right, frac) {
  E.level.textContent = left;
  E.count.textContent = right || '';
  E.meter.style.width = `${Math.round(Math.max(0, Math.min(1, frac || 0)) * 100)}%`;
}

// ----- a level attempt: generate, count down, show the moves, ask, review
async function newAttempt() {
  const my = ++token;
  unbindKeys();
  const level = S?.level || levelToPlay();
  S = { level, plies: PLIES[level - 1], i: -1, paused: false, timer: null, moveTok: 0, qi: 0, answers: [], locked: false };
  setPhase('prep');
  E.live.textContent = '';
  api.feedback('');
  setTop(`Level ${level}`, `${S.plies} moves`, 0);
  E.who.hidden = true;
  E.san.textContent = '';
  E.words.textContent = 'Preparing the moves…';
  setControls();
  const seq = await sequenceFor(level);
  if (my !== token || !api.running) return;
  if (!seq) { api.feedback('The moves could not be prepared. Press Stop and try again.', 'bad'); return; }
  recentSeqs = [...recentSeqs.filter(k => k !== seq.key), seq.key].slice(-12);
  S.seq = seq;
  S.A = analyse(seq.moves);
  S.qs = makeQuestions(S.A, { level, recent: recentKinds });
  recentKinds = [...recentKinds, S.qs[2].type].slice(-3);
  S.opening = openingName(seq.moves);
  intro();
}

const paced = () => PACES[api.opt('pace')] ?? PACES.medium;

function paceText() {
  const ms = paced();
  return ms ? `${(ms / 1000).toFixed(1)} s a move` : 'you set the pace';
}

function intro() {
  const my = token;
  S.i = -1;
  S.paused = false;
  setPhase('intro');
  setTop(`Level ${S.level}`, `${S.plies} moves, ${S.plies / 2} for each side`, 0);
  E.who.hidden = true;
  E.san.style.removeProperty('--n');
  setControls();
  bindMoveKeys();
  if (!paced()) {
    E.san.textContent = 'Ready';
    E.words.textContent = api.touch ? 'Tap the button below to see each move.' : 'Press Space or Next to see each move.';
    E.next.focus({ preventScroll: true });
    return;
  }
  E.words.textContent = `Get ready: ${paceText()}.`;
  let n = 3;
  const tick = () => {
    if (my !== token || S.i >= 0 || S.paused) return;
    if (n === 0) { showPly(0); return; }
    E.san.textContent = String(n--);
    S.timer = api.later(tick, COUNTDOWN_MS);
  };
  tick();
}

function showPly(i) {
  const my = token;
  S.i = i;
  const san = S.seq.moves[i];
  const side = i % 2 ? 'b' : 'w';
  setPhase('moves');
  setTop(`Level ${S.level}`, `Move ${i + 1} of ${S.plies}`, (i + 1) / S.plies);
  E.who.hidden = false;
  E.whoDot.className = `dot ${side}`;
  E.whoText.textContent = SIDE[side];
  E.san.textContent = moveLabel(i, san);
  E.san.style.setProperty('--n', String(E.san.textContent.length));
  E.words.textContent = moveWords(san);
  E.stage.classList.remove('dr-mm-in');
  void E.stage.offsetWidth;            // restart the entry animation
  E.stage.classList.add('dr-mm-in');
  setControls();
  const spoken = api.say(moveWords(san));
  schedule(my, spoken);
}

// Next move after the pace, or later if speech is still going (capped).
function schedule(my, spoken) {
  clearTimeout(S.timer);
  const tok = ++S.moveTok;
  const pace = paced();
  if (!pace) return;
  let done = !spoken;
  spoken?.then(() => { done = true; });
  const t0 = performance.now();
  const step = () => {
    if (my !== token || tok !== S.moveTok || S.paused) return;
    if (!done && performance.now() - t0 < pace + SPEECH_GRACE_MS) { S.timer = api.later(step, 120); return; }
    next();
  };
  S.timer = api.later(step, pace);
}

function next() {
  if (!S?.seq || api.busy) return;
  if (S.i + 1 < S.plies) showPly(S.i + 1);
  else toQuiz();
}

function togglePause() {
  if (!S || !paced() || !['intro', 'moves'].includes(E.root.dataset.phase)) return;
  S.paused = !S.paused;
  clearTimeout(S.timer);
  S.moveTok++;
  if (S.paused) api.setStatus(api.touch ? 'Paused. Tap Resume to go on.' : 'Paused. Press Space or Resume to go on.');
  else {
    api.setStatus('');
    if (S.i < 0) intro();
    else schedule(token, null);
  }
  setControls();
}

function restart() {
  if (!S?.seq || !['intro', 'moves'].includes(E.root.dataset.phase)) return;
  clearTimeout(S.timer);
  S.moveTok++;
  api.speech.stopSpeaking();
  api.setStatus('');
  intro();
}

function setControls() {
  const manual = !paced();
  const phase = E.root.dataset.phase;
  const live = phase === 'intro' || phase === 'moves';
  E.next.hidden = !manual || !live;
  E.pause.hidden = manual || !live;
  E.restart.hidden = !live;
  const last = S && S.i + 1 >= S.plies;
  E.nextLabel.textContent = S && S.i < 0 ? 'Show the first move' : last ? 'Go to the questions' : 'Next move';
  // the label says what the button does (no aria-pressed as well: it would read as inverted)
  E.pauseLabel.textContent = S?.paused ? 'Resume' : 'Pause';
  E.stage.classList.toggle('is-paused', !!S?.paused);
}

function bindMoveKeys() {
  const manual = !paced();
  const map = { ...both(['r'], restart) };
  if (manual) Object.assign(map, { ' ': next, Enter: next, ArrowRight: next, ...both(['n'], next) });
  else Object.assign(map, { ' ': togglePause, ...both(['p'], togglePause) });
  bindKeys(map);
}

// ----- questions
function toQuiz() {
  clearTimeout(S.timer);
  S.moveTok++;
  unbindKeys();
  api.setStatus('');
  S.qi = 0;
  setPhase('quiz');
  ask();
}

function ask() {
  const q = S.qs[S.qi];
  S.locked = false;
  setTop(`Level ${S.level}`, `Question ${S.qi + 1} of ${QUESTIONS}`, 1);
  E.qnum.textContent = q.kind === 'piece' ? 'Empty, or which piece?' : q.kind === 'square' ? 'Type the square' : 'Yes or no?';
  E.qtext.textContent = q.text;
  api.feedback('');
  E.wPiece.hidden = q.kind !== 'piece';
  E.wSquare.hidden = q.kind !== 'square';
  E.wYn.hidden = q.kind !== 'yesno';
  api.keepFocus();   // “Go to the questions” is gone, and so are the buttons of the question before
  for (const b of E.root.querySelectorAll('.dr-mm-quiz .good, .dr-mm-quiz .bad')) b.classList.remove('good', 'bad');
  if (q.kind === 'piece') {
    const map = { e: () => answer('empty'), E: () => answer('empty'), 0: () => answer('empty'), '-': () => answer('empty') };
    for (const t of PICK_ORDER) { map[t] = () => answer('w' + t); map[t.toLowerCase()] = () => answer('b' + t); }
    bindKeys(map);
  } else if (q.kind === 'square') {
    entryReset();
    const map = { Backspace: entryBack, Delete: entryClear };
    for (const c of 'abcdefgh12345678') { map[c] = () => entryPress(c); map[c.toUpperCase()] = () => entryPress(c); }
    bindKeys(map);
  } else {
    bindKeys({ ...both(['y'], () => answer(true)), ...both(['n'], () => answer(false)), ArrowLeft: () => answer(true), ArrowRight: () => answer(false) });
  }
  api.say(q.text);
}

async function answer(value) {
  if (!S?.qs || S.locked || !api.running || api.busy || E.root.dataset.phase !== 'quiz') return;
  S.locked = true;
  const q = S.qs[S.qi], ok = isRight(q, value);
  S.answers[S.qi] = { value, ok };
  markAnswer(q, value, ok);
  const last = S.qi === QUESTIONS - 1;
  const pause = api.answer(ok, {
    q: q.text, expected: q.answerText, given: answerText(q, value),
    explain: q.explain,
    review: ok ? q.explain : `${q.explain} You answered ${answerText(q, value)}.`,
    wait: last ? 0 : undefined,
  });
  if (last) api.feedback('');   // the review says it (E.live): in both places it would be heard twice
  if (!await pause) return;
  if (!last) { S.qi++; ask(); return; }
  review();
}

function markAnswer(q, value, ok) {
  if (q.kind === 'piece') {
    E.pieceBtn(value)?.classList.add(ok ? 'good' : 'bad');
    if (!ok) E.pieceBtn(q.answer)?.classList.add('good');
  } else if (q.kind === 'yesno') {
    E.ynBtn(value)?.classList.add(ok ? 'good' : 'bad');
    if (!ok) E.ynBtn(q.answer)?.classList.add('good');
  } else {
    entryShow(value, ok ? 'good' : 'bad');
  }
}

// square entry (same look and behaviour as the framework's squareEntry, bound per question)
let ef = '', er = '', eorder = [];
function entryRender(kind = '') {
  E.slotF.textContent = ef; E.slotR.textContent = er;
  E.slotF.classList.toggle('empty', !ef); E.slotR.classList.toggle('empty', !er);
  E.show.className = 'dr-entry-show' + (kind ? ' ' + kind : '');
}
function entryReset() { ef = er = ''; eorder = []; entryRender(); }
function entryShow(sq, kind) { ef = sq[0] || ''; er = sq[1] || ''; entryRender(kind); }
function entryPress(ch) {
  if (S?.locked || !api.running || api.busy || E.root.dataset.phase !== 'quiz' || S.qs[S.qi].kind !== 'square') return;
  ch = String(ch).toLowerCase();
  if (/^[a-h]$/.test(ch)) { ef = ch; eorder = eorder.filter(x => x !== 'f').concat('f'); }
  else if (/^[1-8]$/.test(ch)) { er = ch; eorder = eorder.filter(x => x !== 'r').concat('r'); }
  else return;
  entryRender();
  if (ef && er) answer(ef + er);
}
function entryBack() {
  if (S?.locked) return;
  const l = eorder.pop();
  if (l === 'f') ef = ''; else if (l === 'r') er = '';
  entryRender();
}
function entryClear() { if (S?.locked) return; entryReset(); }

// ----- review: opening name, final position with the asked squares, moves, answers
async function review() {
  const my = token;
  unbindKeys();
  const passed = S.answers.every(a => a.ok);
  const right = S.answers.filter(a => a.ok).length;
  setPhase('review');
  setTop(`Level ${S.level}`, '', 1);
  E.verdict.textContent = passed ? `Level ${S.level} passed` : `${right} of ${QUESTIONS} right this time`;
  E.verdictSub.textContent = passed
    ? afterPass(S.level, api.opt('level'), `${PLIES[S.level]} moves`)
    : `A level needs all three. Try level ${S.level} again with new moves.`;
  // The review follows the last answer at once, in place of its “Correct.” or “Wrong.”: a screen reader gets both.
  const n = QUESTIONS - 1;
  E.live.textContent = `${S.answers[n].ok ? 'Correct.' : 'Wrong.'} ${S.qs[n].explain} ${E.verdict.textContent}. ${E.verdictSub.textContent}`;
  E.root.classList.toggle('is-passed', passed);
  const op = S.opening;
  E.opName.textContent = openingTitle(op);
  E.opNote.textContent = openingNote(op, S.seq);
  board.setPosition(S.A.fen);
  board.clearMarks();
  S.qs.forEach((q, i) => board.mark(q.squares, S.answers[i].ok ? 'good' : 'bad'));
  fillLegend(E.legend, [right && ['good', 'asked, answered right'], right < QUESTIONS && ['bad', 'asked, answered wrong']].filter(Boolean));
  renderMoveList();
  renderAnswers();
  if (passed) {
    pendingPass = S.level;
    prefetch(api.opt('level') === 'next' || !api.opt('level') ? Math.min(6, S.level + 1) : S.level);
    const go = await api.pause('See results', { show: E.verdict });
    if (!go || my !== token) return;
    pendingPass = 0;
    api.end(S.level);
  } else {
    prefetch(S.level);
    const go = await api.pause(`Try level ${S.level} again`, { show: E.verdict });
    if (!go || my !== token) return;
    newAttempt();
  }
}

// The legend under a review board lists only the marks the board shows: [[kind, text]].
export function fillLegend(el, items) {
  el.replaceChildren(...items.map(([kind, text]) => {
    const item = document.createElement('span');
    item.className = 'dr-mm-li';
    const sw = document.createElement('span');
    sw.className = `dr-mm-sw ${kind}`;
    item.append(sw, text);
    return item;
  }));
  el.hidden = !items.length;
}

const orList = items => (items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} or ${items[items.length - 1]}`);
// Review heading and note for openingName(moves).
export function openingTitle(op) {
  if (op.kind === 'none') return 'Not a named line';
  if (op.kind === 'is') return op.name;
  const n = op.names.length;
  return n <= 3 ? orList(op.names) : `${op.names.slice(0, 3).join(', ')} or ${n - 3} more`;
}
export function openingNote(op, seq) {
  const engine = seq.sources.filter(s => s === 'engine').length;
  const last = op.matched ? moveLabel(op.matched - 1, seq.moves[op.matched - 1]) : '';
  if (op.kind === 'starts') return op.names.length === 1 ? 'These are its first moves.' : 'These first moves can lead to any of them.';
  if (op.kind === 'is' && op.matched < seq.moves.length) {
    return `The line ends with ${last}; ${engine ? 'the computer chose the moves after it' : 'the game went on from there'}.`;
  }
  if (op.kind === 'branch') {
    const it = op.names.length > 1 ? 'them' : 'it';
    return engine ? `The moves follow ${it} up to ${last}; the computer chose the rest.` : `The moves follow ${it} up to ${last}, then take another path.`;
  }
  return '';
}

function renderMoveList() {
  const parts = [];
  const mv = S.seq.moves;
  for (let i = 0; i < mv.length; i += 2) {
    parts.push(`<span class="n">${i / 2 + 1}.</span><span>${esc(mv[i])}</span><span>${mv[i + 1] ? esc(mv[i + 1]) : ''}</span>`);
  }
  E.moves.innerHTML = parts.join('');
}
function renderAnswers() {
  E.answers.replaceChildren(...S.qs.map((q, i) => {
    const a = S.answers[i];
    const li = document.createElement('li');
    const head = document.createElement('p');
    head.className = 'dr-mm-aq';
    const qt = document.createElement('b');
    qt.textContent = q.text;
    const chip = document.createElement('span');
    chip.className = 'chip ' + (a.ok ? 'ok' : 'on');
    chip.textContent = a.ok ? 'Right' : 'Wrong';
    head.append(qt, ' ', chip);
    const body = document.createElement('p');
    body.className = 'dr-mm-aa';
    body.textContent = a.ok ? q.explain : `${q.explain} You answered ${answerText(q, a.value)}.`;
    li.append(head, body);
    return li;
  }));
}

// ----- module
const pc = code => `<svg class="dr-mm-pc" viewBox="0 0 800 800" aria-hidden="true"><use href="#pc-${code}"/></svg>`;

export default {
  id: 'move-memory',
  how: 'The moves appear one at a time: every 3.5, 2.2 or 1.3 seconds at Slow, Medium or Fast pace (<kbd>Space</kbd> pauses), or each time you press <kbd>Space</kbd> at Manual pace. <kbd>R</kbd> restarts. Then answer three questions with the buttons or the keys shown.',
  tap: 'The moves appear one at a time: every 3.5, 2.2 or 1.3 seconds at Slow, Medium or Fast pace (Pause stops them), or each time you tap Next move at Manual pace. Then tap your answers to three questions.',
  tip: 'Say each move to yourself in words, “knight from g1 to f3”, and keep track of the pieces that moved rather than the whole board.',
  options: [
    { key: 'level', label: 'Level', type: 'seg', default: 'next', choices: LEVEL_CHOICES },
    { key: 'pace', label: 'Pace', type: 'seg', default: 'medium', choices: [['slow', 'Slow'], ['medium', 'Medium'], ['fast', 'Fast'], ['manual', 'Manual']] },
    { key: 'speak', label: 'Read the moves aloud', type: 'check', default: true, speech: true },
  ],
  mount(el, a) {
    api = a;
    const pieceRow = c => PICK_ORDER.map(t => {
      const code = c + t, key = c === 'w' ? t : t.toLowerCase();
      return `<button type="button" class="dr-mm-pbtn" data-piece="${code}" aria-label="${cap1(pieceName(code))}">${pc(code)}<kbd>${key}</kbd></button>`;
    }).join('');
    el.innerHTML = `<div class="dr-q dr-mm" data-phase="prep">
      <div class="dr-mm-top">
        <p class="dr-mm-lv" id="dr-mm-level"></p>
        <p class="dr-mm-ct" id="dr-mm-count"></p>
      </div>
      <div class="meter dr-mm-meter" aria-hidden="true"><i id="dr-mm-meter"></i></div>

      <section class="dr-mm-stage" id="dr-mm-stage" aria-label="Moves">
        <p class="dr-mm-who" id="dr-mm-who" hidden><span class="dot w" id="dr-mm-who-dot"></span><span id="dr-mm-who-text"></span></p>
        <p class="prompt dr-mm-san" id="dr-mm-san"></p>
        <p class="dr-mm-words" id="dr-mm-words" aria-live="polite"></p>
        <div class="dr-mm-ctrl">
          <button type="button" class="btn primary big" id="dr-mm-next"><span id="dr-mm-next-label">Next move</span> <kbd>Space</kbd></button>
          <button type="button" class="btn" id="dr-mm-pause"><span id="dr-mm-pause-label">Pause</span> <kbd>Space</kbd></button>
          <button type="button" class="btn ghost" id="dr-mm-restart">Restart <kbd>R</kbd></button>
        </div>
        <div class="dr-mm-dock" id="dr-mm-dock-stage"></div>
      </section>

      <section class="dr-mm-quiz" id="dr-mm-quiz" hidden>
        <p class="dr-ask" id="dr-mm-qnum"></p>
        <p class="dr-mm-qtext" id="dr-mm-qtext" aria-live="polite"></p>
        <div class="dr-mm-w" id="dr-mm-w-piece">
          <div class="dr-mm-pgrid" role="group" aria-label="Pieces">
            ${pieceRow('w')}
            ${pieceRow('b')}
            <button type="button" class="dr-mm-pbtn dr-mm-empty" data-piece="empty"><span>Empty</span><kbd>E</kbd></button>
          </div>
          <p class="dr-mm-keys">Keys: <kbd>Shift</kbd> + <kbd>K</kbd> <kbd>Q</kbd> <kbd>R</kbd> <kbd>B</kbd> <kbd>N</kbd> <kbd>P</kbd> for White, the same letters without Shift for Black, <kbd>E</kbd> for empty.</p>
        </div>
        <div class="dr-mm-w dr-entry-host" id="dr-mm-w-square">
          <div class="dr-entry">
            <div class="dr-entry-top">
              <div class="dr-entry-show" id="dr-mm-show" role="status" aria-label="Your square"><span class="dr-slot" id="dr-mm-slot-f"></span><span class="dr-slot" id="dr-mm-slot-r"></span></div>
              <button type="button" class="btn ghost dr-clear" data-k="clear">Clear</button>
            </div>
            <div class="dr-keypad" role="group" aria-label="Keypad">
              <div class="dr-keyrow">${[...'abcdefgh'].map(c => `<button type="button" class="dr-key" data-k="${c}">${c}</button>`).join('')}</div>
              <div class="dr-keyrow">${[...'12345678'].map(c => `<button type="button" class="dr-key" data-k="${c}">${c}</button>`).join('')}</div>
            </div>
          </div>
        </div>
        <div class="dr-mm-w dr-answers-host" id="dr-mm-w-yn">
          <div class="dr-answers" data-n="2">
            <button type="button" class="btn big dr-ans" data-yn="yes"><span>Yes</span><kbd>Y</kbd></button>
            <button type="button" class="btn big dr-ans" data-yn="no"><span>No</span><kbd>N</kbd></button>
          </div>
        </div>
        <div class="dr-mm-dock" id="dr-mm-dock-quiz"></div>
      </section>

      <p class="visually-hidden" id="dr-mm-live" aria-live="polite"></p>
      <section class="dr-mm-review" id="dr-mm-review" hidden>
        <div class="dr-mm-rhead">
          <p class="dr-mm-verdict" id="dr-mm-verdict"></p>
          <p class="dr-mm-vsub" id="dr-mm-vsub"></p>
          <div class="dr-mm-dock" id="dr-mm-dock-review"></div>
        </div>
        <div class="dr-mm-rgrid">
          <div class="dr-mm-rboard">
            <div class="dr-mm-opening">
              <span class="dr-mm-oplabel">Opening</span>
              <b class="dr-mm-opname" id="dr-mm-opname"></b>
              <span class="dr-mm-opnote" id="dr-mm-opnote"></span>
            </div>
            <div class="dr-mm-board" id="dr-mm-board"></div>
            <p class="dr-mm-legend" id="dr-mm-legend"></p>
          </div>
          <div class="dr-mm-rside">
            <h2>The moves</h2>
            <div class="movelist dr-mm-moves" id="dr-mm-moves"></div>
            <h2>Your answers</h2>
            <ol class="dr-mm-answers" id="dr-mm-answers"></ol>
          </div>
        </div>
      </section>
    </div>`;
    const $ = s => el.querySelector(s);
    E = {
      root: $('.dr-mm'), level: $('#dr-mm-level'), count: $('#dr-mm-count'), meter: $('#dr-mm-meter'),
      stage: $('#dr-mm-stage'), who: $('#dr-mm-who'), whoDot: $('#dr-mm-who-dot'), whoText: $('#dr-mm-who-text'),
      san: $('#dr-mm-san'), words: $('#dr-mm-words'),
      next: $('#dr-mm-next'), nextLabel: $('#dr-mm-next-label'), pause: $('#dr-mm-pause'), pauseLabel: $('#dr-mm-pause-label'), restart: $('#dr-mm-restart'),
      quiz: $('#dr-mm-quiz'), qnum: $('#dr-mm-qnum'), qtext: $('#dr-mm-qtext'),
      wPiece: $('#dr-mm-w-piece'), wSquare: $('#dr-mm-w-square'), wYn: $('#dr-mm-w-yn'),
      show: $('#dr-mm-show'), slotF: $('#dr-mm-slot-f'), slotR: $('#dr-mm-slot-r'),
      dockStage: $('#dr-mm-dock-stage'), dockQuiz: $('#dr-mm-dock-quiz'), dockReview: $('#dr-mm-dock-review'),
      review: $('#dr-mm-review'), verdict: $('#dr-mm-verdict'), verdictSub: $('#dr-mm-vsub'),
      opName: $('#dr-mm-opname'), opNote: $('#dr-mm-opnote'), moves: $('#dr-mm-moves'), answers: $('#dr-mm-answers'),
      legend: $('#dr-mm-legend'), live: $('#dr-mm-live'),
    };
    E.pieceBtn = v => el.querySelector(`[data-piece="${v}"]`);
    E.ynBtn = v => el.querySelector(`[data-yn="${v ? 'yes' : 'no'}"]`);
    E.next.addEventListener('click', () => { if (E.root.dataset.phase === 'intro' || E.root.dataset.phase === 'moves') next(); });
    E.pause.addEventListener('click', togglePause);
    E.restart.addEventListener('click', restart);
    E.wPiece.addEventListener('click', e => { const b = e.target.closest('[data-piece]'); if (b) answer(b.dataset.piece); });
    E.wYn.addEventListener('click', e => { const b = e.target.closest('[data-yn]'); if (b) answer(b.dataset.yn === 'yes'); });
    E.wSquare.addEventListener('click', e => {
      const b = e.target.closest('[data-k]');
      if (!b) return;
      if (b.dataset.k === 'clear') entryClear(); else entryPress(b.dataset.k);
    });
    board = api.board($('#dr-mm-board'), { mode: 'pieces', coords: true, label: 'The final position' });
    api.dock(E.dockStage);
    setPhase('prep');
  },
  start() {
    pendingPass = 0;
    S = null;
    newAttempt();
  },
  stop() {
    token++;
    unbindKeys();
    if (S) { clearTimeout(S.timer); S.moveTok++; }
    if (pendingPass) {
      // Stopped while the "passed" review was open: keep the pass (the framework records
      // stopped runs never, and api.end can no longer be called).
      api.store.recordDrill(api.id, pendingPass);
      pendingPass = 0;
    }
    S = null;
    api.setStatus('');
    E.root?.classList.remove('is-passed');
  },
  idle() {
    unbindKeys();
    setPhase('prep');
    bookReady();   // replay the opening book in idle moments now, not when the moves are needed
  },
};
