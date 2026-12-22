// What the project's written texts state, and how it is checked: the guide (src/content/learn.html)
// and the website's page texts (site/text/) must never say something false. Every checkable
// statement is marked where it is made, and checked here against src/lib/squares.js, chess.js, the
// endgame tables and the app's own data. test/guide-claims.test.mjs and test/site.test.mjs run it.
//
// Markup
//   data-claim="type args; type args"  on the element that makes the statement; types: CLAIMS below.
//                                      The checks work out the facts and ask for the words that say them. A
//                                      word that none of them asks for is an error (unprovenWords), apart from
//                                      small words such as “the”: so a changed word, an added “not” or a claim
//                                      that has drifted away from its sentence is noticed.
//   aria-label on a static-board       the description of the picture: every word of it is compared with the
//                                      board, see test/claims/boards.mjs
//   data-position="<fen>"              on an element that gives a position in words (exactly the words of
//                                      positionToText, with the side to move if it is given); claims inside
//                                      it are about that position
//   data-line="e4 e5 Nf3"              on an element that gives moves from the start (1.e4 e5 2.Nf3);
//                                      claims inside it are about the position after them
//   data-target="id"                   a target from curriculum.js (targetText in src/views/learn.js)
// Facts about people and research cannot be worked out: test/claims/facts.mjs lists the sentences that were compared
// with docs/research-notes.md, and only those pass.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { Chess, validateFen } from 'chess.js';
import * as S from '../src/lib/squares.js';
import { fenToMap, mapToPlacement } from '../src/lib/board.js';
import { DRILLS, PUZZLE_SETS, ENDGAMES, GAME_SETUPS, BLIND_LEVELS, STAGES } from '../src/lib/curriculum.js';
import { parseMove, sanToWords, positionToText } from '../src/lib/movetext.js';
import { OPENINGS } from '../src/data/openings.js';
import { SECTIONS, targetText } from '../src/views/learn.js';
import * as L from '../src/views/play-logic.js';
import { LEVELS } from '../src/lib/engine.js';
import PUZZLES from '../src/data/puzzles.json' with { type: 'json' };
import ENDGAME_DATA from '../src/data/endgames.json' with { type: 'json' };
import DRILL_MODULES from '../src/drills/index.js';
import { PLIES, PACES } from '../src/drills/move-memory.js';
import { COUNTS as RECALL_PIECES, STUDY as RECALL_SECONDS } from '../src/drills/recall.js';
import { solveMajor, solveKpk } from '../tools/gen-endgames.mjs';

