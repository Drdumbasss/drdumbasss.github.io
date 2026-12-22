// Move text: how learners enter moves without a board (typing or voice dictation), and how
// moves and positions are turned into words that read well on screen and through TTS.
//
// API
//   parseMove(chess, text)
//     -> { ok:true,  move:{ from, to, promotion?, san }, heard }
//      | { ok:false, code:'empty'|'unrecognized'|'ambiguous'|'illegal', message, candidates?:[san], heard? }
//     `chess` is a chess.js Chess instance (a FEN string also works). It is never mutated.
//     `message` is one sentence that explains the problem using the position (squares named).
//     `candidates` (code 'ambiguous') are the SANs of the moves that fit, sorted.
//     `heard` (extra, optional) is the input as it was understood, e.g. 'knight to f3'.
//   sanToWords(san)       'Nxf3+' -> 'Knight takes f3, check'
//   pieceList(fen)        { w:['Kg1','Qd1','Ra1','Rf1','f2',…], b:[…] }  K Q R B N, then pawns as bare squares
//   positionToText(fen)   { white:'Kg1, Qd1, …', black:'Kg8, …', toMove:'White'|'Black',
//                           words:'White: king g1, queen d1, rooks a1 and f1, pawns f2, g2 and h2. Black: … White to move.' }
//   normalizeSpoken(text) what a typed or dictated phrase reads as, for showing "Heard: …" ('Night to F 3.' -> 'knight to f3')
//
// Accepted input (case-insensitive except where noted)
//   SAN with or without + # ! ? x and figurines: Nf3, nf3, Nxe5, exd5, ed5, Qh4#, e8=Q, e8Q, e8q, e8(Q), bxa8=N,
//     Nbd7, R1e2, Qh4e1, O-O, 0-0, o-o, OO, O-O-O; a leading move number ("1. e4", "12...Nf6", "1 e4",
//     "one e4") is ignored.
//     An upper-case B in notation with lower-case squares ("Bxc5", "Bc4", "B xc5", "B x c5") is the bishop.
//     Lower-case "bxc5", and the letter b said before "takes" ("b takes c5", "B takes C5", as dictation writes
//     it), is the b-pawn, as in SAN; it is read as the bishop only when you have no b-pawn. "bc4", "B c4" and
//     all-capital "BC4" or "BXC5" may be either: if only one is legal it is used, if both are it is 'ambiguous'.
//   Coordinates / long algebraic: e2e4, e2-e4, e2 e4, e2 to e4, from e2 to e4, e7e8q, Ng1-f3, Ng1xf3.
//     King to its castling square (e1g1, Kg1) or onto its own rook (e1h1) castles when that is legal.
//   Words, typed or dictated: "knight to f3", "Knight takes e5", "queen h5 check", "pawn takes d5", "e takes d5",
//     "e-pawn takes d5", "a-rook to d1", "rook 1 e2", "knight on b1 to d2", "takes e5 with the knight",
//     "bishop takes knight", "castle", "castles kingside", "short castle", "castle long", "e8 queen",
//     "e8 promote to knight", "pawn to e8 equals queen", "a takes b8 queen", "e takes d6 en passant", "en passant".
//     A piece named after the square promotes only where one of your pawns could promote ("e8 queen");
//     elsewhere it is the piece that moves ("f3 knight").
//   Dictation quirks: night/nite/knights/horse -> knight, rock/brook -> rook, pond/porn/paun/prawn -> pawn,
//     plurals; spoken letters (ay/alpha, be/bee/bravo, see/sea/charlie, dee/delta, echo, ef/eff/foxtrot,
//     gee/golf, aitch/age/hotel); numbers (one/won, two/too/to, three/tree/free, four/for/fore, five, six,
//     seven, eight/ate); split squares ("E 4", "e-four", "d 4"); "king side"; "oh oh oh"; filler such as
//     "I play", "my move is", "um", "please"; trailing punctuation.
//
// How text is read
//   1. lex(): the text is cut into tokens; every token has one or more possible meanings, each with a cost
//      (0 = usual meaning, 1 = unusual), e.g. "to" = connector (0) or the digit 2 (1); "a" = the a-file (0) or
//      the article (1); a lone "b" = bishop or b-file (both 0), but the b-file (0) or bishop (1) before "takes".
//      A letter joined to the word after it ("a-rook", "b-bishop") is only a file. After "let's", "let me" or
//      "I", "see" is only the verb, and after "go", "going" or "play", "for" is only filler ("let's see, d4",
//      "going for d4"), except right before "takes" or "x".
//   2. readings(): every combination of meanings (bounded) is a reading; interpret() turns a reading into
//      constraints (piece, origin square/file/rank, destination, capture, captured piece, promotion,
//      castling side, en passant, colour) or rejects it.
//   3. The constraints filter the LEGAL moves of the position. Among the cheapest readings that fit any legal
//      move: one move -> ok; several -> 'ambiguous'. A promotion with no piece named becomes a queen.
//      A reading that drops a file or rank the learner may have named ("a rook", "see takes", "rook 2 d2",
//      "bxc5" as the bishop) never moves another piece when the reading that keeps the name fits no legal move
//      and the name points at a piece of ours (or "a", "see" or "for" is not right before a piece name: "see
//      e4", "knight a to e6"). The move is refused as the named form would be: 'illegal', or 'ambiguous' when
//      the word usually means what the dropping reading says ("rook two d2": "two" is mostly "to"). "two" or
//      "too", and an article or filler right before a piece name, name nothing when no piece of the kind on that
//      file or rank could make the move even on an empty board ("knight two g5", "a pawn to e4", "a knight to
//      f3"), or when ours there are bishops of the other colour ("bishop two h7" with a dark bishop on b2). The
//      digit 2 ("knight 2 g5") and the lower-case b before "takes" (the b-pawn) always name what stands there.
//   4. If nothing fits, explain() says why, taking the reading whose failure is most specific, and names any
//      other piece of the kind that can make the move.
//
// Words for speech (sanToWords)
//   Squares stay as "f3" (TTS reads letter + number). A file letter is never left standing alone, because a
//   lone "a" is read as the article: pawn captures say "e-pawn takes d5", "a-pawn takes b5"; a file
//   disambiguation says "a-rook to d1", "b-knight to d7" (as in "the a-rook"). A rank disambiguation keeps
//   the digit: "Rook 1 e2". "to" is never put straight after a number (it would sound like "two").
//   Promotion and check are appended: "e8, promotes to queen, checkmate". parseMove reads all of these back.
import { Chess } from 'chess.js';
import { SQUARES, fileIdx, rankIdx, sqName, isLight, sameFile, sameRank, sameDiagonal, between,
  isKnightJump, knightMoves, kingMoves, ray } from './squares.js';

const NAME = { k: 'king', q: 'queen', r: 'rook', b: 'bishop', n: 'knight', p: 'pawn' };
const PLURAL = { k: 'kings', q: 'queens', r: 'rooks', b: 'bishops', n: 'knights', p: 'pawns' };
const SIDE_NAME = { w: 'White', b: 'Black' };
const OPP = { w: 'b', b: 'w' };
const ORDER = 'kqrbnp';
const COUNT = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
const EXAMPLE = { k: 'Ke2', q: 'Qd3', r: 'Rd1', b: 'Bc4', n: 'Nf3', p: 'e4' };

// What the messages give as examples when no piece was named. Play puts moves of its own game there (refusalText).
export const EXAMPLES = 'e4, Nf3 or knight to f3';
const MSG = {
  empty: `Enter a move, for example ${EXAMPLES}.`,
  unrecognized: `Couldn't read that as a move. Try something like ${EXAMPLES}.`,
  multi: 'Enter one move at a time.',
  epRule: 'En passant is only possible straight after an enemy pawn moves two squares and lands beside one of your pawns.',
  badPromo: 'A pawn can only be promoted to a queen, rook, bishop or knight.',
  generic: "That move isn't legal here.",
};

