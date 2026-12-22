// The website's pages, one object each. build-site.mjs turns this list into HTML files, the
// navigation, the sitemap and the structured data.
//
//   path         address below the site's root ('' is the home page); see src/lib/routes.js
//   type         how the page is put together (site/lib/compose.mjs)
//   id           the drill, puzzle set, endgame or guide section the page is about
//   nav          the section it belongs to: the marked link in the header
//   title        <title>: what someone would search for, in at most 60 characters
//   description  the summary under a search result: at most 160 characters
//   h1           the page's heading
//   lede         the paragraph under the heading, where the page type shows one
//   name         its short name in breadcrumbs and lists of links
//   summary      one line about it in lists of links
//   text         the article below the tool, or the page's whole text: a file in site/text/
//   published    the day the page first went online; it never changes
//   updated      day of the last real change to what the page says (sitemap, article dates). Change
//                it when you change the page's text, and only then.
//   noindex      keep the page out of search results and the sitemap
import { DRILLS, PUZZLE_SETS, ENDGAMES, STAGES } from '../src/lib/curriculum.js';
import { SECTIONS } from '../src/views/learn.js';
import { pathOf } from '../src/lib/routes.js';
import PUZZLES from '../src/data/puzzles.json' with { type: 'json' };
import STARTS from '../src/data/endgames.json' with { type: 'json' };

const LAUNCH = '2026-12-22';
const N = {
  drills: Object.keys(DRILLS).length,
  puzzles: Object.values(PUZZLES.sets).reduce((n, set) => n + set.length, 0),
  set: id => PUZZLES.sets[id].length,
  starts: id => STARTS[id].length,
};

// ------------------------------------------------------------------------------ the guide

