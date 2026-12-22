// Square geometry helpers shared by every module. Squares are strings 'a1'..'h8'.
// file index 0..7 = a..h, rank index 0..7 = 1..8.

export const FILES = 'abcdefgh';
export const RANKS = '12345678';
export const SQUARES = [];
for (let r = 0; r < 8; r++) for (let f = 0; f < 8; f++) SQUARES.push(FILES[f] + RANKS[r]);

export const fileIdx = sq => sq.charCodeAt(0) - 97;
export const rankIdx = sq => sq.charCodeAt(1) - 49;
export const sqName = (f, r) => (f >= 0 && f < 8 && r >= 0 && r < 8 ? FILES[f] + RANKS[r] : null);
export const isSquare = s => typeof s === 'string' && /^[a-h][1-8]$/.test(s);

// a1 is dark. A square is light when file+rank (0-based) is odd.
export const isLight = sq => (fileIdx(sq) + rankIdx(sq)) % 2 === 1;
export const colorName = sq => (isLight(sq) ? 'light' : 'dark');

export const sameFile = (a, b) => a !== b && fileIdx(a) === fileIdx(b);
export const sameRank = (a, b) => a !== b && rankIdx(a) === rankIdx(b);
export const sameDiagonal = (a, b) =>
  a !== b && Math.abs(fileIdx(a) - fileIdx(b)) === Math.abs(rankIdx(a) - rankIdx(b));

// Directions as [df, dr]. Names describe White's point of view (up = towards rank 8).
export const DIRS = {
  'up-right': [1, 1], 'up-left': [-1, 1], 'down-right': [1, -1], 'down-left': [-1, -1],
  up: [0, 1], down: [0, -1], right: [1, 0], left: [-1, 0],
};
export const DIAGONAL_DIRS = ['up-right', 'up-left', 'down-right', 'down-left'];

// All squares from sq (exclusive) walking in a direction until the edge.
export function ray(sq, dir) {
  const [df, dr] = Array.isArray(dir) ? dir : DIRS[dir];
  const out = [];
  let f = fileIdx(sq) + df, r = rankIdx(sq) + dr;
  while (f >= 0 && f < 8 && r >= 0 && r < 8) { out.push(sqName(f, r)); f += df; r += dr; }
  return out;
}
export const rayEnd = (sq, dir) => { const r = ray(sq, dir); return r.length ? r[r.length - 1] : null; };

// Squares strictly between a and b on a shared line (file, rank or diagonal); [] if not aligned.
export function between(a, b) {
  const df = Math.sign(fileIdx(b) - fileIdx(a)), dr = Math.sign(rankIdx(b) - rankIdx(a));
  const aligned = sameFile(a, b) || sameRank(a, b) || sameDiagonal(a, b);
  if (!aligned) return [];
  const out = [];
  let f = fileIdx(a) + df, r = rankIdx(a) + dr;
  while (sqName(f, r) !== b) { out.push(sqName(f, r)); f += df; r += dr; }
  return out;
}

const KNIGHT = [[1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2]];
const KING = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
const jumps = (sq, deltas) => deltas.map(([df, dr]) => sqName(fileIdx(sq) + df, rankIdx(sq) + dr)).filter(Boolean);
export const knightMoves = sq => jumps(sq, KNIGHT);
export const kingMoves = sq => jumps(sq, KING);
export const isKnightJump = (a, b) => {
  const df = Math.abs(fileIdx(a) - fileIdx(b)), dr = Math.abs(rankIdx(a) - rankIdx(b));
  return (df === 1 && dr === 2) || (df === 2 && dr === 1);
};

// Minimum number of knight moves from a to b (0 if equal). BFS on 64 squares.
export function knightDistance(a, b) {
  if (a === b) return 0;
  const dist = { [a]: 0 };
  const q = [a];
  while (q.length) {
    const s = q.shift();
    for (const n of knightMoves(s)) {
      if (dist[n] === undefined) {
        dist[n] = dist[s] + 1;
        if (n === b) return dist[n];
        q.push(n);
      }
    }
  }
  return -1;
}

// One shortest knight path from a to b, inclusive of both ends.
export function knightPath(a, b) {
  const prev = { [a]: null };
  const q = [a];
  while (q.length) {
    const s = q.shift();
    if (s === b) break;
    for (const n of knightMoves(s)) if (!(n in prev)) { prev[n] = s; q.push(n); }
  }
  const path = [];
  for (let s = b; s; s = prev[s]) path.unshift(s);
  return path;
}

// Squares a piece type attacks from sq on an EMPTY board ('n','b','r','q','k').
export function emptyBoardReach(type, sq) {
  switch (type) {
    case 'n': return knightMoves(sq);
    case 'k': return kingMoves(sq);
    case 'b': return DIAGONAL_DIRS.flatMap(d => ray(sq, d));
    case 'r': return ['up', 'down', 'left', 'right'].flatMap(d => ray(sq, d));
    case 'q': return Object.keys(DIRS).flatMap(d => ray(sq, d));
    default: return [];
  }
}

// Rotating helpers for random drills (Math.random based; fine in the browser).
export const randomSquare = () => SQUARES[Math.floor(Math.random() * 64)];