const cap1 = s => s.charAt(0).toUpperCase() + s.slice(1);
const joinList = (items, conj = 'and') =>
  items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} ${conj} ${items[items.length - 1]}`;
const countWord = n => COUNT[n] || String(n);
const chebyshev = (a, b) => Math.max(Math.abs(fileIdx(a) - fileIdx(b)), Math.abs(rankIdx(a) - rankIdx(b)));

// ---------------------------------------------------------------------------------------------
// Lexicon: word -> possible meanings { k: kind, v: value, cost }.
// Kinds: sq file rank piece cap to from promo castle side ep check color with fill unknown
// `hides`: a meaning that drops the file or rank the same word can name ("a" as the article, "2" as "to");
// resolve() never lets such a reading move a piece other than the one the name points at (see namedFailure).

const LEX = new Map();
const A = (k, v = null, cost = 0, extra) => ({ k, v, cost, ...extra });
const HIDES = { hides: true };
const lexAdd = (words, ...alts) => { for (const w of words.trim().split(/\s+/)) LEX.set(w, alts); };

lexAdd('king kings k', A('piece', 'k'));
lexAdd('queen queens quean kween q', A('piece', 'q'));
lexAdd('rook rooks rock rocks brook brooks ruck rok r', A('piece', 'r'));
lexAdd('bishop bishops bishup', A('piece', 'b'));
lexAdd('knight knights night nights nite nites knite knites kt horse horses n', A('piece', 'n'));
lexAdd('pawn pawns pond ponds porn paun prawn prawns pon pan p', A('piece', 'p'));
lexAdd('b', A('piece', 'b'), A('file', 'b'));
lexAdd('a', A('file', 'a'), A('fill', null, 1, HIDES));
lexAdd('ay alpha alfa', A('file', 'a'));
lexAdd('be bee bravo', A('file', 'b'));
lexAdd('c cee sea charlie', A('file', 'c'));
lexAdd('see', A('file', 'c'), A('fill', null, 1, HIDES));
lexAdd('d dee de delta', A('file', 'd'));
lexAdd('the', A('fill'), A('file', 'd', 1));
lexAdd('e ee echo', A('file', 'e'));
lexAdd('f ef eff foxtrot', A('file', 'f'));
lexAdd('g gee jee ji golf', A('file', 'g'));
lexAdd('h aitch haitch age hotel', A('file', 'h'));
lexAdd('1 one won', A('rank', '1'));
lexAdd('2', A('rank', '2'), A('to', null, 1, HIDES));
lexAdd('two too', A('to', null, 0, HIDES), A('rank', '2'));
lexAdd('to', A('to'), A('rank', '2', 1));
lexAdd('3 three tree free', A('rank', '3'));
lexAdd('4 four fore', A('rank', '4'));
lexAdd('for', A('rank', '4'), A('fill', null, 1, HIDES));
lexAdd('5 five fife', A('rank', '5'));
lexAdd('6 six', A('rank', '6'));
lexAdd('7 seven', A('rank', '7'));
lexAdd('8 eight ate', A('rank', '8'));
lexAdd('x takes take took taking captures capture captured capturing', A('cap'));
lexAdd('- onto', A('to'));
lexAdd('from', A('from'));
lexAdd('= promote promotes promoted promoting promotion equals equal becomes become into', A('promo'));
lexAdd('castle castles castling castled', A('castle'));
lexAdd('kingside', A('side', 'k', 0, { strong: true }));
lexAdd('queenside', A('side', 'q', 0, { strong: true }));
lexAdd('short', A('side', 'k'));
lexAdd('long', A('side', 'q'));
lexAdd('enpassant passant ep', A('ep'));
lexAdd('check checks checking checkmate mate mates + ++ #', A('check'));
lexAdd('white whites', A('color', 'w'));
lexAdd('black blacks', A('color', 'b'));
lexAdd('with using', A('with'));
lexAdd(`i i'll i'm i'd i've will would like play plays played playing move moves moving moved go goes going
  went my mine is it it's its um umm uh uhh er erm hmm hm oh ok okay so and then please thanks thank you let's
  lets let me us we we'll now next think maybe want wanna gonna just also well alright on at of in an piece
  square there here should could can ! ? !! ?? !? ?!`, A('fill'));
// Thinking aloud: after these words "see" is the verb ("let's see, d4") and "for" is filler ("going for d4"),
// not the c-file or rank 4 (lex() keeps the letter right before "takes" or "x": "let's see takes d5").
const LEAD = {
  see: new Set(["let's", 'lets', 'let', 'me', 'us', 'i', "i'll", 'we', "we'll", 'you']),
  for: new Set(['go', 'goes', 'going', 'went', 'play', 'plays', 'playing', 'played']),
};

const FIGURINE = { '♔': 'K', '♚': 'K', '♕': 'Q', '♛': 'Q', '♖': 'R', '♜': 'R', '♗': 'B', '♝': 'B', '♘': 'N', '♞': 'N', '♙': 'P', '♟': 'P' };
// SAN, long algebraic and coordinates in one chunk: piece? file? rank? capture? -? square promotion?
const SAN_RE = /^([KQRBNPkqrbnp])?([a-hA-H])?([1-8])?([xX:])?-?([a-hA-H][1-8])(?:=?\(?([QRBNKPqrbnkp])\)?)?$/;
const CASTLE_RE = /^[oO0](?:-?[oO0]){1,2}$/;
// A move number without a dot before a move, typed or dictated: "1 e4", "one e4", "12 Nf3", "for e4".
// Move numbers never start with 0, so "00 check" stays castling.
const BARE_NUMBER = /^\s*(?:[1-9]\d{0,2}|one|won|two|three|tree|free|four|for|fore|five|fife|six|seven|eight|ate|nine|ten|eleven|twelve)(?:\s*[,:;)]\s*|\s+)(?=[a-z])/i;

// Text -> tokens [{ raw, alts:[meaning], chunk, san?, hint? }]. `multi` flags several complete moves.
function lex(text) {
  let s = String(text ?? '');
  try { s = s.normalize('NFKC'); } catch { /* very old engines */ }
  s = s.replace(/[♔♚♕♛♖♜♗♝♘♞♙♟]\uFE0F?/g, ch => FIGURINE[ch[0]])
    .replace(/[\u2018\u2019\u02BC`\u00B4]/g, "'")
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/[×✕✖]/g, 'x')
    .replace(/->|→|⟶|=>/g, ' - ');
  // Phrases first, so that later steps see single words.
  s = s.replace(/e\.\s?p\.?/gi, ' enpassant ')
    .replace(/\b(?:en|on|in|an|and|un|ann|ahn|aun)[\s-]*pass?(?:ant|ent|ante|aunt|ont|on|an|en)s?\b/gi, ' enpassant ')
    .replace(/\bin\s+passing\b/gi, ' enpassant ')
    .replace(/\b(king|queen)(?:'?s)?[\s-]*side\b/gi, (m, p) => ` ${p.toLowerCase()}side `)
    .replace(/\bcheck[\s-]*mate\b/gi, ' checkmate ')
    .replace(/\bturns?\s+into\b/gi, ' promote ')
    .replace(/\bqueening\b/gi, ' promote queen ')
    .replace(/\bunder[\s-]*promot(?:e|es|ed|ing|ion)\b/gi, ' promote ')
    // Castling written or spoken with separators; "ooo"/"oo" are single castling chunks below.
    // (no space after, so a check mark stays on the chunk: "O-O+").
    .replace(/\b(?:o|oh|zero|0)(?:\s*-\s*|\s+)(?:o|oh|zero|0)(?:\s*-\s*|\s+)(?:o|oh|zero|0)\b/gi, ' ooo')
    .replace(/\b(?:o|oh|zero|0)(?:\s*-\s*|\s+)(?:o|oh|zero|0)\b/gi, ' oo')
    .replace(/^\s*\d+\s*\.(?:\s*\.)*\s*/, ' ') // leading move number: "1. e4", "12...Nf6"
    .replace(BARE_NUMBER, ' ');
  const tokens = [];
  let fullMoves = 0;
  s.split(/[\s,;]+/).filter(Boolean).forEach((chunk, id) => { if (lexChunk(chunk, tokens, id)) fullMoves++; });
  tokens.forEach((t, i) => {
    const next = tokens.slice(i + 1).find(n => n.alts.some(a => a.k !== 'fill'));
    const beforeCap = !!next?.alts.some(a => a.k === 'cap');
    // "let's see, d4", "I'll go for e4": the verb and the filler, not the c-file and rank 4 (see LEAD).
    if (LEAD[t.raw]?.has(tokens[i - 1]?.raw) && !beforeCap) { t.alts = [A('fill')]; return; }
    // A lone "b" (or the lower-case b of "bxc5") beside the word bishop is the b-file ("b bishop to d4").
    // Right before "takes" or "x" it is the b-pawn, as in SAN, and the bishop only when there is no b-pawn
    // (namedFailure); but a capital B in notation with proper casing ("B xc5", "B x c5") is the bishop, as
    // in "Bxc5" ("B takes C5" and "B x C5" are the letter, as dictation writes it).
    if (t.raw !== 'b' || !t.alts.some(a => a.k === 'piece')) return;
    const sq = tokens.slice(i + 1).find(n => n.alts.some(a => a.k === 'sq'));
    if ([tokens[i - 1], tokens[i + 1]].some(n => n && /^bish/.test(n.raw))) t.alts = [A('file', 'b')];
    else if (beforeCap && t.typed === 'B' && /^[x:]$/i.test(next.raw) && /[a-h]/.test(sq?.raw || '')) {
      t.alts = [A('piece', 'b')];
      t.hint = [A('file', 'b')];
    } else if (beforeCap) t.alts = [A('file', 'b'), A('piece', 'b', 1, HIDES)];
  });
  return { tokens, multi: fullMoves > 1 };
}

// Adds the tokens of one chunk. Returns true when the chunk is a complete move on its own beyond a bare
// square (Nf3, exd5, e8=Q, O-O), used to spot several moves pasted at once.
function lexChunk(raw, out, id) {
  let c = raw.replace(/^["'(\[{<]+/, '').replace(/["')\]}>.,;:]+$/, '');
  let mark = '';
  for (let i = 0; i < 4; i++) { // trailing annotations and check marks: "Nf3+!", "e8=Q#"
    const m = /^(.+?)([!?]+|[+#]+)$/.exec(c);
    if (!m) break;
    if (/[+#]/.test(m[2]) && !mark) mark = /#|\+\+/.test(m[2]) ? '#' : '+';
    c = m[1].replace(/[.,;]+$/, '');
  }
  if (!c) return false;
  const push = t => out.push({ chunk: id, ...t });
  const finish = (full, san) => {
    if (mark) push({ raw: mark, alts: [A('check')], san: san && san + mark });
    return full;
  };

  if (CASTLE_RE.test(c)) {
    const side = c.replace(/-/g, '').length === 3 ? 'q' : 'k';
    const san = side === 'q' ? 'O-O-O' : 'O-O';
    push({ raw: c, alts: [A('castle', side)], san: san + mark });
    return finish(true, san);
  }
  let ep = false;
  const epm = /^(.*[1-8])ep$/i.exec(c);
  if (epm) { c = epm[1]; ep = true; }
  const m = SAN_RE.exec(c);
  if (m) {
    const [, P, ff, fr, x, to, pr] = m;
    // Proper SAN casing (an upper-case piece letter with lower-case squares) makes "B" strictly a bishop.
    const proper = /[a-h]/.test(c) && /[KQRBN]/.test(c);
    const san = normSan(m) + mark;
    if (P) {
      const t = P.toLowerCase();
      if (t === 'b' && !ff) {
        if (P === 'B' && proper) push({ raw: P, alts: [A('piece', 'b')], hint: [A('file', 'b')], san });
        // "b1d2": a b followed by a rank is the b-file of a coordinate move, not a bishop.
        else if (fr) push({ raw: P, alts: [A('file', 'b')], san });
        else push({ raw: P, alts: [A('piece', 'b'), A('file', 'b')], san });
      } else push({ raw: P, alts: [A('piece', t)], san });
    }
    if (ff) push({ raw: ff, alts: [A('file', ff.toLowerCase())], san });
    if (fr) push({ raw: fr, alts: [A('rank', fr)], san });
    if (x) push({ raw: x, alts: [A('cap')], san });
    push({ raw: to, alts: [A('sq', to.toLowerCase())], san });
    if (pr) {
      push({ raw: '=', alts: [A('promo')], san });
      push({ raw: pr, alts: [A('piece', pr.toLowerCase())], san });
    }
    if (ep) push({ raw: 'ep', alts: [A('ep')], san });
    return finish(!!(P || x || pr || (ff && !fr)), san);
  }
  let w = c.toLowerCase();
  if (!LEX.has(w) && /'s$/.test(w) && LEX.has(w.slice(0, -2))) w = w.slice(0, -2);
  if (LEX.has(w)) { push({ raw: w, alts: LEX.get(w), typed: c }); return finish(false); }
  // A word glued to a square: "knightf3", "takese5".
  const g = /^([a-z']+?)-?([a-h][1-8])$/.exec(w);
  if (g && LEX.has(g[1])) {
    push({ raw: g[1], alts: LEX.get(g[1]) });
    push({ raw: g[2], alts: [A('sq', g[2])] });
    return finish(false);
  }
  // Hyphen or '=' compounds: "e-pawn", "e-four", "e8=queen", "a-rook". A letter joined to the word after it
  // is a file there, never the article or a bishop: "a-rook", "c-pawn", "b-bishop". A letter at the end keeps
  // its meanings: "b8-B" promotes to a bishop.
  if (/[-=]/.test(c) && c.length > 1) {
    const parts = c.split(/(=)|-/).filter(Boolean);
    if (parts.length > 1) {
      parts.forEach((p, j) => {
        const at = out.length;
        lexChunk(p, out, id);
        const t = out[at];
        if (out.length === at + 1 && t.alts.some(a => a.k === 'file') && /^[a-z]{2,}$/i.test(parts[j + 1] || '')) {
          t.alts = t.alts.filter(a => a.k === 'file');
        }
      });
      return finish(false);
    }
  }
  push({ raw: c, alts: [A('unknown', c)] });
  return finish(false);
}

// Canonical text of a SAN chunk for display: "NF3" -> "Nf3", "E4" -> "e4", "e8q" -> "e8=Q".
function normSan([, P, ff, fr, x, to, pr]) {
  const piece = !P ? '' : P === 'b' ? 'b' : P.toUpperCase();
  return piece + (ff || '').toLowerCase() + (fr || '') + (x ? 'x' : '') + to.toLowerCase() + (pr ? '=' + pr.toUpperCase() : '');
}

// Every combination of token meanings, cheapest first (stable). Bounded to `max` readings: tokens beyond
// the bound keep their usual meaning.
function readings(tokens, max = 256) {
  const free = [];
  let total = 1;
  tokens.forEach((t, i) => {
    if (t.alts.length > 1 && total * t.alts.length <= max) { total *= t.alts.length; free.push(i); }
  });
  const list = [];
  for (let n = 0; n < total; n++) {
    const pick = tokens.map(t => t.alts[0]);
    let k = n;
    for (const i of free) { const len = tokens[i].alts.length; pick[i] = tokens[i].alts[k % len]; k = Math.floor(k / len); }
    const items = pick.map((a, i) => ({ ...a, chunk: tokens[i].chunk }));
    list.push({ items, cost: items.reduce((sum, a) => sum + a.cost, 0) });
  }
  return list.sort((a, b) => a.cost - b.cost);
}

// Drop filler and check marks (a move is legal or not whatever the learner says about check), and
// merge a file followed by a rank into a square.
function compact(items) {
  const a = items.filter(it => it.k !== 'fill' && it.k !== 'check');
  const b = [];
  for (let i = 0; i < a.length; i++) {
    if (a[i].k === 'file' && a[i + 1]?.k === 'rank') { b.push({ k: 'sq', v: a[i].v + a[i + 1].v, chunk: a[i].chunk }); i++; } else b.push(a[i]);
  }
  return b;
}

const CASTLE_SQ = { g1: 'k', g8: 'k', c1: 'q', c8: 'q' };

// One reading -> { kind:'move', c } | { kind:'incomplete', piece } | { kind:'invalid' }.
// `pos` (optional): { us, promoFiles } — the side to move and the files where one of its pawns could promote.
function interpret(items, pos) {
  const INVALID = { kind: 'invalid' };
  if (items.some(x => x.k === 'unknown')) return INVALID;
  const b = compact(items);
  if (!b.length) return INVALID;
  const c = { castle: null, castleTo: null, piece: null, from: null, fromFile: null, fromRank: null, to: null,
    capture: false, target: null, promo: null, ep: false, color: null, pushOnly: false, coords: false };
  const setOnce = (key, v) => { if (c[key] && c[key] !== v) return false; c[key] = v; return true; };

  // Castling.
  if (b.some(x => x.k === 'castle' || (x.k === 'side' && x.strong))) {
    let side = null;
    for (const x of b) {
      if (x.k === 'castle' || x.k === 'side') {
        if (x.v) { if (side && side !== x.v) return INVALID; side = x.v; }
      } else if (x.k === 'color') {
        if (!setOnce('color', x.v)) return INVALID;
      } else if (x.k === 'sq' && CASTLE_SQ[x.v]) {
        if ((side && side !== CASTLE_SQ[x.v]) || c.castleTo) return INVALID;
        side = CASTLE_SQ[x.v]; c.castleTo = x.v;
      } else if (!(x.k === 'to' || (x.k === 'piece' && x.v === 'k'))) return INVALID;
    }
    c.castle = side || 'any';
    return { kind: 'move', c };
  }

  const sqIdx = [];
  b.forEach((x, i) => { if (x.k === 'sq') sqIdx.push(i); });
  if (sqIdx.length > 2) return INVALID;
  let dest = sqIdx.length ? sqIdx[sqIdx.length - 1] : -1;
  let orig = sqIdx.length === 2 ? sqIdx[0] : -1;
  // "f3 from g1": a 'from' right before the second square makes that square the origin.
  if (orig >= 0 && b[dest - 1]?.k === 'from' && b[orig - 1]?.k !== 'from') [dest, orig] = [orig, dest];
  if (orig >= 0) c.from = b[orig].v;
  if (dest >= 0) c.to = b[dest].v;

  // A piece named after the square is the promotion piece where a pawn could promote ("e8 queen");
  // elsewhere it is the piece that moves ("f3 knight") or, after "takes", the piece taken ("knight takes
  // e5 pawn"). Without a position, any square on rank 1 or 8 counts as a promotion square.
  const promoSq = !!c.to && (pos
    ? c.to[1] === (pos.us === 'w' ? '8' : '1') && pos.promoFiles.has(c.to[0])
    : /[18]$/.test(c.to));
  let sawCap = false, wantPromo = false, wantWith = false;
  for (let i = 0; i < b.length; i++) {
    if (i === dest || i === orig) continue;
    const x = b[i];
    const post = dest >= 0 && i > dest;
    switch (x.k) {
      case 'piece':
        if (wantWith) { if (!setOnce('piece', x.v)) return INVALID; wantWith = false; }
        else if (wantPromo || (post && promoSq)) { if (!setOnce('promo', x.v)) return INVALID; wantPromo = false; }
        else if (sawCap && (!post || (c.piece && c.piece !== x.v))) { if (!setOnce('target', x.v)) return INVALID; }
        else if (!setOnce('piece', x.v)) return INVALID;
        break;
      case 'file':
        if (post || sawCap || !setOnce('fromFile', x.v)) return INVALID;
        break;
      case 'rank':
        if (post || sawCap || !setOnce('fromRank', x.v)) return INVALID;
        break;
      case 'cap':
        if (post) return INVALID;
        sawCap = true; c.capture = true;
        break;
      case 'to': case 'from': break;
      case 'promo': wantPromo = true; break;
      case 'ep': c.ep = true; c.capture = true; break;
      case 'color': if (!setOnce('color', x.v)) return INVALID; break;
      case 'with': wantWith = true; break;
      default: return INVALID;
    }
  }
  if (wantWith) return INVALID;

  if (!c.to) {
    // No square: only an en passant capture, a promotion or a named capture ("bishop takes knight").
    if (c.ep || c.promo || c.target) {
      if (!c.piece && (c.ep || c.promo)) c.piece = 'p';
      return { kind: 'move', c };
    }
    if (c.piece || c.fromFile || c.fromRank || c.capture) return { kind: 'incomplete', piece: c.piece };
    return INVALID;
  }
  if (!c.piece) {
    // Two bare squares typed apart ("e4 e5") may be two moves rather than one coordinate move.
    if (c.from) c.coords = b.length === 2 && b[0].chunk !== b[1].chunk;
    else if (c.fromFile || c.ep) c.piece = 'p';                       // exd5, e takes d5, ed5
    else if (c.capture || c.target || c.fromRank) c.piece = null;     // "takes e5": any piece
    else c.piece = 'p';                                               // e4: a pawn move
  }
  // SAN: a pawn named without its file and without "takes" moves straight ahead.
  if (c.piece === 'p' && !c.from && !c.fromFile && !c.capture) c.pushOnly = true;
  return { kind: 'move', c };
}

// ---------------------------------------------------------------------------------------------
// Position helpers

const DIAG = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
const LINES = [[1, 0], [-1, 0], [0, 1], [0, -1]];

// Squares of `by` pieces that attack sq on the board map { sq: { color, type } }.
function attackersOn(map, sq, by) {
  const out = [];
  const is = (s, types) => { const p = s && map[s]; return !!p && p.color === by && types.includes(p.type); };
  const pr = rankIdx(sq) + (by === 'w' ? -1 : 1);
  for (const df of [-1, 1]) { const s = sqName(fileIdx(sq) + df, pr); if (is(s, 'p')) out.push(s); }
  for (const s of knightMoves(sq)) if (is(s, 'n')) out.push(s);
  for (const [dirs, types] of [[DIAG, 'bq'], [LINES, 'rq']]) {
    for (const d of dirs) {
      for (const s of ray(sq, d)) { if (map[s]) { if (is(s, types)) out.push(s); break; } }
    }
  }
  for (const s of kingMoves(sq)) if (is(s, 'k')) out.push(s);
  return out;
}

function makeCtx(chess) {
  const us = chess.turn(), them = OPP[us];
  const map = {};
  for (const row of chess.board()) for (const p of row) if (p) map[p.square] = { color: p.color, type: p.type };
  const kingSq = Object.keys(map).find(s => map[s].type === 'k' && map[s].color === us) || null;
  let epSq = null;
  try {
    const f = chess.fen({ forceEnpassantSquare: true }).split(' ')[3];
    if (f && f !== '-') epSq = f;
  } catch { /* older chess.js */ }
  const checkers = kingSq ? attackersOn(map, kingSq, them) : [];
  return { chess, us, them, map, kingSq, epSq, checkers, inCheck: checkers.length > 0, legal: chess.moves({ verbose: true }) };
}

// "your knight on f3" / "the bishop on b4" (the opponent's).
function ref(ctx, sq) {
  const p = ctx.map[sq];
  return p ? `${p.color === ctx.us ? 'your' : 'the'} ${NAME[p.type]} on ${sq}` : sq;
}
const ownOf = (ctx, type) => Object.keys(ctx.map).filter(s => ctx.map[s].color === ctx.us && (!type || ctx.map[s].type === type));

// Our pieces that a reading's origin square, file or rank points at (none when it names none of them). With
// byColour, a bishop on the other colour than the square it goes to is not one of them: bishops keep their colour.
function namedPieces(ctx, c, byColour = false) {
  if (c.castle || !(c.from || c.fromFile || c.fromRank)) return [];
  return ownOf(ctx, c.piece).filter(s => (!c.from || s === c.from) && (!c.fromFile || s[0] === c.fromFile)
    && (!c.fromRank || s[1] === c.fromRank) && (!c.pushOnly || s[0] === c.to[0])
    && (!byColour || ctx.map[s].type !== 'b' || !c.to || isLight(s) === isLight(c.to)));
}

// " on rank 1", " on the b-file", " on b1": the file and rank a reading keeps its pieces to, for messages.
// A pawn named without its file and without "takes" moves straight ahead, so its file is the square's.
function onText(c) {
  const file = c.fromFile || (c.pushOnly ? c.to[0] : null);
  if (file && c.fromRank) return ` on ${file}${c.fromRank}`;
  if (c.fromRank) return ` on rank ${c.fromRank}`;
  return file ? ` on the ${file}-file` : '';
}

// ---------------------------------------------------------------------------------------------
// Matching

const isCastle = m => m.isKingsideCastle() || m.isQueensideCastle();

function fits(m, c) {
  if (c.color && m.color !== c.color) return false;
  if (c.castle) {
    const side = c.castle === 'k' ? m.isKingsideCastle() : c.castle === 'q' ? m.isQueensideCastle() : isCastle(m);
    return side && (!c.castleTo || m.to === c.castleTo);
  }
  if (c.piece && m.piece !== c.piece) return false;
  if (c.from && m.from !== c.from) return false;
  if (c.fromFile && m.from[0] !== c.fromFile) return false;
  if (c.fromRank && m.from[1] !== c.fromRank) return false;
  if (c.to && m.to !== c.to) return false;
  if (c.pushOnly && m.from[0] !== m.to[0]) return false;
  if (c.capture && !m.captured) return false;
  if (c.target && m.captured !== c.target) return false;
  if (c.ep && !m.isEnPassant()) return false;
  if (c.promo ? m.promotion !== c.promo : (m.promotion && m.promotion !== 'q')) return false;
  return true;
}

// The king's square and its own rook's (e1h1, as some programs write it) mean castling on that side. “Kh1” does not:
// whoever believes they have castled and wants to step from g1 to h1 has to hear that this is not so.
function applyAlias(ctx, c) {
  if (c.castle || !c.to || c.capture) return c;
  const home = ctx.us === 'w' ? '1' : '8', kHome = 'e' + home;
  const king = ctx.map[kHome];
  if (!king || king.type !== 'k' || king.color !== ctx.us) return c;
  if (c.from !== kHome) return c;
  const t = ctx.map[c.to];
  if (t && t.type === 'r' && t.color === ctx.us && (c.to === 'h' + home || c.to === 'a' + home)) {
    return { ...c, castle: c.to[0] === 'h' ? 'k' : 'q', castleTo: null };
  }
  return c;
}

// ---------------------------------------------------------------------------------------------
// Explanations: { depth, msg }. Deeper = more specific (0 no such piece … 6 wrong colour).

const R = (depth, msg) => ({ depth, msg: cap1(msg) });
const G = msg => ({ depth: 2, msg: cap1(msg), geom: true });

function castleReason(ctx, side) {
  const { chess, map, us, them } = ctx;
  const home = us === 'w' ? '1' : '8', kHome = 'e' + home, rHome = (side === 'k' ? 'h' : 'a') + home;
  const king = map[kHome], rook = map[rHome];
  let hist = [];
  try { hist = chess.history({ verbose: true }); } catch { /* no history */ }
  const moved = (sq, piece) => hist.some(m => m.color === us && m.from === sq && m.piece === piece);
  // Endings, puzzles and the smaller starts need not have the king on e1 or any rook: nothing has moved there.
  if (!king || king.type !== 'k' || king.color !== us) return moved(kHome, 'k') ? 'your king has moved' : `your king is not on ${kHome}`;
  if (!rook || rook.type !== 'r' || rook.color !== us) return `you have no rook on ${rHome}`;
  let rights = { k: true, q: true };
  try { rights = chess.getCastlingRights(us); } catch { /* keep default */ }
  if (!rights[side]) {
    if (moved(kHome, 'k')) return 'your king has moved';
    if (moved(rHome, 'r')) return `your rook on ${rHome} has moved`;
    return `your king or the rook on ${rHome} has moved earlier in the game`;
  }
  if (ctx.inCheck) return 'you are in check';
  const path = (side === 'k' ? ['f', 'g'] : ['b', 'c', 'd']).map(f => f + home);
  const blockers = path.filter(s => map[s]);
  if (blockers.length) return `${joinList(blockers.map(s => ref(ctx, s)))} ${blockers.length > 1 ? 'are' : 'is'} in the way`;
  const pass = (side === 'k' ? 'f' : 'd') + home, land = (side === 'k' ? 'g' : 'c') + home;
  let att = attackersOn(map, pass, them);
  if (att.length) return `the king would pass through check on ${pass} (${ref(ctx, att[0])} covers it)`;
  att = attackersOn(map, land, them);
  if (att.length) return `the king would land in check on ${land} (${ref(ctx, att[0])} covers it)`;
  return 'castling is not possible here';
}

function castleMessage(ctx, side) {
  if (side === 'any') {
    const rk = castleReason(ctx, 'k'), rq = castleReason(ctx, 'q');
    return rk === rq ? `You can't castle: ${rk}.` : `You can't castle kingside (${rk}) or queenside (${rq}).`;
  }
  return `You can't castle ${side === 'k' ? 'kingside' : 'queenside'}: ${castleReason(ctx, side)}.`;
}

function checkMessage(ctx) {
  const ch = ctx.checkers;
  if (ch.length > 1) return `You are in double check from ${ref(ctx, ch[0])} and ${ref(ctx, ch[1])} — only a king move can help.`;
  return `You are in check from ${ref(ctx, ch[0])} — you must deal with it.`;
}

// Play the move on a copy of the board: why the king would be in check afterwards, or null.
function safetyReason(ctx, s, t, to, promo = null, epVictim = null) {
  const { map, them } = ctx;
  const ksq = t === 'k' ? to : ctx.kingSq;
  if (!ksq) return null;
  const after = { ...map };
  delete after[s];
  if (epVictim) delete after[epVictim];
  after[to] = promo && t === 'p' ? { color: ctx.us, type: promo } : map[s];
  const att = attackersOn(after, ksq, them);
  if (!att.length) return null;
  const occ = map[to];
  if (t === 'k') {
    if (att.some(a => after[a].type === 'k')) return R(4, `your king can't go to ${to}: the two kings may never stand next to each other.`);
    if (occ) return R(4, `your king can't take the ${NAME[occ.type]} on ${to}: it is protected by ${ref(ctx, att[0])}.`);
    return R(4, `your king can't go to ${to}: ${ref(ctx, att[0])} attacks that square.`);
  }
  if (ctx.inCheck && ctx.checkers.some(x => att.includes(x))) return R(4, checkMessage(ctx));
  const pinner = att.find(a => between(a, ksq).includes(s));
  if (pinner) return R(4, `that move would leave your king in check (${ref(ctx, pinner)} pins your ${NAME[t]}).`);
  return R(4, `that move would leave your king in check from ${ref(ctx, att[0])}.`);
}

// Our pawn on s wants to capture diagonally onto the empty square `to` beside an enemy pawn: a missed
// en passant. If taking would expose the king that is the reason (true whenever the pawn moved);
// otherwise the capture was only possible straight after the double step.
function epHint(ctx, s, to) {
  const dir = ctx.us === 'w' ? 1 : -1;
  const victim = to[0] + s[1];
  const p = ctx.map[victim];
  if (rankIdx(s) !== (ctx.us === 'w' ? 4 : 3) || rankIdx(to) !== rankIdx(s) + dir) return null;
  if (Math.abs(fileIdx(to) - fileIdx(s)) !== 1 || ctx.map[to] || !p || p.type !== 'p' || p.color !== ctx.them) return null;
  return safetyReason(ctx, s, 'p', to, null, victim)
    || R(3, `you can take the pawn on ${victim} en passant only straight after it has moved two squares.`);
}

// Why the piece of type t on s cannot make the move described by c (c.to is set).
function reasonFor(ctx, s, t, c) {
  const { map, us } = ctx;
  const to = c.to, occ = map[to], you = `your ${NAME[t]} on ${s}`;
  if (s === to) return R(3, `your ${NAME[t]} is already on ${to}.`);
  let epCapture = null;
  switch (t) {
    case 'n':
      if (!isKnightJump(s, to)) return G(`${you} can't reach ${to} in one jump.`);
      break;
    case 'b':
      if (!sameDiagonal(s, to)) {
        return G(isLight(s) !== isLight(to)
          ? `${you} stays on ${isLight(s) ? 'light' : 'dark'} squares, so it can't reach ${to}.`
          : `${you} can't reach ${to}: it is not on the same diagonal.`);
      }
      break;
    case 'r':
      if (!sameFile(s, to) && !sameRank(s, to)) return G(`${you} can't reach ${to}: it is not on the same rank or file.`);
      break;
    case 'q':
      if (!sameFile(s, to) && !sameRank(s, to) && !sameDiagonal(s, to)) {
        return G(`${you} can't reach ${to}: it is not on the same rank, file or diagonal.`);
      }
      break;
    case 'k':
      if (!kingMoves(s).includes(to)) {
        const home = us === 'w' ? '1' : '8';
        if (s === 'e' + home && (to === 'g' + home || to === 'c' + home)) return R(5, castleMessage(ctx, to[0] === 'g' ? 'k' : 'q'));
        return G(`${you} can only move one square at a time.`);
      }
      break;
    case 'p': {
      const dir = us === 'w' ? 1 : -1;
      const df = fileIdx(to) - fileIdx(s), dr = (rankIdx(to) - rankIdx(s)) * dir;
      if (dr < 0) return G(`${you} can't move backwards.`);
      if (dr === 0) return G(`${you} can't move sideways.`);
      if (df === 0) {
        if (c.capture) return R(3, 'pawns capture diagonally, not straight ahead.');
        if (dr > 2) return G(`${you} can't reach ${to}: pawns move one square at a time, or two from their starting square.`);
        if (dr === 2) {
          if (rankIdx(s) !== (us === 'w' ? 1 : 6)) return R(3, `${you} has already moved, so it can only go one square.`);
          const mid = sqName(fileIdx(s), rankIdx(s) + dir);
          if (map[mid]) return R(3, `${you} is blocked by ${ref(ctx, mid)}.`);
        }
        if (occ) return R(3, `${you} is blocked by ${ref(ctx, to)}.`);
      } else if (Math.abs(df) === 1 && dr === 1) {
        if (!occ) {
          if (to !== ctx.epSq) return epHint(ctx, s, to) || R(3, `pawns move diagonally only to capture, and ${to} is empty.`);
          epCapture = to[0] + s[1];
        }
      } else {
        return G(`${you} can't reach ${to}: pawns move straight ahead and capture one square diagonally.`);
      }
      break;
    }
    default: break;
  }
  if ('brq'.includes(t)) {
    const blocker = between(s, to).find(x => map[x]);
    if (blocker) return R(3, `${you} is blocked by ${ref(ctx, blocker)}.`);
  }
  if (occ && occ.color === us) return R(3, `you already have a ${NAME[occ.type]} on ${to}.`);

  return safetyReason(ctx, s, t, to, c.promo, epCapture) || R(0.5, MSG.generic);
}

// Most specific reason among candidate squares; "None of your … can reach …" when every one fails on
// geometry, naming the file or rank that picked the candidates ("None of your rooks on rank 1 …").
function bestReason(ctx, cands, c, type) {
  const rs = cands.map(s => ({ s, ...reasonFor(ctx, s, ctx.map[s].type, c) }));
  rs.sort((a, b) => b.depth - a.depth || chebyshev(a.s, c.to) - chebyshev(b.s, c.to));
  if (rs.length > 1 && rs[0].geom) {
    return R(2, `none of your ${type ? PLURAL[type] : 'pieces'}${onText(c)} can ${c.capture ? 'take on' : 'reach'} ${c.to}.`);
  }
  return rs[0];
}

// "e4 e5": the first square is a legal pawn move and the second a legal pawn reply after it.
function twoPawnMoves(ctx, first, second) {
  const push = (moves, sq) => moves.find(m => m.piece === 'p' && m.to === sq && m.from[0] === sq[0]);
  const m = push(ctx.legal, first);
  if (!m) return false;
  try { return !!push(new Chess(m.after).moves({ verbose: true }), second); } catch { return false; }
}

function noPieceMsg(type) {
  return type === 'p' ? 'You have no pawns.' : `You have no ${NAME[type]}.`;
}

function explainNoSquare(ctx, c) {
  const { map, us, them } = ctx;
  if (c.ep) {
    const back = us === 'w' ? -1 : 1;
    if (!ctx.epSq) {
      // No en passant square: look at each enemy pawn that could have been taken after a double step.
      const hints = [];
      for (const s of ownOf(ctx, 'p')) {
        if (c.fromFile && s[0] !== c.fromFile) continue;
        for (const df of [-1, 1]) {
          const f = fileIdx(s) + df;
          const h = f >= 0 && f < 8 ? epHint(ctx, s, sqName(f, rankIdx(s) - back)) : null;
          if (h) hints.push(h);
        }
      }
      hints.sort((a, b) => b.depth - a.depth);
      if (hints.length && (hints[0].depth > 3 || new Set(hints.map(h => h.msg)).size === 1)) return hints[0];
      return R(3, MSG.epRule);
    }
    const beside = ownOf(ctx, 'p').filter(s => Math.abs(fileIdx(s) - fileIdx(ctx.epSq)) === 1 && rankIdx(s) === rankIdx(ctx.epSq) + back);
    const cands = beside.filter(s => !c.fromFile || s[0] === c.fromFile);
    if (!cands.length) return beside.length ? R(1, `You have no pawn on the ${c.fromFile}-file that can take en passant.`) : R(3, MSG.epRule);
    return bestReason(ctx, cands, { ...c, to: ctx.epSq }, 'p');
  }
  if (c.promo) {
    const seventh = us === 'w' ? 6 : 1;
    const all = ownOf(ctx, 'p').filter(s => rankIdx(s) === seventh);
    const pawns = all.filter(s => !c.fromFile || s[0] === c.fromFile);
    if (!pawns.length) {
      return all.length ? R(2, `You have no pawn on ${c.fromFile}${seventh + 1}.`)
        : R(2, `You have no pawn on the ${us === 'w' ? 'seventh' : 'second'} rank, so nothing can be promoted.`);
    }
    const rs = pawns.map(s => reasonFor(ctx, s, 'p', { ...c, capture: false, to: sqName(fileIdx(s), seventh + (us === 'w' ? 1 : -1)) }));
    return rs.sort((a, b) => b.depth - a.depth)[0];
  }
  if (c.target) {
    const targets = Object.keys(map).filter(s => map[s].color === them && map[s].type === c.target);
    if (!targets.length) return R(3, `${SIDE_NAME[them]} has no ${NAME[c.target]}.`);
    const all = ownOf(ctx, c.piece);
    if (!all.length) return R(0, c.piece ? noPieceMsg(c.piece) : MSG.generic);
    const own = all.filter(s => (!c.fromFile || s[0] === c.fromFile) && (!c.fromRank || s[1] === c.fromRank));
    if (!own.length) return R(1, `You have no ${c.piece ? NAME[c.piece] : 'piece'}${onText(c)}.`);
    const rs = [];
    for (const s of own) for (const t of targets) rs.push(reasonFor(ctx, s, map[s].type, { ...c, to: t, capture: true }));
    rs.sort((a, b) => b.depth - a.depth);
    if (rs[0].depth >= 3 && rs.filter(r => r.depth >= 3).length === 1) return rs[0];
    if (own.length === 1) {
      const you = `Your ${NAME[map[own[0]].type]} on ${own[0]}`;
      return R(2, targets.length === 1 ? `${you} can't take the ${NAME[c.target]} on ${targets[0]}.` : `${you} can't take a ${NAME[c.target]}.`);
    }
    return R(2, `None of your ${c.piece ? PLURAL[c.piece] : 'pieces'}${onText(c)} can take a ${NAME[c.target]}.`);
  }
  return R(0.5, MSG.generic);
}

function explain(ctx, c) {
  const { map, us, them } = ctx;
  if (c.color && c.color !== us) return R(6, `It's ${SIDE_NAME[us]}'s move.`);
  if (c.promo && !'qrbn'.includes(c.promo)) return R(6, MSG.badPromo);
  if (c.castle) {
    if (c.castleTo) {
      const ok = ctx.legal.find(m => fits(m, { castle: c.castle }));
      if (ok) return R(5, `Castling ${ok.isKingsideCastle() ? 'kingside' : 'queenside'} takes your king to ${ok.to}.`);
    }
    return R(5, castleMessage(ctx, c.castle));
  }
  if (!c.to) return explainNoSquare(ctx, c);

  let type = c.piece, cands;
  if (c.from) {
    const p = map[c.from];
    if (!p) return R(1, c.coords && twoPawnMoves(ctx, c.from, c.to) ? MSG.multi : `There is no piece on ${c.from}.`);
    if (p.color !== us) return R(1, `The ${NAME[p.type]} on ${c.from} belongs to ${SIDE_NAME[them]}.`);
    if (type && p.type !== type) return R(1, `The piece on ${c.from} is your ${NAME[p.type]}, not a ${NAME[type]}.`);
    type = p.type;
    cands = [c.from];
  } else {
    const own = ownOf(ctx, type);
    if (!own.length) return R(0, noPieceMsg(type));
    cands = own.filter(s => (!c.fromFile || s[0] === c.fromFile) && (!c.fromRank || s[1] === c.fromRank));
    if (c.pushOnly) cands = cands.filter(s => s[0] === c.to[0]);
    if (!cands.length) return R(1, `You have no ${type ? NAME[type] : 'piece'}${onText(c)}.`);
  }

  const to = c.to, occ = map[to];
  if (c.capture || c.target) {
    if (!occ) {
      if (to !== ctx.epSq || (type && type !== 'p')) {
        let hint = null;
        for (const s of cands) if (map[s].type === 'p') hint = hint || epHint(ctx, s, to);
        return hint || R(3, `There is nothing to take on ${to}.`);
      }
    } else if (occ.color === us) {
      return R(3, `You can't take your own ${NAME[occ.type]} on ${to}.`);
    } else if (c.target && occ.type !== c.target) {
      return R(3, `The piece on ${to} is a ${NAME[occ.type]}, not a ${NAME[c.target]}.`);
    }
  }
  if (c.ep && to !== ctx.epSq) return R(3, MSG.epRule);
  if (occ && occ.color === us && !c.capture) {
    if (cands.includes(to)) return R(3, cands.length === 1 ? `Your ${NAME[occ.type]} is already on ${to}.` : `You already have a ${NAME[occ.type]} on ${to}.`);
    return R(3, `You already have a ${NAME[occ.type]} on ${to}.`);
  }
  if (c.promo && (to[1] !== (us === 'w' ? '8' : '1') || (type && type !== 'p'))) {
    return R(3, `Only a pawn that reaches the ${us === 'w' ? 'eighth' : 'first'} rank can be promoted.`);
  }
  return bestReason(ctx, cands, c, type);
}

// ---------------------------------------------------------------------------------------------
// Rendering a reading back to text (for `heard` and normalizeSpoken)

function render(tokens, items) {
  const out = [];
  const seen = new Set();
  const kept = [];
  tokens.forEach((t, i) => {
    if (t.san) { if (!seen.has(t.chunk)) { seen.add(t.chunk); kept.push({ text: t.san }); } return; }
    if (items[i].k !== 'fill') kept.push({ t, a: items[i] });
  });
  for (let i = 0; i < kept.length; i++) {
    const { text, t, a } = kept[i];
    if (text) { out.push(text); continue; }
    const next = kept[i + 1];
    switch (a.k) {
      case 'file':
        if (next && next.a?.k === 'rank') { out.push(a.v + next.a.v); i++; } else out.push(a.v);
        break;
      case 'sq': case 'rank': out.push(a.v); break;
      case 'piece': out.push(NAME[a.v]); break;
      case 'cap': out.push('takes'); break;
      case 'to': if (out[out.length - 1] !== 'to') out.push('to'); break; // "knight two to f3": "knight to f3"
      case 'from': out.push('from'); break;
      case 'ep': out.push('en passant'); break;
      case 'color': out.push(a.v === 'w' ? 'white' : 'black'); break;
      case 'with': out.push('with'); break;
      default: out.push(t.raw.toLowerCase()); // promo, castle, side, check, unknown: as said
    }
  }
  return out.join(' ');
}

// ---------------------------------------------------------------------------------------------
// Public API

export function normalizeSpoken(text) {
  const { tokens } = lex(text);
  if (!tokens.length) return '';
  const rds = readings(tokens);
  const pick = rds.find(r => interpret(r.items).kind === 'move')
    || rds.find(r => interpret(r.items).kind === 'incomplete') || rds[0];
  return render(tokens, pick.items);
}

function okResult(m, heard) {
  const move = { from: m.from, to: m.to, san: m.san };
  if (m.promotion) move.promotion = m.promotion;
  return { ok: true, move, heard };
}

function ambiguousResult(list, heard) {
  list = list.slice().sort((a, b) => (a.san < b.san ? -1 : a.san > b.san ? 1 : 0));
  const sans = list.map(m => m.san);
  // Each option in SAN, which reads back as exactly that move ("bxc4" is the b-pawn, "Bxc4" the bishop).
  const which = `say which one (${joinList(sans, 'or')})`;
  let message;
  if (list.every(isCastle)) {
    message = 'You can castle on either side: say kingside (O-O) or queenside (O-O-O).';
  } else if (new Set(list.map(m => m.to)).size === 1) {
    const to = list[0].to, verb = list.every(m => m.captured) ? 'take on' : 'go to';
    const desc = m => (m.piece === 'p' ? `${m.from[0]}-pawn` : NAME[m.piece]);
    let subject;
    if (new Set(list.map(m => m.piece)).size === 1) subject = `${cap1(countWord(list.length))} ${PLURAL[list[0].piece]}`;
    else if (list.length === 2) subject = `Both your ${desc(list[0])} and your ${desc(list[1])}`;
    else subject = `${cap1(countWord(list.length))} pieces`;
    message = `${subject} can ${verb} ${to}: ${which}.`;
  } else {
    message = `That fits more than one move: ${which}.`;
  }
  return { ok: false, code: 'ambiguous', message, candidates: sans, heard };
}

// The moves another piece can make instead, as a tip: "for your rook on f1, write Rd1",
// "for your rooks on c2 and e3, write Rce2 or R3e2".
function writeTip(moves) {
  const list = [...new Map(moves.map(m => [m.from + m.to + (m.promotion || ''), m])).values()]
    .sort((a, b) => (a.from + a.san < b.from + b.san ? -1 : 1));
  const from = [...new Set(list.map(m => m.from))];
  const what = new Set(list.map(m => m.piece)).size > 1 ? 'pieces' : from.length > 1 ? PLURAL[list[0].piece] : NAME[list[0].piece];
  return `for your ${what} on ${joinList(from)}, write ${joinList(list.map(m => m.san.replace(/[+#]$/, '')), 'or')}`;
}

function incompleteMessage(piece) {
  if (!piece) return `Add the square to move to, for example ${EXAMPLES}.`;
  return `Add the square the ${NAME[piece]} goes to, for example ${EXAMPLE[piece]} or ${NAME[piece]} to ${EXAMPLE[piece].slice(-2)}.`;
}

const SKIP = new Set(['fill', 'check', 'color']);

// Could a piece of c's kind (any kind when none is named) make c's move from some square of the file or rank
// that c names, on an empty board? If none could, a word that is mostly not a name was not one here: "knight two
// g5" (no knight on rank 2 reaches g5), "bishop two d2", "a pawn to e4", "a knight to f3" (see namedFailure).
function canName(c, us) {
  if (!c.to || c.castle) return true;
  const to = c.to, home = us === 'w' ? 0 : 7, dir = us === 'w' ? 1 : -1;
  const reach = (t, s) => {
    const df = Math.abs(fileIdx(to) - fileIdx(s)), dr = (rankIdx(to) - rankIdx(s)) * dir;
    switch (t) {
      case 'n': return isKnightJump(s, to);
      case 'b': return sameDiagonal(s, to);
      case 'r': return sameFile(s, to) || sameRank(s, to);
      case 'q': return sameFile(s, to) || sameRank(s, to) || sameDiagonal(s, to);
      case 'k': return chebyshev(s, to) === 1 || (s === 'e' + (home + 1) && (to === 'g' + (home + 1) || to === 'c' + (home + 1)));
      case 'p':
        if (rankIdx(s) === 0 || rankIdx(s) === 7 || (c.pushOnly && df)) return false;
        return df === 1 ? dr === 1 : df === 0 && !c.capture && (dr === 1 || (dr === 2 && rankIdx(s) === home + dir));
      default: return false;
    }
  };
  return SQUARES.some(s => s !== to && (!c.from || s === c.from) && (!c.fromFile || s[0] === c.fromFile)
    && (!c.fromRank || s[1] === c.fromRank) && [...(c.piece || ORDER)].some(t => reach(t, s)));
}

// Reading r takes a word in a meaning that hides the file or rank the word can also name ("a" as the article,
// "2" or "two" as "to", "for" as filler, the b of "bxc5" as the bishop). r must not move another piece when no
// reading that keeps the name fits a legal move and the name points at a piece of ours, or "a", "see" or "for"
// stand where an article or filler makes no sense (anywhere but right before a piece name: "see e4", "knight a
// to e6", "see takes d5"). A loose word, "two"/"too" (mostly "to") or an article or filler right before a piece
// name ("a knight to f3"), names a piece only where one could be the one meant: some piece of the kind on that
// file or rank could make the move on an empty board (canName), and ours there is not a bishop of the other
// colour. The digit 2 and the b of "bxc5" name the piece whenever one of the kind stands there.
// Returns null when r may stand, or { reading, usual }: the cheapest reading with the name (it explains the
// refusal), and whether every such word was taken in its usual meaning ("two" as "to": cost 0).
function namedFailure(ctx, tokens, moves, r, pos) {
  let out = null;
  for (let i = 0; i < r.items.length; i++) {
    const it = r.items[i];
    if (!it.hides) continue;
    const name = tokens[i].alts.find(a => a.k === 'file' || a.k === 'rank');
    if (!name) continue;
    let named = moves.filter(x => x.items[i].k === name.k && x.items[i].v === name.v);
    if (!named.length) {
      // The word kept one meaning in every reading (very long input): read it with the name here.
      const items = r.items.map((x, j) => (j === i ? { ...name, chunk: x.chunk } : x));
      const res = interpret(items, pos);
      if (res.kind !== 'move') continue;
      const c = applyAlias(ctx, res.c);
      named = [{ items, res, c, cost: r.cost - it.cost + name.cost, matches: ctx.legal.filter(m => fits(m, c)) }];
    }
    if (named.some(x => x.matches.length)) continue;
    const next = r.items.slice(i + 1).find(x => !SKIP.has(x.k));
    const article = it.k === 'fill' && next?.k === 'piece';
    const loose = it.cost === 0 || article;
    if (loose && !named.some(x => canName(x.c, ctx.us))) continue;
    if ((it.k === 'fill' && !article) || namedPieces(ctx, named[0].c, loose).length) {
      out = { reading: out?.reading || named[0], usual: (out ? out.usual : true) && it.cost === 0 };
    }
  }
  return out;
}

// Try every reading of the tokens against the legal moves.
function resolve(ctx, tokens) {
  // Files where one of our pawns could promote: straight ahead or by capturing beside it.
  const promoFiles = new Set();
  for (const s of ownOf(ctx, 'p')) {
    if (s[1] !== (ctx.us === 'w' ? '7' : '2')) continue;
    for (const df of [-1, 0, 1]) if (fileIdx(s) + df >= 0 && fileIdx(s) + df < 8) promoFiles.add('abcdefgh'[fileIdx(s) + df]);
  }
  const pos = { us: ctx.us, promoFiles };
  const rds = readings(tokens).map(r => ({ ...r, res: interpret(r.items, pos) }));
  const moves = rds.filter(r => r.res.kind === 'move');
  for (const r of moves) {
    r.c = applyAlias(ctx, r.res.c);
    r.matches = ctx.legal.filter(m => fits(m, r.c));
  }
  // r.veto: r drops a name the learner gave; it neither plays nor explains (r.veto.reading explains instead).
  for (const r of moves) r.veto = namedFailure(ctx, tokens, moves, r, pos);
  const hit = moves.filter(r => r.matches.length && !r.veto);
  let found = null;
  if (hit.length) {
    const level = hit.filter(r => r.cost === hit[0].cost);
    const uniq = new Map();
    for (const r of level) for (const m of r.matches) uniq.set(m.from + m.to + (m.promotion || ''), m);
    found = { list: [...uniq.values()], reading: level[0] };
  }
  return { rds, moves, found };
}

// Messages are written with straight apostrophes in this file; learners see typographic ones.
const curly = r => (r && typeof r.message === 'string' ? { ...r, message: r.message.replace(/'/g, '\u2019') } : r);

export function parseMove(chess, text) {
  return curly(parseMoveRaw(chess, text));
}

function parseMoveRaw(chess, text) {
  if (typeof chess === 'string') chess = new Chess(chess);
  const raw = String(text ?? '');
  if (!raw.trim()) return { ok: false, code: 'empty', message: MSG.empty };
  if (raw.length > 200) return { ok: false, code: 'unrecognized', message: MSG.unrecognized };
  const { tokens, multi } = lex(raw);
  if (!tokens.length) return { ok: false, code: 'empty', message: MSG.empty };
  const ctx = makeCtx(chess);
  const { rds, moves, found } = resolve(ctx, tokens);
  const heardOf = r => render(tokens, r.items);
  if (multi && !found) return { ok: false, code: 'unrecognized', message: MSG.multi, heard: heardOf(rds[0]) };
  if (!moves.length) {
    const inc = rds.find(r => r.res.kind === 'incomplete');
    return { ok: false, code: 'unrecognized', message: inc ? incompleteMessage(inc.res.piece) : MSG.unrecognized, heard: heardOf(inc || rds[0]) };
  }
  if (!ctx.legal.length) {
    return { ok: false, code: 'illegal', heard: heardOf(moves[0]),
      message: ctx.inCheck ? 'You are checkmated, so there are no legal moves.' : "It's stalemate, so there are no legal moves." };
  }
  if (found) {
    return found.list.length === 1 ? okResult(found.list[0], heardOf(found.reading)) : ambiguousResult(found.list, heardOf(found.reading));
  }
  // Explain with the readings that keep every file and rank the learner named (see resolve).
  let best = null;
  for (const r of moves.filter(x => !x.veto).concat(moves.filter(x => x.veto).map(x => x.veto.reading))) {
    const e = explain(ctx, r.c);
    if (!best || e.depth > best.e.depth) best = { r, e };
  }
  // Two moves typed as one ("e4 e5") are not an illegal try.
  if (best.e.msg === MSG.multi) return { ok: false, code: 'unrecognized', message: MSG.multi, heard: heardOf(best.r) };
  let message = best.e.msg;
  const c = best.r.c;
  // "rook two d2" with the rook on a2 blocked: "two" is mostly "to", and rook to d2 is legal, but the learner
  // may have named rank 2. Not a move, and not an illegal try either: 'ambiguous', with the named piece's
  // reason and the move the words make with "to".
  const meant = moves.filter(r => r.veto && r.matches.length);
  if (meant.length && meant.every(r => r.veto.usual)) {
    const level = meant.filter(r => r.cost === meant[0].cost);
    const list = [...new Map(level.flatMap(r => r.matches).map(m => [m.san, m])).values()]
      .sort((a, b) => (a.san < b.san ? -1 : a.san > b.san ? 1 : 0));
    const say = `if you meant ${heardOf(level[0])}, write ${joinList(list.map(m => m.san.replace(/[+#]$/, '')), 'or')}`;
    return { ok: false, code: 'ambiguous', message: `${message.replace(/\.$/, '')} (${say}).`,
      candidates: list.map(m => m.san), heard: heardOf(level[0]) };
  }
  // Notation slips worth pointing at (they never change which move is played): "Bxc5" written for the
  // b-pawn, "bxc5" for the bishop, a file or rank that only another piece of the kind fits, and "Qe8"
  // written for a promotion on e8.
  let tip = null;
  if (tokens.some(t => t.hint)) {
    const alt = resolve(ctx, tokens.map(t => (t.hint ? { ...t, alts: t.hint, hint: null } : t))).found;
    if (alt && alt.list.length === 1) tip = `for the b-pawn, write ${alt.list[0].san.replace(/[+#]$/, '')}`;
  }
  if (!tip) {
    const other = moves.filter(r => r.veto && r.c.piece && r.c.piece !== r.veto.reading.c.piece).flatMap(r => r.matches);
    if (other.length) tip = writeTip(other);
  }
  if (!tip && !c.from && (c.fromFile || c.fromRank)) {
    const other = ctx.legal.filter(m => fits(m, { ...c, fromFile: null, fromRank: null }));
    if (other.length) tip = writeTip(other);
  }
  if (!tip && c.to && !c.from && 'qrbn'.includes(c.piece || 'x') && best.e.depth <= 2) {
    const promos = ctx.legal.filter(m => m.to === c.to && m.promotion === c.piece);
    if (promos.length === 1) tip = `to promote your pawn, write ${promos[0].san.replace(/[+#]$/, '')}`;
  }
  // "pawn d5" / "d5" when only a pawn capture reaches d5: pawns go straight unless told to take.
  if (!tip && c.pushOnly && c.to) {
    const caps = ctx.legal.filter(m => fits(m, { ...c, pushOnly: false, capture: true }));
    if (caps.length) tip = `to capture on ${c.to}, use ${joinList(caps.map(m => m.san.replace(/[+#]$/, '')), 'or')}`;
  }
  if (tip) message = `${message.replace(/\.$/, '')} (${tip}).`;
  return { ok: false, code: 'illegal', message, heard: heardOf(best.r) };
}

export function sanToWords(san) {
  const original = String(san ?? '').trim();
  let s = original.replace(/\s*(?:e\.p\.|ep)$/i, '').replace(/[!?]+$/, '');
  const suffix = /#$/.test(s) ? ', checkmate' : /\+$/.test(s) ? ', check' : '';
  s = s.replace(/[+#]+$/, '').replace(/[!?]+$/, '');
  if (/^[O0]-[O0]-[O0]$/i.test(s)) return 'Castles queenside' + suffix;
  if (/^[O0]-[O0]$/i.test(s)) return 'Castles kingside' + suffix;
  const m = /^([KQRBNP])?([a-h])?([1-8])?(x)?([a-h][1-8])(?:=?([QRBNqrbn]))?$/.exec(s);
  if (!m) return original;
  const [, P, ff, fr, x, to, pr] = m;
  const takes = x ? 'takes ' : '';
  let w;
  if (P && P !== 'P') {
    const name = NAME[P.toLowerCase()];
    if (ff && fr) w = `${cap1(name)} ${ff}${fr} ${takes}${to}`;     // Queen h4 e1
    else if (ff) w = `${ff}-${name} ${x ? 'takes' : 'to'} ${to}`;    // a-rook to d1
    else if (fr) w = `${cap1(name)} ${fr} ${takes}${to}`;            // Rook 1 e2
    else w = `${cap1(name)} ${takes}${to}`;                           // Knight f3
  } else if (ff && fr) w = `${ff}${fr} ${takes}${to}`;              // long algebraic pawn move: e2 e4
  else if (ff) w = `${ff}-pawn takes ${to}`;                         // e-pawn takes d5
  else w = to;                                                       // e4
  if (pr) w += `, promotes to ${NAME[pr.toLowerCase()]}`;
  return w + suffix;
}

// FEN (or placement) -> [{ sq, color, type }] sorted K Q R B N P, then by file, then by rank.
function fenPieces(fen) {
  const out = [];
  const rows = String(fen ?? '').trim().split(/\s+/)[0].split('/');
  if (rows.length !== 8) return out;
  rows.forEach((row, i) => {
    let f = 0;
    for (const ch of row) {
      if (/[1-8]/.test(ch)) { f += +ch; continue; }
      const t = ch.toLowerCase();
      if (ORDER.includes(t) && f < 8) out.push({ sq: 'abcdefgh'[f] + (8 - i), color: ch === t ? 'b' : 'w', type: t });
      f++;
    }
  });
  return out.sort((a, b) => ORDER.indexOf(a.type) - ORDER.indexOf(b.type)
    || fileIdx(a.sq) - fileIdx(b.sq) || rankIdx(a.sq) - rankIdx(b.sq));
}

export function pieceList(fen) {
  const out = { w: [], b: [] };
  for (const p of fenPieces(fen)) out[p.color].push((p.type === 'p' ? '' : p.type.toUpperCase()) + p.sq);
  return out;
}

export function positionToText(fen) {
  const pieces = fenPieces(fen);
  const list = { w: [], b: [] };
  for (const p of pieces) list[p.color].push((p.type === 'p' ? '' : p.type.toUpperCase()) + p.sq);
  const toMove = String(fen ?? '').trim().split(/\s+/)[1] === 'b' ? 'Black' : 'White';
  const words = color => {
    const groups = [];
    for (const t of ORDER) {
      const sqs = pieces.filter(p => p.color === color && p.type === t).map(p => p.sq);
      if (sqs.length === 1) groups.push(`${NAME[t]} ${sqs[0]}`);
      else if (sqs.length > 1) groups.push(`${PLURAL[t]} ${joinList(sqs)}`);
    }
    return groups.length ? groups.join(', ') : 'no pieces';
  };
  return {
    white: list.w.join(', '),
    black: list.b.join(', '),
    toMove,
    words: `White: ${words('w')}. Black: ${words('b')}. ${toMove} to move.`,
  };
}
