// Chess engine for the blindfold trainer. Pure JavaScript with NO imports: it runs in a Web
// Worker, in the page (fallback) and in Node tests.
//
//   LEVELS                       [{ level, name, desc }] for levels 1..8
//   legalMovesUci(fen)           ['e2e4', 'e7e8q', 'e1g1', ...]  (castling = the king's two-square move)
//   perft(fen, depth)            number of leaf nodes at that depth
//   bestMove(fen, { level = 4, history = [], depth, timeMs })
//        -> { uci, score, mate, depth, nodes, pv, ms }
//        score: centipawns for the side to move. mate: moves to mate (+ the side to move mates,
//        - it gets mated, 0 = already checkmated) or null. uci is null when there is no legal move.
//        history: FENs of earlier positions of the game (oldest first) for repetition draws.
//        depth/timeMs override the level's limits; given without a level they mean a plain
//        strongest-move search with no randomness.
//   mateMoves(fen, n)            every first move that forces mate in at most n moves (n = 1..3; 4 is
//                                allowed but can be slow). Exhaustive, so the set is exact.
//
// Board: 0x88 mailbox (index = rank * 16 + file, a1 = 0, h8 = 119), make/unmake with an undo stack,
// Zobrist keys in two 32-bit halves, incrementally updated material + piece-square scores.
// Search: iterative deepening, PVS alpha-beta, quiescence (captures + queen promotions, stand pat,
// check evasions), transposition table, ordering by TT move / MVV-LVA with SEE / killers / history,
// check extension, null move (never in check or without pieces), late-move reductions, futility.
// Draws: repetition (in the tree and against the game history), fifty-move rule, dead material.
// Evaluation: PeSTO tapered piece-square tables, pawn structure, passed pawns, king shelter, rooks on
// open files, bishop pair, mop-up against a lone king, a KPK bitbase and drawish-material scaling.

// ------------------------------------------------------------------------------------------------
// Constants and tables
// ------------------------------------------------------------------------------------------------
const WHITE = 0, BLACK = 1;
const PAWN = 1, KNIGHT = 2, BISHOP = 3, ROOK = 4, QUEEN = 5, KING = 6;
const WP = 1, WN = 2, WB = 3, WR = 4, WQ = 5, WK = 6;
const BP = 9, BN = 10, BB = 11, BR = 12, BQ = 13, BK = 14;

// Move = from | to << 7 | promotion piece type << 14 | flags
const F_DOUBLE = 1 << 17, F_EP = 1 << 18, F_CASTLE = 1 << 19;

const MAX_PLY = 96;          // deepest ply the search may reach (extensions included)
const MAX_MOVES = 512;       // room for pseudo-legal moves of any position (218 legal at most)
const STACK = 2048;          // undo stack entries per position object

const INF = 32000;
const MATE = 31000;          // mate at ply p scores MATE - p
const MATE_BOUND = MATE - 1000;

const KNIGHT_D = [33, 31, 18, 14, -14, -18, -31, -33];
const KING_D = [1, -1, 16, -16, 15, 17, -15, -17];
const DIAG_D = [15, 17, -15, -17];
const ORTH_D = [1, -1, 16, -16];

const FILES = 'abcdefgh';
const PROMO_CH = ['', '', 'n', 'b', 'r', 'q'];
const sqName = sq => FILES[sq & 7] + ((sq >> 4) + 1);
const uciOf = m => sqName(m & 127) + sqName((m >> 7) & 127) + PROMO_CH[(m >> 14) & 7];

// Tables indexed by (to - from + 119): 0x88 differences identify the vector uniquely.
const LINE = new Int8Array(240);   // step along a shared rank/file/diagonal, 0 if none
const DIST = new Int8Array(240);   // king (Chebyshev) distance
const MANH = new Int8Array(240);   // Manhattan distance
for (let dr = -7; dr <= 7; dr++) {
  for (let df = -7; df <= 7; df++) {
    const i = dr * 16 + df + 119;
    DIST[i] = Math.max(Math.abs(dr), Math.abs(df));
    MANH[i] = Math.abs(dr) + Math.abs(df);
    if ((dr || df) && (dr === 0 || df === 0 || Math.abs(dr) === Math.abs(df))) LINE[i] = Math.sign(dr) * 16 + Math.sign(df);
  }
}
const dist = (a, b) => DIST[b - a + 119];
const CMD = new Int8Array(128);    // Manhattan distance to the four centre squares
for (let sq = 0; sq < 120; sq++) {
  if (sq & 0x88) continue;
  const f = sq & 7, r = sq >> 4;
  CMD[sq] = Math.max(3 - f, f - 4) + Math.max(3 - r, r - 4);
}

// Castling rights: 1 = white king side, 2 = white queen side, 4 = black king side, 8 = black queen side
const CASTLE_MASK = new Uint8Array(128).fill(15);
CASTLE_MASK[0] = 13; CASTLE_MASK[7] = 14; CASTLE_MASK[4] = 12;
CASTLE_MASK[112] = 7; CASTLE_MASK[119] = 11; CASTLE_MASK[116] = 3;

// Zobrist keys (deterministic generator, two 32-bit halves per key)
let rngState = 0x2545F491;
function rand32() {
  rngState = (rngState + 0x6D2B79F5) | 0;
  let t = rngState;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return (t ^ (t >>> 14)) | 0;
}
const ZP_LO = new Int32Array(16 * 128), ZP_HI = new Int32Array(16 * 128);
for (let i = 0; i < 16 * 128; i++) { ZP_LO[i] = rand32(); ZP_HI[i] = rand32(); }
const ZC_LO = new Int32Array(16), ZC_HI = new Int32Array(16);
for (let i = 1; i < 16; i++) { ZC_LO[i] = rand32(); ZC_HI[i] = rand32(); }
const ZE_LO = new Int32Array(8), ZE_HI = new Int32Array(8);
for (let i = 0; i < 8; i++) { ZE_LO[i] = rand32(); ZE_HI[i] = rand32(); }
const ZS_LO = rand32(), ZS_HI = rand32();
// 53-bit number from a key, for Map lookups
const keyNum = (lo, hi) => (hi & 0x1FFFFF) * 4294967296 + (lo >>> 0);

