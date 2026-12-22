// The checker itself (claims.mjs): true statements pass, false ones and claims that have drifted
// away from their sentence fail. STRICT below shows for each kind of statement what one changed word does.
//
// Run: node --test test/claims.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseHTML, checkClaims, checkPositions, checkPlain, checkBoards, unclaimedSquares, unclaimedNumbers, firstPerson, CLAIMS, RULES, RULE_TEXT, RULE_ALSO } from './claims.mjs';

const { sets: SETS } = JSON.parse(fs.readFileSync(new URL('../src/data/puzzles.json', import.meta.url), 'utf8'));
const ALL = Object.values(SETS).flat().length, MATE1 = SETS.mate1.length;   // these grow
const doc = html => parseHTML(html);
const p = (claim, text, more = '') => `<p ${more} data-claim="${claim}">${text}</p>`;
const inPos = (fen, words, claim, text) => `<div data-position="${fen}"><p>${words}</p><p data-claim="${claim}">${text}</p></div>`;

const TRUE = [
  p('neighbour f6 f5 straight', 'f5 is one step below it'),
  p('neighbour c6 b5 diagonal', 'b5 is one diagonal step away'),
  p('lone r d1 d8', 'A rook on d1 attacks d8.'),
  p('not-lone b d1 d8', 'A bishop on d1 does not attack d8.'),
  p('rule colour-step', 'one step along a file or a rank changes the colour, and one step along a diagonal keeps it.'),
  p('rule knight-colour', 'A knight lands on the other colour with every move.'),
  p('count stages 6', 'six stages'),
  p(`count puzzles ${ALL}`, `${ALL} puzzles`), p(`count puzzles:mate1 ${MATE1}`, `${MATE1} puzzles`),
  p('count starts:kqk 40', 'forty starting positions'),
  p('count computer-levels 8; count blind-levels 5', 'eight levels of strength and five levels of blindness'),
  p('drill square-color seconds 30; drill square-color target 25', '25 in 30 seconds'),
  p('levels recall pieces 3 5 7 9 12 16', 'The levels have 3, 5, 7, 9, 12 and 16 pieces'),
  p('levels move-memory plies 4 20', 'It starts with 4 single moves and goes up to 20'),
  p('pieces mate1 1 3 6', 'level 1 has three to six pieces'),
  p('longest q 10', 'at most 10 moves'), p('longest r 16', 'at most 16 moves'),
  p('titled patterns Back-rank_mate', 'Back-rank mate'),
  p('note Kostya_Kavutskiy', 'The second exercise comes from a video by Kostya Kavutskiy.'),
  p('label src/content/play.html Computer_level', 'Computer level'),
  `<div data-line="e4 e5 Nf3 Nc6 Bc4"><p class="notation">1.e4 e5 2.Nf3 Nc6 3.Bc4</p><p data-claim="piece c4 wB; attacks c4 f7">The bishop on c4 attacks f7.</p><p data-claim="opening Italian_Game">the Italian Game</p></div>`,
  inPos('8/8/k1K5/8/7R/8/8/8 w - - 0 1', 'White: king c6, rook h4. Black: king a6.', 'mates Ra4#; wins-in 1; flights b a5 a7', 'the king can go to a5 and a7, but Ra4 is mate, mate in one'),
  inPos('4k3/8/8/8/8/4p3/8/4K2R w - - 0 1', 'White: king e1, rook h1. Black: king e8, pawn e3.', 'no-check w; attacks h1 h8', 'White is not in check, and the rook on h1 attacks h8'),
  inPos('6k1/3p4/8/8/8/8/8/3R2K1 w - - 0 1', 'White: king g1, rook d1. Black: king g8, pawn d7.', 'blocked d1 d8 d7; no-attack d1 d8', 'the pawn on d7 blocks the rook on d1, which does not attack d8'),
  inPos('7k/8/6K1/8/8/8/8/5Q2 w - - 0 1', 'White: king g6, queen f1. Black: king h8.', 'mates Qf8#', 'Qf8 is mate'),
  inPos('7k/8/6K1/8/8/8/8/5Q2 b - - 0 1', 'White: king g6, queen f1. Black: king h8. Black to move.', 'flights b g8', 'the king can only go to g8'),
  inPos('4k3/8/4K3/4P3/8/8/8/8 b - - 0 1', 'White: king e6, pawn e5. Black: king e8. Black to move.', 'win', 'White wins'),
  inPos('4k3/8/8/4K3/4P3/8/8/8 w - - 0 1', 'White: king e5, pawn e4. Black: king e8.', 'keeps Ke6', 'Ke6 wins'),
  inPos('4k3/4P3/4K3/8/8/8/8/8 b - - 0 1', 'White: king e6, pawn e7. Black: king e8. Black to move.', 'stalemate', 'it is stalemate'),
];
const FALSE = [
  [p('neighbour f6 f5 straight', 'f5 is one step above it'), /not above/],
  [p('neighbour f6 e5 straight', 'e5 is one step away'), /straight/],
  [p('lone r d1 e8', 'A rook on d1 attacks e8.'), /d1 e8/],
  [p('not-lone b d1 d8', 'A bishop on d1 attacks d8.'), /does not attack/],
  [p('rule colour-step', 'one step along a diagonal changes the colour'), /does not contain/],
  [p('count stages 6', 'five stages'), /has to say “6 stages”, “six stages”/],
  [p('count stages 5', 'five stages'), /there are 6 stages, not 5/],
  [p('count puzzles 260', '260 puzzles'), /puzzles/],
  [p('drill square-color target 20', '20 in 30 seconds'), /target/],
  [p('levels recall pieces 3 5 7 9 12 15', 'The levels have 3, 5, 7, 9, 12 and 15 pieces'), /pieces at the levels of recall/],
  [p('longest q 9', 'at most 9 moves'), /the longest win/],
  [p('note Philidor', 'Philidor played in 1784.'), /1784 is not in docs\/research-notes.md/],
  [p('label src/content/play.html Computer_level', 'Computer strength'), /has to say “Computer level”/],
  [p('label src/content/play.html Computer_strength', 'Computer strength'), /no label of the app reads/],
  [inPos('8/8/k1K5/8/7R/8/8/8 w - - 0 1', 'White: king c6, rook h4. Black: king a6.', 'mates Rh5', 'Rh5 is mate'), /not mate/],
  [inPos('4k3/8/8/4K3/4P3/8/8/8 b - - 0 1', 'White: king e5, pawn e4. Black: king e8.', 'win', 'White wins'), /not a win/],
  [inPos('4k3/8/8/4K3/4P3/8/8/8 w - - 0 1', 'White: king e5, pawn e4. Black: king e8.', 'keeps Kd5', 'Kd5 wins'), /lets the win go/],
  [inPos('6k1/8/3p4/8/8/8/8/3R2K1 w - - 0 1', 'White: king g1, rook d1. Black: king g8, pawn d6.', 'attacks d1 d8', 'The rook on d1 attacks d8.'), /does not attack/],
  [p('nonsense', 'x'), /unknown claim type/],
  [p('attacks d1 d8', 'The rook on d1 attacks d8.'), /no position/],
];