const CHAPTERS = {
  'how-it-works': {
    name: 'How it works',
    title: 'How blindfold chess works: what players really picture',
    h1: 'How blindfold chess works',
    description: 'Blindfold chess does not need a photographic memory. What strong players hold in mind instead, what research found, and the three layers you build.',
    lede: 'You do not need a photographic memory. This chapter explains what blindfold players hold in their heads instead, and the three layers you build to do the same.',
    summary: 'What players hold in their heads, and why it is not a photograph.',
  },
  roadmap: {
    name: 'The course',
    title: 'Blindfold chess course: six stages from squares to games',
    h1: 'A blindfold chess course in six stages',
    description: 'A free course from the empty board to whole games. Six stages of drills, puzzles and blind games, each with a target score that tells you when to move on.',
    lede: 'The whole course on one page: what each stage trains, the exercises in it, and the score that shows you are ready for the next one.',
    summary: 'Six stages, the exercises in each, and the score to reach.',
  },
  notation: {
    name: 'Notation',
    title: 'Chess notation for blindfold play: read it, hear it, say it',
    h1: 'Chess notation for blindfold play',
    description: 'Every blindfold move reaches you as notation. How to read and say squares, captures, checks, castling and promotion, and how to type or speak your moves.',
    lede: 'Without a board, notation is all you get. This chapter covers the names of squares and moves, how they sound when read aloud, and how to enter your own.',
    summary: 'How moves are written and spoken, and how to enter yours.',
  },
  squares: {
    name: 'Squares and colours',
    title: 'How to memorize the chessboard: square names and colours',
    h1: 'How to memorize the chessboard',
    description: 'Learn where every square is and whether it is light or dark, from both sides of the board. A counting rule, anchor squares and three short drills.',
    lede: 'Almost every move you hear names a square. When you know at once where that square is and what colour it has, your attention is free for the game.',
    summary: 'Where each square is and what colour it has, without counting.',
  },
  lines: {
    name: 'Diagonals and lines',
    title: 'Chess diagonals without a board: simple counting rules',
    h1: 'Diagonals and lines without a board',
    description: 'How to tell whether two squares share a diagonal, where a diagonal ends and which squares lie between two others, by counting files and ranks.',
    lede: 'Bishops, rooks and queens move along lines you can work out from the square names alone. These are the rules, with examples to check yourself against.',
    summary: 'Tell from the names alone whether a line connects two squares.',
  },
  knights: {
    name: 'Knight moves',
    title: 'Knight moves without a board: distances and routes',
    h1: 'Knight moves without a board',
    description: 'How many moves a knight needs between any two squares, the few facts worth knowing by heart, and a method for finding a shortest route in your head.',
    lede: 'The knight is the hardest piece to follow blind, because it does not move along a line. A few facts and one method make it manageable.',
    summary: 'The distances worth knowing by heart, and a way to plan routes.',
  },
  'following-moves': {
    name: 'Following moves',
    title: 'How to follow a chess game in your head, move by move',
    h1: 'How to follow a chess game in your head',
    description: 'You do not rebuild the board after every move. Four questions to ask each time, landmarks to hold on to, and what to do when the picture fades.',
    lede: 'A game reaches you one move at a time, and each move changes very little. This chapter shows how to keep the picture current without starting again.',
    summary: 'Update what changed, and rebuild the position when it fades.',
  },
  'in-game': {
    name: 'Playing a blind game',
    title: 'Blindfold chess tips: a routine for every move of a game',
    h1: 'Tips for your first blindfold game',
    description: 'What to do before the first move, what to check on every turn, when to stop and take stock, and how to begin with fewer pieces and more help.',
    lede: 'Knowing the board and following moves is preparation. In a game you also have to choose moves, so it helps to have a routine for every turn.',
    summary: 'A routine for each turn, and how to begin with fewer pieces.',
  },
  patterns: {
    name: 'Mating patterns',
    title: 'Mating patterns to know by heart for blindfold chess',
    h1: 'Mating patterns to know by heart',
    description: 'Back-rank mate, smothered mate, the Arabian mate and Boden’s mate, each on a small board and in words, so you can recognize them without seeing them.',
    lede: 'A pattern you know is one thing to remember instead of six. These four checkmates come up often enough to learn as single pictures.',
    summary: 'Checkmates to recognize from a description alone.',
  },
  mistakes: {
    name: 'Common mistakes',
    title: 'Common blindfold chess mistakes and how to fix them',
    h1: 'Common blindfold chess mistakes',
    description: 'Forgotten pawns, ghost pieces, wrong diagonals: the errors blindfold players make most, why they happen, and a habit or exercise that puts each one right.',
    lede: 'When a blind game goes wrong, the cause is usually one of a few. Find yours here, with the habit or exercise that puts it right.',
    summary: 'The usual errors in a blind game, each with its fix.',
  },
  plan: {
    name: 'Training plan',
    title: 'Blindfold chess training plan: four weeks of short sessions',
    h1: 'A four-week blindfold chess training plan',
    description: 'Which drills and puzzles to do in each of four weeks, for 20 to 25 minutes on five or six days, which targets to reach, and what to do afterwards.',
    lede: 'Four weeks of short daily sessions, with the minutes for each exercise. Repeat a week if its targets are still out of reach.',
    summary: 'Which exercises to do each week, and for how many minutes.',
  },
  history: {
    name: 'History and records',
    title: 'Blindfold chess history and world records',
    h1: 'Blindfold chess history and records',
    description: 'The official record is 48 blindfold games at once, by Timur Gareyev in 2016. The great exhibitions from Philidor in 1783 to today, with results and sources.',
    lede: 'The official world record is 48 blindfold games at once, played by Timur Gareyev in Las Vegas in December 2016. These are the best documented exhibitions before and after it.',
    summary: 'From three boards in 1783 to 49 in 2026, with sources.',
  },
  further: {
    name: 'Further reading',
    title: 'Blindfold chess: the standard book, a video and websites',
    h1: 'Blindfold chess: a book, a video and websites',
    description: 'The standard book on blindfold chess, a training video, graded exercises and articles on memory and records: a short list of sources worth your time.',
    lede: 'A short list, chosen for people who want to train or to read more about the players and the records.',
    summary: 'One book, one video and a few good sites and articles.',
  },
};