// PeSTO piece values and piece-square tables (Ronald Friederich), listed from a8 to h1 for White.
const MG_VAL = [0, 82, 337, 365, 477, 1025, 0];
const EG_VAL = [0, 94, 281, 297, 512, 936, 0];
const PHASE_INC = [0, 0, 1, 1, 2, 4, 0];
const MG_T = [null, [
  0, 0, 0, 0, 0, 0, 0, 0,
  98, 134, 61, 95, 68, 126, 34, -11,
  -6, 7, 26, 31, 65, 56, 25, -20,
  -14, 13, 6, 21, 23, 12, 17, -23,
  -27, -2, -5, 12, 17, 6, 10, -25,
  -26, -4, -4, -10, 3, 3, 33, -12,
  -35, -1, -20, -23, -15, 24, 38, -22,
  0, 0, 0, 0, 0, 0, 0, 0,
], [
  -167, -89, -34, -49, 61, -97, -15, -107,
  -73, -41, 72, 36, 23, 62, 7, -17,
  -47, 60, 37, 65, 84, 129, 73, 44,
  -9, 17, 19, 53, 37, 69, 18, 22,
  -13, 4, 16, 13, 28, 19, 21, -8,
  -23, -9, 12, 10, 19, 17, 25, -16,
  -29, -53, -12, -3, -1, 18, -14, -19,
  -105, -21, -58, -33, -17, -28, -19, -23,
], [
  -29, 4, -82, -37, -25, -42, 7, -8,
  -26, 16, -18, -13, 30, 59, 18, -47,
  -16, 37, 43, 40, 35, 50, 37, -2,
  -4, 5, 19, 50, 37, 37, 7, -2,
  -6, 13, 13, 26, 34, 12, 10, 4,
  0, 15, 15, 15, 14, 27, 18, 10,
  4, 15, 16, 0, 7, 21, 33, 1,
  -33, -3, -14, -21, -13, -12, -39, -21,
], [
  32, 42, 32, 51, 63, 9, 31, 43,
  27, 32, 58, 62, 80, 67, 26, 44,
  -5, 19, 26, 36, 17, 45, 61, 16,
  -24, -11, 7, 26, 24, 35, -8, -20,
  -36, -26, -12, -1, 9, -7, 6, -23,
  -45, -25, -16, -17, 3, 0, -5, -33,
  -44, -16, -20, -9, -1, 11, -6, -71,
  -19, -13, 1, 17, 16, 7, -37, -26,
], [
  -28, 0, 29, 12, 59, 44, 43, 45,
  -24, -39, -5, 1, -16, 57, 28, 54,
  -13, -17, 7, 8, 29, 56, 47, 57,
  -27, -27, -16, -16, -1, 17, -2, 1,
  -9, -26, -9, -10, -2, -4, 3, -3,
  -14, 2, -11, -2, -5, 2, 14, 5,
  -35, -8, 11, 2, 8, 15, -3, 1,
  -1, -18, -9, 10, -15, -25, -31, -50,
], [
  -65, 23, 16, -15, -56, -34, 2, 13,
  29, -1, -20, -7, -8, -4, -38, -29,
  -9, 24, 2, -16, -20, 6, 22, -22,
  -17, -20, -12, -27, -30, -25, -14, -36,
  -49, -1, -27, -39, -46, -44, -33, -51,
  -14, -14, -22, -46, -44, -30, -15, -27,
  1, 7, -8, -64, -43, -16, 9, 8,
  -15, 36, 12, -54, 8, -28, 24, 14,
]];
const EG_T = [null, [
  0, 0, 0, 0, 0, 0, 0, 0,
  178, 173, 158, 134, 147, 132, 165, 187,
  94, 100, 85, 67, 56, 53, 82, 84,
  32, 24, 13, 5, -2, 4, 17, 17,
  13, 9, -3, -7, -7, -8, 3, -1,
  4, 7, -6, 1, 0, -5, -1, -8,
  13, 8, 8, 10, 13, 0, 2, -7,
  0, 0, 0, 0, 0, 0, 0, 0,
], [
  -58, -38, -13, -28, -31, -27, -63, -99,
  -25, -8, -25, -2, -9, -25, -24, -52,
  -24, -20, 10, 9, -1, -9, -19, -41,
  -17, 3, 22, 22, 22, 11, 8, -18,
  -18, -6, 16, 25, 16, 17, 4, -18,
  -23, -3, -1, 15, 10, -3, -20, -22,
  -42, -20, -10, -5, -2, -20, -23, -44,
  -29, -51, -23, -15, -22, -18, -50, -64,
], [
  -14, -21, -11, -8, -7, -9, -17, -24,
  -8, -4, 7, -12, -3, -13, -4, -14,
  2, -8, 0, -1, -2, 6, 0, 4,
  -3, 9, 12, 9, 14, 10, 3, 2,
  -6, 3, 13, 19, 7, 10, -3, -9,
  -12, -3, 8, 10, 13, 3, -7, -15,
  -14, -18, -7, -1, 4, -9, -15, -27,
  -23, -9, -23, -5, -9, -16, -5, -17,
], [
  13, 10, 18, 15, 12, 12, 8, 5,
  11, 13, 13, 11, -3, 3, 8, 3,
  7, 7, 7, 5, 4, -3, -5, -3,
  4, 3, 13, 1, 2, 1, -1, 2,
  3, 5, 8, 4, -5, -6, -8, -11,
  -4, 0, -5, -1, -7, -12, -8, -16,
  -6, -6, 0, 2, -9, -9, -11, -3,
  -9, 2, 3, -1, -5, -13, 4, -20,
], [
  -9, 22, 22, 27, 27, 19, 10, 20,
  -17, 20, 32, 41, 58, 25, 30, 0,
  -20, 6, 9, 49, 47, 35, 19, 9,
  3, 22, 24, 45, 57, 40, 57, 36,
  -18, 28, 19, 47, 31, 34, 39, 23,
  -16, -27, 15, 6, 9, 17, 10, 5,
  -22, -23, -30, -16, -16, -23, -36, -32,
  -33, -28, -22, -43, -5, -32, -20, -41,
], [
  -74, -35, -18, -18, -11, 15, 4, -17,
  -12, 17, 14, 17, 17, 38, 23, 11,
  10, 17, 23, 15, 20, 45, 44, 13,
  -8, 22, 24, 27, 26, 33, 26, 3,
  -18, -4, 21, 24, 27, 23, 9, -11,
  -19, -3, 11, 21, 23, 16, 7, -9,
  -27, -11, 4, 13, 14, 4, -5, -17,
  -53, -34, -21, -11, -28, -14, -24, -43,
]];
// Combined material + table value per piece code and square, positive for White, negative for Black.
const PST_MG = new Int16Array(16 * 128), PST_EG = new Int16Array(16 * 128);
for (let t = 1; t <= 6; t++) {
  for (let sq = 0; sq < 120; sq++) {
    if (sq & 0x88) continue;
    const f = sq & 7, r = sq >> 4, wi = (7 - r) * 8 + f, bi = r * 8 + f;
    PST_MG[t * 128 + sq] = MG_VAL[t] + MG_T[t][wi];
    PST_EG[t * 128 + sq] = EG_VAL[t] + EG_T[t][wi];
    PST_MG[(t | 8) * 128 + sq] = -(MG_VAL[t] + MG_T[t][bi]);
    PST_EG[(t | 8) * 128 + sq] = -(EG_VAL[t] + EG_T[t][bi]);
  }
}

// Simple values for exchanges and move ordering
const SEE_VAL = [0, 100, 320, 330, 500, 950, 20000];
const SEE_GAIN = new Int32Array(40), SEE_SQ = new Int32Array(40), SEE_PC = new Int32Array(40);

// Passed pawn bonuses by rank from the pawn's own side (index 1 = second rank)
const PASS_MG = [0, 0, 4, 8, 16, 28, 45, 0];
const PASS_EG = [0, 6, 10, 18, 32, 55, 85, 0];
const PASS_KW = [0, 0, 0, 1, 2, 3, 4, 0];   // weight of king distances to the passer's stop square

const PIECE_OF = { P: WP, N: WN, B: WB, R: WR, Q: WQ, K: WK, p: BP, n: BN, b: BB, r: BR, q: BQ, k: BK };

const now = (typeof performance !== 'undefined' && performance && typeof performance.now === 'function')
  ? () => performance.now() : () => Date.now();

// ------------------------------------------------------------------------------------------------
// Position: board, make/unmake, move generation, attacks, evaluation
// ------------------------------------------------------------------------------------------------
class Position {
  constructor() {
    this.b = new Int8Array(128);
    this.side = WHITE;
    this.castle = 0;
    this.ep = -1;          // en-passant target square, set only when a pawn can capture there
    this.half = 0;
    this.full = 1;
    this.king = new Int32Array(2);
    this.cnt = new Int32Array(16);
    this.mg = 0; this.eg = 0; this.phase = 0;
    this.hlo = 0; this.hhi = 0;
    // undo stack
    this.sp = 0;
    this.uMove = new Int32Array(STACK);
    this.uCap = new Int8Array(STACK);
    this.uCastle = new Int8Array(STACK);
    this.uEp = new Int16Array(STACK);
    this.uHalf = new Int32Array(STACK);
    this.uHlo = new Int32Array(STACK);
    this.uHhi = new Int32Array(STACK);
    this.uMg = new Int32Array(STACK);
    this.uEg = new Int32Array(STACK);
    this.uPhase = new Int8Array(STACK);
    // keys of the positions on the current line (index = ply from the loaded position)
    this.keyLo = new Int32Array(STACK + 1);
    this.keyHi = new Int32Array(STACK + 1);
    // evaluation scratch
    this.wpf = new Int32Array(10);   // per file (index file + 1): bit mask of ranks holding white pawns
    this.bpf = new Int32Array(10);
    this.rooks = new Int32Array(32);
  }

  load(fen) {
    if (typeof fen !== 'string') throw new Error('Invalid FEN: expected a string');
    const parts = fen.trim().split(/\s+/);
    const rows = (parts[0] || '').split('/');
    if (rows.length !== 8) throw new Error('Invalid FEN: ' + fen);
    const b = this.b;
    b.fill(0); this.cnt.fill(0);
    let nwk = 0, nbk = 0;
    for (let i = 0; i < 8; i++) {
      const r = 7 - i;
      let f = 0;
      for (const ch of rows[i]) {
        if (ch >= '1' && ch <= '8') { f += ch.charCodeAt(0) - 48; continue; }
        const p = PIECE_OF[ch];
        if (!p || f > 7) throw new Error('Invalid FEN: ' + fen);
        if ((p & 7) === PAWN && (r === 0 || r === 7)) throw new Error('Invalid FEN (pawn on the first or last rank): ' + fen);
        const sq = r * 16 + f;
        b[sq] = p; this.cnt[p]++;
        if (p === WK) { this.king[WHITE] = sq; nwk++; } else if (p === BK) { this.king[BLACK] = sq; nbk++; }
        f++;
      }
      if (f !== 8) throw new Error('Invalid FEN: ' + fen);
    }
    if (nwk !== 1 || nbk !== 1) throw new Error('Invalid FEN (each side needs exactly one king): ' + fen);
    const stm = parts[1] || 'w';
    if (stm !== 'w' && stm !== 'b') throw new Error('Invalid FEN (side to move): ' + fen);
    this.side = stm === 'w' ? WHITE : BLACK;
    const cs = parts[2] || '-';
    if (cs !== '-' && !/^[KQkq]{1,4}$/.test(cs)) throw new Error('Invalid FEN (castling): ' + fen);
    let c = 0;
    if (cs.includes('K')) c |= 1;
    if (cs.includes('Q')) c |= 2;
    if (cs.includes('k')) c |= 4;
    if (cs.includes('q')) c |= 8;
    // keep only rights whose king and rook still stand on their original squares
    if (b[4] !== WK) c &= ~3;
    if (b[7] !== WR) c &= ~1;
    if (b[0] !== WR) c &= ~2;
    if (b[116] !== BK) c &= ~12;
    if (b[119] !== BR) c &= ~4;
    if (b[112] !== BR) c &= ~8;
    this.castle = c;
    // en passant: accept the square only when a pawn really just made a double step and one of
    // ours stands next to it (FENs from chess.js 1.x carry it only when the capture is legal)
    this.ep = -1;
    const eps = parts[3] || '-';
    if (eps !== '-') {
      if (!/^[a-h][1-8]$/.test(eps)) throw new Error('Invalid FEN (en passant square): ' + fen);
      const sq = (eps.charCodeAt(1) - 49) * 16 + (eps.charCodeAt(0) - 97);
      if (this.side === WHITE && (sq >> 4) === 5 && !b[sq] && !b[sq + 16] && b[sq - 16] === BP &&
          (b[sq - 17] === WP && !((sq - 17) & 0x88) || b[sq - 15] === WP && !((sq - 15) & 0x88))) this.ep = sq;
      if (this.side === BLACK && (sq >> 4) === 2 && !b[sq] && !b[sq - 16] && b[sq + 16] === WP &&
          (b[sq + 15] === BP && !((sq + 15) & 0x88) || b[sq + 17] === BP && !((sq + 17) & 0x88))) this.ep = sq;
    }
    const hm = parseInt(parts[4], 10), fm = parseInt(parts[5], 10);
    this.half = hm >= 0 ? hm : 0;
    this.full = fm >= 1 ? fm : 1;
    this.sp = 0;
    this.refresh();
    if (this.attacked(this.king[this.side ^ 1], this.side)) {
      throw new Error('Invalid position (the side that just moved is in check): ' + fen);
    }
    this.keyLo[0] = this.hlo; this.keyHi[0] = this.hhi;
  }

