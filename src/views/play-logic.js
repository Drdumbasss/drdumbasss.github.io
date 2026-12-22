// Pure helpers for the Play view (src/views/play.js). No DOM: everything here runs in Node
// tests too. Games are chess.js instances; colours are 'w' | 'b'.
import { Chess } from 'chess.js';
import { ENDGAMES } from '../lib/curriculum.js';
import { sanToWords, parseMove, normalizeSpoken, EXAMPLES } from '../lib/movetext.js';

const FILES = 'abcdefgh';
const SIDE = { w: 'White', b: 'Black' };
const PIECE_WORD = { k: 'king', q: 'queen', r: 'rook', b: 'bishop', n: 'knight', p: 'pawn' };
const other = c => (c === 'w' ? 'b' : 'w');
const clampInt = (v, lo, hi, def) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : def; };

// ---------- What the player sees and may use at each blind level (0..4) ----------

export const clampBlind = b => clampInt(b, 0, 4, 2);

export function viewFor(blind) {
  const b = clampBlind(blind);
  return {
    mode: b === 0 ? 'pieces' : b === 1 ? 'dots' : 'blank', // board mode under the veil
    veil: b >= 3,            // no board at all (Board.setVeil)
    moveList: b <= 3,        // level 4 shows only the last move
    clickable: b <= 2,       // click-to-move works on visible, dotted and blank boards
    targets: b === 0,        // legal-move dots after selecting a piece
    checkMark: b === 0,      // red glow on a king in check (would reveal the king elsewhere)
  };
}

// explain: at levels 3–4 a refused move gets a square-free message; the full reason is an aid.
export function aidsFor(blind) {
  const b = clampBlind(blind);
  return { peek: b >= 1, mine: true, all: true, moves: b >= 4, takeback: b <= 2, explain: b >= 3 };
}

// ---------- Aid counters ----------

export const AIDS = ['peek', 'mine', 'all', 'moves', 'takeback', 'explain'];
export const newCounters = () => ({ peek: 0, mine: 0, all: 0, moves: 0, takeback: 0, explain: 0, illegal: 0, quizRight: 0, quizWrong: 0 });

export function countAid(counters, aid) {
  if (!AIDS.includes(aid)) throw new Error('unknown aid: ' + aid);
  counters[aid] = (counters[aid] || 0) + 1;
  return counters[aid];
}

// Aids that show the position: the result's 'Board looks' (a game record's peeks). Take-backs
// are not board looks; the full reason for a refused move is (it says where pieces stand).
export const peekCount = c => (c.peek || 0) + (c.mine || 0) + (c.all || 0) + (c.moves || 0) + (c.explain || 0);

// The result's 'Aids used' line. When the board looks come from more than one kind of aid, their
// total follows them, so the line adds up to the 'Board looks' figure beside it:
// '1 peek, 1 piece list (2 board looks), 1 take-back'.
export function aidSummary(c) {
  const parts = [];
  let kinds = 0;
  const add = (n, one, many, look = true) => { if (n) { parts.push(`${n} ${n === 1 ? one : many}`); if (look) kinds++; } };
  add(c.peek, 'peek', 'peeks');
  add((c.mine || 0) + (c.all || 0), 'piece list', 'piece lists');
  add(c.moves, 'look at the moves', 'looks at the moves');
  add(c.explain, 'explanation', 'explanations');
  if (kinds > 1) parts[kinds - 1] += ` (${peekCount(c)} board looks)`;
  add(c.takeback, 'take-back', 'take-backs', false);
  return parts.length ? parts.join(', ') : 'none';
}

// ---------- Refused moves at Move list only and Fully blind ----------

// parseMove explains a refused move from the position ('Your queen on d1 is blocked by your knight
// on f3', 'There is no piece on d4'), which tells a player who cannot see the board where pieces
// stand. At levels 3–4 the move box shows a message without that, and the full one only as an aid
// (it counts as a peek). The few messages that depend on nothing but what was typed and whose move
// it is stay as they are; any other reason, even a rule ('Pawns capture diagonally'), is given only
// for some positions, so it is held back too: typing a move must not work as a way to look.
const AS_TYPED = [
  /^It’s (White|Black)’s move\.$/,
  /^A pawn can only be promoted to a queen, rook, bishop or knight\.$/,
  /^That move isn’t legal here\.$/,
  // 'castle' when both sides are legal: saying it fits two moves is all any reply could say
  /^You can castle on either side: say kingside \(O-O\) or queenside \(O-O-O\)\.$/,
];