// ------------------------------------------------------------------------------ the tools

const DRILL_PAGES = {
  'find-square': {
    title: 'Chess coordinates trainer: find the square on a blank board',
    h1: 'Find the square',
    description: 'A square is named and you click it on a board without pieces, as often as you can in 30 seconds. Train chess coordinates from White’s and Black’s side.',
  },
  'name-square': {
    title: 'Name the square: chess board coordinates practice',
    h1: 'Name the square',
    description: 'A square lights up on a board without letters or numbers and you name it. A 30-second drill for reading chess coordinates at a glance, from either side.',
  },
  'square-color': {
    title: 'Chess square colour trainer: light or dark?',
    h1: 'Square colour trainer',
    description: 'Is f6 light or dark? Answer from the name alone, without a board, as often as you can in 30 seconds. With the counting rule and how to stop needing it.',
  },
  'same-diagonal': {
    title: 'Chess diagonals trainer: do two squares share one?',
    h1: 'Same diagonal?',
    description: 'Two squares are named. Do they share a diagonal? A 30-second drill without a board, with the rule that answers it and worked examples.',
  },
  'diagonal-end': {
    title: 'Diagonal ends: trace a chess diagonal without a board',
    h1: 'Diagonal ends',
    description: 'Follow a diagonal from a named square to the edge of the board and name the last square. Ten questions, no clock, and the count that always works.',
  },
  'knight-jump': {
    title: 'Knight move trainer: can it get there in one jump?',
    h1: 'Knight move trainer',
    description: 'Two squares are named. Can a knight go from one to the other in a single move? A 30-second drill without a board that makes knight moves automatic.',
  },
  'knight-distance': {
    title: 'Knight distance trainer: how many moves to a square?',
    h1: 'Knight distance trainer',
    description: 'How many moves does a knight need between two squares? Ten questions without a board, with the colour rule and the distances worth knowing by heart.',
  },
  'knight-route': {
    title: 'Knight route trainer: find the shortest path blindfold',
    h1: 'Knight route trainer',
    description: 'Name every square of a shortest knight route between two squares, without a board. Eight questions, and a method that works from both ends.',
  },
  'line-of-sight': {
    title: 'Chess visualization exercise: what does each piece attack?',
    h1: 'Line of sight',
    description: 'A few pieces are listed in words. Does this one attack that square? Is the king in check? Twelve questions on lines, knight jumps, pins and legal moves.',
  },
  'move-memory': {
    title: 'Follow the moves: blindfold chess memory training',
    h1: 'Follow the moves',
    description: 'Opening moves are read out one at a time, without a board. Then you say where the pieces stand. Six levels, from a few moves to a long line.',
  },
  recall: {
    title: 'Chess memory exercise: rebuild a position from memory',
    h1: 'Position recall',
    description: 'Study a position for a few seconds, then put every piece back on an empty board. Six levels that train you to remember the pieces in groups.',
  },
};

const SET_PAGES = {
  patterns: {
    title: 'Checkmate patterns to solve blindfold: named mates in words',
    h1: 'Mating patterns',
    description: `${N.set('patterns')} named checkmates given in words: back-rank, smothered, Arabian and more. Find each mate, in one move or two, without seeing the board.`,
  },
  mate1: {
    title: 'Blindfold mate in one: chess puzzles in words',
    h1: 'Blind mate in one',
    description: `${N.set('mate1')} mate in one puzzles without a diagram. You read where the pieces stand and find the checkmate in your head. Three levels, from three pieces up.`,
  },
  mate2: {
    title: 'Blindfold mate in two: calculate without a board',
    h1: 'Blind mate in two',
    description: `${N.set('mate2')} mate in two puzzles given only in words. Find the first move, hold the position after the reply, then deliver mate, all without a board.`,
  },
  traps: {
    title: 'Chess opening traps to follow and solve in your head',
    h1: 'Opening traps',
    description: `${N.set('traps')} famous opening traps and short games, read to you from move one. Follow the moves without a board, then find the move that punishes the mistake.`,
  },
  games: {
    title: 'Follow a chess game blindfold, then find the finish',
    h1: 'Game finishes',
    description: `${N.set('games')} short games, read move by move from the start. Keep the position in your head to the end, then find the forced mate that finishes the game.`,
  },
};