  // Recompute keys and scores from scratch.
  refresh() {
    const b = this.b;
    let lo = 0, hi = 0, mg = 0, eg = 0, ph = 0;
    for (let sq = 0; sq < 120; sq++) {
      if (sq & 0x88) { sq += 7; continue; }
      const p = b[sq];
      if (!p) continue;
      const i = p * 128 + sq;
      lo ^= ZP_LO[i]; hi ^= ZP_HI[i];
      mg += PST_MG[i]; eg += PST_EG[i];
      ph += PHASE_INC[p & 7];
    }
    lo ^= ZC_LO[this.castle]; hi ^= ZC_HI[this.castle];
    if (this.ep >= 0) { lo ^= ZE_LO[this.ep & 7]; hi ^= ZE_HI[this.ep & 7]; }
    if (this.side === BLACK) { lo ^= ZS_LO; hi ^= ZS_HI; }
    this.hlo = lo; this.hhi = hi; this.mg = mg; this.eg = eg; this.phase = ph;
  }

  // Is square sq attacked by side `by`?
  attacked(sq, by) {
    const b = this.b;
    let s;
    if (by === WHITE) {
      s = sq - 15; if (!(s & 0x88) && b[s] === WP) return true;
      s = sq - 17; if (!(s & 0x88) && b[s] === WP) return true;
    } else {
      s = sq + 15; if (!(s & 0x88) && b[s] === BP) return true;
      s = sq + 17; if (!(s & 0x88) && b[s] === BP) return true;
    }
    const kn = by === WHITE ? WN : BN, kg = by === WHITE ? WK : BK;
    for (let i = 0; i < 8; i++) { s = sq + KNIGHT_D[i]; if (!(s & 0x88) && b[s] === kn) return true; }
    for (let i = 0; i < 8; i++) { s = sq + KING_D[i]; if (!(s & 0x88) && b[s] === kg) return true; }
    const q = by === WHITE ? WQ : BQ, bi = by === WHITE ? WB : BB, ro = by === WHITE ? WR : BR;
    for (let i = 0; i < 4; i++) {
      const d = DIAG_D[i];
      s = sq + d;
      while (!(s & 0x88)) {
        const p = b[s];
        if (p) { if (p === bi || p === q) return true; break; }
        s += d;
      }
    }
    for (let i = 0; i < 4; i++) {
      const d = ORTH_D[i];
      s = sq + d;
      while (!(s & 0x88)) {
        const p = b[s];
        if (p) { if (p === ro || p === q) return true; break; }
        s += d;
      }
    }
    return false;
  }

  inCheck() { return this.attacked(this.king[this.side], this.side ^ 1); }

  // Pseudo-legal moves into list; returns the count. caps: captures and queen promotions only.
  gen(list, caps) {
    const b = this.b, us = this.side, them = us ^ 1, ep = this.ep;
    const up = us === WHITE ? 16 : -16;
    const r7 = us === WHITE ? 6 : 1, r2 = us === WHITE ? 1 : 6;
    let n = 0;
    for (let sq = 0; sq < 120; sq++) {
      if (sq & 0x88) { sq += 7; continue; }
      const p = b[sq];
      if (p === 0 || (p >> 3) !== us) continue;
      const t = p & 7;
      if (t === PAWN) {
        const r = sq >> 4;
        for (let k = -1; k <= 1; k += 2) {
          const to = sq + up + k;
          if (to & 0x88) continue;
          const q = b[to];
          if (q !== 0 && (q >> 3) === them) {
            const base = sq | (to << 7);
            if (r === r7) {
              list[n++] = base | (QUEEN << 14);
              if (!caps) { list[n++] = base | (ROOK << 14); list[n++] = base | (BISHOP << 14); list[n++] = base | (KNIGHT << 14); }
            } else list[n++] = base;
          } else if (to === ep) list[n++] = sq | (to << 7) | F_EP;
        }
        const to = sq + up;
        if (b[to] === 0) {
          const base = sq | (to << 7);
          if (r === r7) {
            list[n++] = base | (QUEEN << 14);
            if (!caps) { list[n++] = base | (ROOK << 14); list[n++] = base | (BISHOP << 14); list[n++] = base | (KNIGHT << 14); }
          } else if (!caps) {
            list[n++] = base;
            if (r === r2 && b[to + up] === 0) list[n++] = sq | ((to + up) << 7) | F_DOUBLE;
          }
        }
      } else if (t === KNIGHT || t === KING) {
        const D = t === KNIGHT ? KNIGHT_D : KING_D;
        for (let i = 0; i < 8; i++) {
          const to = sq + D[i];
          if (to & 0x88) continue;
          const q = b[to];
          if (q === 0) { if (!caps) list[n++] = sq | (to << 7); } else if ((q >> 3) === them) list[n++] = sq | (to << 7);
        }
      } else {
        const D = t === BISHOP ? DIAG_D : t === ROOK ? ORTH_D : KING_D;
        const nd = D.length;
        for (let i = 0; i < nd; i++) {
          const d = D[i];
          let to = sq + d;
          while (!(to & 0x88)) {
            const q = b[to];
            if (q === 0) { if (!caps) list[n++] = sq | (to << 7); } else { if ((q >> 3) === them) list[n++] = sq | (to << 7); break; }
            to += d;
          }
        }
      }
    }
    if (!caps && this.castle) {
      const c = this.castle;
      if (us === WHITE) {
        if ((c & 1) && !b[5] && !b[6] && !this.attacked(4, BLACK) && !this.attacked(5, BLACK) && !this.attacked(6, BLACK)) list[n++] = 4 | (6 << 7) | F_CASTLE;
        if ((c & 2) && !b[3] && !b[2] && !b[1] && !this.attacked(4, BLACK) && !this.attacked(3, BLACK) && !this.attacked(2, BLACK)) list[n++] = 4 | (2 << 7) | F_CASTLE;
      } else {
        if ((c & 4) && !b[117] && !b[118] && !this.attacked(116, WHITE) && !this.attacked(117, WHITE) && !this.attacked(118, WHITE)) list[n++] = 116 | (118 << 7) | F_CASTLE;
        if ((c & 8) && !b[115] && !b[114] && !b[113] && !this.attacked(116, WHITE) && !this.attacked(115, WHITE) && !this.attacked(114, WHITE)) list[n++] = 116 | (114 << 7) | F_CASTLE;
      }
    }
    return n;
  }

  // A pseudo-legal move needs a full legality test only when we are in check, the king moves,
  // it is en passant (the horizontal-pin case) or the piece leaves a line through its king.
  needsTest(m, inCheck) {
    const from = m & 127, ksq = this.king[this.side];
    return inCheck || from === ksq || (m & F_EP) !== 0 || LINE[ksq - from + 119] !== 0;
  }

  make(m) {
    const b = this.b, us = this.side, them = us ^ 1;
    const from = m & 127, to = (m >> 7) & 127;
    const sp = this.sp++;
    this.uMove[sp] = m; this.uCastle[sp] = this.castle; this.uEp[sp] = this.ep; this.uHalf[sp] = this.half;
    this.uHlo[sp] = this.hlo; this.uHhi[sp] = this.hhi; this.uMg[sp] = this.mg; this.uEg[sp] = this.eg; this.uPhase[sp] = this.phase;
    let lo = this.hlo, hi = this.hhi, mg = this.mg, eg = this.eg;
    if (this.ep >= 0) { lo ^= ZE_LO[this.ep & 7]; hi ^= ZE_HI[this.ep & 7]; this.ep = -1; }
    const p = b[from];
    let cap;
    if (m & F_EP) {
      const cs = us === WHITE ? to - 16 : to + 16;
      cap = b[cs]; b[cs] = 0;
      const i = cap * 128 + cs;
      lo ^= ZP_LO[i]; hi ^= ZP_HI[i]; mg -= PST_MG[i]; eg -= PST_EG[i];
      this.cnt[cap]--;
    } else {
      cap = b[to];
      if (cap) {
        const i = cap * 128 + to;
        lo ^= ZP_LO[i]; hi ^= ZP_HI[i]; mg -= PST_MG[i]; eg -= PST_EG[i];
        this.cnt[cap]--; this.phase -= PHASE_INC[cap & 7];
      }
    }
    this.uCap[sp] = cap;
    let i = p * 128 + from;
    lo ^= ZP_LO[i]; hi ^= ZP_HI[i]; mg -= PST_MG[i]; eg -= PST_EG[i];
    b[from] = 0;
    const promo = (m >> 14) & 7;
    let np = p;
    if (promo) { np = promo | (us << 3); this.cnt[p]--; this.cnt[np]++; this.phase += PHASE_INC[promo]; }
    b[to] = np;
    i = np * 128 + to;
    lo ^= ZP_LO[i]; hi ^= ZP_HI[i]; mg += PST_MG[i]; eg += PST_EG[i];
    if (m & F_CASTLE) {
      let rf, rt;
      if (to > from) { rf = from + 3; rt = from + 1; } else { rf = from - 4; rt = from - 1; }
      const rk = b[rf];
      b[rf] = 0; b[rt] = rk;
      const a = rk * 128 + rf, c = rk * 128 + rt;
      lo ^= ZP_LO[a] ^ ZP_LO[c]; hi ^= ZP_HI[a] ^ ZP_HI[c];
      mg += PST_MG[c] - PST_MG[a]; eg += PST_EG[c] - PST_EG[a];
    }
    if ((p & 7) === KING) this.king[us] = to;
    const nc = this.castle & CASTLE_MASK[from] & CASTLE_MASK[to];
    if (nc !== this.castle) {
      lo ^= ZC_LO[this.castle] ^ ZC_LO[nc]; hi ^= ZC_HI[this.castle] ^ ZC_HI[nc];
      this.castle = nc;
    }
    if (m & F_DOUBLE) {
      const ep = (from + to) >> 1, ep1 = to - 1, ep2 = to + 1, enemyPawn = them === WHITE ? WP : BP;
      if ((!(ep1 & 0x88) && b[ep1] === enemyPawn) || (!(ep2 & 0x88) && b[ep2] === enemyPawn)) {
        this.ep = ep; lo ^= ZE_LO[ep & 7]; hi ^= ZE_HI[ep & 7];
      }
    }
    this.half = ((p & 7) === PAWN || cap) ? 0 : this.half + 1;
    if (us === BLACK) this.full++;
    this.side = them;
    lo ^= ZS_LO; hi ^= ZS_HI;
    this.hlo = lo; this.hhi = hi; this.mg = mg; this.eg = eg;
    this.keyLo[this.sp] = lo; this.keyHi[this.sp] = hi;
  }