// res: a parseMove result. -> { text, full }: full is the message held back (null when nothing is).
// examples: moves of the kind this game has (moveExamples), in place of the parser's own.
export function refusalText(res, { blind = 0, inCheck = false, examples = null } = {}) {
  let message = res?.message || 'That is not a move in this position.';
  if (examples) {
    const [a, b] = examples, pawn = examples.find(san => /^[a-h]\d$/.test(san));
    message = message.replace(EXAMPLES, `${a}, ${b} or ${toWords(b)}`);
    if (pawn) message = message.replace('e4 or pawn to e4', `${pawn} or ${toWords(pawn)}`);   // the answer to 'pawn' alone
  }
  if (!res || res.ok || (res.code !== 'illegal' && res.code !== 'ambiguous') || !viewFor(blind).veil) return { text: message, full: null };
  if (AS_TYPED.some(re => re.test(message))) return { text: message, full: null };
  if (res.code === 'ambiguous') {
    // One move fits: the parser read 'two' or 'too' as 'to', but it may name a piece on rank 2 that
    // cannot make the move ('rook two a1'), so it plays nothing (movetext.js: the only such word).
    if ((res.candidates || []).length === 1) {
      return { text: 'That could also name a piece on rank 2: say “to”, or add the square it moves from.', full: message };
    }
    // the same target square (two knights can go there) or different ones ('pawn takes pawn')
    const tos = new Set((res.candidates || []).map(san => (String(san).match(/[a-h][1-8]/g) || []).pop()));
    return { text: tos.size === 1 ? 'More than one of your pieces can make that move: add the file or rank it moves from.'
      : 'That fits more than one move: add the square it goes to.', full: message };
  }
  return { text: inCheck ? 'That move isn’t legal here. You are in check.' : 'That move isn’t legal here.', full: message };
}

// ---------- Spoken moves: the recogniser's other transcripts ----------

// The browser's recogniser gives its best transcript and a few less likely ones. Those are only a
// way to read a move where the best one named none (unreadable, or a piece with no square), and
// one is taken only if it keeps everything the best one did name: a piece, a square, a file or a
// rank. A move the best transcript names but cannot play is refused as it is, never swapped for
// another piece's ('bishop takes c5' for the b-pawn's 'b takes c5') or another square's.
// Used by Play and Puzzles. -> a parseMove result.
export function parseSpoken(chess, text, alternatives) {
  const res = parseMove(chess, text);
  if (res.ok || !Array.isArray(alternatives) || (res.code !== 'unrecognized' && res.code !== 'empty')) return res;
  let named;
  try { named = namedIn(text); } catch { return res; }
  for (const alt of alternatives) {
    if (typeof alt !== 'string' || !alt.trim() || alt === text) continue;
    const r = parseMove(chess, alt);
    if (r.ok && keepsNames(chess, r.move, named)) return r;
  }
  return res;
}

const PIECE_OF = { king: 'k', queen: 'q', rook: 'r', bishop: 'b', knight: 'n', pawn: 'p' };

// What a transcript names, as the parser reads spoken words (normalizeSpoken): piece kinds, squares,
// and files or ranks standing alone ('e takes', 'a rook', 'rook 1'; a lone 'a' may be the article,
// but the parser reads it as the a-file first, and so does this).
function namedIn(text) {
  const t = normalizeSpoken(text).toLowerCase();
  const sq = /\b([a-h])\s?([1-8])\b/g;
  const pieces = [...t.matchAll(/\b(king|queen|rook|bishop|knight|pawn)\b/g)].map(m => PIECE_OF[m[1]]);
  const squares = [...t.matchAll(sq)].map(m => m[1] + m[2]);
  const rest = t.replace(sq, ' ');
  const files = [...rest.matchAll(/(?:^|[\s-])([a-h])(?=$|[\s-])/g)].map(m => m[1]);
  const ranks = [...rest.matchAll(/(?:^|\s)([1-8])(?=$|\s)/g)].map(m => m[1]);
  return { pieces, squares, files, ranks };
}

// Whether move (parseMove's { from, to, promotion }) keeps every name: each piece named moves, is
// promoted to or is taken; each square, file and rank named is where it comes from or goes to.
function keepsNames(chess, move, named) {
  const p = chess.get(move.from);
  if (!p) return false;
  const taken = chess.get(move.to)?.type || (p.type === 'p' && move.from[0] !== move.to[0] ? 'p' : null);
  const kinds = [p.type, move.promotion, taken];
  return named.pieces.every(k => kinds.includes(k))
    && named.squares.every(s => s === move.from || s === move.to)
    && named.files.every(f => f === move.from[0] || f === move.to[0])
    && named.ranks.every(r => r === move.from[1] || r === move.to[1]);
}

// ---------- Saying moves back ----------