const PLAY_PAGES = {
  kqk: {
    title: 'Queen checkmate practice: king and queen v king, blindfold',
    h1: 'Queen mate',
    description: `Mate a lone king with king and queen while the pieces are hidden. ${N.starts('kqk')} starting positions, a computer that defends well, and the method explained.`,
  },
  krk: {
    title: 'Rook checkmate practice: king and rook v king, blindfold',
    h1: 'Rook mate',
    description: `Mate a lone king with king and rook without seeing the pieces. ${N.starts('krk')} starting positions, a computer that defends well, and the method explained.`,
  },
  kpk: {
    title: 'King and pawn ending practice, played blindfold',
    h1: 'Pawn ending',
    description: `Promote a pawn against a lone king without seeing the board. ${N.starts('kpk')} winning starts, a computer that takes every draw you allow, and the rules that decide it.`,
  },
};

// The guide chapter that explains what a drill, puzzle set or endgame trains.
export const CHAPTER_OF = {
  'find-square': 'squares', 'name-square': 'squares', 'square-color': 'squares',
  'same-diagonal': 'lines', 'diagonal-end': 'lines',
  'knight-jump': 'knights', 'knight-distance': 'knights', 'knight-route': 'knights',
  'line-of-sight': 'lines', 'move-memory': 'following-moves', recall: 'how-it-works',
  patterns: 'patterns', mate1: 'patterns', mate2: 'patterns', traps: 'following-moves', games: 'following-moves',
  kqk: 'in-game', krk: 'in-game', kpk: 'in-game', game: 'in-game',
};

// ------------------------------------------------------------------------------ the list