  unmake() {
    const sp = --this.sp;
    const m = this.uMove[sp];
    const b = this.b;
    const from = m & 127, to = (m >> 7) & 127;
    const us = this.side ^ 1;
    this.side = us;
    let p = b[to];
    if ((m >> 14) & 7) { this.cnt[p]--; p = PAWN | (us << 3); this.cnt[p]++; }
    b[from] = p; b[to] = 0;
    const cap = this.uCap[sp];
    if (m & F_EP) { b[us === WHITE ? to - 16 : to + 16] = cap; this.cnt[cap]++; } else if (cap) { b[to] = cap; this.cnt[cap]++; }
    if (m & F_CASTLE) {
      if (to > from) { b[from + 3] = b[from + 1]; b[from + 1] = 0; } else { b[from - 4] = b[from - 1]; b[from - 1] = 0; }
    }
    if ((p & 7) === KING) this.king[us] = from;
    if (us === BLACK) this.full--;
    this.castle = this.uCastle[sp]; this.ep = this.uEp[sp]; this.half = this.uHalf[sp];
    this.hlo = this.uHlo[sp]; this.hhi = this.uHhi[sp]; this.mg = this.uMg[sp]; this.eg = this.uEg[sp]; this.phase = this.uPhase[sp];
  }

  makeNull() {
    const sp = this.sp++;
    this.uMove[sp] = 0; this.uEp[sp] = this.ep; this.uHalf[sp] = this.half; this.uHlo[sp] = this.hlo; this.uHhi[sp] = this.hhi;
    if (this.ep >= 0) { this.hlo ^= ZE_LO[this.ep & 7]; this.hhi ^= ZE_HI[this.ep & 7]; this.ep = -1; }
    this.half = 0;   // also stops repetition scans at the null move
    this.side ^= 1;
    this.hlo ^= ZS_LO; this.hhi ^= ZS_HI;
    this.keyLo[this.sp] = this.hlo; this.keyHi[this.sp] = this.hhi;
  }

  unmakeNull() {
    const sp = --this.sp;
    this.side ^= 1;
    this.ep = this.uEp[sp]; this.half = this.uHalf[sp]; this.hlo = this.uHlo[sp]; this.hhi = this.uHhi[sp];
  }

  // Legal moves (array of encoded moves).
  legal(list) {
    const n = this.gen(list, false), us = this.side, them = us ^ 1, chk = this.inCheck();
    const out = [];
    for (let i = 0; i < n; i++) {
      const m = list[i];
      if (!this.needsTest(m, chk)) { out.push(m); continue; }
      this.make(m);
      if (!this.attacked(this.king[us], them)) out.push(m);
      this.unmake();
    }
    return out;
  }

  // Not in check: can the king step anywhere? (No slider line runs through the king's square,
  // so a destination is safe exactly when it is not attacked now.)
  kingCanStep() {
    const b = this.b, us = this.side, them = us ^ 1, k = this.king[us];
    for (let i = 0; i < 8; i++) {
      const s = k + KING_D[i];
      if (s & 0x88) continue;
      const p = b[s];
      if (p && (p >> 3) === us) continue;
      if (!this.attacked(s, them)) return true;
    }
    return false;
  }

  hasLegalMove(list) {
    const n = this.gen(list, false), us = this.side, them = us ^ 1, chk = this.inCheck();
    for (let i = 0; i < n; i++) {
      const m = list[i];
      if (!this.needsTest(m, chk)) return true;
      this.make(m);
      const ok = !this.attacked(this.king[us], them);
      this.unmake();
      if (ok) return true;
    }
    return false;
  }

  hasPieces(side) {
    const c = this.cnt, o = side << 3;
    return c[o | KNIGHT] + c[o | BISHOP] + c[o | ROOK] + c[o | QUEEN] > 0;
  }

  // Dead positions, as chess.js counts them: K v K, K + minor v K, only bishops all on one colour.
  insufficient() {
    const c = this.cnt;
    if (c[WP] | c[BP] | c[WR] | c[BR] | c[WQ] | c[BQ]) return false;
    const knights = c[WN] + c[BN], bishops = c[WB] + c[BB];
    if (knights + bishops <= 1) return true;
    if (knights) return false;
    const b = this.b;
    let light = 0, dark = 0;
    for (let sq = 0; sq < 120; sq++) {
      if (sq & 0x88) { sq += 7; continue; }
      if ((b[sq] & 7) === BISHOP) { if (((sq & 7) + (sq >> 4)) & 1) light++; else dark++; }
    }
    return light === 0 || dark === 0;
  }

  // Least valuable piece of `side` attacking sq on the current board, or -1.
  lva(sq, side) {
    const b = this.b;
    let s;
    if (side === WHITE) {
      s = sq - 15; if (!(s & 0x88) && b[s] === WP) return s;
      s = sq - 17; if (!(s & 0x88) && b[s] === WP) return s;
    } else {
      s = sq + 15; if (!(s & 0x88) && b[s] === BP) return s;
      s = sq + 17; if (!(s & 0x88) && b[s] === BP) return s;
    }
    const kn = side === WHITE ? WN : BN;
    for (let i = 0; i < 8; i++) { s = sq + KNIGHT_D[i]; if (!(s & 0x88) && b[s] === kn) return s; }
    const bi = side === WHITE ? WB : BB, ro = side === WHITE ? WR : BR, q = side === WHITE ? WQ : BQ;
    let rook = -1, queen = -1;
    for (let i = 0; i < 4; i++) {
      const d = DIAG_D[i];
      s = sq + d;
      while (!(s & 0x88)) {
        const p = b[s];
        if (p) { if (p === bi) return s; if (p === q && queen < 0) queen = s; break; }
        s += d;
      }
    }
    for (let i = 0; i < 4; i++) {
      const d = ORTH_D[i];
      s = sq + d;
      while (!(s & 0x88)) {
        const p = b[s];
        if (p) { if (p === ro && rook < 0) rook = s; else if (p === q && queen < 0) queen = s; break; }
        s += d;
      }
    }
    if (rook >= 0) return rook;
    if (queen >= 0) return queen;
    const kg = side === WHITE ? WK : BK;
    for (let i = 0; i < 8; i++) { s = sq + KING_D[i]; if (!(s & 0x88) && b[s] === kg) return s; }
    return -1;
  }

  // Static exchange evaluation of a capture: material won (negative = losing capture).
  see(m) {
    const b = this.b, from = m & 127, to = (m >> 7) & 127;
    const gain = SEE_GAIN;
    let ns = 0;
    let side = b[from] >> 3;
    let att = b[from] & 7;
    gain[0] = SEE_VAL[(m & F_EP) ? PAWN : (b[to] & 7)];
    SEE_SQ[ns] = from; SEE_PC[ns++] = b[from]; b[from] = 0;
    if (m & F_EP) { const cs = side === WHITE ? to - 16 : to + 16; SEE_SQ[ns] = cs; SEE_PC[ns++] = b[cs]; b[cs] = 0; }
    side ^= 1;
    let d = 0;
    for (;;) {
      d++;
      gain[d] = SEE_VAL[att] - gain[d - 1];
      if (Math.max(-gain[d - 1], gain[d]) < 0) break;
      const s = this.lva(to, side);
      if (s < 0) break;
      att = b[s] & 7;
      SEE_SQ[ns] = s; SEE_PC[ns++] = b[s]; b[s] = 0;
      side ^= 1;
    }
    while (--d) gain[d - 1] = -Math.max(-gain[d - 1], gain[d]);
    while (ns > 0) { ns--; b[SEE_SQ[ns]] = SEE_PC[ns]; }
    return gain[0];
  }