test('true statements pass', () => {
  for (const html of TRUE) { const d = doc(html); checkPositions(d); assert.ok(checkClaims(d) > 0, html); }
});

test('false statements fail', () => {
  for (const [html, why] of FALSE) assert.throws(() => checkClaims(doc(html)), why, html);
});

test('a position in words must be the position, a line of moves the line', () => {
  assert.throws(() => checkPositions(doc('<div data-position="4k3/8/8/8/8/8/8/4K2R w - - 0 1"><p>White: king e1, rook g1. Black: king e8.</p></div>')), /must give the position/);
  assert.throws(() => checkPositions(doc('<p data-line="e4 e5 Nf3">1.e4 e5 2.Nc3</p>')), /must give the moves/);
  assert.throws(() => checkPositions(doc('<p data-line="e4 e5 Nf4">1.e4 e5 2.Nf4</p>')));
  // a line that goes on from one given before it may give only its own moves
  checkPositions(doc('<p data-line="e4 e5 Nf3">1.e4 e5 2.Nf3</p><p data-line="e4 e5 Nf3 Nc6 Bb5">2...Nc6 3.Bb5</p>'));
  assert.throws(() => checkPositions(doc('<p data-line="e4 e5 Nf3 Nc6 Bb5">2...Nc6 3.Bb5</p>')), /must give the moves/);
  assert.throws(() => checkPositions(doc('<p data-line="e4 e5 Bc4">1.e4 e5 2.Bc4</p><p data-line="e4 e5 Nf3 Nc6">2...Nc6</p>')), /must give the moves/);
  assert.throws(() => checkPositions(doc('<div data-position="4k3/4R3/8/8/8/8/8/4K3 w - - 0 1"><p>White: king e1, rook e7. Black: king e8.</p></div>')), /in check/);
});