// ------------------------------------------------------------------------------ a small HTML reader

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' };
const decode = s => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) =>
  e[0] === '#' ? String.fromCodePoint(/^#x/i.test(e) ? parseInt(e.slice(2), 16) : +e.slice(1)) : (ENTITIES[e.toLowerCase()] ?? m));

// Elements: { tag, attrs, children, parent, line }; text nodes: { text, parent }.
// strict: every end tag must close the open element (learn.html is written that way).
function parseHTML(html, strict = true) {
  const root = { tag: '#root', attrs: {}, children: [], parent: null, line: 1, source: html };
  const re = /<!--[\s\S]*?-->|<!doctype[^>]*>|<\/([a-z][a-z0-9-]*)\s*>|<([a-z][a-z0-9-]*)((?:\s+[^\s"'<>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*)\s*(\/?)>|([^<]+)|(<)/gi;
  let cur = root, m, line = 1, last = 0;
  while ((m = re.exec(html))) {
    for (let i = last; i < m.index; i++) if (html[i] === '\n') line++;
    last = m.index;
    if (m[6]) throw new Error(`line ${line}: stray "<"`);
    if (m[5] !== undefined) { cur.children.push({ text: decode(m[5]), parent: cur }); continue; }
    if (m[1]) {
      const tag = m[1].toLowerCase();
      if (cur.tag === tag) { cur = cur.parent; continue; }
      if (strict) throw new Error(`line ${line}: </${tag}> closes <${cur.tag}> (opened on line ${cur.line})`);
      let p = cur;
      while (p.parent && p.tag !== tag) p = p.parent;
      if (p.tag === tag) cur = p.parent;
      continue;
    }
    if (m[2]) {
      const tag = m[2].toLowerCase(), attrs = {};
      for (const a of m[3].matchAll(/([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g)) {
        const name = a[1].toLowerCase();
        if (strict) assert.ok(!(name in attrs), `line ${line}: <${tag}> repeats the attribute ${name}`);
        attrs[name] = decode(a[2] ?? a[3] ?? a[4] ?? '');
      }
      const node = { tag, attrs, children: [], parent: cur, line };
      cur.children.push(node);
      if (!VOID.has(tag) && !m[4]) cur = node;
    }
  }
  if (strict && cur !== root) throw new Error(`<${cur.tag}> opened on line ${cur.line} is never closed`);
  return root;
}

const isEl = n => n && n.tag !== undefined;
function* walk(n) { for (const c of n.children || []) if (isEl(c)) { yield c; yield* walk(c); } }
const all = (n, pred) => [...walk(n)].filter(pred);
const one = (n, pred) => all(n, pred)[0] || null;
const rawText = n => n.text ?? (n.children || []).map(rawText).join('');
const norm = s => s.replace(/\s+/g, ' ').trim();
const textOf = n => norm(rawText(n));
const hasClass = (n, c) => (n.attrs?.class || '').split(/\s+/).includes(c);
const closest = (n, pred) => { for (let p = n; p && p.tag !== '#root'; p = p.parent) if (pred(p)) return p; return null; };
const where = n => `line ${n.line} <${n.tag}${n.attrs.class ? ` class="${n.attrs.class}"` : ''}>`;

const read = p => readFileSync(new URL(p, import.meta.url), 'utf8');
const PLAY = parseHTML(read('../src/content/play.html'), false);
const NOTES = read('../docs/research-notes.md');
const PLAY_JS = read('../src/views/play.js');

const claimsOf = n => (n.attrs['data-claim'] || '').split(';').map(s => s.trim()).filter(Boolean).map(s => s.split(/\s+/));

// --------------------------------------------------------------------------- chess helpers

const START = new Chess().fen();
const POSITIONS = {
  start: START,
  open: (() => { const c = new Chess(); c.move('e4'); c.move('d5'); return c.fen(); })(),   // 1.e4 d5
  castle: 'r3k2r/pppppppp/8/8/8/8/PPPPPPPP/R3K2R w KQkq - 0 1',
  promo: '8/4P3/7k/8/8/8/8/4K3 w - - 0 1',
};
const sanCore = san => san.replace(/[+#]$/, '');
const pieceCode = p => (p ? p.color + p.type.toUpperCase() : null);
const colorOf = (chess, sq) => chess.get(sq)?.color;

// Moves of a lone piece on an empty board, from chess.js (independent of squares.js).
function loneMoves(type, sq) {
  const c = new Chess();
  c.clear();
  c.put({ type, color: 'w' }, sq);
  return c.moves({ square: sq, verbose: true }).map(m => m.to).sort();
}
const KNIGHT_ADJ = Object.fromEntries(S.SQUARES.map(sq => [sq, loneMoves('n', sq)]));
const BISHOP_REACH = Object.fromEntries(S.SQUARES.map(sq => [sq, new Set(loneMoves('b', sq))]));
function knightBFS(from) {
  const dist = { [from]: 0 }, q = [from];
  while (q.length) { const s = q.shift(); for (const n of KNIGHT_ADJ[s]) if (!(n in dist)) { dist[n] = dist[s] + 1; q.push(n); } }
  return dist;
}
const KNIGHT_DIST = Object.fromEntries(S.SQUARES.map(sq => [sq, knightBFS(sq)]));

// A position a game could reach, as far as a picture can tell: chess.js accepts it, one king each,
// no pawn on the first or last rank, at most 8 pawns and 16 pieces a side, the side not to move
// is not in check, and the side to move is checked at most twice.
function assertLegal(fen, label) {
  const v = validateFen(fen);
  assert.ok(v.ok, `${label}: ${v.error}`);
  const map = fenToMap(fen);
  for (const color of 'wb') {
    const mine = Object.entries(map).filter(([, p]) => p[0] === color);
    assert.equal(mine.filter(([, p]) => p[1] === 'K').length, 1, `${label}: one ${color} king`);
    assert.ok(mine.filter(([, p]) => p[1] === 'P').length <= 8, `${label}: at most 8 ${color} pawns`);
    assert.ok(mine.length <= 16, `${label}: at most 16 ${color} pieces`);
    for (const [sq, p] of mine) if (p[1] === 'P') assert.ok(!/[18]$/.test(sq), `${label}: pawn on ${sq}`);
  }
  const c = new Chess(fen), them = c.turn() === 'w' ? 'b' : 'w';
  const kingSq = side => Object.keys(map).find(sq => map[sq] === side + 'K');
  assert.equal(c.attackers(kingSq(them), c.turn()).length, 0, `${label}: the side not to move is in check`);
  assert.ok(c.attackers(kingSq(c.turn()), them).length <= 2, `${label}: more than two checkers`);
  const [, , castling] = fen.split(/\s+/);
  for (const [flag, k, r] of [['K', 'e1', 'h1'], ['Q', 'e1', 'a1'], ['k', 'e8', 'h8'], ['q', 'e8', 'a8']]) {
    if (!castling.includes(flag)) continue;
    const side = flag === flag.toUpperCase() ? 'w' : 'b';
    assert.equal(map[k], side + 'K', `${label}: castling right ${flag} without the king on ${k}`);
    assert.equal(map[r], side + 'R', `${label}: castling right ${flag} without the rook on ${r}`);
  }
}

// ------------------------------------------------------------------------------- the boards

const MARK_KINDS = new Set(['last', 'sel', 'hint', 'target', 'focus', 'good', 'bad', 'check', 'path']);
const ARROW_KINDS = new Set(['', 'alt', 'good', 'bad']);
const listAttr = (n, name) => (n.attrs[name] || '').split(',').map(s => s.trim()).filter(Boolean);
const marksOf = b => listAttr(b, 'data-marks').map(m => { const [sq, kind = 'hint'] = m.split(':'); return { sq, kind }; });
const arrowsOf = b => listAttr(b, 'data-arrows').map(a => { const [mv, kind = ''] = a.split(':'); const [from, to] = mv.split('-'); return { from, to, kind }; });
const labelsOf = b => Object.fromEntries(listAttr(b, 'data-labels').map(x => x.split(':')));
const hasKings = b => /k/.test(b.attrs['data-fen'].split(' ')[0]) && /K/.test(b.attrs['data-fen'].split(' ')[0]);

// The board a claim talks about: the element itself, or the board of its figure.
function boardFor(n) {
  if (hasClass(n, 'static-board')) return n;
  const fig = closest(n, p => p.tag === 'figure');
  return fig ? one(fig, x => hasClass(x, 'static-board')) : null;
}

// The position a claim talks about: that of the nearest element around it with data-position (a
// position given in words) or data-line (moves from the start), or the board of its figure.
const lineOf = n => n.attrs['data-line'].trim().split(/\s+/);
function chessFor(n) {
  const at = closest(n, p => 'data-position' in p.attrs || 'data-line' in p.attrs || p.tag === 'figure' || hasClass(p, 'static-board'));
  if (at && 'data-position' in at.attrs) return new Chess(at.attrs['data-position']);
  if (at && 'data-line' in at.attrs) { const c = new Chess(); for (const m of lineOf(at)) c.move(m); return c; }
  const b = boardFor(n);
  assert.ok(b, 'no position for this claim: it needs data-position or data-line around it, or a board in its figure');
  return new Chess(b.attrs['data-fen'], { skipValidation: true });
}
const lastMoveOf = n => {
  const shown = one(closest(n, p => p.tag === 'figure') || { children: [] }, x => 'data-moves' in x.attrs), c = new Chess();
  assert.ok(shown, 'the caption does not give the moves (data-moves)');
  return textOf(shown).split(' ').map(t => c.move(t.replace(/^\d+\.(\.\.)?/, ''))).at(-1);
};
const numbered = (moves, from = 0) => moves.map((m, i) => ((i + from) % 2 ? (i ? m : `${(from + 1) / 2}...${m}`) : `${(i + from) / 2 + 1}.${m}`)).join(' ');

// ---------------------------------------------------------------------------------- claims

const unquote = s => s.replace(/^“|”$/g, '');
const NUMBER_WORDS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
const TENS = { 20: 'twenty', 30: 'thirty', 40: 'forty', 50: 'fifty', 60: 'sixty', 70: 'seventy', 80: 'eighty', 90: 'ninety', 100: 'hundred' };
const TEENS = ['thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const numberWord = n => NUMBER_WORDS[n] ?? TEENS[n - 13] ?? TENS[n] ?? null;
const escapeRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const hasToken = (t, token) => new RegExp(`(^|[^A-Za-z0-9])${escapeRe(token)}($|[^A-Za-z0-9])`, 'i').test(t);
const plural = (n, word) => (n === 1 ? word : { win: 'wins', draw: 'draws', loss: 'losses' }[word]);
const squaresOn = (a, b) => [a, ...S.between(a, b), b];   // a line, both ends included
const dirBetween = (a, b) => [Math.sign(S.fileIdx(b) - S.fileIdx(a)), Math.sign(S.rankIdx(b) - S.rankIdx(a))];

// The text of an element, as textOf gives it, and for each of its letters the text node and the place in it.
function lettersOf(el) {
  const text = [], at = [];
  (function take(n) {
    if (isEl(n)) { n.children.forEach(take); return; }
    for (let i = 0; i < n.text.length; i++) {
      const space = /\s/.test(n.text[i]);
      if (space && (!text.length || text.at(-1) === ' ')) continue;
      text.push(space ? ' ' : n.text[i]); at.push([n, i]);
    }
  })(el);
  if (text.at(-1) === ' ') { text.pop(); at.pop(); }
  return { text: text.join(''), at };
}

// For each text node, the letters some check has asked for.
const PROVED = new WeakMap();
// Words that say nothing by themselves: they may stand in a marked sentence without a check that knows them.
const SMALL = new Set(['a', 'an', 'the', 'and', 'so', 'but', 'is', 'are', 'it', 'its', 'that', 'this', 'also', 'too', 'then', 'now', 'here']);
// The words of an element that no check has asked for.
function unprovenWords(el) {
  const { text, at } = lettersOf(el), known = i => PROVED.get(at[i][0])?.[at[i][1]];
  return [...text.matchAll(/[\p{L}\p{N}’½]+/gu)].filter(m => !SMALL.has(m[0].toLowerCase()) && ![...m[0]].every((_, i) => known(m.index + i))).map(m => m[0]);
}

const LETTER = '[\\p{L}\\p{N}]';
// These words as a pattern that begins and ends where a word does: “mate” is not in “stalemate”.
const phrase = (words, flags = '') => new RegExp(`${/^[\p{L}\p{N}]/u.test(words) ? `(?<!${LETTER})` : ''}${escapeRe(words)}${/[\p{L}\p{N}]$/u.test(words) ? `(?!${LETTER})` : ''}`, `u${flags}`);
// The same with a capital or a small letter at the beginning, as the place in the sentence asks for.
const either = words => (/^\p{L}/u.test(words) ? [words[0].toUpperCase(), words[0].toLowerCase()].map(c => c + words.slice(1)) : [words]);
const wordsOf = t => new Set(t.toLowerCase().match(/[\p{L}\p{N}]+/gu) || []);
// the wordings that share most of their words with a text, the nearest first
const nearest = (ways, text) => { const mine = wordsOf(text), share = w => { const all = [...wordsOf(w)]; return all.filter(x => mine.has(x)).length / all.length; }; return [...new Set(ways)].map(w => [w, share(w)]).sort((a, b) => b[1] - a[1]).map(([w]) => w); };
const inQuotes = ways => { const l = [...new Set(ways)].map(w => `“${w}”`); return l.length < 2 ? l.join('') : `${l.slice(0, -1).join(', ')} or ${l.at(-1)}`; };

// A check compares words, so it also refuses a true sentence that says the same in other words.
const NEW_WORDS = 'the check needs the new wording too (test/claims.mjs, test/claims/)', IF_TRUE = `\n    If your sentence is true as well, ${NEW_WORDS}.`;

// What a check knows about the sentence it proves. Every function here records the words it finds as proved.
function context(el) {
  const { text, at } = lettersOf(el);
  const prove = (from, to) => {
    for (const [node, i] of at.slice(from, to)) { if (!PROVED.has(node)) PROVED.set(node, new Uint8Array(node.text.length)); PROVED.get(node)[i] = 1; }
  };
  // Records everything a pattern finds, but not what stands in a group in round brackets: that is the part of the
  // sentence the check does not know. Returns whether there was anything.
  const find = re => {
    let found = false;
    for (const m of text.matchAll(new RegExp(re.source, [...new Set(`${re.flags}dg`)].join('')))) {
      let i = m.index;
      for (const [from, to] of m.indices.slice(1).filter(Boolean).sort((a, b) => a[0] - b[0])) { if (from > i) prove(i, from); i = Math.max(i, to); }
      prove(i, m.index + m[0].length);
      found = true;
    }
    return found;
  };
  const ctx = {
    el, text, find,
    get board() { const b = boardFor(el); assert.ok(b, 'no board for this claim'); return b; },
    get chess() { return chessFor(el); },
    // one of these wordings, word for word
    says(...ways) { const found = ways.flatMap(either).filter(w => find(phrase(w))); assert.ok(found.length, `the text has to say ${inQuotes(nearest(ways, text).slice(0, 3))}${IF_TRUE}`); return found[0]; },
    contains(words) { assert.ok(find(phrase(words)), `the text does not contain “${words}”${IF_TRUE}`); },
    // the whole text
    whole(want) { assert.ok(text === want, `the text has to be “${want}”${IF_TRUE}`); prove(0, text.length); },
    mention(...tokens) { for (const t of tokens) assert.ok(find(phrase(t, 'i')), `the text does not mention ${t}`); },
    number(n) { const found = [String(n), numberWord(+n)].filter(w => w && find(phrase(w, 'i'))); assert.ok(found.length, `the text does not mention ${n}`); },
    move(san) { const found = [find(phrase(sanCore(san))), find(phrase(sanToWords(sanCore(san)), 'i'))]; assert.ok(found.some(Boolean), `the text does not give the move ${san}`); },
    word(w) { assert.ok(find(new RegExp(w, 'i')), `the text does not say “${w}”`); },
    matches(re) { assert.ok(find(re), `the text does not match ${re}`); },
    only(colour) {
      const other = colour === 'light' ? 'dark' : 'light';
      assert.ok(!new RegExp(`\\b${other}`, 'i').test(text), `the squares named here are ${colour}, but the text says “${other}”`);
    },
  };
  return ctx;
}

// Universal statements, checked on every square or every pair of squares.
const PAIRS = S.SQUARES.flatMap(a => S.SQUARES.filter(b => b !== a).map(b => [a, b]));
const delta = (a, b) => [Math.abs(S.fileIdx(a) - S.fileIdx(b)), Math.abs(S.rankIdx(a) - S.rankIdx(b))];
const CORNERS = ['a1', 'h1', 'a8', 'h8'];
const RULES = {
  // "Number the files a = 1 to h = 8 and add the rank. An even total is a dark square, an odd total a light one."
  'colour-parity': () => {
    const c = new Chess();
    for (const sq of S.SQUARES) {
      const even = (S.fileIdx(sq) + 1 + S.rankIdx(sq) + 1) % 2 === 0;
      assert.equal(c.squareColor(sq), even ? 'dark' : 'light', sq);
      assert.equal(S.colorName(sq), even ? 'dark' : 'light', sq);
    }
  },
  // "when the file number and the rank are both odd or both even, the square is dark"
  'colour-oddeven': () => {
    for (const sq of S.SQUARES) assert.equal((S.fileIdx(sq) + 1) % 2 === (S.rankIdx(sq) + 1) % 2, !S.isLight(sq), sq);
  },
  // "Two squares share a diagonal when they are as many files apart as ranks apart."
  'diagonal-equal-steps': () => {
    for (const [a, b] of PAIRS) {
      const [df, dr] = delta(a, b);
      assert.equal(BISHOP_REACH[a].has(b), df === dr, `${a} ${b}`);
      assert.equal(S.sameDiagonal(a, b), df === dr, `${a} ${b}`);
    }
  },
  // "a diagonal never changes colour, so squares of different colours never share one"
  'diagonal-colour': () => {
    for (const [a, b] of PAIRS) if (BISHOP_REACH[a].has(b)) assert.equal(S.isLight(a), S.isLight(b), `${a} ${b}`);
  },
  // "Every square except the four corners lies on two diagonals"
  'two-diagonals': () => {
    for (const sq of S.SQUARES) {
      const lines = [['up-right', 'down-left'], ['up-left', 'down-right']].filter(([d1, d2]) => S.ray(sq, d1).length + S.ray(sq, d2).length > 0);
      assert.equal(lines.length, CORNERS.includes(sq) ? 1 : 2, sq);
    }
  },
  // "Count how far the square is from the edge in the direction you are going: files to the side edge,
  //  ranks to the top or bottom edge. The smaller number is how far the diagonal runs, and that edge is where it ends."
  'diagonal-ends': () => {
    for (const sq of S.SQUARES) for (const dir of S.DIAGONAL_DIRS) {
      const [df, dr] = S.DIRS[dir];
      const files = df > 0 ? 7 - S.fileIdx(sq) : S.fileIdx(sq), ranks = dr > 0 ? 7 - S.rankIdx(sq) : S.rankIdx(sq);
      const ray = S.ray(sq, dir), steps = Math.min(files, ranks);
      assert.equal(ray.length, steps, `${sq} ${dir}`);
      for (const s of ray) assert.ok(BISHOP_REACH[sq].has(s), `${sq} ${dir} ${s}`);
      if (!steps) continue;
      const end = ray.at(-1);
      if (files <= ranks) assert.equal(S.fileIdx(end), df > 0 ? 7 : 0, `${sq} ${dir} ends on the side edge`);
      if (ranks <= files) assert.equal(S.rankIdx(end), dr > 0 ? 7 : 0, `${sq} ${dir} ends on the top or bottom edge`);
    }
  },
  // "Every jump changes the colour ... same colour are 2, 4 or 6 moves apart, and squares of different colours 1, 3 or 5."
  'knight-colour': () => {
    for (const sq of S.SQUARES) for (const n of KNIGHT_ADJ[sq]) assert.notEqual(S.isLight(sq), S.isLight(n), `${sq}-${n}`);
    for (const [a, b] of PAIRS) {
      const d = KNIGHT_DIST[a][b];
      assert.ok((S.isLight(a) === S.isLight(b) ? [2, 4, 6] : [1, 3, 5]).includes(d), `${a} ${b}: ${d}`);
    }
  },
  'knight-orthogonal': () => {
    const pairs = PAIRS.filter(([a, b]) => { const [df, dr] = delta(a, b); return df + dr === 1; });
    assert.equal(pairs.length, 224);
    for (const [a, b] of pairs) assert.equal(KNIGHT_DIST[a][b], 3, `${a} ${b}`);
  },
  'knight-diagonal': () => {
    const pairs = PAIRS.filter(([a, b]) => { const [df, dr] = delta(a, b); return df === 1 && dr === 1; });
    for (const [a, b] of pairs) {
      const corner = CORNERS.includes(a) || CORNERS.includes(b);
      assert.equal(KNIGHT_DIST[a][b], corner ? 4 : 2, `${a} ${b}`);
    }
  },
  'knight-two-diagonal': () => {
    for (const [a, b] of PAIRS) { const [df, dr] = delta(a, b); if (df === 2 && dr === 2) assert.equal(KNIGHT_DIST[a][b], 4, `${a} ${b}`); }
  },
  'knight-two-straight': () => {
    for (const [a, b] of PAIRS) { const [df, dr] = delta(a, b); if (df + dr === 2 && df * dr === 0) assert.equal(KNIGHT_DIST[a][b], 2, `${a} ${b}`); }
  },
  // "one step along a file or a rank changes the colour, and one step along a diagonal keeps it"
  'colour-step': () => {
    for (const [a, b] of PAIRS) {
      const [df, dr] = delta(a, b);
      if (df + dr === 1) assert.notEqual(S.isLight(a), S.isLight(b), `${a} ${b}`);
      if (df === 1 && dr === 1) assert.equal(S.isLight(a), S.isLight(b), `${a} ${b}`);
    }
  },
  // "Corner to opposite corner, a1 to h8, takes 6, the most any two squares need."
  'knight-max': () => {
    const six = PAIRS.filter(([a, b]) => KNIGHT_DIST[a][b] === 6).map(p => p.sort().join('-'));
    assert.deepEqual([...new Set(six)].sort(), ['a1-h8', 'a8-h1']);
    assert.ok(PAIRS.every(([a, b]) => KNIGHT_DIST[a][b] <= 6));
  },
};

// What makes each named mate that mate, checked on its picture.
const around = sq => S.kingMoves(sq);
const PATTERNS = {
  // a rook or queen mates along the king's back rank; the king's own pawns fill the rank in front of it
  'Back-rank mate'({ map, king, mater, mover }) {
    assert.ok('rq'.includes(mater.type));
    const back = mover === 'w' ? 7 : 0;
    assert.equal(S.rankIdx(king), back); assert.equal(S.rankIdx(mater.sq), back);
    const front = around(king).filter(sq => S.rankIdx(sq) !== back);
    assert.ok(front.length && front.every(sq => map[sq] === (mover === 'w' ? 'b' : 'w') + 'P'), 'pawns in front of the king');
  },
  // a knight mates a king whose every neighbouring square holds one of its own pieces
  'Smothered mate'({ map, king, mater, mover }) {
    assert.equal(mater.type, 'n');
    for (const sq of around(king)) assert.equal(map[sq]?.[0], mover === 'w' ? 'b' : 'w', `${sq} is free`);
  },
  // rook next to a cornered king, guarded by a knight
  'Arabian mate'({ c, king, mater, mover }) {
    assert.ok(CORNERS.includes(king));
    assert.equal(mater.type, 'r');
    assert.ok(around(king).includes(mater.sq) && delta(king, mater.sq).includes(0), 'the rook stands next to the king');
    assert.ok(c.attackers(mater.sq, mover).some(sq => c.get(sq).type === 'n'), 'a knight guards the rook');
  },
  // two bishops: one checks, the other covers the free flight squares
  'Boden’s mate'({ c, map, king, mater, mover }) {
    assert.equal(mater.type, 'b');
    const bishops = Object.keys(map).filter(sq => map[sq] === mover + 'B');
    assert.equal(bishops.length, 2);
    assert.notEqual(S.isLight(bishops[0]), S.isLight(bishops[1]), 'the diagonals cross');
    for (const sq of around(king)) {
      if (map[sq]) continue;
      assert.ok(c.attackers(sq, mover).some(a => bishops.includes(a)), `${sq} is not covered by a bishop`);
    }
  },
};

// The words each rule is checked against: change the sentence, and the check must change too.
const RULE_TEXT = {
  'colour-parity': ['Number the files a = 1 to h = 8 and add the rank. An even total is a dark square, an odd total a light one.'],
  'colour-oddeven': ['A shortcut: when the file number and the rank are both odd or both even, the square is dark', 'when one is odd and the other even, it is light'],
  'diagonal-equal-steps': ['Two squares share a diagonal when they are as many files apart as ranks apart.'],
  'diagonal-colour': ['A quicker first check: a diagonal never changes colour, so squares of different colours never share one.'],
  'two-diagonals': ['Every square except the four corners lies on two diagonals'],
  'diagonal-ends': ['Count how far the square is from the edge in the direction you are going: files to the side edge, ranks to the top or bottom edge. The smaller number is how far the diagonal runs, and that edge is where it ends.'],
  'knight-colour': ['Every jump changes the colour of the knight’s square. An odd number of moves ends on the other colour and an even number on the same one, so squares of the same colour are 2, 4 or 6 moves apart, and squares of different colours 1, 3 or 5.'],
  'knight-orthogonal': ['A square straight next to the knight', 'takes 3 moves'],
  'knight-diagonal': ['A square diagonally next to it', 'takes 2, except a corner and its diagonal neighbour', 'which takes 4'],
  'knight-two-diagonal': ['Two squares away diagonally', 'takes 4 moves'],
  'knight-two-straight': ['two squares away in a straight line', 'takes 2'],
  'knight-max': ['Corner to opposite corner', 'takes 6, the most any two squares need'],
  'colour-step': ['one step along a file or a rank changes the colour, and one step along a diagonal keeps it'],
};
// Shorter wordings of the same rules, for texts that need only that part.
const RULE_ALSO = {
  'knight-colour': ['A knight lands on the other colour with every move.'],
  'diagonal-colour': ['Squares of different colours never share a diagonal.'],
};

const NAME = { k: 'king', q: 'queen', r: 'rook', b: 'bishop', n: 'knight', p: 'pawn' };
const SIDE = { w: 'White', b: 'Black' }, COLOUR = { w: 'white', b: 'black' };
const listOf = (a, word = 'and') => (a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} ${word} ${a.at(-1)}`);   // “c5, d5 and e5”
const nameOn = (c, sq) => { const p = c.get(sq); assert.ok(p, `there is no piece on ${sq}`); return NAME[p.type]; };
const isDiagonal = (a, b) => BISHOP_REACH[a].has(b) && S.sameDiagonal(a, b);
function positionFor(ctx, start) { return start === 'start' ? new Chess(START) : ctx.chess; }

// “c6 is light”, “c3 and f6 are dark”, “a light-squared bishop on c4”, “f6 is on the a1–h8 diagonal, so it is dark”.
// The sentence names no other colour, so it cannot say the opposite.
function coloured(ctx, colour, sqs) {
  for (const sq of sqs) {
    const is = new Chess().squareColor(sq);
    assert.equal(S.colorName(sq), is, `${sq}: src/lib/squares.js and chess.js do not agree`);
    assert.equal(is, colour, `${sq} is ${is}, not ${colour}`);
  }
  ctx.only(colour);
  const all = listOf(sqs), [sq] = sqs;
  // what stands before “so” is for another check: a group in round brackets
  if (sqs.length === 1 && ctx.find(new RegExp(`^(${sq}(?: is|:) [^.;]*, )so (?:it is )?${colour}\\b`))) return;
  ctx.says(...(sqs.length === 1
    ? [`${sq} is ${colour}`, `${sq} ${colour}`, `${colour} ${sq}`, `on ${sq}, a ${colour} square`, `on ${sq}, a ${colour} one`, `a ${colour}-squared bishop on ${sq}`, `${sq} is …, so it is ${colour}`]
    : [`${all} are ${colour}`, `${all} are ${sqs.length === 2 ? 'both' : 'all'} ${colour}`, `${all} ${colour}`]), `is ${colour} (${sqs.join(', ')})`);
}

// Every type works out the facts and asks for the words that say them: ctx.says (one of these wordings),
// ctx.contains, ctx.whole (the whole text) or a pattern. checkClaims refuses a word that no check has asked for.
const CLAIMS = {
  light(ctx, ...sqs) { coloured(ctx, 'light', sqs); },
  dark(ctx, ...sqs) { coloured(ctx, 'dark', sqs); },
  // "The queen starts on her own colour": white on light, black on dark
  'own-colour'(ctx, sq, start) {
    const c = positionFor(ctx, start), name = nameOn(c, sq);
    assert.equal(S.colorName(sq), c.get(sq).color === 'w' ? 'light' : 'dark', `the ${name} on ${sq} is not on its own colour`);
    ctx.mention(sq); ctx.says(`The ${name} starts on ${name === 'queen' ? 'her' : 'its'} own colour`);
  },
  // “like e4 to e5, takes 3 moves”, “the diagonal neighbour b2 takes 4 moves”
  knight(ctx, a, b, n) {
    assert.equal(KNIGHT_DIST[a][b], +n, `a knight needs ${KNIGHT_DIST[a][b]} moves from ${a} to ${b}, not ${n}`);
    assert.equal(S.knightDistance(a, b), +n, `squares.js knight ${a}-${b}`);
    const [df, dr] = delta(a, b), next = df + dr === 1 ? 'straight' : df === 1 && dr === 1 ? 'diagonal' : null, corners = CORNERS.includes(a) && CORNERS.includes(b) && df === dr;
    const ways = [`${a} to ${b}, takes ${n}`, `${a} to ${b}, which takes ${n}`, `like ${a} to ${b}, takes ${n}`, `like ${a} to ${b}, which takes ${n}`,
      next && `the ${next} neighbour ${b} takes ${n}`, corners && `the opposite corner ${b} takes ${n}`].filter(Boolean).flatMap(w => [`${w} moves`, w]);
    if (next === 'straight') ways.push(`${a} to ${b} are straight neighbours, so ${n} moves`);
    if (S.isLight(a) === S.isLight(b)) ways.push(`the next number that fits is ${n}`);
    ctx.says(...ways); ctx.mention(a, b);
    ctx.find(phrase(`How many moves a knight on ${a} needs to reach each square`));
    if (CORNERS.includes(a)) ctx.find(phrase(`From the corner ${a}`));
    ctx.find(phrase(`Example: ${a} to ${b}`));
  },
  // pairs of squares: “From c6 to b5 it stays the same colour”, “hits f2, the weak pawn on its own colour”
  'same-colour'(ctx, ...sqs) {
    for (let i = 0; i < sqs.length; i += 2) { const [a, b] = [sqs[i], sqs[i + 1]]; assert.equal(S.colorName(a), S.colorName(b), `${a} is ${S.colorName(a)} and ${b} ${S.colorName(b)}`); ctx.mention(a, b); }
    ctx.says(sqs.length === 2 ? `From ${sqs[0]} to ${sqs[1]} it stays the same colour` : 'the weak pawn on its own colour');
  },
  // "e4 means a pawn moves to e4": in a position, a SAN move moves that piece to that square
  move(ctx, pos, san, piece, to) {
    const m = new Chess(POSITIONS[pos]).move(san);
    assert.equal(m.piece, piece.toLowerCase(), `${san} moves a ${NAME[m.piece]}`);
    assert.equal(m.to, to, `${san} goes to ${m.to}`);
    ctx.says(`${san} means a ${NAME[m.piece]} moves to ${to}`);
    if (m.piece === 'p') { assert.ok(!/^[KQRBN]/.test(san)); ctx.find(phrase('Pawns have none:')); }   // no letter for the piece
  },
  diagonal(ctx, a, b) {
    assert.ok(isDiagonal(a, b), `${a} and ${b} are not on one diagonal`);
    ctx.says(`${a} and ${b}: ${delta(a, b)[0]} files and ${delta(a, b)[1]} ranks, so the same diagonal`, `bishop on ${a} aims at ${b}`, `bishop on ${a} at ${b}`);
  },
  'not-diagonal'(ctx, a, b) { assert.ok(!BISHOP_REACH[a].has(b) && !S.sameDiagonal(a, b), `${a} and ${b} are on one diagonal`); ctx.says(`${a} and ${b}: ${delta(a, b)[0]} files and ${delta(a, b)[1]} ranks, so not`); },
  steps(ctx, a, b, df, dr) {
    assert.deepEqual(delta(a, b), [+df, +dr], `${a} and ${b} are ${delta(a, b)[0]} files and ${delta(a, b)[1]} ranks apart`);
    ctx.says(`${a} and ${b}: ${df} files and ${dr} ranks`, `${b} is ${df} files and ${dr} ranks away`);
  },
  // a and b are the two ends of one diagonal
  ends(ctx, a, b) {
    assert.ok(isDiagonal(a, b), `${a}–${b} is not a diagonal`);
    const [df, dr] = dirBetween(a, b);
    assert.equal(S.ray(a, [-df, -dr]).length, 0, `${a} is not the end of the diagonal`);
    assert.equal(S.ray(b, [df, dr]).length, 0, `${b} is not the end of the diagonal`);
    ctx.says(`${a}–${b}`, `the ${a}–${b} diagonal`, ...(S.between(a, b).length === 6 ? [`the long diagonal ${a}–${b}`] : []));
  },
  // “f6 is on the a1–h8 diagonal”, “a bishop on c4 stands on a2–g8 and f1–a6”
  on(ctx, sq, a, b) {
    assert.ok(squaresOn(a, b).includes(sq) && isDiagonal(a, b), `${sq} is not on the ${a}–${b} diagonal`);
    if (!ctx.find(new RegExp(`\\ba bishop on ${sq} stands on ([a-h][1-8]–[a-h][1-8] and )?${a}–${b}(?!\\d)`))) ctx.says(`${sq} is on the ${a}–${b} diagonal`);
  },
  'diag-colour'(ctx, a, b, colour) {
    assert.ok(isDiagonal(a, b), `${a}–${b} is not a diagonal`);
    for (const sq of squaresOn(a, b)) assert.equal(S.colorName(sq), colour, `${sq} is ${S.colorName(sq)}, not ${colour}`);
    ctx.says(`the ${a}–${b} diagonal is ${colour} from end to end`, `the ${a}–${b} diagonal is ${colour}`, `${a}–${b} is all ${colour}`, `${a}–${b}, all ${colour}`, `${a}–${b} all ${colour}`); ctx.only(colour);
  },
  ray(ctx, sq, dir, end, steps) {
    const ray = S.ray(sq, dir);
    assert.equal(ray.at(-1), end, `from ${sq} going ${dir} the diagonal ends on ${ray.at(-1)}, not on ${end}`);
    for (const s of ray) assert.ok(BISHOP_REACH[sq].has(s));
    if (steps === '-') { ctx.says(`a bishop on ${sq} reaches ${end}`); return; }
    // "From d2 going up and right: 4 files to the h-file, 6 ranks to the 8th rank. It ends after 4 steps, on h6."
    assert.equal(ray.length, +steps, `it is ${ray.length} steps`);
    const [df, dr] = S.DIRS[dir];
    const files = df > 0 ? 7 - S.fileIdx(sq) : S.fileIdx(sq), ranks = dr > 0 ? 7 - S.rankIdx(sq) : S.rankIdx(sq);
    ctx.contains(`From ${sq} going ${dir.replace('-', ' and ')}: ${files} files to the ${df > 0 ? 'h' : 'a'}-file, ${ranks} ranks to the ${dr > 0 ? '8th' : '1st'} rank. It ends after ${steps} steps, on ${end}.`);
  },
  // a rook on a reaches b while the squares between are empty, and with a piece on any of them it does not
  between(ctx, a, b, n) {
    const bt = S.between(a, b), c = new Chess();
    assert.equal(bt.length, +n, `${bt.length} squares lie between ${a} and ${b}`);
    c.clear(); c.put({ type: 'r', color: 'w' }, a);
    assert.ok(c.attackers(b, 'w').includes(a), `${a} and ${b} are not on one file or rank`);
    for (const sq of bt) { c.put({ type: 'n', color: 'b' }, sq); assert.ok(!c.attackers(b, 'w').includes(a), sq); c.remove(sq); }
    ctx.contains(`A line is open only if every square between is empty: from ${a} to ${b}, that is the ${n} squares ${bt[0]} to ${bt.at(-1)}.`);
  },
  sum(ctx, sq, n) {
    const f = S.fileIdx(sq) + 1, r = S.rankIdx(sq) + 1;
    assert.equal(f + r, +n, `${f} + ${r} is ${f + r}`);
    ctx.contains(`${sq}: ${f} + ${r} = ${n}, ${n % 2 ? 'odd' : 'even'}, so ${n % 2 ? 'light' : 'dark'}.`);
  },
  jumps(ctx, sq, ...list) {
    assert.deepEqual([...list].sort(), KNIGHT_ADJ[sq], `a knight on ${sq} can jump to ${KNIGHT_ADJ[sq].join(', ')}`); assert.deepEqual([...list].sort(), S.knightMoves(sq).sort());
    ctx.contains(`One jump from ${sq}: ${list.slice(0, -1).join(', ')}, ${list.at(-1)}.`);
  },
  route(ctx, ...sqs) {
    for (let i = 1; i < sqs.length; i++) assert.ok(KNIGHT_ADJ[sqs[i - 1]].includes(sqs[i]), `${sqs[i - 1]}-${sqs[i]} is not a knight move`);
    assert.equal(sqs.length - 1, KNIGHT_DIST[sqs[0]][sqs.at(-1)], 'not a shortest route');
    const all = sqs.join('–'), n = sqs.length - 1;
    ctx.says(all, `the route is ${all}`, `start with ${all}`);
    ctx.find(phrase(`From ${sqs[1]} the knight jumps to ${sqs[2]}`));
    if (!hasToken(ctx.text, String(n)) && !hasToken(ctx.text, NUMBER_WORDS[n])) ctx.contains(`${sqs[0]} to ${sqs.at(-1)}`);
  },
  // A statement about every square or pair of squares: RULES checks it, RULE_TEXT holds its words.
  rule(ctx, name) {
    assert.ok(RULES[name], `unknown rule ${name}`);
    RULES[name](ctx);
    if (RULE_ALSO[name]) ctx.says(...RULE_TEXT[name], ...RULE_ALSO[name]);
    else for (const words of RULE_TEXT[name]) ctx.contains(words);
  },
  // Where a square sits on the screen when the board is seen from Black (board.js: x = 7 - file, y = rank from the top).
  view(ctx, side, sq, corner) {
    assert.equal(side, 'black');
    const x = 7 - S.fileIdx(sq), y = S.rankIdx(sq);
    const [v, h] = corner.split('-');
    assert.equal(y === 0 ? 'top' : y === 7 ? 'bottom' : 'middle', v, sq);
    assert.equal(x === 0 ? 'left' : x === 7 ? 'right' : 'middle', h, sq);
    ctx.says(`${sq} is the ${v} ${h}-hand corner`, `${sq} the ${v} ${h}`);
    ctx.contains('Seen from Black, the board turns around'); ctx.contains('files run from h to a, left to right');   // x falls as the file rises
  },
  // “Find the square and Name the square have the setting “Board seen from”, with the values “White”, “Black” and “Random”.”
  option(ctx, drill, key) {
    const opt = DRILL_MODULES[drill].options.find(o => o.key === key);
    assert.ok(opt, `${drill} has no ${key} option`);
    ctx.contains(DRILLS[drill].name); ctx.contains(`have the setting “${opt.label}”, with the values ${listOf(opt.choices.map(([, label]) => `“${label}”`))}`);
  },
  // a row of the "Written / Spoken" table
  say(ctx, san) {
    assert.equal(ctx.text.toLowerCase(), sanToWords(san).toLowerCase(), san); ctx.whole(ctx.text);
    const cells = closest(ctx.el, n => n.tag === 'tr').children.filter(isEl);
    assert.equal(textOf(cells[0]), san);
  },
  parse(ctx, pos, san) {
    const r = parseMove(new Chess(POSITIONS[pos]), ctx.text);
    assert.ok(r.ok, `“${ctx.text}” in ${pos}: ${r.message}`);
    assert.equal(sanCore(r.move.san), sanCore(san), `“${ctx.text}” in ${pos}`); ctx.whole(ctx.text);
  },
  // "type a capital B for a bishop: a lower-case b can also mean the b-pawn"
  'b-ambiguous'(ctx) {
    const fen = '4k3/8/8/2p5/1P6/4B3/8/4K3 w - - 0 1';
    assert.equal(parseMove(new Chess(fen), 'bxc5').move?.san, 'bxc5');
    const lower = parseMove(new Chess(fen), 'bc5');
    assert.equal(lower.ok, false); assert.equal(lower.code, 'ambiguous');
    assert.deepEqual(lower.candidates, ['Bxc5', 'bxc5']);
    assert.equal(parseMove(new Chess(fen), 'Bxc5').move?.san, 'Bxc5');
    assert.equal(parseMove(new Chess('4k3/8/8/2p5/1P6/8/8/4K3 w - - 0 1'), 'bxc5').move?.san, 'bxc5');
    ctx.says('type a capital B for a bishop: a lower-case b can also mean the b-pawn');
  },
  // A label of the play view, word for word.
  ui(ctx, view, id) {
    assert.equal(view, 'play');
    const el = one(PLAY, n => n.attrs.id === id);
    assert.ok(el, `play.html has no #${id}`);
    ctx.whole(textOf(el));
  },
  'ui-has'(ctx, view, id) {
    assert.equal(view, 'play');
    const el = one(PLAY, n => n.attrs.id === id);
    assert.ok(el, `play.html has no #${id}`);
    assert.ok(phrase(ctx.text, 'i').test(textOf(el)), `#${id} says “${textOf(el)}”`); ctx.whole(ctx.text);
  },
  // "Hard starts of the queen and rook mates allow a few more moves than the targets below; the
  // game shows the limit for each start." A start's limit is play-logic's endgameLimit (the
  // ending's moveLimit, or more when best play needs many moves); the game's goal line shows it.
  'endgame-limits'(ctx, ...ids) {
    for (const [id, e] of Object.entries(ENDGAMES)) {
      const starts = (ENDGAME_DATA[id] || []).filter(p => L.isPlayableEndgame(id, p.fen));
      assert.ok(starts.length > 10, `${id}: start positions`);
      const limits = starts.map(p => L.endgameLimit(id, p.moves));
      assert.ok(limits.every(n => n >= e.moveLimit), `${id}: a start allows fewer than ${e.moveLimit} moves`);
      const more = limits.some(n => n > e.moveLimit);
      assert.equal(more, ids.includes(id), `${id}: ${more ? 'some starts allow' : 'no start allows'} more than ${e.moveLimit} moves`);
      assert.ok(Math.max(...limits) <= e.moveLimit * 1.5, `${id}: “a few more” moves, not ${Math.max(...limits)}`);
      for (const n of new Set(limits)) assert.ok(L.goalText(id, n).includes(`within ${n} moves`), `${id}: the goal line shows ${n}`);
    }
    assert.match(PLAY_JS, /L\.endgameLimit\(/, 'Play sets the limit from endgameLimit');
    assert.match(PLAY_JS, /L\.goalText\(g\.ending, g\.limit\)/, 'Play shows the limit of the start');
    ctx.contains(`Hard starts of the ${listOf(ids.map(id => ENDGAMES[id].name.split(' ')[0].toLowerCase()))} mates allow a few more moves than the targets listed here; the game shows the limit for each start.`);
  },
  // “You played: knight g1 to f3.”: Play shows a move typed in words or spoken back in words.
  // Typed notation is not shown back: the guide's notation and coordinate examples must read as
  // notation (L.sanShaped) and its word examples must not.
  echo(ctx, pos, san) {
    const m = new Chess(POSITIONS[pos]).move(san);
    ctx.whole(`“You played: ${L.moveWords(m)}.”`);
    assert.ok(PLAY_JS.includes('`You played: ${L.moveWords(mv)}.`'), 'Play shows the move back');
    assert.match(PLAY_JS, /echo = spoken \|\| !L\.sanShaped\(text\)/, 'Play shows back words and voice, not notation');
    const kinds = { Notation: true, Coordinates: true, Words: false };
    let n = 0;
    let page = ctx.el;
    while (page.parent) page = page.parent;
    for (const k of all(page, x => x.tag === 'kbd' && claimsOf(x).some(([t]) => t === 'parse'))) {
      const b = one(closest(k, x => x.tag === 'li') || { children: [] }, x => x.tag === 'b');
      const kind = b && textOf(b).replace(/:$/, '');
      if (!(kind in kinds)) continue;
      assert.equal(L.sanShaped(textOf(k)), kinds[kind], `${kind}: “${textOf(k)}”`);
      n++;
    }
    assert.ok(n >= 10, `${n} typed examples`);
  },
  // “You played knight g1 to f3. Computer: knight f6.”: said after a spoken move and the reply.
  spoken(ctx, pos, san, reply) {
    const c = new Chess(POSITIONS[pos]);
    const m = c.move(san);
    c.move(reply);
    const said = L.spokenAfter({ heard: m, san: reply });
    const plain = t => t.replace(/\.$/, '').toLowerCase();   // spoken: case and the last stop are not heard
    assert.equal(plain(unquote(ctx.text)), plain(said)); ctx.whole(ctx.text);
  },
  // “That move isn’t legal here.”: at Move list only and Fully blind a refused move gets no reason
  // (the reason can say where pieces stand); Explain, or typing 'why', gives it as an aid.
  refusal(ctx) {
    const said = unquote(ctx.text);
    const res = parseMove(new Chess(), 'Bc4');   // the bishop is blocked by the e-pawn
    assert.equal(res.code, 'illegal');
    assert.match(res.message, /\b[a-h][1-8]\b/, 'the full reason names squares');
    for (const blind of [0, 1, 2, 3, 4]) {
      const r = L.refusalText(res, { blind }), veiled = blind >= 3;
      assert.equal(r.text, veiled ? said : res.message, `level ${blind}`);
      assert.equal(r.full, veiled ? res.message : null, `level ${blind}`);
      assert.equal(L.aidsFor(blind).explain, veiled, `level ${blind}: Explain`);
      if (veiled) assert.ok(L.refusalText(res, { blind, inCheck: true }).text.startsWith(said), 'in check, the answer starts the same');
    }
    ctx.whole(ctx.text);
  },
  // A command word typed in the move box.
  command(ctx, cmd) { assert.equal(L.parseCommand(ctx.text), cmd); ctx.whole(ctx.text); },
  // The result's 'Board looks' figure counts these aids.
  'board-look'(ctx, ...aids) {
    for (const aid of aids) { const c = L.newCounters(); L.countAid(c, aid); assert.equal(L.peekCount(c), 1, aid); }
    assert.match(PLAY_JS, /'Board looks', String\(L\.peekCount\(c\)\)/, 'the result shows Board looks');
    const words = { 'mine all': 'Each use counts as a board look in your result', explain: 'That counts as a board look too', 'mine all peek explain': 'The result counts each use, and each Explain, as a board look' }[aids.join(' ')];
    assert.ok(words, 'no words for these aids'); ctx.says(words);
  },
  // A board check is answered by typing the square, or by picking it where the board can be
  // clicked; board checks start at Empty board, the last level that shows a board.
  'quiz-tap'(ctx) {
    assert.deepEqual([0, 1, 2, 3, 4].map(b => L.viewFor(b).clickable), [true, true, true, false, false]);
    assert.match(PLAY_JS, /if \(g\.quizQ\) \{ answerQuiz\(sq\); return; \}/, 'picking a square answers a board check');
    assert.match(PLAY_JS, /g\.blind < 2[^\n]*return false/, 'board checks start at Empty board');
    ctx.says(`Type the square, or at “${BLIND_LEVELS[2].name}” pick it on the board`);
  },
  setup(ctx, key) { ctx.whole(GAME_SETUPS[key]?.name); },
  blind(ctx, n) { ctx.whole(BLIND_LEVELS[+n]?.name); },
  // The board check example reads exactly like the app's own description of a position.
  recital(ctx) {
    const map = { e8: 'bK' };
    const NAMES = { king: 'K', queen: 'Q', rook: 'R', rooks: 'R', bishop: 'B', bishops: 'B', knight: 'N', knights: 'N', pawn: 'P', pawns: 'P' };
    for (const group of ctx.text.replace(/\.$/, '').split(/, (?=[A-Za-z]+ [a-h][1-8])/)) {
      const [, name, rest] = group.match(/^(\w+) (.+)$/);
      for (const sq of rest.match(/[a-h][1-8]/g)) map[sq] = 'w' + NAMES[name.toLowerCase()];
    }
    const fen = `${mapToPlacement(map)} w - - 0 1`;
    assertLegal(fen, 'recital');
    const white = positionToText(fen).words.match(/^White: (.*?)\. Black:/)[1];
    ctx.whole(white[0].toUpperCase() + white.slice(1) + '.');
  },
  // “a white rook on e8”, “pawns on f7, g7 and h7”, “the white queen is on d1, its starting square”
  piece(ctx, sq, code, start) {
    const p = positionFor(ctx, start).get(sq), name = NAME[code[1].toLowerCase()], colour = COLOUR[code[0]];
    assert.equal(pieceCode(p), code, p ? `on ${sq} stands a ${COLOUR[p.color]} ${NAME[p.type]}, not a ${colour} ${name}` : `there is no piece on ${sq}`);
    const on = `${name}s?(?: stands| stand| is| are)? on (?:light |dark )?((?:[a-h][1-8], )*(?:[a-h][1-8] and )?)${sq}(?!\\d)`;
    assert.ok(!new RegExp(`\\b${code[0] === 'w' ? 'black' : 'white'} ${on}`, 'i').test(ctx.text), `the ${name} on ${sq} is ${colour}`);
    assert.ok(ctx.find(new RegExp(`\\b(?:${colour} )?${on}`, 'i')), `the text has to say “${name} on ${sq}”`);
    if (start) ctx.find(phrase(`${sq}, its starting square`));
  },
  // pairs of a square and the only piece that defends the one on it
  'only-defender'(ctx, ...args) {
    const start = args.at(-1) === 'start' ? args.pop() : undefined, c = positionFor(ctx, start), pairs = args.flatMap((sq, i) => (i % 2 ? [] : [[sq, args[i + 1]]]));
    for (const [sq, by] of pairs) assert.deepEqual(c.attackers(sq, colorOf(c, sq)), [by], `what defends ${sq}`);
    const [[sq, by], more] = pairs, kings = pairs.every(([, x]) => c.get(x).type === 'k'), pawns = pairs.every(([x]) => c.get(x).type === 'p');
    if (!more) { ctx.says(`${sq}, and only the ${nameOn(c, by)} on ${by} defends it`, `the ${nameOn(c, by)} on ${by}, the only defender of ${sq}`); return; }
    assert.ok(pairs.length === 2 && kings && pawns);
    ctx.says(...(start ? [`At the start, ${sq} and ${more[0]} are the weak points: each is defended only by its king, on ${by} or ${more[1]}`] : [`Both pawns are still guarded only by their kings, on ${by} and ${more[1]}`]));
  },
  // What a piece attacks: enemy pieces and empty squares are attacked, hit or covered, its own side's pieces guarded or
  // defended. “From d4 the queen attacks the knight on e5 and the pawn on e4”
  attacks(ctx, from, ...to) {
    const c = ctx.chess, name = nameOn(c, from), own = sq => colorOf(c, sq) === colorOf(c, from);
    for (const sq of to) assert.ok(c.attackers(sq, colorOf(c, from)).includes(from), `the ${name} on ${from} does not attack ${sq}`);
    assert.ok(to.every(own) || !to.some(own), 'pieces of both sides: one claim for each side');
    const verbs = own(to[0]) ? ['guards', 'defends'] : to.some(sq => c.get(sq)) ? ['attacks', 'hits'] : ['attacks', 'covers'];
    const things = [listOf(to), ...(to.every(sq => c.get(sq)) ? [listOf(to.map(sq => `the ${nameOn(c, sq)} on ${sq}`))] : [])], ways = things.flatMap(x => verbs.map(v => `${v} ${x}`));
    if (things[1]) ways.push(`What it attacks: ${things[1]}`);
    // “the one on c5” is the same kind of piece as the one named before it
    const one = ctx.text.includes(`the one on ${from}`) && new RegExp(`\\bthe ${name} on [a-h][1-8] [^.]*the one on ${from}`, 'i').test(ctx.text);
    const found = ways.map(w => (w.startsWith('What') ? w : [`From ${from} the ${name} ${w}`, `the ${name} on ${from} ${w}`, one ? `the one on ${from} ${w}` : `the ${name} on ${from} ${w}`])).flat();
    ctx.says(...found);
  },
  // "f1 is empty, so White can castle on the next move": whatever Black plays. The last move has left the square.
  'castle-next'(ctx, color, san) {
    const c = ctx.chess, last = lastMoveOf(ctx.el);
    assert.notEqual(c.turn(), color);
    const replies = c.moves();
    assert.ok(replies.length > 0);
    for (const r of replies) {
      c.move(r);
      assert.ok(c.moves().map(sanCore).includes(san), `after ${r} ${san} is not legal`);
      c.undo();
    }
    assert.ok(last.color === color && !c.get(last.from), `${last.from} is not empty`);
    const before = new Chess(last.before.replace(/ [wb] /, ` ${color} `));
    assert.ok(!before.moves().map(sanCore).includes(san), `${san} was possible before`);
    ctx.contains(`What it cleared: ${last.from} is empty, so ${SIDE[color]} can castle on the next move.`);
  },
  castle(ctx, color, san, kingSq, rookSq) {
    const c = new Chess(POSITIONS.castle.replace(' w ', ` ${color} `));
    c.move(san);
    assert.equal(pieceCode(c.get(kingSq)), color + 'K');
    assert.equal(pieceCode(c.get(rookSq)), color + 'R');
    ctx.says(...(color === 'w' ? [`After ${san} the king is on ${kingSq} and the rook on ${rookSq}`, `after ${san}, the king is on ${kingSq} and the rook on ${rookSq}`] : [`(${kingSq} and ${rookSq} for Black)`, `(${kingSq} and ${rookSq})`]));
    ctx.contains(san); ctx.contains('Castling moves two pieces.');
  },
  // "When a white pawn on e5 takes en passant after …d5, it lands on d6 and the black pawn disappears from d5."
  'en-passant'(ctx, from, pawnSq, land) {
    const c = new Chess(`${mapToPlacement({ e1: 'wK', e8: 'bK', [from]: 'wP', [pawnSq[0] + '7']: 'bP' })} b - - 0 1`);
    c.move(pawnSq);
    const m = c.move({ from, to: land });
    assert.ok(m.flags.includes('e'));
    assert.equal(c.get(pawnSq) ?? null, null);
    assert.equal(pieceCode(c.get(land)), 'wP');
    assert.notEqual(land, pawnSq);
    ctx.contains(`The captured pawn is not on the square the capturing pawn lands on. When a white pawn on ${from} takes en passant after …${pawnSq}, it lands on ${land} and the black pawn disappears from ${pawnSq}.`);
  },
  after(ctx, ...moves) {
    const c = new Chess();
    for (const m of moves) c.move(m);
    assert.equal(ctx.board.attrs['data-fen'], c.fen());
    const fig = closest(ctx.el, p => p.tag === 'figure');
    const shown = one(fig, n => 'data-moves' in n.attrs);
    assert.ok(shown, 'the caption does not give the moves');
    const tokens = textOf(shown).split(' ').map(t => t.replace(/^\d+\.(\.\.)?/, ''));
    assert.deepEqual(tokens, moves);
    const numbered = moves.map((m, i) => (i % 2 ? m : `${i / 2 + 1}.${m}`)).join(' ');
    assert.equal(textOf(shown), numbered);
    // "Italian Game after …": the name fits the moves
    const caption = textOf(one(fig, n => n.tag === 'figcaption'));
    const name = caption.match(/^(.+?) after /)?.[1];
    if (name) assert.ok(OPENINGS.some(o => o.name.includes(name) && moves.every((m, i) => o.moves[i] === m)), `no ${name} line starts ${numbered}`);
    // arrows show attacks; 'last' marks show the last move
    for (const a of arrowsOf(ctx.board)) assert.ok(c.attackers(a.to, colorOf(c, a.from)).includes(a.from), `arrow ${a.from}-${a.to}`);
    const last = marksOf(ctx.board).filter(m => m.kind === 'last').map(m => m.sq).sort();
    if (last.length) { const h = c.history({ verbose: true }).at(-1); assert.deepEqual(last, [h.from, h.to].sort()); }
  },
  // A mating pattern: legal, mate, and its arrow is the mating move.
  mate(ctx) {
    const b = ctx.board, fen = b.attrs['data-fen'];
    assertLegal(fen, 'mate');
    const c = new Chess(fen);
    assert.ok(c.isCheckmate(), 'not checkmate');
    const arrows = arrowsOf(b);
    assert.equal(arrows.length, 1, 'one arrow: the mating move');
    const { from, to } = arrows[0];
    const mover = c.turn() === 'w' ? 'b' : 'w';
    assert.equal(colorOf(c, to), mover);
    assert.equal(c.get(from) ?? null, null);
    const map = fenToMap(fen), before = { ...map, [from]: map[to] };
    delete before[to];
    const pre = `${mapToPlacement(before)} ${mover} - - 0 1`;
    assertLegal(pre, 'before the mate');
    const p = new Chess(pre);
    p.move({ from, to });
    assert.equal(p.fen().split(' ')[0], fen.split(' ')[0]);
    assert.ok(p.isCheckmate());
    const king = Object.keys(map).find(sq => map[sq] === c.turn() + 'K');
    assert.deepEqual(marksOf(b).filter(m => m.kind === 'check').map(m => m.sq), [king]);
    const name = textOf(one(closest(b, n => n.tag === 'figure'), n => n.tag === 'h3'));
    assert.ok(PATTERNS[name], `no definition to check “${name}” against`);
    PATTERNS[name]({ c, map, king, mater: { sq: to, type: map[to][1].toLowerCase() }, mover });
  },
  // the numbered squares are the steps along the diagonal from the bishop
  'labels-steps'(ctx, from) {
    const labels = labelsOf(ctx.board);
    const dirs = S.DIAGONAL_DIRS.filter(d => S.ray(from, d).some(sq => sq in labels));
    assert.equal(dirs.length, 1);
    assert.deepEqual(labels, Object.fromEntries(S.ray(from, dirs[0]).map((sq, i) => [sq, String(i + 1)])));
    for (const m of marksOf(ctx.board)) assert.ok(BISHOP_REACH[from].has(m.sq), `${m.sq} is not on a diagonal from ${from}`);
    assert.equal(fenToMap(ctx.board.attrs['data-fen'])[from], 'wB');
  },
  boards(ctx, n) {
    const bar = one(ctx.el, x => x.tag === 'i');
    assert.equal(bar?.attrs.style, `--v:${n}`);
    ctx.whole(`${n} boards`);
  },
  // Facts from the history of blindfold chess: the numbers here, the rest of the sentence word for word (approved).
  'boards-text'(ctx, n) { ctx.contains(`${n} boards`); approved(ctx); },
  score(ctx, n, w, d, l) {
    assert.equal(+w + +d + +l, +n, 'wins + draws + losses');
    const parts = [[+w, 'win'], [+d, 'draw'], [+l, 'loss']], say = ([k, word]) => `${k || 'no'} ${plural(k, word)}`;
    ctx.says(...[parts, parts.filter(([k]) => k)].map(p => listOf(p.map(say))));
    approved(ctx);
  },
  minutes(ctx, n) {
    ctx.whole(`${n} minutes a day`);
    const week = closest(ctx.el, p => hasClass(p, 'ln-week'));
    const sum = all(week, x => 'data-min' in x.attrs).reduce((s, x) => s + +x.attrs['data-min'], 0);
    assert.equal(sum, +n, 'the steps add up');
  },
};

// ------------------------------------------------------------------- claims of the page texts

const kingOf = (c, color) => c.findPiece({ type: 'k', color })[0];
const FILES = new Map();
// The text of a source file: for HTML what a reader sees, otherwise the source itself.
const isPage = path => { assert.match(path, /^(src|site)\//, 'a file under src/ or site/'); return path.endsWith('.html'); };
function sourceText(path) {
  if (!FILES.has(path)) { const raw = read('../' + path); FILES.set(path, isPage(path) ? textOf(parseHTML(raw, false)) : norm(raw)); }
  return FILES.get(path);
}
// Is this a whole label of the app? In HTML the whole text of an element, in a script a whole string or the whole
// text between two tags of its HTML.
function isLabel(path, words) {
  const raw = read('../' + path);
  if (isPage(path)) return all(parseHTML(raw, false), n => textOf(n) === words).length > 0;
  return new RegExp(`(['"\`>])${escapeRe(words)}(?:\\1|\\s*<)`).test(raw);
}

// Moves to the goal with best play, from the tables that made the start positions: mate for the
// queen and rook endings, a safe promotion for the pawn ending. null: not a win.
const TABLES = {};
function toWin(chess) {
  const map = fenToMap(chess.fen()), codes = Object.values(map).sort().join(' ');
  const kind = { 'bK wK wQ': 'q', 'bK wK wR': 'r', 'bK wK wP': 'p' }[codes];
  assert.ok(kind, `no table for ${codes}`);
  TABLES[kind] ??= kind === 'p' ? solveKpk() : solveMajor(kind);
  const at = code => { const sq = Object.keys(map).find(s => map[s] === code); return S.rankIdx(sq) * 8 + S.fileIdx(sq); };
  const i = (at('wK') * 64 + at('w' + kind.toUpperCase())) * 64 + at('bK');
  const v = TABLES[kind][chess.turn() === 'w' ? 'W' : 'B'][i];
  return v < 0 ? null : v;
}
const LONGEST = kind => { toWin(new Chess(kind === 'p' ? '4k3/8/4K3/4P3/8/8/8/8 w - - 0 1' : `4k3/8/4K3/8/8/8/8/${kind.toUpperCase()}7 w - - 0 1`)); return TABLES[kind].W.reduce((a, b) => Math.max(a, b)); };

const levelsOf = set => [...new Set(PUZZLES.sets[set].map(p => p.level))];
const puzzlesOf = (set, level) => { const l = PUZZLES.sets[set].filter(p => level === 'all' || p.level === +level); assert.ok(l.length, `no puzzles ${set} ${level}`); return l; };
// What can be counted: [how many there are, the words that may stand after the number].
const HOW_MANY = {
  stages: [() => STAGES.length, ['stages']],
  drills: [() => Object.keys(DRILLS).length, ['drills', 'short exercises']],
  sets: [() => Object.keys(PUZZLE_SETS).length, ['sets']],
  puzzles: [() => Object.values(PUZZLES.sets).flat().length, ['puzzles', 'positions']],
  endings: [() => Object.keys(ENDGAMES).length, ['endings']],
  setups: [() => Object.keys(GAME_SETUPS).length, ['starting positions']],
  chapters: [() => SECTIONS.length, ['chapters']],
  openings: [() => OPENINGS.length, ['openings']],
  'blind-levels': [() => BLIND_LEVELS.length, ['levels', 'levels of blindness']],
  'computer-levels': [() => LEVELS.length, ['levels of strength', 'computer levels']],
  // with a set or an ending: 'puzzles:mate1', 'puzzles:mate1:2' (a level), 'levels:mate1', 'starts:kqk'
  'puzzles:': [(set, level = 'all') => puzzlesOf(set, level).length, ['puzzles']],
  'levels:': [set => levelsOf(set).length, ['levels']],
  'starts:': [id => ENDGAME_DATA[id].length, ['starts', 'starting positions']],
  'drills:': [stage => Object.values(DRILLS).filter(d => d.stage === +stage).length, ['drills']],
};
// “six stages” and “6 stages”: a number in both ways to write it, with these words around it
const amounts = (n, words) => [n, numberWord(+n)].filter(Boolean).flatMap(x => words(x));

Object.assign(CLAIMS, {
  // --- squares and pieces on an empty board
  // “f5 is one step below it”, “b5 is one diagonal step away”, “From f6 to f5 the colour changes”: b is next to a, along
  // a file or a rank, or along a diagonal
  neighbour(ctx, a, b, how) {
    const [df, dr] = delta(a, b);
    assert.ok(how === 'straight' ? df + dr === 1 : how === 'diagonal' && df === 1 && dr === 1, `${b} is not next to ${a} (${how})`);
    const up = S.rankIdx(b) - S.rankIdx(a), right = S.fileIdx(b) - S.fileIdx(a), where = up ? (up > 0 ? 'above' : 'below') : right > 0 ? 'to the right of' : 'to the left of', same = S.isLight(a) === S.isLight(b);
    for (const [w, ok] of [['above', up > 0], ['below', up < 0], ['left', right < 0], ['right', right > 0]]) if (hasToken(ctx.text, w)) assert.ok(ok, `${b} is not ${w} ${a}`);
    ctx.says(...(how === 'straight' ? [`${b} is one step ${where} it`, `${b} is one step away`] : [`${b} is one diagonal step away`]), same ? `From ${a} to ${b} it stays the same colour` : `From ${a} to ${b} the colour changes`);
  },
  // "On an empty board a rook on d1 attacks d8." type: k q r b n
  lone(ctx, type, from, to) { assert.ok(loneMoves(type, from).includes(to), `a ${NAME[type]} on ${from} does not attack ${to}`); ctx.says(`a ${NAME[type]} on ${from} attacks ${to}`, `the ${NAME[type]} on ${from} attacks ${to}`); },
  'not-lone'(ctx, type, from, to) { assert.ok(!loneMoves(type, from).includes(to), `a ${NAME[type]} on ${from} attacks ${to}`); ctx.says(`a ${NAME[type]} on ${from} does not attack ${to}`, `the ${NAME[type]} on ${from} does not attack ${to}`); },

  // --- a position given by data-position, data-line or the board of the figure
  // empty squares: “With d7, d6 and d5 empty”, “The pawn on c6 came from d7. That square is empty now”
  empty(ctx, ...sqs) {
    for (const sq of sqs) assert.equal(ctx.chess.get(sq) ?? null, null, `${sq} is not empty`);
    ctx.says(...(sqs.length === 1 ? [`${sqs[0]} is empty`, `from ${sqs[0]}. That square is empty`] : [`With ${listOf(sqs)} empty`, `${listOf(sqs)} are empty`]));
  },
  'no-attack'(ctx, from, to) {
    const c = ctx.chess, name = nameOn(c, from);
    assert.ok(!c.attackers(to, colorOf(c, from)).includes(from), `the ${name} on ${from} attacks ${to}`);
    ctx.says(`the ${name} on ${from} does not attack ${to}`, `the ${name} on ${from}, which does not attack ${to}`);
  },
  // the piece on `by` stands between, and without it `from` would attack `to`: “The bishop on b2 is on the diagonal to
  // h8, with only the knight on f6 in between”
  blocked(ctx, from, to, by) {
    const c = ctx.chess, color = colorOf(c, from), [piece, other] = [from, by].map(sq => nameOn(c, sq));
    assert.ok(S.between(from, to).includes(by), `${by} is not between ${from} and ${to}`);
    assert.ok(!c.attackers(to, color).includes(from), `the ${piece} on ${from} attacks ${to}`);
    c.remove(by);
    assert.ok(c.attackers(to, color).includes(from), `the ${piece} on ${from} does not attack ${to} without the ${other} on ${by} either`);
    const [df, dr] = delta(from, to);
    ctx.says(`the ${piece} on ${from} is on the ${df && dr ? 'diagonal' : df ? 'rank' : 'file'} to ${to}, with only the ${other} on ${by} in between`, `the ${other} on ${by} blocks the ${piece} on ${from}`);
  },
  // the king of a colour is in check: “White is in check”, “The queen gives check”, “promotes with check”
  check(ctx, color) {
    const c = ctx.chess, by = c.attackers(kingOf(c, color), color === 'w' ? 'b' : 'w');
    assert.ok(by.length, `${SIDE[color]} is not in check`);
    ctx.says(`${SIDE[color]} is in check`, ...by.flatMap(sq => [`the ${nameOn(c, sq)} gives check`, `${nameOn(c, sq) === 'pawn' ? '' : pieceCode(c.get(sq))[1]}${sq} gives check`]), 'with check', 'the arrow shows the check');
  },
  'no-check'(ctx, color) { const c = ctx.chess; assert.ok(!c.isAttacked(kingOf(c, color), color === 'w' ? 'b' : 'w'), `${SIDE[color]} is in check`); ctx.says(`${SIDE[color]} is not in check`, 'there is no check'); },
  legal(ctx, san) { const c = ctx.chess; assert.ok(c.moves().map(sanCore).includes(sanCore(san)), `${san} is not legal`); ctx.says(`${SIDE[c.turn()]} can play ${sanCore(san)}`, `${sanCore(san)} is legal`, ...(c.moves().some(m => sanCore(m) === sanCore(san) && /[+#]$/.test(m)) ? [`the arrow shows the check ${sanCore(san)}`] : [])); },
  illegal(ctx, san) { const c = ctx.chess; assert.ok(!c.moves().map(sanCore).includes(sanCore(san)), `${san} is legal`); ctx.says(`${SIDE[c.turn()]} cannot play ${sanCore(san)}`, `${sanCore(san)} is not legal`); },
  // "Ra4 is mate", "Qc2 is stalemate"
  mates(ctx, san) { const c = ctx.chess; c.move(san); assert.ok(c.isCheckmate(), `${san} is not mate`); ctx.says(`${sanCore(san)} is mate`, `${sanCore(san)} would be mate`); },
  stalemates(ctx, san) { const c = ctx.chess; c.move(san); assert.ok(c.isStalemate(), `${san} is not stalemate`); ctx.says(`${sanCore(san)} is stalemate`, `${sanCore(san)} would be stalemate`); },
  // the position itself
  checkmate(ctx) { const c = ctx.chess; assert.ok(c.isCheckmate(), 'not checkmate'); ctx.says('which is mate', 'it is mate', `with ${SIDE[c.turn()]} in checkmate`); },
  stalemate(ctx) { assert.ok(ctx.chess.isStalemate(), 'not stalemate'); ctx.says('it is stalemate', 'which is stalemate'); },
  // every square the piece on `from` attacks, in any order
  covers(ctx, from, ...squares) {
    const c = ctx.chess, color = colorOf(c, from);
    assert.deepEqual(S.SQUARES.filter(sq => c.attackers(sq, color).includes(from)).sort(), [...squares].sort(), `what ${from} attacks`);
    ctx.says(`the ${nameOn(c, from)} on ${from} covers ${listOf(squares)}`);
  },
  // the squares the king of a colour can go to; none: "-"
  flights(ctx, color, ...squares) {
    const c = ctx.chess.turn() === color ? ctx.chess : new Chess(ctx.chess.fen().replace(/ [wb] /, ` ${color} `).replace(/ [a-h][36] /, ' - '), { skipValidation: true });
    const to = c.moves({ square: kingOf(c, color), verbose: true }).map(m => m.to).sort();
    assert.deepEqual(to, squares[0] === '-' ? [] : [...squares].sort(), `where the ${COLOUR[color]} king can go`);
    ctx.says(...(squares[0] === '-' ? ['No square is free'] : ['and', 'or'].flatMap(w => [`the king can go to ${listOf(squares, w)}`, `the king can only go to ${listOf(squares, w)}`])));
  },
  // the name of the opening after these moves: "opening Italian_Game"
  opening(ctx, name) {
    const at = closest(ctx.el, n => 'data-line' in n.attrs);
    assert.ok(at, 'needs data-line');
    const moves = lineOf(at), words = name.replace(/_/g, ' ');
    assert.ok(OPENINGS.some(o => o.name.includes(words) && moves.every((m, i) => o.moves[i] === m)), `no ${words} line starts ${numbered(moves)}`);
    ctx.says(words, `The ${words} after ${numbered(moves)}`);
  },

  // --- the three endings, from the tables; the position is given as above
  'wins-in'(ctx, n) { assert.equal(toWin(ctx.chess), +n, 'moves to the win'); ctx.says(...amounts(n, x => [`in ${x} moves`, `mate in ${x}`])); },
  win(ctx) { assert.notEqual(toWin(ctx.chess), null, 'not a win'); ctx.says('White wins', 'it is a win'); },
  draw(ctx) { assert.equal(toWin(ctx.chess), null, 'a win'); ctx.says('it is a draw', 'it is only a draw'); },
  // White's move keeps the win, is one of the quickest wins, or lets the win go
  keeps(ctx, san) { const c = ctx.chess; assert.notEqual(toWin(c), null); c.move(san); assert.ok(c.isGameOver() || toWin(c) !== null, `${san} lets the win go`); ctx.says(`${sanCore(san)} wins`, `${sanCore(san)} keeps the win`); },
  best(ctx, san) { const c = ctx.chess, n = toWin(c); assert.notEqual(n, null); c.move(san); assert.ok(c.isCheckmate() ? n === 1 : toWin(c) === n - 1, `${san} is not one of the quickest`); ctx.says(`${sanCore(san)} is right`, `${sanCore(san)} is one of the quickest`); },
  spoils(ctx, san) { const c = ctx.chess; assert.notEqual(toWin(c), null); c.move(san); assert.ok(!c.isCheckmate() && (c.isGameOver() || toWin(c) === null), `${san} still wins`); ctx.says(`${sanCore(san)} lets the win go`, `${sanCore(san)} only draws`); },
  // "Mate takes at most 10 moves from any position": the longest win with best play. kind: q r p
  longest(ctx, kind, n) { assert.equal(LONGEST(kind), +n, 'the longest win'); ctx.says(...amounts(n, x => [`at most ${x} moves`, `${x} moves, the most that best play ever needs`])); },

  // --- numbers from the course
  // "270 puzzles", "six stages", “In 43 of the 80 puzzles”: what is in HOW_MANY; 'puzzles:mate1:2' is level 2 of mate1
  count(ctx, what, n) {
    const [key, ...args] = what.split(':'), [f, nouns] = HOW_MANY[args.length ? key + ':' : key] || [];
    assert.ok(f, `nothing to count as ${what}`);
    assert.equal(f(...args), +n, `there are ${f(...args)} ${nouns[0]}, not ${n}`);
    const ways = amounts(n, x => [...nouns].sort((a, b) => b.length - a.length).map(w => `${x} ${w}`));
    // “In 43 of the 80”, “a level that you beat easily. There are eight”
    if (!ways.some(w => either(w).some(x => ctx.find(phrase(x))))) ctx.says(...ways, ...(args.length ? amounts(n, x => [`of the ${x}`]) : amounts(n, x => [`There are ${x}`])));
  },
  // seconds, questions, levels, target, stage of a drill; moveLimit of an ending; target of a set
  drill(ctx, id, field, n) {
    assert.equal(DRILLS[id]?.[field], +n, `${id} ${field}`);
    ctx.says(...amounts(n, x => ({ seconds: [`${x} seconds`], questions: [`${x} questions`], levels: [`${x} levels`], stage: [`stage ${x}`], target: [`${x} correct`, `${x} in ${DRILLS[id].seconds} seconds`, `${x} of ${DRILLS[id].questions} correct`, `level ${x} of ${DRILLS[id].levels}`] })[field] ?? [`${field} ${x}`]));
  },
  ending(ctx, id, field, n) { assert.equal(ENDGAMES[id]?.[field], +n, `${id} ${field}`); ctx.says(...amounts(n, x => [`within ${x} moves`])); },
  set(ctx, id, field, n) { assert.equal(PUZZLE_SETS[id]?.[field], +n, `${id} ${field}`); ctx.says(...amounts(n, x => [`${x} solved`])); },
  // the values of a level setting from the first level to the last: move-memory plies | moves,
  // recall pieces | seconds. All are named, or only the first and the last.
  levels(ctx, id, field, ...values) {
    const [all, unit] = { 'move-memory plies': [PLIES, 'single moves'], 'move-memory moves': [PLIES.map(p => p / 2), 'moves for each side'], 'recall pieces': [RECALL_PIECES, 'pieces'], 'recall seconds': [RECALL_SECONDS, 'seconds'] }[`${id} ${field}`] || [];
    assert.ok(all, `no setting ${field} of ${id}`);
    const want = values.length === 2 ? [all[0], all.at(-1)] : all;
    assert.deepEqual(values.map(Number), want, `${field} at the levels of ${id}`);
    ctx.says(...(values.length === 2 ? [`starts with ${values[0]} ${unit} and goes up to ${values[1]}`] : [`The levels have ${listOf(values)} ${unit}`]));
  },
  // seconds between two moves at a pace of Follow the moves: "pace slow 3.5"
  pace(ctx, name, seconds) { assert.equal(PACES[name] / 1000, +seconds, `the pace ${name}`); ctx.says(`${seconds} seconds`); },
  // Fewest and most pieces on the board in a set's puzzles, at a level or in all: “16 to 30 pieces”, “level 1 has 3 to 6
  // pieces”.
  // In a mate in two, the player also has to picture the position after the first move and its reply.
  pieces(ctx, set, level, lo, hi) {
    range(ctx, 'pieces', set, level, lo, hi, p => Object.keys(fenToMap(p.fen)).length);
    if (PUZZLES.sets[set].every(p => p.goal === 'mate2' && p.line.length === 3)) ctx.find(phrase(`${lo} to ${hi} pieces, then the position after your move and the reply`));
  },
  // fewest and most moves before the puzzle begins, in full moves (a started one counts)
  length(ctx, set, level, lo, hi) { range(ctx, 'moves', set, level, lo, hi, p => Math.ceil(p.moves.length / 2)); },
  // a puzzle of a set has this title: "titled patterns Back-rank_mate"
  titled(ctx, set, title) { const t = title.replace(/_/g, ' '); assert.ok(PUZZLES.sets[set].some(p => p.title === t), `no ${set} puzzle is called ${t}`); ctx.says(t); },

  // --- the app and the notes
  // a label quoted from the app: the element's text is a whole label there
  label(ctx, file, ...words) {
    const want = words.join(' ').replace(/_/g, ' '), said = unquote(ctx.text);
    assert.ok(want && said === want, want ? `the text has to say “${want}”` : `the data-claim needs the words of the label too: label ${file} ${said.replace(/ /g, '_')}`);
    assert.ok(isLabel(file, want), `no label of the app reads “${want}” (${file})`); ctx.whole(ctx.text);
  },
  // Facts about players and research: every number in the text, and each word given here (_ for a space), is in
  // docs/research-notes.md. The sentence as a whole is one of those that were compared with the notes (approved).
  note(ctx, ...words) {
    for (const n of new Set(ctx.text.match(/\d+/g) || [])) assert.ok(hasToken(NOTES, n), `${n} is not in docs/research-notes.md`);
    for (const w of words.map(w => w.replace(/_/g, ' '))) { assert.ok(NOTES.includes(w), `“${w}” is not in docs/research-notes.md`); ctx.contains(w); }
    assert.ok(words.length || /\d/.test(ctx.text), 'nothing to look up');
    approved(ctx);
  },
});

// “level 2 has 7 to 10 pieces”: the fewest and the most of something in the puzzles of a set
function range(ctx, unit, set, level, lo, hi, count) {
  const n = puzzlesOf(set, level).map(count), found = [Math.min(...n), Math.max(...n)];
  assert.deepEqual(found, [+lo, +hi], `${level === 'all' ? set : `${set}, level ${level}`}: ${found.join(' to ')} ${unit}, not ${lo} to ${hi}`);
  const say = [`${lo} to ${hi}`, ...(numberWord(+lo) && numberWord(+hi) ? [`${numberWord(+lo)} to ${numberWord(+hi)}`] : [])];
  if (ctx.sentence && ctx.find(phrase(ctx.sentence))) return;
  if (level === 'all') { if (!say.some(w => ctx.find(phrase(`The positions have ${w} ${unit}`)))) ctx.says(...say.map(w => `${w} ${unit}`)); }
  else ctx.says(...say.flatMap(w => [`level ${level} has ${w} ${unit}`, `level ${level} has ${w}`, ...['games', 'lines', 'puzzles'].flatMap(x => [`level ${level} ${x} have ${w} ${unit}`, `level ${level} ${x} ${w}`])]));
}

// No program can work out what is known about players and research. Such a sentence passes only word for word as it was
// compared with the notes: it is in the list of test/claims/facts.mjs.
const FACTS = [];
function approved(ctx) {
  if (FACTS.includes(ctx.text)) { ctx.whole(ctx.text); return; }
  assert.fail(`a fact from docs/research-notes.md has to stand here exactly as it was compared with those notes: “${nearest(FACTS, ctx.text)[0]}”. If the new sentence agrees with the notes, change it in test/claims/facts.mjs too`);
}

// ------------------------------------------------------------------------- checks of a whole text

// For the messages: the file a document comes from, if it is one of the texts, and the line. Lines are those of the file.
const TEXTS = new URL('../site/text/', import.meta.url);
function placeOf(el) {
  let root = el; while (root.parent) root = root.parent;
  const files = ['src/content/learn.html', ...(existsSync(TEXTS) ? readdirSync(TEXTS, { recursive: true }).filter(f => f.endsWith('.html')).map(f => `site/text/${f}`) : [])];
  const file = files.find(f => read('../' + f) === root.source);
  return `${file ? `${file}, ` : ''}line ${el.line}`;
}

// What other checks prove word for word: a target, a position in words, the moves of a line.
function provedElsewhere(doc) {
  for (const el of all(doc, n => 'data-target' in n.attrs)) context(el).whole(textOf(el));
  for (const el of all(doc, n => 'data-position' in n.attrs)) { const w = positionToText(el.attrs['data-position']).words, ctx = context(el); if (!ctx.find(phrase(w))) ctx.find(phrase(w.replace(TO_MOVE, ''))); }
  for (const el of all(doc, n => 'data-line' in n.attrs)) for (const w of lineWays(doc, el)) context(el).find(phrase(w));
  for (const el of all(doc, n => 'data-moves' in n.attrs)) context(el).whole(textOf(el));
}

// What went wrong, in a sentence. Of a comparison that fails, Node shows both values below each other, with + and -.
function plainly(e) {
  if (!(e instanceof assert.AssertionError)) return `something that this check needs is missing or written in another way (${e.name}: ${e.message})`;
  // most of these look into the app's own code, for the line that does what the text says
  if (e.operator === 'match' && e.generatedMessage) return `${String(e.actual).length > 300 ? 'the app’s code' : `“${e.actual}”`} does not have what this check looks for, ${e.expected}. If the sentence is still true, bring the check in test/claims/ up to date`;
  if (!/^(s|deepS)trictEqual$/.test(e.operator)) return e.message;
  const lead = e.generatedMessage ? '' : `${e.message.split('\n+ actual')[0].trim()}: `, same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const show = v => (typeof v === 'string' ? `“${v}”` : Array.isArray(v) ? v.map(show).join(', ') || 'nothing' : v == null ? 'nothing' : typeof v === 'object' ? JSON.stringify(v) : String(v));
  let { actual: a, expected: b } = e;
  while (Array.isArray(a) && Array.isArray(b) && a.length === b.length && !same(a, b)) { const at = a.findIndex((x, i) => !same(x, b[i])); [a, b] = [a[at], b[at]]; }   // the first place that differs
  const alone = Array.isArray(a) && Array.isArray(b) ? [...a.filter(x => !b.some(y => same(x, y))), ...b.filter(x => !a.some(y => same(x, y)))] : [];
  return `${lead}${alone.length ? `two lists should be the same, but only one of them has ${alone.map(show).join(', ')}` : `these two should be the same: ${show(a)} and ${show(b)}`}`;
}

// Runs every claim of a document; returns how many there were. Then every word of the marked sentences has to be one
// that some check asked for: what nobody proves may not stand in a sentence that is marked as proved.
export function checkClaims(doc) {
  let count = 0;
  const wrong = [], failed = [], marked = all(doc, n => 'data-claim' in n.attrs);
  for (const el of marked) {
    for (const [type, ...args] of claimsOf(el)) {
      const said = textOf(el) || `the description of the board: ${el.attrs['aria-label'] ?? ''}`;
      const say = m => { wrong.push(`${placeOf(el)}: “${said}”\n    ${m}\n    (data-claim: ${[type, ...args].join(' ')})`); failed.push(el); };
      if (!CLAIMS[type]) say(`unknown claim type “${type}”`);
      else try { CLAIMS[type](context(el), ...args); } catch (e) { say(plainly(e)); }
      count++;
    }
  }
  provedElsewhere(doc);
  const inside = (a, b) => !!closest(a, n => n === b);
  for (const el of marked) {
    if (failed.some(f => inside(f, el) || inside(el, f)) || marked.some(m => m !== el && inside(el, m))) continue;   // the outer one speaks for those in it
    const words = unprovenWords(el);
    if (words.length) wrong.push(`${placeOf(el)}: “${textOf(el)}”\n    No check knows ${words.length > 1 ? 'these words' : 'this word'} here: ${words.map(w => `“${w}”`).join(', ')}. A sentence with a data-claim may say only what its checks prove. If it is wrong now, take the change back; if it is still true, ${NEW_WORDS}.\n    (data-claim: ${el.attrs['data-claim']})`);
  }
  assert.ok(!wrong.length, `${wrong.length === 1 ? 'a statement' : `${wrong.length} statements`} in the text ${wrong.length === 1 ? 'does' : 'do'} not pass:\n\n${wrong.join('\n\n')}\n`);
  return count;
}

const TO_MOVE = / (White|Black) to move\.$/;
// The ways to give the moves of data-line: all of them, or only those that follow a line given before.
function lineWays(doc, el) {
  const lines = all(doc, n => 'data-line' in n.attrs), moves = lineOf(el);
  const given = lines.slice(0, lines.indexOf(el)).map(lineOf).filter(l => l.length < moves.length && l.every((m, j) => m === moves[j])).map(l => l.length);
  return [0, ...given].map(n => numbered(moves.slice(n), n));
}

// A position in words reads like the app's own, and whose move it is agrees with the FEN: a text may leave out “White
// to move.”, but not “Black to move.”. Moves are written out where they are claimed.
export function checkPositions(doc) {
  for (const el of all(doc, n => 'data-position' in n.attrs)) {
    const fen = el.attrs['data-position'], at = placeOf(el), text = textOf(el);
    assertLegal(fen, at);
    const men = positionToText(fen).words.replace(TO_MOVE, ''), turn = SIDE[fen.split(' ')[1]];
    assert.ok(text.includes(men), `${at}: the text must give the position as “${men}”`);
    const said = /^ ((?:\S+ ){1,4}to move)(?=\.|$)/.exec(text.slice(text.indexOf(men) + men.length));
    if (said) assert.ok(said[1] === `${turn} to move`, `${at}: in this position (data-position) it is ${turn}’s move, but the text says “${said[1]}”`);
    else assert.equal(turn, 'White', `${at}: in this position it is Black’s move, so the text has to say “Black to move.” after the pieces`);
  }
  // All the moves, or only those that follow a line given before: the answer to a puzzle, for example.
  for (const el of all(doc, n => 'data-line' in n.attrs)) {
    const c = new Chess(), ways = lineWays(doc, el);
    for (const m of lineOf(el)) assert.equal(c.move(m).san, m, `${placeOf(el)}: ${m}`);
    assert.ok(ways.some(w => textOf(el).includes(w)), `${placeOf(el)}: the text must give the moves as “${ways.join('” or “')}”`);
  }
}

export const boardsIn = doc => all(doc, n => hasClass(n, 'static-board'));

// Every board is legal, labelled and drawn with known marks, and its description (aria-label) is true.
const DESCRIBE = [];
export function checkBoards(doc) {
  for (const b of boardsIn(doc)) {
    const fen = b.attrs['data-fen'];
    assert.ok(fen, where(b));
    assert.equal(Object.keys(fenToMap(fen)).length, (fen.split(' ')[0].match(/[a-z]/gi) || []).length, `${where(b)}: placement`);
    for (const row of fen.split(' ')[0].split('/')) assert.equal([...row].reduce((n, ch) => n + (/\d/.test(ch) ? +ch : 1), 0), 8, `${where(b)}: rank ${row}`);
    assert.equal(fen.split(' ')[0].split('/').length, 8);
    if (hasKings(b)) assertLegal(fen, where(b));
    else assert.ok(!/k/i.test(fen.split(' ')[0]), `${where(b)}: one king without the other`);
    const label = b.attrs['aria-label'];
    assert.ok(label && label.length > 20, `${where(b)}: aria-label`);
    // every square the label names is one the picture shows something on
    const map = fenToMap(fen), shown = new Set([...Object.keys(map), ...marksOf(b).map(m => m.sq), ...arrowsOf(b).flatMap(a => [a.from, a.to]), ...Object.keys(labelsOf(b))]);
    if (b.attrs['data-knight-from']) for (const sq of S.SQUARES) shown.add(sq);
    for (const sq of label.match(/\b[a-h][1-8]\b/g) || []) assert.ok(shown.has(sq), `${placeOf(b)}: the description of the board names ${sq}, but nothing is shown there: “${label}”`);
    assert.ok(DESCRIBE.length, 'test/claims/boards.mjs did not load, so nothing checks the descriptions of the boards');
    DESCRIBE.forEach(describe => describe(b));
    for (const m of marksOf(b)) { assert.ok(S.isSquare(m.sq), m.sq); assert.ok(MARK_KINDS.has(m.kind), m.kind); }
    for (const a of arrowsOf(b)) { assert.ok(S.isSquare(a.from) && S.isSquare(a.to), `${a.from}-${a.to}`); assert.ok(ARROW_KINDS.has(a.kind), a.kind); }
    for (const sq of Object.keys(labelsOf(b))) assert.ok(S.isSquare(sq), sq);
    const fig = closest(b, n => n.tag === 'figure');
    assert.ok(fig, `${where(b)} is not in a figure`);
    assert.ok(one(fig, n => n.tag === 'figcaption'), `${where(b)}: no caption`);
  }
}

// Targets read like the curriculum's.
export function checkTargets(doc) {
  for (const t of all(doc, n => 'data-target' in n.attrs)) {
    const want = targetText(t.attrs['data-target']);
    assert.ok(want, `unknown target ${t.attrs['data-target']}`);
    assert.equal(textOf(t), want, where(t));
  }
}

// The text of a block in pieces, each with whether something checks it: a claim, a target, or
// that it is notation or a key to press, which other tests read.
const BLOCKS = new Set(['p', 'li', 'figcaption', 'td', 'dd']);
function partsOf(block, checked) {
  const parts = [];
  (function collect(n, claimed) {
    for (const c of n.children) {
      if (!isEl(c)) parts.push({ text: c.text, claimed });
      else if (c.tag !== 'kbd' && !hasClass(c, 'notation')) collect(c, claimed || checked(c));
      else parts.push({ text: rawText(c).replace(/[a-h][1-8]/g, '  '), claimed: true });
    }
  })(block, !!closest(block, checked));
  return parts;
}
const blocksIn = doc => all(doc, n => BLOCKS.has(n.tag) && !all(n, c => BLOCKS.has(c.tag)).length);

// A sentence that names squares together with a colour, a distance or a geometric word is a
// checkable statement: its squares must sit inside an element with a claim. Returns those that do not.
export function unclaimedSquares(doc) {
  const KEY = /\b(light|dark|diagonals?|moves?|steps?|jumps?|ends?|defends?|guards?|attacks?|covers?|checks?|takes?|hits?|reaches)\b/i;
  const unclaimed = [];
  for (const block of blocksIn(doc)) {
    const parts = partsOf(block, c => 'data-claim' in c.attrs || 'data-position' in c.attrs || 'data-line' in c.attrs);
    const full = parts.map(p => p.text).join('');
    const claimedAt = [];
    for (const p of parts) for (let i = 0; i < p.text.length; i++) claimedAt.push(p.claimed);
    const sentences = full.split(/(?<=[.;:?!])\s+/);
    let at = 0;
    for (const s of sentences) {
      const start = full.indexOf(s, at);
      at = start + s.length;
      if (!KEY.test(s)) continue;
      for (const m of s.matchAll(/\b[a-h][1-8]\b/g)) if (!claimedAt[start + m.index]) unclaimed.push(`${where(block)}: ${m[0]} in “${norm(s)}”`);
    }
  }
  return unclaimed;
}

// Numbers written in digits are facts too. Returns those no claim or target covers.
export function unclaimedNumbers(doc) {
  const out = [];
  for (const block of blocksIn(doc)) {
    for (const p of partsOf(block, c => 'data-claim' in c.attrs || 'data-target' in c.attrs || 'data-position' in c.attrs || 'data-line' in c.attrs)) {
      if (p.claimed) continue;
      for (const m of p.text.matchAll(/(?<![a-h])\d+/g)) out.push(`${where(block)}: ${m[0]} in “${norm(p.text)}”`);
    }
  }
  return out;
}

// The texts speak to the reader (“you”), never as “we” or “I”. App labels they quote are left out
// (“My pieces”). Returns the words found.
export function firstPerson(doc) {
  const parts = [];
  (function collect(n) {
    for (const c of n.children || []) {
      if (!isEl(c)) parts.push(c.text);
      else if (!claimsOf(c).some(([t]) => ['ui', 'ui-has', 'label'].includes(t))) collect(c);
    }
  })(doc);
  const t = norm(parts.join(' '));
  return [...(t.match(/\b(we|we’re|we’ve|we’ll|our|ours|us|me|my|mine)\b/gi) || []), ...(t.match(/\bI\b|\bI’/g) || [])];
}

// No emoji, no placeholder, no doubled words, no typewriter quotes.
export function checkPlain(doc, html) {
  const t = textOf(doc);
  assert.ok(!/\p{Extended_Pictographic}/u.test(t), 'emoji');
  assert.ok(!/\b(TODO|TBD|lorem|XXX)\b/i.test(html), 'a placeholder');
  assert.deepEqual(t.match(/\S*["'`]\S*/g) || [], [], 'typewriter quotes: use “ ” and ’');
  const TAGS = ['p', 'li', 'figcaption', 'td', 'dd', 'dt', 'h1', 'h2', 'h3', 'summary'];
  const blocks = all(doc, n => TAGS.includes(n.tag) && !all(n, c => TAGS.includes(c.tag)).length);
  assert.deepEqual(blocks.flatMap(b => textOf(b).match(/\b(\w+) \1\b/gi) || []), [], 'doubled words');
}

// Links to other sites are sources from the notes and open safely.
export function checkOutsideLinks(doc) {
  const ext = all(doc, n => n.tag === 'a' && /^https?:/.test(n.attrs.href || ''));
  for (const a of ext) {
    assert.ok(a.attrs.href.startsWith('https://'), a.attrs.href);
    assert.equal(a.attrs.rel, 'noreferrer', a.attrs.href);
    assert.ok(NOTES.includes(a.attrs.href), `${a.attrs.href} is not in docs/research-notes.md`);
    assert.ok(textOf(a).length > 3, a.attrs.href);
  }
  return ext.length;
}

export {
  parseHTML, isEl, all, one, textOf, rawText, norm, hasClass, closest, where, claimsOf, hasToken, NUMBER_WORDS, numberWord,
  START, PAIRS, KNIGHT_DIST, marksOf, arrowsOf, labelsOf, hasKings, assertLegal, numbered, toWin, CLAIMS, RULES, RULE_TEXT, RULE_ALSO, NOTES, PLAY_JS,
};

// ------------------------------------------------------------------------------ claims of one area

// test/claims/<area>.mjs: export default (tools) => ({ claims, rules, ruleText, ruleAlso, facts, describe }), for claim
// types that only one group of texts needs, for the approved facts and for the descriptions of the boards. A file that
// does not load is reported and left out, and then the statements that need it do not pass.
const TOOLS = {
  assert, S, Chess, fenToMap, mapToPlacement, parseMove, sanToWords, positionToText, OPENINGS, PUZZLES, ENDGAME_DATA, DRILLS, PUZZLE_SETS, ENDGAMES, GAME_SETUPS,
  BLIND_LEVELS, STAGES, LEVELS, L, parseHTML, one, all, textOf, closest, hasClass, boardFor, chessFor, marksOf, arrowsOf, labelsOf, lineOf, assertLegal, numbered, placeOf,
  toWin, LONGEST, NAME, SIDE, COLOUR, listOf, nameOn, phrase, lastMoveOf, KNIGHT_DIST, KNIGHT_ADJ, BISHOP_REACH, PAIRS, CORNERS, delta, squaresOn, loneMoves, sanCore, colorOf, kingOf, hasToken, numberWord, sourceText,
};
const AREAS = new URL('./claims/', import.meta.url);
for (const f of existsSync(AREAS) ? readdirSync(AREAS).filter(f => f.endsWith('.mjs')).sort() : []) {
  try {
    const add = (await import(new URL(f, AREAS))).default(TOOLS);
    FACTS.push(...(add.facts || []));
    if (add.describe) DESCRIBE.push(add.describe);
    for (const [to, from] of [[CLAIMS, add.claims], [RULES, add.rules], [RULE_TEXT, add.ruleText], [RULE_ALSO, add.ruleAlso]]) {
      for (const [k, v] of Object.entries(from || {})) { assert.ok(!(k in to), `${k} is there already`); to[k] = v; }
    }
  } catch (e) { console.error(`test/claims/${f}: ${e.message}`); }
}