  // Static evaluation from the side to move's point of view.
  evaluate() {
    const c = this.cnt, b = this.b;
    const wMat = c[WN] * 320 + c[WB] * 330 + c[WR] * 500 + c[WQ] * 950;
    const bMat = c[BN] * 320 + c[BB] * 330 + c[BR] * 500 + c[BQ] * 950;
    const wk = this.king[WHITE], bk = this.king[BLACK];

    // King and pawn against king: exact win/draw knowledge from the bitbase
    if (wMat === 0 && bMat === 0 && c[WP] + c[BP] === 1) return this.evalKPK();

    // Lone king against mating material: material plus mop-up (drive the king to the edge, or to
    // the right corner, and bring the other king close). Piece-square noise is left out so the
    // attacker keeps making progress and the defender keeps its king central.
    if (bMat === 0 && c[BP] === 0 && (c[WQ] || c[WR] || c[WB] >= 2 || (c[WB] && c[WN]))) {
      const v = wMat + 100 * c[WP] + this.mopUp(WHITE, wk, bk);
      return this.side === WHITE ? v : -v;
    }
    if (wMat === 0 && c[WP] === 0 && (c[BQ] || c[BR] || c[BB] >= 2 || (c[BB] && c[BN]))) {
      const v = bMat + 100 * c[BP] + this.mopUp(BLACK, bk, wk);
      return this.side === BLACK ? v : -v;
    }

    let mg = this.mg, eg = this.eg;
    const wpf = this.wpf, bpf = this.bpf, rooks = this.rooks;
    for (let i = 0; i < 10; i++) { wpf[i] = 0; bpf[i] = 0; }
    let nr = 0;
    if (c[WP] + c[BP] + c[WR] + c[BR] > 0) {
      for (let sq = 0; sq < 120; sq++) {
        if (sq & 0x88) { sq += 7; continue; }
        const p = b[sq];
        if (p === WP) wpf[(sq & 7) + 1] |= 1 << (sq >> 4);
        else if (p === BP) bpf[(sq & 7) + 1] |= 1 << (sq >> 4);
        else if (p === WR || p === BR) rooks[nr++] = sq;
      }
    }

    // Pawn structure and passed pawns
    for (let f = 1; f <= 8; f++) {
      const w = wpf[f];
      if (w) {
        const nw = popcount8(w);
        if (nw > 1) { mg -= 12 * (nw - 1); eg -= 20 * (nw - 1); }
        if (!wpf[f - 1] && !wpf[f + 1]) { mg -= 10 * nw; eg -= 12 * nw; }
        const r = 31 - Math.clz32(w);                       // most advanced white pawn on the file
        if (!((bpf[f - 1] | bpf[f] | bpf[f + 1]) & (0xFF & ~((2 << r) - 1)))) {
          const sq = r * 16 + f - 1, stop = sq + 16;
          mg += PASS_MG[r]; eg += PASS_EG[r];
          eg += (5 * dist(bk, stop) - 2 * dist(wk, stop)) * PASS_KW[r];
          if (bMat === 0) {                                    // rule of the square in pawn endings
            const promo = 112 + f - 1;
            let steps = 7 - r; if (r === 1) steps--;
            let free = true;
            for (let s = stop; s <= promo; s += 16) if (b[s]) { free = false; break; }
            if (free && dist(bk, promo) - (this.side === BLACK ? 1 : 0) > steps) eg += 400;
          }
        }
      }
      const k = bpf[f];
      if (k) {
        const nb = popcount8(k);
        if (nb > 1) { mg += 12 * (nb - 1); eg += 20 * (nb - 1); }
        if (!bpf[f - 1] && !bpf[f + 1]) { mg += 10 * nb; eg += 12 * nb; }
        const r = 31 - Math.clz32(k & -k);                   // most advanced black pawn on the file
        if (!((wpf[f - 1] | wpf[f] | wpf[f + 1]) & ((1 << r) - 1))) {
          const sq = r * 16 + f - 1, stop = sq - 16, rel = 7 - r;
          mg -= PASS_MG[rel]; eg -= PASS_EG[rel];
          eg -= (5 * dist(wk, stop) - 2 * dist(bk, stop)) * PASS_KW[rel];
          if (wMat === 0) {
            const promo = f - 1;
            let steps = r; if (r === 6) steps--;
            let free = true;
            for (let s = stop; s >= promo; s -= 16) if (b[s]) { free = false; break; }
            if (free && dist(wk, promo) - (this.side === WHITE ? 1 : 0) > steps) eg -= 400;
          }
        }
      }
    }

    // Rooks on open and half-open files
    for (let i = 0; i < nr; i++) {
      const sq = rooks[i], f = (sq & 7) + 1;
      const own = b[sq] === WR ? wpf[f] : bpf[f], opp = b[sq] === WR ? bpf[f] : wpf[f];
      if (own) continue;
      const vm = opp ? 10 : 22, ve = opp ? 4 : 8;
      if (b[sq] === WR) { mg += vm; eg += ve; } else { mg -= vm; eg -= ve; }
    }

    // Bishop pair
    if (c[WB] >= 2) { mg += 25; eg += 40; }
    if (c[BB] >= 2) { mg -= 25; eg -= 40; }

    // King shelter (middlegame term): pawns in front of a king on its first two ranks
    if (bMat >= 1200 && (wk >> 4) <= 1) mg += shelter(wpf, bpf, wk & 7, (wk >> 4) + 1, 1);
    if (wMat >= 1200 && (bk >> 4) >= 6) mg -= shelter(bpf, wpf, bk & 7, (bk >> 4) - 1, -1);

    const ph = this.phase > 24 ? 24 : this.phase;
    let s = ((mg * ph + eg * (24 - ph)) / 24) | 0;

    // Without pawns the stronger side needs a clear material edge (and mating material) to win.
    if (s > 0 && c[WP] === 0) {
      if (!c[WR] && !c[WQ] && !(c[WB] >= 2 || (c[WB] && c[WN]))) s = (s / 8) | 0;
      else if (wMat - bMat < 400) s = (s / 4) | 0;
    } else if (s < 0 && c[BP] === 0) {
      if (!c[BR] && !c[BQ] && !(c[BB] >= 2 || (c[BB] && c[BN]))) s = (s / 8) | 0;
      else if (bMat - wMat < 400) s = (s / 4) | 0;
    }
    return this.side === WHITE ? s : -s;
  }

  mopUp(strong, sk, lk) {
    const c = this.cnt, o = strong << 3;
    let v = 8 * (14 - MANH[lk - sk + 119]);
    if (c[o | BISHOP] === 1 && c[o | KNIGHT] === 1 && !c[o | ROOK] && !c[o | QUEEN] && !c[o | PAWN]) {
      // bishop and knight: only the corners of the bishop's colour are mating corners
      const b = this.b, bish = o | BISHOP;
      let bsq = 0;
      for (let sq = 0; sq < 120; sq++) { if (sq & 0x88) { sq += 7; continue; } if (b[sq] === bish) { bsq = sq; break; } }
      const light = ((bsq & 7) + (bsq >> 4)) & 1;
      const c1 = light ? 112 : 0, c2 = light ? 7 : 119;
      v += 30 * (7 - Math.min(dist(lk, c1), dist(lk, c2))) + 4 * CMD[lk];
    } else {
      v += 20 * CMD[lk];
    }
    return v;
  }

  evalKPK() {
    const b = this.b;
    let psq = -1;
    for (let sq = 0; sq < 120; sq++) {
      if (sq & 0x88) { sq += 7; continue; }
      if ((b[sq] & 7) === PAWN) { psq = sq; break; }
    }
    const strong = b[psq] === WP ? WHITE : BLACK;
    const sk = this.king[strong], lk = this.king[strong ^ 1];
    if (!kpkWins(strong, this.side, sk, lk, psq)) return 0;
    const rel = strong === WHITE ? psq >> 4 : 7 - (psq >> 4);
    const promo = strong === WHITE ? 112 + (psq & 7) : psq & 7;
    const v = 700 + 25 * rel + 3 * dist(lk, promo) - 4 * dist(sk, psq);
    return this.side === strong ? v : -v;
  }
}

function popcount8(x) { x -= (x >> 1) & 0x55; x = (x & 0x33) + ((x >> 2) & 0x33); return (x + (x >> 4)) & 0x0F; }

// Pawn shelter for a king on file kf; r1 = rank just in front of the king, dir = +1 white / -1 black.
function shelter(own, opp, kf, r1, dir) {
  let v = 0;
  const lo = kf > 0 ? kf - 1 : 0, hi = kf < 7 ? kf + 1 : 7;
  for (let f = lo; f <= hi; f++) {
    const m = own[f + 1];
    if (m & (1 << r1)) v += 12;
    else if (r1 + dir >= 0 && r1 + dir <= 7 && (m & (1 << (r1 + dir)))) v += 6;
    else { v -= 12; if (!opp[f + 1]) v -= 10; }
  }
  return v;
}

// ------------------------------------------------------------------------------------------------
// KPK bitbase (king + pawn v king). Retrograde analysis as in Stockfish's bitbase: a position
// with the pawn side to move and a safe promotion is a win; positions where the lone king is
// stalemated or takes the pawn are draws; the rest is iterated to a fixed point.
// Squares here are 0..63 (a1 = 0); the pawn side is White, its pawn on files a-d.
// ------------------------------------------------------------------------------------------------
const KPK_N = 2 * 64 * 64 * 24;
let KPK_BITS = null;
const kpkIndex = (stm, bk, wk, psq) => wk | (bk << 6) | (stm << 12) | ((psq & 7) << 13) | ((6 - (psq >> 3)) << 15);
const d64 = (a, b) => Math.max(Math.abs((a & 7) - (b & 7)), Math.abs((a >> 3) - (b >> 3)));
const pawnHits = (psq, s) => (s === psq + 7 && (psq & 7) > 0) || (s === psq + 9 && (psq & 7) < 7);