test('squares, numbers, first person and typewriter quotes are found', () => {
  assert.equal(unclaimedSquares(doc('<p>The rook on d1 attacks d8.</p>')).length, 2);
  assert.equal(unclaimedSquares(doc('<p data-claim="lone r d1 d8">The rook on d1 attacks d8.</p>')).length, 0);
  assert.deepEqual(unclaimedNumbers(doc('<p>Do it for 20 minutes. <kbd>Nf3</kbd></p>')).length, 1);
  assert.equal(unclaimedNumbers(doc('<p>The target is <b data-target="square-color">25 correct in 30 s</b>, on e4.</p>')).length, 0);
  assert.deepEqual(firstPerson(doc('<p>We think you will like our drills.</p>')), ['We', 'our']);
  assert.throws(() => checkPlain(doc("<p>It's here.</p>"), "It's here."), /typewriter/);
  assert.throws(() => checkPlain(doc('<p>the the board</p>'), ''), /doubled/);
  assert.throws(() => checkBoards(doc('<figure><div class="static-board" data-fen="8/8/8/8/8/8/8/8 w - - 0 1" data-marks="e4:hint" aria-label="Empty board with e5 ringed"></div><figcaption>x</figcaption></figure>')), /names e5/);
});

test('every rule has its words, and every wording a rule', () => {
  assert.deepEqual(Object.keys(RULE_TEXT).sort(), Object.keys(RULES).sort());
  for (const k of Object.keys(RULE_ALSO)) assert.ok(RULES[k], k);
  assert.ok(Object.keys(CLAIMS).length > 60);
});

// ------------------------------------------------------------------ one changed word makes a sentence false