export const PAGES = [
  {
    path: '', type: 'home', nav: 'home', name: 'Home', text: 'home.html',
    title: 'Blindfold chess trainer: learn to play without a board',
    h1: 'Blindfold chess trainer',
    description: `Learn to play chess without seeing the board: a step-by-step guide, ${N.drills} drills, ${N.puzzles} puzzles in words and games against a computer. Free, no account.`,
  },
  {
    path: 'learn/', type: 'guide', nav: 'learn', name: 'Guide', text: 'learn/index.html',
    title: 'How to play blindfold chess: a step-by-step guide',
    h1: 'How to play blindfold chess',
    description: 'What to learn first, how to follow a game without a board, and how long it takes: a complete guide to blindfold chess with a drill for every skill.',
    lede: 'You keep the position in your head and give your moves by name. You can learn it in small steps, and this guide shows them in order, with a drill for each.',
    summary: 'The steps in order, with answers to common questions.',
  },
  ...SECTIONS.map(id => ({ path: pathOf({ view: 'learn', id }), type: 'chapter', id, nav: 'learn', ...CHAPTERS[id] })),
  {
    path: 'learn/chess-visualization/', type: 'guide', nav: 'learn', name: 'Visualization training', text: 'learn/visualization.html',
    title: 'Chess visualization training: see moves before you play',
    h1: 'Chess visualization training',
    description: 'Why calculated lines go wrong, a test that shows what to train first, and a ten-minute routine to picture chess positions clearly. Free drills, no account.',
    lede: 'To calculate a line you have to see a position that is not on the board yet. This page shows where the picture fails and how to train it, even if you never want to play a blind game.',
    summary: 'See the position at the end of a line before you play it.',
  },
  {
    path: 'drills/', type: 'drills', nav: 'drills', name: 'Drills', text: 'drills/index.html',
    title: `Blindfold chess exercises: ${N.drills} free visualization drills`,
    h1: 'Blindfold chess exercises',
    description: `${N.drills} short, scored drills that build the chessboard in your head: square names and colours, diagonals, knight moves, following moves and recalling positions.`,
    lede: 'Short, scored exercises that build the board in your head, from naming squares to tracking pieces you cannot see. A drill counts as mastered when you reach its target.',
    summary: `All ${N.drills} exercises by stage, with your scores.`,
  },
  ...Object.keys(DRILLS).map(id => ({
    path: pathOf({ view: 'drills', id }), type: 'drill', id, nav: 'drills', name: DRILLS[id].name, summary: DRILLS[id].blurb,
    text: `drills/${id}.html`, ...DRILL_PAGES[id],
  })),
  {
    path: 'puzzles/', type: 'puzzles', nav: 'puzzles', name: 'Puzzles', text: 'puzzles/index.html',
    title: `Blindfold chess puzzles: ${N.puzzles} positions given in words`,
    h1: 'Blindfold chess puzzles',
    description: `${N.puzzles} chess puzzles without a diagram. The pieces are listed in words or the moves are read to you, and you find the answer in your head.`,
    lede: 'Checkmates given only as a list of pieces, and famous traps read to you move by move. Find the answer in your head, then check it on the board.',
    summary: `${N.puzzles} positions in five sets, given in words.`,
  },
  ...Object.keys(PUZZLE_SETS).map(id => ({
    path: pathOf({ view: 'puzzles', id }), type: 'set', id, nav: 'puzzles', name: PUZZLE_SETS[id].name, summary: PUZZLE_SETS[id].blurb,
    text: `puzzles/${id}.html`, ...SET_PAGES[id],
  })),
  {
    path: 'play/', type: 'play', id: 'game', nav: 'play', name: 'Play blind', text: 'play/index.html',
    title: 'Play blindfold chess online against the computer',
    h1: 'Play blindfold chess',
    description: 'Play the computer with the board hidden: five levels of blindness, eight levels of strength, moves typed or spoken. Start with kings and pawns only.',
    lede: 'Play the computer with as much of the board hidden as you choose. Type your moves or say them.',
    summary: 'A game against the computer with the board hidden.',
  },
  ...Object.keys(ENDGAMES).map(id => ({
    path: pathOf({ view: 'play', id }), type: 'endgame', id, nav: 'play', name: ENDGAMES[id].name, summary: ENDGAMES[id].blurb,
    text: `play/${id}.html`, ...PLAY_PAGES[id],
  })),
  {
    path: 'progress/', type: 'progress', nav: 'progress', name: 'Progress', noindex: true,
    title: 'Your progress | Blindfold chess trainer', h1: 'Your progress',
    description: 'Your best scores, solved puzzles and blind games, against the targets of the course.',
  },
  {
    path: 'about/', type: 'text', nav: '', name: 'About', text: 'about.html',
    title: 'About the blindfold chess trainer: privacy and credits',
    h1: 'About this site',
    description: 'What this free blindfold chess trainer is, what it stores and where, how its puzzles and texts were checked, and whose work it uses.',
    summary: 'What is stored, how it was checked, and credits.',
  },
].map(p => ({ published: LAUNCH, updated: LAUNCH, ...p }));

// The page shown for an address that does not exist. It can appear at any depth, so its links are
// written from the site's root.
export const NOT_FOUND = {
  path: '404.html', type: 'text', nav: '', name: 'Page not found', text: '404.html', noindex: true,
  title: 'Page not found | Blindfold chess trainer', h1: 'Page not found',
  description: 'There is no page at this address.', updated: LAUNCH,
};

// Old addresses that must keep working: { 'old/path/': 'new/path/' }. None yet.
export const REDIRECTS = {};

// The exercises in the order of the course, as pages: what 'next' and 'previous' mean on them.
export const COURSE = STAGES.flatMap(st => st.items.map(([kind, id]) =>
  pathOf(kind === 'drill' ? { view: 'drills', id } : kind === 'puzzles' ? { view: 'puzzles', id } : { view: 'play', id: kind === 'endgame' ? id : null })));