function buildKPK() {
  const INVALID = 0, UNKNOWN = 1, DRAW = 2, WIN = 4;
  const db = new Uint8Array(KPK_N);
  const near = [];
  for (let s = 0; s < 64; s++) {
    const a = [];
    for (let dr = -1; dr <= 1; dr++) for (let df = -1; df <= 1; df++) {
      if (!dr && !df) continue;
      const f = (s & 7) + df, r = (s >> 3) + dr;
      if (f >= 0 && f < 8 && r >= 0 && r < 8) a.push(r * 8 + f);
    }
    near.push(a);
  }
  for (let idx = 0; idx < KPK_N; idx++) {
    const wk = idx & 63, bk = (idx >> 6) & 63, stm = (idx >> 12) & 1;
    const psq = (6 - (idx >> 15)) * 8 + ((idx >> 13) & 3);
    let r = UNKNOWN;
    if (d64(wk, bk) <= 1 || wk === psq || bk === psq || (stm === WHITE && pawnHits(psq, bk))) r = INVALID;
    else if (stm === WHITE && (psq >> 3) === 6 && wk !== psq + 8 && bk !== psq + 8 &&
             (d64(bk, psq + 8) > 1 || d64(wk, psq + 8) === 1)) r = WIN;
    else if (stm === BLACK) {
      if (d64(bk, psq) === 1 && d64(wk, psq) > 1) r = DRAW;            // takes the undefended pawn
      else {
        let moves = 0;
        for (const s of near[bk]) if (d64(s, wk) > 1 && !pawnHits(psq, s)) moves++;
        if (!moves) r = DRAW;                                           // stalemate
      }
    }
    db[idx] = r;
  }
  for (let changed = true; changed;) {
    changed = false;
    for (let idx = 0; idx < KPK_N; idx++) {
      if (db[idx] !== UNKNOWN) continue;
      const wk = idx & 63, bk = (idx >> 6) & 63, stm = (idx >> 12) & 1;
      const psq = (6 - (idx >> 15)) * 8 + ((idx >> 13) & 3);
      let r = 0;
      if (stm === WHITE) {
        for (const s of near[wk]) r |= db[kpkIndex(BLACK, bk, s, psq)];
        if ((psq >> 3) < 6) {
          const s = psq + 8;
          r |= db[kpkIndex(BLACK, bk, wk, s)];
          if ((psq >> 3) === 1 && s !== wk && s !== bk) r |= db[kpkIndex(BLACK, bk, wk, s + 8)];
        }
        r = (r & WIN) ? WIN : (r & UNKNOWN) ? UNKNOWN : DRAW;
      } else {
        for (const s of near[bk]) r |= db[kpkIndex(WHITE, s, wk, psq)];
        r = (r & DRAW) ? DRAW : (r & UNKNOWN) ? UNKNOWN : WIN;
      }
      if (r !== UNKNOWN) { db[idx] = r; changed = true; }
    }
  }
  const bits = new Uint8Array(KPK_N);
  for (let idx = 0; idx < KPK_N; idx++) bits[idx] = db[idx] === WIN ? 1 : 0;
  return bits;
}

// Does the side with the pawn win? Squares are 0x88; stm is the real side to move.
function kpkWins(strong, stm, strongKing, loneKing, pawn) {
  if (!KPK_BITS) KPK_BITS = buildKPK();
  const to64 = sq => (sq >> 4) * 8 + (sq & 7);
  let wk = to64(strongKing), bk = to64(loneKing), p = to64(pawn), s = stm;
  if (strong === BLACK) { wk ^= 56; bk ^= 56; p ^= 56; s ^= 1; }
  if ((p & 7) >= 4) { wk ^= 7; bk ^= 7; p ^= 7; }
  return KPK_BITS[kpkIndex(s, bk, wk, p)] === 1;
}

// ------------------------------------------------------------------------------------------------
// Search
// ------------------------------------------------------------------------------------------------
const TT_BITS = 20, TT_SIZE = 1 << TT_BITS, TT_MASK = TT_SIZE - 1;
const TT_EXACT = 1, TT_LOWER = 2, TT_UPPER = 3;
const PV_W = MAX_PLY + 2;
const VARIETY_MAX = 250;   // only vary between near-equal moves while the game is roughly balanced

class Searcher {
  constructor() {
    this.pos = new Position();
    this.lists = []; this.vals = [];
    for (let i = 0; i <= MAX_PLY + 1; i++) { this.lists.push(new Int32Array(MAX_MOVES)); this.vals.push(new Int32Array(MAX_MOVES)); }
    this.killers = new Int32Array(PV_W * 2);
    this.hist = new Int32Array(16 * 128);
    this.pvTab = new Int32Array(PV_W * PV_W);
    this.pvLen = new Int32Array(PV_W);
    this.ttKey = null;
    this.nodes = 0; this.stopped = false; this.canStop = false; this.deadline = Infinity;
    this.histCount = new Map(); this.rootHalf = 0;
  }

  allocTT() {
    this.ttKey = new Int32Array(TT_SIZE); this.ttMove = new Int32Array(TT_SIZE);
    this.ttScore = new Int16Array(TT_SIZE); this.ttDepth = new Int8Array(TT_SIZE); this.ttFlag = new Uint8Array(TT_SIZE);
  }

  clearTT() { this.ttKey.fill(0); this.ttMove.fill(0); this.ttScore.fill(0); this.ttDepth.fill(0); this.ttFlag.fill(0); }

  store(depth, score, flag, move, ply) {
    const pos = this.pos, i = pos.hlo & TT_MASK;
    const same = this.ttKey[i] === pos.hhi && this.ttFlag[i] !== 0;
    if (!same && this.ttFlag[i] !== 0 && this.ttDepth[i] > depth) return;   // keep the deeper entry
    if (score > MATE_BOUND) score += ply; else if (score < -MATE_BOUND) score -= ply;
    this.ttKey[i] = pos.hhi;
    if (move || !same) this.ttMove[i] = move;
    this.ttScore[i] = score; this.ttDepth[i] = depth; this.ttFlag[i] = flag;
  }

  perft(depth, ply) {
    const pos = this.pos, list = this.lists[ply];
    const n = pos.gen(list, false), us = pos.side, them = us ^ 1, chk = pos.inCheck();
    let nodes = 0;
    for (let i = 0; i < n; i++) {
      const m = list[i];
      const test = pos.needsTest(m, chk);
      if (depth === 1 && !test) { nodes++; continue; }
      pos.make(m);
      if (!test || !pos.attacked(pos.king[us], them)) nodes += depth === 1 ? 1 : this.perft(depth - 1, ply + 1);
      pos.unmake();
    }
    return nodes;
  }

  // Repetition draw at ply >= 1: a repeat of a position after the root, or a third occurrence
  // counting the game history (positions before an irreversible move can never match).
  isRepetition(ply) {
    const pos = this.pos, lo = pos.hlo, hi = pos.hhi;
    const lim = Math.min(pos.half, ply - 1);
    for (let k = 2; k <= lim; k += 2) {
      if (pos.keyLo[ply - k] === lo && pos.keyHi[ply - k] === hi) return true;
    }
    if (pos.half === this.rootHalf + ply) {
      const n = this.histCount.get(keyNum(lo, hi));
      if (n !== undefined && n >= 2) return true;
    }
    return false;
  }

  checkTime() { if (this.canStop && now() >= this.deadline) this.stopped = true; }

  orderMoves(list, vals, n, ttMove, ply) {
    const pos = this.pos, b = pos.b, hist = this.hist;
    const k1 = this.killers[ply * 2], k2 = this.killers[ply * 2 + 1];
    for (let i = 0; i < n; i++) {
      const m = list[i];
      if (m === ttMove) { vals[i] = 30000000; continue; }
      const from = m & 127, to = (m >> 7) & 127, promo = (m >> 14) & 7;
      const victim = (m & F_EP) ? PAWN : (b[to] & 7);
      if (victim || promo === QUEEN) {
        const att = b[from] & 7;
        let v = 20000000 + SEE_VAL[victim] * 16 - att + (promo === QUEEN ? 16000 : 0);
        if (victim && promo !== QUEEN && SEE_VAL[att] > SEE_VAL[victim] && pos.see(m) < 0) v = -10000000 + SEE_VAL[victim] * 16 - att;
        vals[i] = v;
      } else if (promo) vals[i] = -20000000 + promo;
      else if (m === k1) vals[i] = 19000000;
      else if (m === k2) vals[i] = 18000000;
      else vals[i] = hist[b[from] * 128 + to];
    }
  }

  updatePV(ply, m) {
    const base = ply * PV_W, child = (ply + 1) * PV_W, len = this.pvLen[ply + 1];
    this.pvTab[base] = m;
    for (let k = 0; k < len; k++) this.pvTab[base + 1 + k] = this.pvTab[child + k];
    this.pvLen[ply] = len + 1;
  }

