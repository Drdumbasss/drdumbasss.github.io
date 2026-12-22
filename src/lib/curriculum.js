// The course structure. Every view reads ids from here, so ids must never change
// (saved progress is keyed by them).
//
// Drill scoring:
//   kind 'timed'  -> score = correct answers in `seconds`; best = highest score
//   kind 'count'  -> score = correct answers out of `questions`; best = highest score
//   kind 'level'  -> score = highest level passed (1..levels); best = highest level
// `target` is the score that counts as mastered for the roadmap.

export const DRILLS = {
  'find-square':     { name: 'Find the square',     stage: 1, kind: 'timed', seconds: 30, target: 20,
    blurb: 'A square is named; click it on a board without pieces.' },
  'name-square':     { name: 'Name the square',     stage: 1, kind: 'timed', seconds: 30, target: 15,
    blurb: 'A square lights up on a board without coordinates; name it.' },
  'square-color':    { name: 'Square colour',       stage: 1, kind: 'timed', seconds: 30, target: 25,
    blurb: 'No board at all. Is the named square light or dark?' },
  'same-diagonal':   { name: 'Same diagonal?',      stage: 2, kind: 'timed', seconds: 30, target: 20,
    blurb: 'Two squares are named. Do they share a diagonal?' },
  'diagonal-end':    { name: 'Diagonal ends',       stage: 2, kind: 'count', questions: 10, target: 9,
    blurb: 'Follow a diagonal from a square to the edge of the board and name the last square.' },
  'knight-jump':     { name: 'Knight jump?',        stage: 2, kind: 'timed', seconds: 30, target: 20,
    blurb: 'Can a knight get from one square to the other in a single move?' },
  'knight-distance': { name: 'Knight distance',     stage: 2, kind: 'count', questions: 10, target: 9,
    blurb: 'How many moves does a knight need between two squares?' },
  'knight-route':    { name: 'Knight route',        stage: 2, kind: 'count', questions: 8, target: 7,
    blurb: 'Type a shortest knight path between two squares, square by square.' },
  'line-of-sight':   { name: 'Line of sight',       stage: 3, kind: 'count', questions: 12, target: 11,
    blurb: 'A few pieces are listed in words. Does this piece attack that square? Is the king in check?' },
  'move-memory':     { name: 'Follow the moves',    stage: 4, kind: 'level', levels: 6, target: 4,
    blurb: 'Opening moves are read out one at a time with no board. Then answer where the pieces stand.' },
  'recall':          { name: 'Position recall',     stage: 5, kind: 'level', levels: 6, target: 4,
    blurb: 'Study a position for a few seconds, then rebuild it on an empty board.' },
};

// Puzzle sets (src/data/puzzles.json uses the same keys). target = puzzles solved for the roadmap.
export const PUZZLE_SETS = {
  patterns: { name: 'Mating patterns',  stage: 5, target: 10, blurb: 'Named checkmates every blindfold player must recognize from a description alone.' },
  mate1:    { name: 'Blind mate in one', stage: 5, target: 25, blurb: 'The position is given as a list of pieces. Find the checkmate without seeing it.' },
  mate2:    { name: 'Blind mate in two', stage: 5, target: 12, blurb: 'Find the first move, the defence and the mate without a board.' },
  traps:    { name: 'Opening traps',     stage: 5, target: 8,  blurb: 'Follow a famous opening trap from move one, then find the punishment.' },
  games:    { name: 'Game finishes',     stage: 5, target: 8,  blurb: 'Follow a whole short game read move by move, then finish it off.' },
};

// Endgame drills and reduced-material games played against the computer (src/views/play.js).
export const ENDGAMES = {
  kqk: { name: 'Queen mate',  stage: 6, blurb: 'King and queen against a lone king. Mate within 10 moves; hard starts allow a few more.', moveLimit: 10 },
  krk: { name: 'Rook mate',   stage: 6, blurb: 'King and rook against a lone king. Mate within 16 moves; hard starts allow a few more.', moveLimit: 16 },
  kpk: { name: 'Pawn ending', stage: 6, blurb: 'King and pawn against king. Promote the pawn (every start position is a win).', moveLimit: 30 },
};

export const GAME_SETUPS = {
  pawns:  { name: 'Kings and pawns', fen: '4k3/pppppppp/8/8/8/8/PPPPPPPP/4K3 w - - 0 1' },
  rooks:  { name: 'Rooks and pawns', fen: 'r3k2r/pppppppp/8/8/8/8/PPPPPPPP/R3K2R w KQkq - 0 1' },
  minors: { name: 'Minor pieces and pawns', fen: '1nb1kbn1/pppppppp/8/8/8/8/PPPPPPPP/1NB1KBN1 w - - 0 1' },
  full:   { name: 'Full game', fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1' },
};

// How much of the board the player sees during a game (higher = harder).
export const BLIND_LEVELS = [
  { id: 0, name: 'Full board',     desc: 'Normal board. Warm up and learn the interface.' },
  { id: 1, name: 'Dots',           desc: 'You see where pieces stand, but not what they are.' },
  { id: 2, name: 'Empty board',    desc: 'Squares and coordinates only. Click or type moves.' },
  { id: 3, name: 'Move list only', desc: 'No board at all, just the moves so far.' },
  { id: 4, name: 'Fully blind',    desc: 'Only the last move is shown (and spoken). Everything else is in your head.' },
];

export const STAGES = [
  { id: 1, name: 'Know every square',
    goal: 'Find and name any square at once and know its colour, from either side of the board.',
    items: [['drill', 'find-square'], ['drill', 'name-square'], ['drill', 'square-color']] },
  { id: 2, name: 'See lines and jumps',
    goal: 'Trace diagonals to the edge and plan knight routes without a board.',
    items: [['drill', 'same-diagonal'], ['drill', 'diagonal-end'], ['drill', 'knight-jump'], ['drill', 'knight-distance'], ['drill', 'knight-route']] },
  { id: 3, name: 'Pieces in your head',
    goal: 'Hold a few pieces in mind and see what each one attacks, including blocked lines.',
    items: [['drill', 'line-of-sight']] },
  { id: 4, name: 'Follow the moves',
    goal: 'Keep an accurate picture of the board while moves are read to you.',
    items: [['drill', 'move-memory']] },
  { id: 5, name: 'Solve without a board',
    goal: 'Rebuild positions from memory and solve puzzles given only in words.',
    items: [['drill', 'recall'], ['puzzles', 'patterns'], ['puzzles', 'mate1'], ['puzzles', 'mate2'], ['puzzles', 'traps'], ['puzzles', 'games']] },
  { id: 6, name: 'Play blind',
    goal: 'Mate with queen and rook, win a pawn ending, then play whole games with the board hidden.',
    items: [['endgame', 'kqk'], ['endgame', 'krk'], ['endgame', 'kpk'], ['game', 'blind']] },
];