// [where, claim, the true sentence, the same made false by one word, number, square, piece, colour or “not”, …]
const none = html => html;
const on = (fen, words) => html => `<div data-position="${fen}"><p>${words}</p>${html}</div>`;
const line = (moves, text) => html => `<div data-line="${moves}"><p>${text}</p>${html}</div>`;
const ITALIAN = line('e4 e5 Nf3 Nc6 Bc4 Bc5', '1.e4 e5 2.Nf3 Nc6 3.Bc4 Bc5'), ROOK = on('8/8/k1K5/8/7R/8/8/8 w - - 0 1', 'White: king c6, rook h4. Black: king a6.');
const PINNED = on('4k3/4p3/3P4/8/8/8/4Q3/4K3 b - - 0 1', 'White: king e1, queen e2, pawn d6. Black: king e8, pawn e7. Black to move.');
const MATED = on('4R1k1/5ppp/8/8/8/8/5PPP/6K1 b - - 1 1', 'White: king g1, rook e8, pawns f2, g2, h2. Black: king g8, pawns f7, g7, h7. Black to move.');
const PROMOTE = on('7k/8/6K1/8/8/8/8/5Q2 w - - 0 1', 'White: king g6, queen f1. Black: king h8.');
const STRICT = [
  // squares and their colours
  [none, 'dark f6; on f6 a1 h8', 'f6 is on the a1–h8 diagonal, so it is dark.', 'f6 is on the a1–h8 diagonal, so it is not dark.', 'f6 is on the a1–h8 diagonal, so it is light.', 'f6 is not on the a1–h8 diagonal, so it is dark.', 'f7 is on the a1–h8 diagonal, so it is dark.', 'f6 is on the h1–a8 diagonal, so it is dark.'],
  [none, 'light f5; neighbour f6 f5 straight', 'f5 is one step below it, so it is light.', 'f5 is one step below it, so it is never light.', 'f5 is one step above it, so it is light.', 'f5 is two steps below it, so it is light.', 'f5 is one step below it, so it is dark.'],
  [none, 'light c6; on c6 h1 a8', 'c6 is on the h1–a8 diagonal, so it is light.', 'c6 is not on the h1–a8 diagonal, so it is light.', 'c6 is on the h1–a8 diagonal, so it is hardly light.'],
  [none, 'light b1 d5 g8', 'b1, d5 and g8 are light', 'b1, d5 and g8 are not light', 'b1, d5 and g8 are dark', 'b1, d4 and g8 are light', 'b1 and d5 are light'],
  [none, 'sq-bishop-stays f1', 'White’s bishop from f1 starts on a light square and stays on light squares for the whole game.', 'White’s bishop from f1 starts on a light square and leaves the light squares during the game.', 'White’s bishop from f1 starts on a dark square and stays on light squares for the whole game.', 'Black’s bishop from f1 starts on a light square and stays on light squares for the whole game.', 'White’s knight from f1 starts on a light square and stays on light squares for the whole game.'],
  [none, 'rule colour-step', 'one step along a file or a rank changes the colour, and one step along a diagonal keeps it.', 'one step along a file or a rank keeps the colour, and one step along a diagonal keeps it.', 'one step along a file or a rank does not change the colour, and one step along a diagonal keeps it.'],
  [none, 'diagonal b2 g7; steps b2 g7 5 5', 'b2 and g7: 5 files and 5 ranks, so the same diagonal.', 'b2 and g7: 5 files and 5 ranks, so not the same diagonal.', 'b2 and g7: 5 files and 6 ranks, so the same diagonal.', 'b2 and g7: 5 files and 5 ranks, so the same rank.', 'b2 and g8: 5 files and 5 ranks, so the same diagonal.'],
  // knight moves
  [none, 'rule knight-orthogonal; knight e4 e5 3', 'A square straight next to the knight, like e4 to e5, takes 3 moves.', 'A square straight next to the knight, like e4 to e5, takes 2 moves.', 'A square diagonally next to the knight, like e4 to e5, takes 3 moves.', 'A square straight next to the knight, like e4 to e6, takes 3 moves.', 'A square straight next to the knight, like e4 to e5, never takes 3 moves.'],
  // what stands where and what it attacks
  [ITALIAN, 'piece c4 wB; attacks c4 f7', 'The bishop on c4 attacks f7.', 'The bishop on c4 defends f7.', 'The knight on c4 attacks f7.', 'The bishop on c4 does not attack f7.', 'The bishop on c4 attacks e7.', 'The bishop on c5 attacks f7.', 'The black bishop on c4 attacks f7.'],
  [MATED, 'piece e8 wR', 'a white rook on e8', 'a black rook on e8', 'a white queen on e8', 'a white rook on d8', 'no white rook on e8'],
  [MATED, 'checkmate', 'which is mate', 'which is stalemate', 'which is not mate', 'which is no mate'],
  [ROOK, 'covers h4 a4 b4 c4 d4 e4 f4 g4 h1 h2 h3 h5 h6 h7 h8', 'The rook on h4 covers a4, b4, c4, d4, e4, f4, g4, h1, h2, h3, h5, h6, h7 and h8', 'The bishop on h4 covers a4, b4, c4, d4, e4, f4, g4, h1, h2, h3, h5, h6, h7 and h8', 'The black rook on h4 covers a4, b4, c4, d4, e4, f4, g4, h1, h2, h3, h5, h6, h7 and h8', 'The rook on h4 covers a4, b4, c4, d4, e4, f4, g4, h1, h2, h3, h5, h6 and h7'],
  [ROOK, 'mates Ra4#', 'Ra4 is mate', 'Ra4 is stalemate', 'Ra4 is not mate', 'Rb4 is mate', 'Ra4 is no mate', 'Ra4 is mate, but only for Black'],
  [ROOK, 'flights b a5 a7', 'the king can go to a5 and a7', 'the king can go to a5 and b7', 'the king cannot go to a5 and a7', 'the king can go to a5', 'the queen can go to a5 and a7'],
  [MATED, 'flights b -', 'No square is free.', 'Every square is free.', 'One square is free.'],
  [PINNED, 'illegal exd6', 'Black cannot play exd6', 'Black can play exd6', 'White cannot play exd6', 'Black cannot play exf6'],
  [PROMOTE, 'legal Qf7', 'White can play Qf7', 'White cannot play Qf7', 'Black can play Qf7', 'White can play Qg7'],
  [PROMOTE, 'stalemates Qf7', 'Qf7 is stalemate', 'Qf7 is mate', 'Qf7 is not stalemate', 'Qf8 is stalemate'],
  [PROMOTE, 'best Qf8#', 'Qf8 is right', 'Qf8 is not right', 'Qf8 is wrong', 'Qf7 is right'],
  // numbers
  [none, 'longest q 10', 'at most 10 moves', 'at least 10 moves', 'at most 11 moves', 'not at most 10 moves'],
  [none, 'longest q 10', '10 moves, the most that best play ever needs', '10 moves, the least that best play ever needs', '10 moves, the most that best play never needs'],
  [on('8/8/4k3/7R/3K4/8/8/8 w - - 0 1', 'White: king d4, rook h5. Black: king e6.'), 'pl-wait Ra5', 'Wait with Ra5.', 'Wait without Ra5.', 'Wait with Rb5.', 'Never wait with Ra5.'],
  [none, 'pieces mate1 1 3 6', 'Level 1 has 3 to 6 pieces', 'Level 2 has 3 to 6 pieces', 'Level 1 has 3 to 7 pieces', 'Level 1 has 3 to 6 pawns', '3 to 6 pieces'],
  [none, 'length traps 1 2 5', 'Level 1 lines have 2 to 5 moves', 'Level 2 lines have 2 to 5 moves', 'Level 1 lines have 2 to 4 moves', '2 to 5 moves'],
  [none, `count puzzles:mate1 ${MATE1}`, `${MATE1} puzzles`, `${MATE1 + 1} puzzles`, `not ${MATE1} puzzles`, `${MATE1} levels`],
  // facts that no program can work out: only the sentences that were compared with the notes
  [none, 'score 48 35 7 6', 'The official record is 48 games at once, by Timur Gareyev in Las Vegas in December 2016: 35 wins, 7 draws and 6 losses.', 'The official record is 48 games at once, by Timur Gareyev in Las Vegas in December 2016: 35 wins, 6 draws and 7 losses.', 'The official record is not 48 games at once, by Timur Gareyev in Las Vegas in December 2016: 35 wins, 7 draws and 6 losses.', 'The official record is 48 games at once, by Timur Gareyev in Las Vegas in December 2017: 35 wins, 7 draws and 6 losses.'],
  [none, 'note Philidor', 'Philidor plays blindfold games at once at the chess club in St James’s Street (Parsloe’s), in May 1783. Sources give the day as 9 or 27 May.', 'Philidor plays blindfold games at once at the chess club in St James’s Street (Parsloe’s), in May 1782. Sources give the day as 9 or 27 May.', 'Philidor plays no blindfold games at once at the chess club in St James’s Street (Parsloe’s), in May 1783. Sources give the day as 9 or 27 May.'],
  [none, 'note pilot_study rapid standard', ...[['rose', 'did not change'], ['fell', 'did not change'], ['rose', 'rose']].map(([rapid, standard]) => `In a small pilot study, players who solved tactics blindfold became faster and their rapid ratings ${rapid}, while their standard ratings ${standard} significantly.`)],
  // rules and headings of single pages
  [none, 'gd-names-stay', 'Names and colours do not change, only where they sit in your view.', 'Names and colours do change, only where they sit in your view.'],
  [none, 'gd-san check', '+ is check and # is checkmate: Qh5+, Qxf7#.', '+ is check and # is stalemate: Qh5+, Qxf7#.', '+ is checkmate and # is check: Qh5+, Qxf7#.', '+ is check and # is checkmate: Qh5, Qxf7#.'],
  [none, 'gd-pawns-forward', 'They move rarely and never backwards.', 'They move rarely and often backwards.', 'They move rarely and backwards.'],
  [none, 'sq-jumps', 'It jumps, so pieces in between do not matter.', 'It jumps, so pieces in between do matter.'],
  [none, 'private sent', 'They are not sent anywhere.', 'They are sent anywhere.', 'They are not kept anywhere.'],
  [none, 'gd-two-lists', 'A square on both lists gives a two-move route; a jump from one list to the other gives three.', 'A square on both lists gives a two-move route; a jump from one list to the other gives four.'],
  [none, 'gd-stages', 'Six stages, each with a target to reach', 'Five stages, each with a target to reach'],
  [none, 'gd-knight-exceptions a1 e5 a1 h1', ...['two moves', 'one move', 'no moves'].map(n => `The exceptions take ${n} more: 4 for squares four steps apart on a diagonal, like a1 and e5, and 5 for squares of different colours that are seven files or seven ranks apart, or six and five, like a1 and h1.`)],
  [none, 'gd-pawn-word', 'The drill Follow the moves also says “pawn” before the move of a pawn.', 'Only the drill Follow the moves also says “pawn” before the move of a pawn.', 'The drill Follow the moves never says “pawn” before the move of a pawn.'],
  [none, 'gd-win-any kqk', 'The app counts a win at any setting', 'The app counts a win at one setting', 'The app counts no win at any setting'],
  [none, 'pl-board-check', ...['stops every ten', 'stops every twenty', 'never stops every ten'].map(n => `In a game at “Empty board” or harder, the app also ${n} moves and asks you where one of your pieces stands, unless you switch “Board check every 10 moves” off before you start.`)],
  [none, 'sq-lines-heading', 'A bishop’s lines have up to four ends', 'A bishop’s lines have up to two ends', 'A rook’s lines have up to four ends'],
  [none, 'label src/content/play.html Speak', 'Speak', 'Speed', 'Type a move'],
];