  search(depth, alpha, beta, ply, nullOk) {
    if ((++this.nodes & 2047) === 0) this.checkTime();
    if (this.stopped) return 0;
    const pos = this.pos;
    this.pvLen[ply] = 0;
    const inCheck = pos.inCheck();
    if (ply > 0) {
      if (this.isRepetition(ply) || pos.insufficient()) return 0;
      if (pos.half >= 100 && (!inCheck || pos.hasLegalMove(this.lists[ply]))) return 0;
      const lo = -MATE + ply, hi = MATE - ply - 1;
      if (alpha < lo) { alpha = lo; if (beta <= lo) return lo; }
      if (beta > hi) { beta = hi; if (alpha >= hi) return hi; }
    }
    if (inCheck) depth++;
    if (depth <= 0) return this.qsearch(alpha, beta, ply);
    if (ply >= MAX_PLY) return pos.evaluate();
    const isPV = beta - alpha > 1;

    // Transposition table
    const ti = pos.hlo & TT_MASK;
    let ttMove = 0;
    if (this.ttKey[ti] === pos.hhi && this.ttFlag[ti] !== 0) {
      ttMove = this.ttMove[ti];
      if (!isPV && this.ttDepth[ti] >= depth) {
        let s = this.ttScore[ti];
        if (s > MATE_BOUND) s -= ply; else if (s < -MATE_BOUND) s += ply;
        const f = this.ttFlag[ti] & 3;
        if (f === TT_EXACT || (f === TT_LOWER && s >= beta) || (f === TT_UPPER && s <= alpha)) return s;
      }
    }

    let staticEval = -INF;
    if (!inCheck) {
      staticEval = pos.evaluate();
      if (!isPV && Math.abs(beta) < MATE_BOUND) {
        // reverse futility: far above beta at low depth
        if (depth <= 3 && staticEval - 110 * depth >= beta) return staticEval;
        // null move
        if (nullOk && depth >= 3 && staticEval >= beta && pos.hasPieces(pos.side)) {
          const R = depth >= 7 ? 3 : 2;
          pos.makeNull();
          const s = -this.search(depth - 1 - R, -beta, -beta + 1, ply + 1, false);
          pos.unmakeNull();
          if (this.stopped) return 0;
          if (s >= beta) return s >= MATE_BOUND ? beta : s;
        }
      }
    }

    const list = this.lists[ply], vals = this.vals[ply];
    const n = pos.gen(list, false);
    this.orderMoves(list, vals, n, ttMove, ply);
    const us = pos.side, them = us ^ 1, b = pos.b;
    const futile = !isPV && !inCheck && depth <= 2 && Math.abs(alpha) < MATE_BOUND && staticEval + (depth === 1 ? 150 : 300) <= alpha;
    let best = -INF, bestMove = 0, legal = 0;
    const alpha0 = alpha;
    for (let i = 0; i < n; i++) {
      let bi = i, bv = vals[i];
      for (let j = i + 1; j < n; j++) if (vals[j] > bv) { bv = vals[j]; bi = j; }
      const m = list[bi];
      if (bi !== i) { list[bi] = list[i]; vals[bi] = vals[i]; list[i] = m; vals[i] = bv; }
      const to = (m >> 7) & 127;
      const quiet = !b[to] && !(m & (F_EP | (7 << 14)));
      const piece = b[m & 127];
      const test = pos.needsTest(m, inCheck);
      pos.make(m);
      if (test && pos.attacked(pos.king[us], them)) { pos.unmake(); continue; }
      legal++;
      const givesCheck = pos.attacked(pos.king[them], us);
      if (futile && quiet && !givesCheck && legal > 1) {
        pos.unmake();
        const bound = staticEval + (depth === 1 ? 150 : 300);
        if (bound > best) best = bound;
        continue;
      }
      let score;
      if (legal === 1) {
        score = -this.search(depth - 1, -beta, -alpha, ply + 1, true);
      } else {
        let r = 0;
        if (depth >= 3 && quiet && !inCheck && !givesCheck && legal > 3 &&
            m !== this.killers[ply * 2] && m !== this.killers[ply * 2 + 1]) r = (legal > 8 && depth >= 5) ? 2 : 1;
        score = -this.search(depth - 1 - r, -alpha - 1, -alpha, ply + 1, true);
        if (score > alpha && r > 0) score = -this.search(depth - 1, -alpha - 1, -alpha, ply + 1, true);
        if (score > alpha && score < beta) score = -this.search(depth - 1, -beta, -alpha, ply + 1, true);
      }
      pos.unmake();
      if (this.stopped) return 0;
      if (score > best) {
        best = score;
        if (score > alpha) {
          alpha = score; bestMove = m;
          this.updatePV(ply, m);
          if (score >= beta) {
            if (quiet) {
              if (this.killers[ply * 2] !== m) { this.killers[ply * 2 + 1] = this.killers[ply * 2]; this.killers[ply * 2] = m; }
              const hi = piece * 128 + to;
              this.hist[hi] += depth * depth;
              if (this.hist[hi] > 4000000) for (let k = 0; k < this.hist.length; k++) this.hist[k] >>= 1;
            }
            break;
          }
        }
      }
    }
    if (legal === 0) return inCheck ? -MATE + ply : 0;
    this.store(depth, best, best >= beta ? TT_LOWER : best > alpha0 ? TT_EXACT : TT_UPPER, bestMove, ply);
    return best;
  }

  qsearch(alpha, beta, ply) {
    if ((++this.nodes & 2047) === 0) this.checkTime();
    if (this.stopped) return 0;
    const pos = this.pos;
    this.pvLen[ply] = 0;
    if (ply >= MAX_PLY) return pos.evaluate();
    if (pos.insufficient()) return 0;
    const inCheck = pos.inCheck();
    const list = this.lists[ply], vals = this.vals[ply], b = pos.b;
    let best, n, stand = 0;
    if (inCheck) {
      best = -MATE + ply;
      n = pos.gen(list, false);
    } else {
      // with only king and pawns a quiet move can leave no legal reply: stand pat would miss
      // the stalemate (and a depth-1 search would happily play into it)
      if (!pos.hasPieces(pos.side) && !pos.kingCanStep() && !pos.hasLegalMove(list)) return 0;
      stand = pos.evaluate();
      if (stand >= beta) return stand;
      if (stand > alpha) alpha = stand;
      best = stand;
      n = pos.gen(list, true);
    }
    for (let i = 0; i < n; i++) {
      const m = list[i], to = (m >> 7) & 127, promo = (m >> 14) & 7;
      const victim = (m & F_EP) ? PAWN : (b[to] & 7);
      vals[i] = (victim || promo === QUEEN) ? 1000000 + SEE_VAL[victim] * 16 - (b[m & 127] & 7) + (promo === QUEEN ? 16000 : 0) : 0;
    }
    const us = pos.side, them = us ^ 1;
    let legal = 0;
    for (let i = 0; i < n; i++) {
      let bi = i, bv = vals[i];
      for (let j = i + 1; j < n; j++) if (vals[j] > bv) { bv = vals[j]; bi = j; }
      const m = list[bi];
      if (bi !== i) { list[bi] = list[i]; vals[bi] = vals[i]; list[i] = m; vals[i] = bv; }
      if (!inCheck) {
        const to = (m >> 7) & 127, promo = (m >> 14) & 7;
        const victim = (m & F_EP) ? PAWN : (b[to] & 7);
        if (!promo) {
          if (stand + SEE_VAL[victim] + 200 <= alpha) continue;                 // delta pruning
          if (SEE_VAL[b[m & 127] & 7] > SEE_VAL[victim] && pos.see(m) < 0) continue; // losing capture
        }
      }
      const test = pos.needsTest(m, inCheck);
      pos.make(m);
      if (test && pos.attacked(pos.king[us], them)) { pos.unmake(); continue; }
      legal++;
      const score = -this.qsearch(-beta, -alpha, ply + 1);
      pos.unmake();
      if (this.stopped) return 0;
      if (score > best) {
        best = score;
        if (score > alpha) {
          alpha = score;
          this.updatePV(ply, m);
          if (score >= beta) break;
        }
      }
    }
    return best;
  }

  // One iteration over the root moves. Moves after the first are tested against
  // (best - margin): those that reach it get an exact score, so every move within the margin of
  // the best is known exactly. Returns false if the search was stopped.
  rootIteration(rm, depth, margin) {
    const pos = this.pos;
    let best = -INF;
    this.iterBest = -1;
    for (let i = 0; i < rm.length; i++) {
      const r = rm[i];
      pos.make(r.m);
      let score, lower = -INF;
      if (i === 0) score = -this.search(depth - 1, -INF, INF, 1, true);
      else {
        lower = best - margin;
        score = -this.search(depth - 1, -lower - 1, -lower, 1, true);
        if (!this.stopped && score > lower) score = -this.search(depth - 1, -INF, -lower, 1, true);
      }
      pos.unmake();
      if (this.stopped) return false;
      r.score = score;
      r.exact = i === 0 || score > lower;
      if (r.exact) {
        const pv = [r.m];
        for (let k = 0; k < this.pvLen[1]; k++) pv.push(this.pvTab[PV_W + k]);
        r.pv = pv;
      }
      if (score > best) { best = score; if (i > 0) this.iterBest = i; }
    }
    return true;
  }

  // lim: { maxDepth, hardMs, margin, noise, variety }
  think(lim) {
    const pos = this.pos;
    const t0 = now();
    this.nodes = 0; this.stopped = false; this.canStop = false; this.deadline = t0 + lim.hardMs;
    this.killers.fill(0); this.hist.fill(0);
    // Every call starts with an empty table: entries from earlier searches carry scores shaped by
    // a different game history (repetition draws), which made long endgames wander.
    if (!this.ttKey) this.allocTT(); else this.clearTT();

    const moves = pos.legal(this.lists[0]);
    if (!moves.length) {
      const chk = pos.inCheck();
      return { uci: null, score: chk ? -MATE : 0, mate: chk ? 0 : null, depth: 0, nodes: 0, pv: [], ms: Math.round(now() - t0) };
    }
    // initial order: TT move, good captures, promotions, then the rest
    const list = this.lists[0], vals = this.vals[0];
    for (let i = 0; i < moves.length; i++) list[i] = moves[i];
    const ti = pos.hlo & TT_MASK;
    const ttMove = this.ttKey[ti] === pos.hhi && this.ttFlag[ti] ? this.ttMove[ti] : 0;
    this.orderMoves(list, vals, moves.length, ttMove, 0);
    const rm = moves.map((m, i) => ({ m, v: vals[i], score: -INF, exact: false, pv: [m] }))
      .sort((a, b) => b.v - a.v);

    let done = null, partial = null;
    for (let d = 1; d <= lim.maxDepth; d++) {
      const first = rm[0];
      if (!this.rootIteration(rm, d, lim.margin)) {
        // stopped: keep a move from this iteration only if it beat the previous best outright
        if (this.iterBest > 0 && first.exact && rm[this.iterBest].exact && rm[this.iterBest].score > first.score) partial = rm[this.iterBest];
        break;
      }
      rm.sort((a, b) => (b.exact - a.exact) || (b.score - a.score));
      done = { depth: d, moves: rm.map(r => ({ m: r.m, score: r.score, exact: r.exact, pv: r.pv })) };
      this.canStop = true;
      const best = rm[0].score;
      if (now() >= this.deadline) break;
      if (rm.length === 1 && d >= 3) break;
      if (Math.abs(best) > MATE_BOUND && d >= MATE - Math.abs(best) + 2) break;
    }

    const all = done.moves;
    let pick = all[0];
    if (partial) pick = { m: partial.m, score: partial.score, exact: true, pv: partial.pv };
    else if (Math.abs(all[0].score) <= MATE_BOUND) {   // with a forced mate either way, play the best line
      // near-best moves; an under-promotion only ever as the best move (never picked at random)
      const cands = all.filter(r => r.exact && r.score >= all[0].score - lim.margin &&
        (r === all[0] || (r.m >> 14 & 7) === 0 || (r.m >> 14 & 7) === QUEEN));
      if (lim.noise > 0 && cands.length > 1) {
        let bv = -Infinity;
        for (const r of cands) {
          const v = r.score + (Math.random() * 2 - 1) * lim.noise;
          if (v > bv) { bv = v; pick = r; }
        }
      } else if (lim.variety && cands.length > 1 && Math.abs(all[0].score) < VARIETY_MAX) {
        pick = cands[Math.floor(Math.random() * cands.length)];
      }
    }
    const score = pick.score || 0;   // no -0 from negated draw scores
    let mate = null;
    if (score > MATE_BOUND) mate = Math.ceil((MATE - score) / 2);
    else if (score < -MATE_BOUND) mate = -Math.ceil((MATE + score) / 2);
    return { uci: uciOf(pick.m), score, mate, depth: done.depth, nodes: this.nodes, pv: pick.pv.map(uciOf), ms: Math.round(now() - t0) };
  }