// Typed notation (SAN or coordinates: 'Nf3', 'exd5', 'e8=Q', 'O-O', 'g1f3', 'Ng1-f3', '12… Nf6'),
// as opposed to words ('knight to f3') or a dictated phrase, which can be misread.
export function sanShaped(text) {
  const t = String(text || '').trim()
    .replace(/^\d+\s*(?:\.\s*)+|^\d+\s*…\s*/, '')
    .replace(/[♔♚]/g, 'K').replace(/[♕♛]/g, 'Q').replace(/[♖♜]/g, 'R').replace(/[♗♝]/g, 'B').replace(/[♘♞]/g, 'N').replace(/[♙♟]/g, 'P')
    .replace(/[+#!?]+$/, '');
  return /^[KQRBNP]?[a-h]?[1-8]?[x:-]?[a-h][1-8](?:=?\(?[QRBN]\)?)?(?:e\.?p\.?)?$/i.test(t) || /^[O0](?:-?[O0]){1,2}$/i.test(t);
}

// A move in words with both squares, to show what was played: 'rook f1 to d1', 'pawn e5 takes d6
// en passant', 'pawn e7 to e8, promotes to queen, check', 'castles kingside'. m: chess.js move.
// mark: false leaves out the check or mate (when a result that says it follows).
export function moveWords(m, { mark = true } = {}) {
  const flags = m.flags || '';
  let w;
  if (flags.includes('k')) w = 'castles kingside';
  else if (flags.includes('q')) w = 'castles queenside';
  else {
    w = `${PIECE_WORD[m.piece]} ${m.from} ${m.captured ? 'takes' : 'to'} ${m.to}`;
    if (flags.includes('e')) w += ' en passant';
    if (m.promotion) w += `, promotes to ${PIECE_WORD[m.promotion]}`;
  }
  if (!mark) return w;
  return w + (/#$/.test(m.san) ? ', checkmate' : /\+$/.test(m.san) ? ', check' : '');
}

// The computer's last move and the result, spoken together. The result says checkmate (or the
// draw) itself, so the move's own check or mate is left out: 'Queen a1. Checkmate. The computer wins.'
export const endSpeech = (san, title) => `${sanToWords(String(san).replace(/[+#]+$/, ''))}. ${title}`;

// Everything said after a move, as one text (a newer utterance cuts off the one before, so the
// parts must not be spoken one by one).
// heard: the player's move (chess.js move) when it was given by voice. It is said back first, as
//        the screen shows it, so that an eyes-free player notices a misheard move.
// san:   the computer's move, if it made one; quiz: the board check it opened; title: the result.
// 'You played knight g1 to f3. Computer: Knight f6. Board check. Where is your queen?'
export function spokenAfter({ heard = null, san = null, quiz = null, title = null } = {}) {
  const you = heard ? `You played ${moveWords(heard, { mark: !(title && !san) })}.` : '';
  if (!san) return [you, title].filter(Boolean).join(' ');
  const reply = title ? endSpeech(san, title) : sanToWords(san) + (quiz ? `. Board check. ${quiz}` : '');
  return you ? `${you} Computer: ${reply}` : reply;
}

// How far to scroll (px, + is down) to bring a box into view: its bottom onto the screen, but never
// its top under a sticky header that ends at `top`, so a box taller than the room shows its top.
// rect: the box's client rect; height: the viewport's height. Used for the move box and the result.
export function revealScroll(rect, { top = 0, height }) {
  let dy = Math.max(0, rect.bottom - height);
  if (rect.top - dy < top) dy = rect.top - top;
  return Math.abs(dy) >= 1 ? dy : 0;
}

// Every 10 of the player's moves (once per multiple, even after a take-back).
export const quizDue = (playerMoves, lastAt, every = 10) => playerMoves > 0 && playerMoves % every === 0 && playerMoves > (lastAt || 0);

// ---------- Moves and numbering ----------

export function startInfo(fen) {
  const t = String(fen).trim().split(/\s+/);
  return { turn: t[1] === 'b' ? 'b' : 'w', num: Math.max(1, parseInt(t[5], 10) || 1) };
}

// Colour and move number of ply i (0-based) of a game that started at startFen.
export function plyInfo(startFen, ply) {
  const { turn, num } = startInfo(startFen);
  const off = (turn === 'w' ? 0 : 1) + ply;
  return { color: off % 2 === 0 ? 'w' : 'b', num: num + Math.floor(off / 2) };
}

export function moveLabel(startFen, ply, san) {
  const { color, num } = plyInfo(startFen, ply);
  return color === 'w' ? `${num}. ${san}` : `${num}… ${san}`;
}

// Rows for a move table: [{ num, w: {san, ply} | null, b: {san, ply} | null }]
export function moveRows(startFen, sans) {
  const rows = [];
  sans.forEach((san, ply) => {
    const { color, num } = plyInfo(startFen, ply);
    let row = rows[rows.length - 1];
    if (!row || row.num !== num) rows.push(row = { num, w: null, b: null });
    row[color] = { san, ply };
  });
  return rows;
}

// '1. e4 e5 2. Nf3' (or '12… e5 13. Nf3' when the game started with Black to move)
export function movetext(startFen, sans) {
  return sans.map((san, ply) => {
    const { color, num } = plyInfo(startFen, ply);
    if (color === 'w') return `${num}. ${san}`;
    return ply === 0 ? `${num}… ${san}` : san;
  }).join(' ');
}

export const countMovesBy = (startFen, plies, color) => {
  let n = 0;
  for (let i = 0; i < plies; i++) if (plyInfo(startFen, i).color === color) n++;
  return n;
};

// Plies to undo so that the player's last move is taken back (with any reply after it). 0 = nothing to undo.
export function takebackPlies(startFen, plies, color) {
  for (let i = plies - 1; i >= 0; i--) if (plyInfo(startFen, i).color === color) return plies - i;
  return 0;
}

export function uciToMove(uci) {
  const m = /^([a-h][1-8])([a-h][1-8])([qrbn])?$/.exec(String(uci || ''));
  return m ? { from: m[1], to: m[2], ...(m[3] ? { promotion: m[3] } : {}) } : null;
}

// FENs of every earlier position of the game (for the engine's repetition check).
export const historyFens = chess => chess.history({ verbose: true }).map(m => m.before);

// Rebuild a game from its start and SAN moves; null if anything is invalid.
export function replay(startFen, sans = []) {
  let chess;
  try { chess = new Chess(startFen); } catch { return null; }
  for (const san of sans) {
    try { chess.move(san); } catch { return null; }
  }
  return chess;
}

export const promotionPieces = (chess, from, to) =>
  chess.moves({ square: from, verbose: true }).filter(m => m.to === to && m.promotion).map(m => m.promotion);

export const legalTargets = (chess, from) => [...new Set(chess.moves({ square: from, verbose: true }).map(m => m.to))];

// When parseMove calls a move ambiguous only because the promotion piece is missing ('e8'),
// return { from, to } so the view can ask which piece; otherwise null.
export function promotionOnly(chess, candidates) {
  if (!candidates || !candidates.length) return null;
  const moves = chess.moves({ verbose: true }).filter(m => candidates.includes(m.san));
  if (!moves.length || !moves.every(m => m.promotion && m.from === moves[0].from && m.to === moves[0].to)) return null;
  return { from: moves[0].from, to: moves[0].to };
}

export function kingSquare(chess, color) {
  for (const row of chess.board()) for (const p of row) if (p && p.type === 'k' && p.color === color) return p.square;
  return null;
}

export const resolveColor = (choice, rng = Math.random) =>
  choice === 'black' || choice === 'b' ? 'b' : choice === 'random' ? (rng() < 0.5 ? 'w' : 'b') : 'w';

// ---------- Typed (or spoken) commands in the move box ----------

const COMMANDS = [
  ['peek', /^(peek|look|show( the)? board)$/],
  ['mine', /^(mine|my pieces)$/],
  ['all', /^(all|all pieces|pieces|position|show( the)? pieces)$/],
  ['moves', /^(moves|show( the)? moves|move list)$/],
  ['undo', /^(undo|take ?back)$/],
  ['repeat', /^(repeat|again|say( it)? again|repeat( the)? move)$/],
  ['explain', /^(explain|explain it|why|why not)\??$/],
  ['resign', /^(resign|i resign)$/],
  ['help', /^(help|\?|commands)$/],
];

export function parseCommand(text) {
  const t = String(text || '').toLowerCase().replace(/[.!,]+$/, '').replace(/\s+/g, ' ').trim();
  for (const [cmd, re] of COMMANDS) if (re.test(t)) return cmd;
  return null;
}

// The words to list for a blind level, in the hint under the move box and in help: one for each
// aid the level offers (aidsFor), then repeat and resign when asked for. One list for both, so
// neither can leave out an aid the other names.
export function commandWords(blind, { repeat = true, resign = false } = {}) {
  const a = aidsFor(blind);
  return [a.peek && 'peek', a.mine && 'mine', a.all && 'all', a.moves && 'moves', a.takeback && 'undo', a.explain && 'why',
    repeat && 'repeat', resign && 'resign'].filter(Boolean);
}

// ---------- Opening book ----------

// The computer's book moves: the continuations of the OPENINGS lines (src/data/openings.js) from
// a position, the same as bookMoves gives. bookMoves indexes every line at once on first use, a
// few hundred milliseconds on the main thread (about a second on a slow phone); this index is
// built a line at a time with step(), so play.js can build it in idle moments without a freeze.
export function bookIndex(lines) {
  const todo = Array.isArray(lines) ? lines.slice() : [];
  const map = new Map();
  const keyOf = fen => String(fen).trim().split(/\s+/).slice(0, 4).join(' ');
  // Indexes the next line; true while lines remain.
  const step = () => {
    const line = todo.shift();
    if (!line) return false;
    const c = new Chess();
    for (const san of Array.isArray(line.moves) ? line.moves : []) {
      const k = keyOf(c.fen());
      let m = null;
      try { m = c.move(san); } catch { m = null; }
      if (!m) break;
      if (!map.has(k)) map.set(k, []);
      if (!map.get(k).includes(m.san)) map.get(k).push(m.san);
    }
    return todo.length > 0;
  };
  return {
    get done() { return !todo.length; },
    step,
    // Finishes the index first if it is not done.
    moves(fen) {
      while (step());
      let key;
      try { key = keyOf(new Chess(fen).fen()); } catch { key = keyOf(fen); }
      return (map.get(key) || []).slice();
    },
  };
}

// ---------- Game end (normal games) ----------

export function gameStatus(chess) {
  const turn = chess.turn();
  const check = chess.inCheck();
  if (chess.isCheckmate()) return { over: true, reason: 'checkmate', winner: other(turn), turn, check };
  if (chess.isStalemate()) return { over: true, reason: 'stalemate', winner: null, turn, check };
  if (chess.isInsufficientMaterial()) return { over: true, reason: 'insufficient', winner: null, turn, check };
  if (chess.isThreefoldRepetition()) return { over: true, reason: 'threefold', winner: null, turn, check };
  if (chess.isDrawByFiftyMoves()) return { over: true, reason: 'fifty', winner: null, turn, check };
  return { over: false, reason: null, winner: null, turn, check };
}

const DRAW_TEXT = {
  insufficient: ['Draw: not enough material', 'Neither side has enough pieces left to checkmate.'],
  threefold: ['Draw by repetition', 'The same position came up three times with the same side to move.'],
  fifty: ['Draw by the fifty-move rule', 'Fifty moves by each side without a capture or a pawn move.'],
};

// -> { result: 'win'|'loss'|'draw', reason, title, detail } (player's point of view)
export function describeGameEnd(status, player) {
  const { reason } = status;
  if (reason === 'checkmate') {
    return status.winner === player
      ? { result: 'win', reason, title: 'Checkmate. You win.', detail: 'The computer’s king is in check and has no way out.' }
      : { result: 'loss', reason, title: 'Checkmate. The computer wins.', detail: 'Your king is in check and has no way out.' };
  }
  if (reason === 'stalemate') {
    const you = status.turn === player;
    return { result: 'draw', reason, title: 'Draw by stalemate',
      detail: you ? 'You have no legal move and your king is not in check.' : 'The computer has no legal move and its king is not in check.' };
  }
  const [title, detail] = DRAW_TEXT[reason] || ['Draw', ''];
  return { result: 'draw', reason, title, detail };
}

// ---------- Endgame drills ----------

const TIPS = {
  kqk: 'Box the king in with your queen, a knight’s move away from it, until it reaches the edge. Then walk your king up and mate.',
  krk: 'Cut the king off with the rook, bring your king opposite the other king, then check along the edge.',
  kpk: 'Lead with your king, in front of the pawn, and take the opposition. Push the pawn when the way is clear.',
};

export function goalText(id, limit) {
  return id === 'kpk'
    ? `Promote to a queen that cannot be taken, within ${limit} moves.`
    : `Checkmate within ${limit} moves.`;
}

export function bestText(id, best) {
  if (!Number.isFinite(best) || best <= 0) return '';
  const n = `${best} ${best === 1 ? 'move' : 'moves'}`;
  return id === 'kpk' ? `Best play promotes in ${n}.` : `Best play mates in ${n}.`;
}

// The move limit: the ending's usual limit, or best play plus half again when the position is
// harder (some start positions need the full 10 or 16 moves, which would demand perfect play).
export const endgameLimit = (id, best) => Math.max(ENDGAMES[id]?.moveLimit || 10, Number.isFinite(best) && best > 0 ? best + Math.ceil(best / 2) : 0);

const fail = (result, reason, title, detail) => ({ success: false, result, reason, title, detail });
const stalemate = turn => fail('draw', 'stalemate', 'Stalemate', turn === 'b'
  ? 'Black has no legal move and is not in check, so the game is a draw. Before each move, make sure the black king still has a square to go to, or that you give check.'
  : 'You have no legal move and are not in check, so the game is a draw. Keep a spare king move in hand.');
const REPETITION = fail('draw', 'threefold', 'Draw by repetition', 'The same position came up three times, which is a draw.');
const FIFTY = fail('draw', 'fifty', 'Draw by the fifty-move rule', 'Fifty moves passed without a capture or a pawn move.');

// After the player's (White's) move. move = chess.js Move just played; playerMoves counts it.
export function endgameAfterPlayer(id, chess, move, playerMoves, limit) {
  if (chess.isCheckmate()) {
    return { success: true, result: 'win', reason: 'mate', title: `Checkmate in ${playerMoves} ${playerMoves === 1 ? 'move' : 'moves'}`,
      detail: 'The black king is in check with no square to go to.' };
  }
  if (id === 'kpk' && move?.promotion) {
    if (chess.isStalemate()) return stalemate(chess.turn());
    const to = move.to, p = move.promotion;
    if (p === 'b' || p === 'n') {
      return fail('draw', 'minor', `You promoted to a ${PIECE_WORD[p]}`, `King and ${PIECE_WORD[p]} cannot force mate, so this is a draw. Promote to a queen.`);
    }
    const takeable = chess.moves({ verbose: true }).some(m => m.to === to);
    if (takeable) {
      return fail('draw', 'hanging', `The new ${PIECE_WORD[p]} can be taken`,
        `The black king takes on ${to} and only the kings are left: a draw. Promote when your king guards the queening square or the black king is too far away.`);
    }
    return p === 'q'
      ? { success: true, result: 'win', reason: 'promoted', title: `Promoted on ${to}`, detail: `Your new queen on ${to} cannot be taken. King and queen against king is a win.` }
      : { success: true, result: 'win', reason: 'promoted', title: `Promoted to a rook on ${to}`, detail: `The rook cannot be taken, and king and rook against king is a win too. A queen mates faster.` };
  }
  if (chess.isStalemate()) return stalemate(chess.turn());
  if (chess.isThreefoldRepetition()) return REPETITION;
  if (chess.isDrawByFiftyMoves()) return FIFTY;
  if (playerMoves >= limit) {
    return fail('loss', 'limit', id === 'kpk' ? `No promotion in ${limit} moves` : `No mate in ${limit} moves`, TIPS[id] || '');
  }
  return null;
}

// The defender in the endgame drills is a lone king. A capture that leaves too little material
// to mate (it takes White's last piece or pawn) is always its best result, so it plays one at
// once; the engine scores every draw alike and could walk away from a hanging piece.
// -> { from, to } or null.
export function drawingCapture(chess) {
  for (const m of chess.moves({ verbose: true })) {
    if (!m.captured) continue;
    let after;
    try { after = new Chess(m.after); } catch { continue; }
    if (after.isInsufficientMaterial()) return { from: m.from, to: m.to, ...(m.promotion ? { promotion: m.promotion } : {}) };
  }
  return null;
}

// After the computer's (Black's) move.
export function endgameAfterComputer(id, chess, move) {
  if (move?.captured) {
    const w = PIECE_WORD[move.captured];
    return fail('draw', 'captured', `The king took your ${w}`,
      `Only the kings are left, so the game is a draw. ${id === 'kpk' ? 'Keep your king next to the pawn.' : `Keep the ${w} protected or out of the king’s reach.`}`);
  }
  if (chess.isStalemate()) return stalemate(chess.turn());
  if (chess.isThreefoldRepetition()) return REPETITION;
  if (chess.isDrawByFiftyMoves()) return FIFTY;
  return null;
}

// ---------- Endgame start positions ----------

// Hand-picked winning king-and-pawn positions (White to move), used while src/data/endgames.json
// has none. Each one is verified in test/play-logic.test.mjs by a retrograde KPK solver;
// `moves` = White moves to a safe queen promotion with best play by both sides.
export const KPK_POSITIONS = [
  { fen: '4k3/8/4K3/4P3/8/8/8/8 w - - 0 1', moves: 5 },   // king on the sixth rank in front of the pawn
  { fen: '8/4k3/8/3K4/4P3/8/8/8 w - - 0 1', moves: 7 },   // only Ke5 (opposition) wins
  { fen: '8/3k4/8/2K5/3P4/8/8/8 w - - 0 1', moves: 7 },   // only Kd5
  { fen: '8/4k3/8/5K2/4P3/8/8/8 w - - 0 1', moves: 7 },   // only Ke5
  { fen: '8/2k5/8/1K6/2P5/8/8/8 w - - 0 1', moves: 8 },   // only Kc5
  { fen: '8/8/8/1k6/4P3/8/3K4/8 w - - 0 1', moves: 10 },  // only Ke3
  { fen: '8/8/8/3k4/6P1/8/5K2/8 w - - 0 1', moves: 13 },  // only Kg3
  { fen: '4k3/8/8/8/8/8/4P3/4K3 w - - 0 1', moves: 14 },  // march the king to a key square
];

// Moves of the kind that this game has, for the placeholder, the line under the move box and its messages: White's,
// turned round for Black ('e5', 'Nf6', 'e1=Q'). The pawn of an ending has nothing to take, so it stays on its file.
const MOVE_EXAMPLES = {
  kqk: ['Qf4', 'Kc3'], krk: ['Ra5', 'Kc3'],
  pawns: ['e4', 'Kd2', 'exd5', 'e8=Q'], minors: ['e4', 'Nf3', 'exd5'], rooks: ['e4', 'Rd1', 'exd5', 'O-O'], full: ['e4', 'Nf3', 'exd5', 'O-O'],
};
export function moveExamples(g) {
  if (g.kind === 'endgame' && g.ending === 'kpk') {
    const map = pieceMap(g.startFen), [file] = Object.keys(map).find(sq => map[sq] === 'wp');
    return ['Kd5', `${file}7`, `${file}8=Q`];
  }
  const list = MOVE_EXAMPLES[g.kind === 'endgame' ? g.ending : g.setup] || MOVE_EXAMPLES.full;
  return g.color === 'b' ? list.map(san => san.replace(/\d/, rank => 9 - rank)) : list;
}
// 'Nf3' -> 'knight to f3', 'b7' -> 'pawn to b7'
const toWords = san => `${PIECE_WORD[/^[KQRBN]/.test(san) ? san[0].toLowerCase() : 'p']} to ${san.slice(-2)}`;

const MATERIAL = { kqk: 'KQk', krk: 'KRk', kpk: 'KPk' };

function materialOf(fen) {
  const place = String(fen).trim().split(/\s+/)[0];
  return [...place.replace(/[\d/]/g, '')].sort((a, b) => 'KQRBNPkqrbnp'.indexOf(a) - 'KQRBNPkqrbnp'.indexOf(b)).join('');
}

const fileOf = sq => sq.charCodeAt(0) - 97, rankOf = sq => sq.charCodeAt(1) - 49;
const kingDistance = (a, b) => Math.max(Math.abs(fileOf(a) - fileOf(b)), Math.abs(rankOf(a) - rankOf(b)));

// A legal endgame start: right material, White to move, kings apart, Black not in check,
// White has a move and the game is not already over.
export function isPlayableEndgame(id, fen) {
  if (!MATERIAL[id] || materialOf(fen) !== MATERIAL[id]) return false;
  let c;
  try { c = new Chess(fen); } catch { return false; }
  if (c.turn() !== 'w') return false;
  const wk = kingSquare(c, 'w'), bk = kingSquare(c, 'b');
  if (!wk || !bk || kingDistance(wk, bk) < 2) return false;
  if (c.isGameOver()) return false;
  // Black may not be in check while White is to move.
  const t = fen.trim().split(/\s+/);
  try { if (new Chess([t[0], 'b', '-', '-', '0', '1'].join(' ')).inCheck()) return false; } catch { return false; }
  return true;
}

function placementOf(pieces) { // { e1: 'K', d1: 'Q', e8: 'k' } -> 'placement'
  const rows = [];
  for (let r = 7; r >= 0; r--) {
    let row = '', empty = 0;
    for (let f = 0; f < 8; f++) {
      const p = pieces[FILES[f] + (r + 1)];
      if (!p) { empty++; continue; }
      if (empty) { row += empty; empty = 0; }
      row += p;
    }
    rows.push(row + (empty || ''));
  }
  return rows.join('/');
}

// Random legal K+Q or K+R vs K position (White to move, Black not in check and with a legal move
// if it were Black's turn), or one of the KPK positions above.
export function randomEndgame(id, rng = Math.random) {
  if (id === 'kpk') { const p = KPK_POSITIONS[Math.floor(rng() * KPK_POSITIONS.length)]; return { fen: p.fen, moves: p.moves }; }
  const piece = id === 'krk' ? 'R' : 'Q';
  const sq = () => FILES[Math.floor(rng() * 8)] + (1 + Math.floor(rng() * 8));
  for (let i = 0; i < 5000; i++) {
    const wk = sq(), wx = sq(), bk = sq();
    if (wk === wx || wk === bk || wx === bk || kingDistance(wk, bk) < 2) continue;
    const place = placementOf({ [wk]: 'K', [wx]: piece, [bk]: 'k' });
    const asBlack = new Chess(place + ' b - - 0 1');
    if (asBlack.inCheck() || asBlack.moves().length === 0) continue;
    const fen = place + ' w - - 0 1';
    if (isPlayableEndgame(id, fen)) return { fen, moves: null };
  }
  return { fen: id === 'krk' ? '8/8/8/4k3/8/8/8/R3K3 w - - 0 1' : '8/8/8/4k3/8/8/8/3QK3 w - - 0 1', moves: null };
}

// Pick a start position for an endgame drill from the data list (if it has playable entries),
// avoiding the previous position when possible; otherwise generate one.
export function pickEndgame(id, list, { rng = Math.random, avoid = null } = {}) {
  const ok = (Array.isArray(list) ? list : []).filter(e => e && typeof e.fen === 'string' && isPlayableEndgame(id, e.fen));
  if (ok.length) {
    const pool = ok.length > 1 && avoid ? ok.filter(e => e.fen !== avoid) : ok;
    const e = pool[Math.floor(rng() * pool.length)];
    return { fen: e.fen, moves: Number.isFinite(e.moves) && e.moves > 0 ? e.moves : null, source: 'data' };
  }
  for (let i = 0; i < 6; i++) {
    const g = randomEndgame(id, rng);
    if (g.fen !== avoid || i === 5) return { ...g, source: 'random' };
  }
  return null; // unreachable
}

// ---------- Board-check quiz ----------

function pieceMap(fen) {
  const map = {};
  String(fen).trim().split(/\s+/)[0].split('/').forEach((row, i) => {
    let f = 0;
    for (const ch of row) {
      if (/\d/.test(ch)) { f += +ch; continue; }
      if (f < 8) map[FILES[f] + (8 - i)] = (ch === ch.toUpperCase() ? 'w' : 'b') + ch.toLowerCase();
      f++;
    }
  });
  return map;
}

export function listWords(items) {
  if (items.length <= 1) return items.join('');
  return items.slice(0, -1).join(', ') + ' and ' + items[items.length - 1];
}

const isLightSq = sq => (fileOf(sq) + rankOf(sq)) % 2 === 1;

// A question about where one of the player's pieces stands, answered with one square.
// -> { text, squares, answer } or null. `avoid`: squares the player just moved to.
export function quizQuestion(fen, color, { rng = Math.random, avoid = [] } = {}) {
  const map = pieceMap(fen);
  const own = t => Object.keys(map).filter(s => map[s] === color + t).sort();
  const qs = [];
  const add = (one, many, squares) => {
    if (!squares.length) return;
    qs.push(squares.length === 1
      ? { text: `Where is your ${one}?`, squares, answer: `Your ${one} is on ${squares[0]}.` }
      : { text: `Where is one of your ${many}?`, squares, answer: `Your ${many} are on ${listWords(squares)}.` });
  };
  add('queen', 'queens', own('q'));
  add('rook', 'rooks', own('r'));
  add('knight', 'knights', own('n'));
  const bishops = own('b');
  if (bishops.length === 1) add('bishop', 'bishops', bishops);
  else for (const shade of ['light', 'dark']) add(`${shade}-squared bishop`, `${shade}-squared bishops`, bishops.filter(s => isLightSq(s) === (shade === 'light')));
  add('king', 'kings', own('k'));
  if (qs.length < 3) { // few pieces: ask about pawns too
    const pawns = own('p');
    for (const f of FILES) {
      const onFile = pawns.filter(s => s[0] === f);
      if (onFile.length === 1) add(`${f}-pawn`, `${f}-pawns`, onFile);
    }
  }
  if (!qs.length) return null;
  const fresh = qs.filter(q => !q.squares.every(s => avoid.includes(s)));
  const pool = fresh.length ? fresh : qs;
  return pool[Math.floor(rng() * pool.length)];
}

const NUMBER_WORDS = { one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8' };

// First square named in typed or spoken text: 'd1', 'D1', 'Qd1', 'queen on d 1', 'd one'.
export function extractSquare(text) {
  const t = String(text || '').toLowerCase().replace(/\b(one|two|three|four|five|six|seven|eight)\b/g, w => NUMBER_WORDS[w]);
  const m = /([a-h])\s?([1-8])(?![0-9])/.exec(t);
  return m ? m[1] + m[2] : null;
}

export function checkQuizAnswer(q, text) {
  const square = extractSquare(text);
  return { square, correct: !!square && q.squares.includes(square) };
}

// ---------- Records and saved state ----------

export function buildRecord({ kind, id, level, blind, color, result, counters, plies, secs }) {
  const c = counters || newCounters();
  const rec = {
    kind, id, level, blind, color: color === 'b' ? 'black' : 'white', result,
    peeks: peekCount(c), illegal: c.illegal || 0, plies,
    aids: { peek: c.peek || 0, mine: c.mine || 0, all: c.all || 0, moves: c.moves || 0, takeback: c.takeback || 0, explain: c.explain || 0 },
    secs: Math.max(0, Math.round(secs || 0)),
  };
  if ((c.quizRight || 0) + (c.quizWrong || 0)) rec.quiz = { right: c.quizRight || 0, asked: (c.quizRight || 0) + (c.quizWrong || 0) };
  return rec;
}

// Validate a saved game (snapshot / prefs 'play.current'); returns a clean copy or null.
export function cleanSaved(s) {
  if (!s || typeof s !== 'object' || s.v !== 1) return null;
  if (s.kind !== 'game' && s.kind !== 'endgame') return null;
  if (typeof s.startFen !== 'string' || !Array.isArray(s.sans) || !s.sans.every(x => typeof x === 'string')) return null;
  if (s.color !== 'w' && s.color !== 'b') return null;
  if (s.kind === 'endgame' && !ENDGAMES[s.ending]) return null;
  if (!replay(s.startFen, s.sans)) return null;
  const counters = { ...newCounters() };
  for (const k of Object.keys(counters)) counters[k] = clampInt(s.counters?.[k], 0, 1e6, 0);
  const q = s.quizQ;
  return {
    v: 1, kind: s.kind, setup: typeof s.setup === 'string' ? s.setup : null, ending: s.kind === 'endgame' ? s.ending : null,
    startFen: s.startFen, sans: s.sans.slice(), color: s.color,
    level: clampInt(s.level, 1, 8, 3), blind: clampBlind(s.blind), quiz: !!s.quiz,
    best: Number.isFinite(s.best) ? s.best : null, limit: Number.isFinite(s.limit) ? s.limit : null,
    counters, inBook: !!s.inBook, lastQuizAt: clampInt(s.lastQuizAt, 0, 1e6, 0),
    quizQ: q && Array.isArray(q.squares) && typeof q.text === 'string' && typeof q.answer === 'string' ? { text: q.text, squares: q.squares.slice(), answer: q.answer } : null,
    elapsed: Math.max(0, Number(s.elapsed) || 0),
    over: s.over && typeof s.over === 'object' && typeof s.over.title === 'string' ? { ...s.over } : null,
    review: Number.isFinite(s.review) ? s.review : null,
    recorded: !!s.recorded,
  };
}

// PGN text of a game, for the Copy button (replaying a blind game on a real board is good practice).
// result: '1-0' | '0-1' | '1/2-1/2' | '*'
export function pgnOf({ startFen, sans, white = '?', black = '?', result = '*', event = 'Blindfold game', date = new Date() }) {
  const p = n => String(n).padStart(2, '0');
  const tags = [['Event', event], ['Site', 'Blindfold chess trainer'], ['Date', `${date.getFullYear()}.${p(date.getMonth() + 1)}.${p(date.getDate())}`],
    ['White', white], ['Black', black], ['Result', result]];
  if (startFen && startFen !== new Chess().fen()) tags.push(['SetUp', '1'], ['FEN', startFen]);
  const head = tags.map(([k, v]) => `[${k} "${String(v).replace(/["\\]/g, '')}"]`).join('\n');
  const body = (movetext(startFen, sans) + ' ' + result).trim().replace(/…/g, '...');
  return `${head}\n\n${body}\n`;
}

// PGN result from the player's point of view of a finished game.
export function pgnResult(over, player, chess) {
  if (!over) return '*';
  if (over.result === 'draw') return '1/2-1/2';
  if (chess?.isCheckmate?.()) return chess.turn() === 'w' ? '0-1' : '1-0';
  if (over.result === 'loss' || over.result === 'resign') return over.reason === 'limit' ? '*' : player === 'w' ? '0-1' : '1-0';
  if (over.result === 'win') return over.reason === 'promoted' ? '*' : player === 'w' ? '1-0' : '0-1';
  return '*';
}