test('a sentence made false by one word is refused', () => {
  for (const [where, claim, truth, ...wrong] of STRICT) {
    checkClaims(doc(where(p(claim, truth))));
    for (const text of wrong) assert.throws(() => checkClaims(doc(where(p(claim, text)))), { name: 'AssertionError' }, `${claim}: “${text}” passes`);
  }
});

test('a marked sentence may say only what its checks know', () => {
  assert.throws(() => checkClaims(doc(p('dark f6', 'f6 is dark, which is rare.'))), /line 1: “f6 is dark, which is rare\.”\n\s+No check knows these words here: “which”, “rare”/);
  // all that is wrong is reported at once, each with its line
  assert.throws(() => checkClaims(doc(`${p('dark f6', 'f6 is light')}\n${p('light f5', 'f5 is light')}\n${p('light c6', 'c6 is dark')}`)), e => /2 statements in the text do not pass/.test(e.message) && /line 1: “f6 is light”/.test(e.message) && /line 3: “c6 is dark”/.test(e.message));
});

test('what does not pass is said in plain words', () => {
  const said = html => { try { checkClaims(doc(html)); } catch (e) { return e.message; } return assert.fail('it passes'); };
  // a comparison is a sentence, without Node’s “+ actual - expected”
  assert.match(said(p('say Nf3', 'bishop f3')), /these two should be the same: “bishop f3” and “knight f3”\n/);
  const row = (colours, head = '<thead><tr><th>Squares</th> <th>Colours</th> <th>Files apart</th> <th>Ranks apart</th> <th>Answer</th></tr></thead>') =>
    `<table>${head}<tbody><tr data-claim="sq-pair-row b4 f7"><td>b4, f7</td> <td>${colours}</td> <td colspan="2">no need to count</td> <td>no</td></tr></tbody></table>`;
  checkClaims(doc(row('dark, light')));
  assert.match(said(row('dark, dark')), /these two should be the same: “dark, dark” and “dark, light”\n/);
  assert.match(said(row('dark, light', '')), /something that this check needs is missing or written in another way/);
  // a true sentence in other words: all that the check knows, the nearest first, and what to do. The name of a button has no other words
  assert.match(said(p('rule knight-colour', 'A knight changes colour with every move.')), /the text has to say “A knight lands on the other colour with every move\.” or “Every jump .*”\n\s+If your sentence is true as well, the check needs the new wording too \(test\/claims\.mjs, test\/claims\/\)\.\n/);
  assert.doesNotMatch(said(p('label src/content/play.html Computer_level', 'Computer strength')), /If your sentence/);
  // a board has no text of its own: its description is quoted
  assert.match(said('<div class="static-board" data-claim="sq-described" data-fen="6k1/5p2/8/4n3/8/1B6/6K1/4R3 w - - 0 1" aria-label="White king g2, rook f1 and bishop b3, black king g8, knight e5 and pawn f7"></div>'), /line 1: “the description of the board: White king g2, rook f1 .*”\n\s+the description has a rook on f1, but f1 is empty in the picture/);
});