  setHistory(rootFen, history) {
    const pos = this.pos, map = new Map();
    const add = (lo, hi) => { const k = keyNum(lo, hi); map.set(k, (map.get(k) || 0) + 1); };
    add(pos.hlo, pos.hhi);
    if (Array.isArray(history) && history.length) {
      const tmp = scratchPos();
      const root = String(rootFen).trim().split(/\s+/);
      for (const f of history) {
        if (typeof f !== 'string') continue;
        const parts = f.trim().split(/\s+/);
        // the current position itself (same move counters) is not an earlier occurrence
        if (parts.length >= 6 && root.length >= 6 && parts.join(' ') === root.join(' ')) continue;
        try { tmp.load(f); add(tmp.hlo, tmp.hhi); } catch { /* not a usable FEN: ignore */ }
      }
    }
    this.histCount = map;
    this.rootHalf = pos.half;
  }
}

// ------------------------------------------------------------------------------------------------
// Exhaustive mate finder
// ------------------------------------------------------------------------------------------------
class MateSolver {
  constructor() {
    this.pos = new Position();
    this.lists = [];
    for (let i = 0; i < 12; i++) this.lists.push(new Int32Array(MAX_MOVES));
    this.cache = new Map();
  }

  solve(fen, n) {
    const pos = this.pos;
    pos.load(fen);
    this.cache.clear();
    const us = pos.side, them = us ^ 1;
    const out = [];
    for (const m of pos.legal(this.lists[0])) {
      pos.make(m);
      if (this.defenderLoses(n - 1, 1, pos.attacked(pos.king[them], us))) out.push(uciOf(m));
      pos.unmake();
    }
    return out;
  }

  cached(k, kind) {
    const pos = this.pos, v = this.cache.get((pos.hlo >>> 0) * 16 + k * 2 + kind);
    if (v === undefined || Math.floor(v / 2) !== (pos.hhi >>> 0)) return -1;
    return v % 2;
  }

  remember(k, kind, result) {
    const pos = this.pos;
    this.cache.set((pos.hlo >>> 0) * 16 + k * 2 + kind, (pos.hhi >>> 0) * 2 + (result ? 1 : 0));
  }

  // Defender to move: true if it is checkmated, or every legal reply allows mate in <= k.
  defenderLoses(k, ply, inCheck) {
    const pos = this.pos;
    if (k === 0) return inCheck && !pos.hasLegalMove(this.lists[ply]);
    const hit = this.cached(k, 0);
    if (hit >= 0) return hit === 1;
    const list = this.lists[ply], n = pos.gen(list, false), us = pos.side, them = us ^ 1;
    let legal = 0, result = true;
    for (let i = 0; i < n; i++) {
      pos.make(list[i]);
      if (pos.attacked(pos.king[us], them)) { pos.unmake(); continue; }
      legal++;
      const ok = this.attackerMates(k, ply + 1);
      pos.unmake();
      if (!ok) { result = false; break; }
    }
    if (legal === 0) result = inCheck;
    this.remember(k, 0, result);
    return result;
  }

  // Attacker to move: true if some move mates in <= k (k >= 1). Checks are tried first.
  attackerMates(k, ply) {
    const pos = this.pos;
    const hit = this.cached(k, 1);
    if (hit >= 0) return hit === 1;
    const list = this.lists[ply], n = pos.gen(list, false), us = pos.side, them = us ^ 1;
    let result = false;
    for (let pass = 0; pass < (k > 1 ? 2 : 1) && !result; pass++) {
      for (let i = 0; i < n; i++) {
        pos.make(list[i]);
        if (pos.attacked(pos.king[us], them)) { pos.unmake(); continue; }
        const check = pos.attacked(pos.king[them], us);
        if (check !== (pass === 0)) { pos.unmake(); continue; }
        const ok = this.defenderLoses(k - 1, ply + 1, check);
        pos.unmake();
        if (ok) { result = true; break; }
      }
    }
    this.remember(k, 1, result);
    return result;
  }
}

// ------------------------------------------------------------------------------------------------
// Public API
// ------------------------------------------------------------------------------------------------
export const LEVELS = [
  { level: 1, name: 'First steps', desc: 'Looks one move ahead and often picks a loose move, but grabs free pieces.' },
  { level: 2, name: 'Beginner', desc: 'Sees your direct reply and plays loosely. Misses most tactics.' },
  { level: 3, name: 'Casual', desc: 'Spots short tactics but still makes inaccurate moves.' },
  { level: 4, name: 'Club', desc: 'Calculates a few moves ahead and rarely leaves pieces hanging.' },
  { level: 5, name: 'Sharp', desc: 'Full-strength search for about 0.3 seconds a move.' },
  { level: 6, name: 'Strong', desc: 'Full-strength search for about 0.7 seconds a move.' },
  { level: 7, name: 'Very strong', desc: 'Full-strength search for about 1.5 seconds a move.' },
  { level: 8, name: 'Strongest', desc: 'Full-strength search for about 2.5 seconds a move.' },
];

// Fixed-depth levels add uniform noise of up to +-noise centipawns to every move within
// 2 * noise of the best; timed levels pick at random among moves within `margin` of the best.
const LEVEL_CFG = [null,
  { depth: 1, noise: 200 },
  { depth: 2, noise: 110 },
  { depth: 3, noise: 60 },
  { depth: 4, noise: 25 },
  { timeMs: 300, margin: 15 },
  { timeMs: 700, margin: 10 },
  { timeMs: 1500, margin: 5 },
  { timeMs: 2500, margin: 0 },
];
const FIXED_DEPTH_CAP_MS = 2500;   // fixed-depth levels never think longer than this
const CUSTOM_DEPTH_CAP_MS = 30000; // explicit depth without timeMs

let SEARCHER = null, SCRATCH = null, UTIL = null, MATER = null;
const searcher = () => SEARCHER || (SEARCHER = new Searcher());
const scratchPos = () => SCRATCH || (SCRATCH = new Position());

function limitsFor(o) {
  const hasLevel = o.level !== undefined && o.level !== null && o.level !== '';
  let level = Math.round(Number(hasLevel ? o.level : 4));
  if (!(level >= 1)) level = hasLevel && Number.isNaN(level) ? 4 : 1;
  if (level > 8) level = 8;
  const cfg = LEVEL_CFG[level];
  const depth = Number(o.depth) > 0 ? Math.min(64, Math.floor(Number(o.depth))) : 0;
  const timeMs = Number(o.timeMs) > 0 ? Number(o.timeMs) : 0;
  const lim = { maxDepth: 64, hardMs: 0, margin: 0, noise: 0, variety: false };
  if (depth || timeMs) {
    lim.maxDepth = depth || 64;
    lim.hardMs = timeMs || CUSTOM_DEPTH_CAP_MS;
    if (hasLevel) {
      if (cfg.noise) { lim.noise = cfg.noise; lim.margin = 2 * cfg.noise; } else { lim.margin = cfg.margin; lim.variety = cfg.margin > 0; }
    }
  } else if (cfg.depth) {
    lim.maxDepth = cfg.depth; lim.hardMs = FIXED_DEPTH_CAP_MS;
    lim.noise = cfg.noise; lim.margin = 2 * cfg.noise;
  } else {
    lim.hardMs = cfg.timeMs; lim.margin = cfg.margin; lim.variety = cfg.margin > 0;
  }
  if (Number(o.maxMs) > 0) lim.hardMs = Math.min(lim.hardMs, Number(o.maxMs));   // used by the page fallback
  return lim;
}

export function legalMovesUci(fen) {
  if (!UTIL) UTIL = { pos: new Position(), list: new Int32Array(MAX_MOVES) };
  UTIL.pos.load(fen);
  return UTIL.pos.legal(UTIL.list).map(uciOf);
}

export function perft(fen, depth) {
  const s = searcher();
  s.pos.load(fen);
  depth = Math.floor(Number(depth));
  if (!(depth >= 1)) return 1;
  return s.perft(Math.min(depth, MAX_PLY), 0);
}

export function bestMove(fen, opts = {}) {
  const o = opts || {};
  const s = searcher();
  s.pos.load(fen);
  s.setHistory(fen, o.history);
  return s.think(limitsFor(o));
}

export function mateMoves(fen, n = 1) {
  n = Math.floor(Number(n));
  if (!(n >= 1)) return [];
  if (n > 4) throw new RangeError('mateMoves supports mates in at most 4 moves');
  if (!MATER) MATER = new MateSolver();
  return MATER.solve(fen, n);
}