test('whose move it is has to agree with the position', () => {
  const at = (turn, words) => () => checkPositions(doc(`<div data-position="6k1/5p2/8/4n3/8/1B6/6K1/4R3 ${turn} - - 0 1"><p>White: king g2, rook e1, bishop b3. Black: king g8, knight e5, pawn f7.${words}</p></div>`));
  at('b', ' Black to move.')(); at('w', ' White to move.')(); at('w', '')();
  assert.throws(at('b', ' White to move.'), /it is Black’s move, but the text says “White to move”/);
  assert.throws(at('w', ' Black to move.'), /it is White’s move, but the text says “Black to move”/);
  assert.throws(at('b', ''), /has to say “Black to move\.”/);
});

test('the description of a board has to be true', () => {
  const board = (label, more = 'data-fen="4R1k1/5ppp/8/8/8/8/5PPP/6K1 b - - 1 1" data-arrows="e1-e8" data-marks="g8:check"') => () => checkBoards(doc(`<figure><div class="static-board" ${more} aria-label="${label}"></div><figcaption>Back-rank mate</figcaption></figure>`));
  const mate = 'Back-rank mate: a white rook on e8 checks the black king on g8, which is shut in by its pawns on f7, g7 and h7';
  board(mate)();
  for (const [from, to, why] of [['white rook', 'black rook', /the piece on e8 is a white rook/], ['white rook', 'white queen', /the piece on e8 is a white rook/], ['black king', 'white king', /the piece on g8 is a black king/], ['on g8', 'on g1', /the piece on g1 is a white king/], ['checks', 'does not check', /no check knows/], ['f7, g7 and h7', 'f7 and g7', /f7, g7 and h7/], ['its pawns', 'its knights', /./], ['Back-rank', 'Smothered', /does not speak of/]]) {
    assert.ok(mate.includes(from), from); assert.throws(board(mate.replace(from, to)), why, to);
  }
  const lines = 'data-fen="6k1/5p2/8/4n3/8/1B6/6K1/4R3 b - - 0 1" data-arrows="e1-e5,b3-f7"', men = 'White king g2, rook e1 and bishop b3, black king g8, knight e5 and pawn f7, with arrows from the rook to e5 and from the bishop to f7';
  board(men, lines)();
  for (const [from, to] of [['rook e1', 'queen e1'], ['black king', 'white king'], ['pawn f7', 'pawn e5'], ['from the rook', 'from the bishop'], ['to f7', 'to e5'], ['with arrows', 'without arrows'], [' and from the bishop to f7', '']]) { assert.ok(men.includes(from), from); assert.throws(board(men.replace(from, to), lines), { name: 'AssertionError' }, to); }
  const rings = 'data-fen="8/8/8/8/8/8/8/8 w - - 0 1" data-marks="f6:hint,c6:hint" data-arrows="f6-f5"', empty = 'Empty board with f6 and c6 ringed, an arrow from f6 down to f5';
  board(empty, rings)();
  for (const [from, to] of [['ringed', 'shaded'], ['down', 'up'], ['f6 and c6 ringed', 'f6 ringed'], ['Empty board', 'Starting position'], ['an arrow', 'two arrows']]) assert.throws(board(empty.replace(from, to), rings), { name: 'AssertionError' }, to);
});
