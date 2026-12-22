// Opening book: mainline theory with standard English names ("Family, Variation").
// Each line starts from the initial position and is 8-20 plies long. Every line is replayed
// with chess.js in test/data.test.mjs and tools/verify-data.mjs.
//
//   OPENINGS            [{ id, name, moves: [san...] }]
//   bookMoves(fen)      SAN continuations from every line that passes through this position
//                       (transpositions included). Keyed on the first four FEN fields.
//   bookLines()         the lines as replayed: [{ id, name, moves: [san as chess.js writes it],
//                       fen (the final position) }]; a line stops at its first illegal move.
//   bookReady()         Promise, resolved once the replay behind both is complete.
// Both come from one replay of every line with chess.js: a few hundred milliseconds of work (about
// a second on a slow phone). bookReady() does it a line at a time in short slices while the
// browser is idle, so a drill starts it when it opens and awaits it before it needs the book
// (the page never freezes); bookMoves() and bookLines() finish it at once if it is not done yet.
import { Chess } from 'chess.js';

const line = (id, name, moves) => ({ id, name, moves: moves.trim().split(/\s+/) });

export const OPENINGS = [
  // ------------------------------------------------------------------ 1.e4 e5
  line('ruy-lopez-closed', 'Ruy Lopez, Closed',
    'e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7 Re1 b5 Bb3 d6 c3 O-O h3'),
  line('ruy-lopez-chigorin', 'Ruy Lopez, Closed, Chigorin Defence',
    'e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7 Re1 b5 Bb3 d6 c3 O-O h3 Na5 Bc2 c5'),
  line('ruy-lopez-breyer', 'Ruy Lopez, Closed, Breyer Defence',
    'e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7 Re1 b5 Bb3 d6 c3 O-O h3 Nb8 d4 Nbd7'),
  line('ruy-lopez-zaitsev', 'Ruy Lopez, Closed, Zaitsev Variation',
    'e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7 Re1 b5 Bb3 d6 c3 O-O h3 Bb7 d4 Re8'),
  line('ruy-lopez-marshall', 'Ruy Lopez, Marshall Attack',
    'e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7 Re1 b5 Bb3 O-O c3 d5 exd5 Nxd5 Nxe5 Nxe5'),
  line('ruy-lopez-open', 'Ruy Lopez, Open Variation',
    'e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Nxe4 d4 b5 Bb3 d5 dxe5 Be6'),
  line('ruy-lopez-berlin', 'Ruy Lopez, Berlin Defence, Berlin Wall',
    'e4 e5 Nf3 Nc6 Bb5 Nf6 O-O Nxe4 d4 Nd6 Bxc6 dxc6 dxe5 Nf5 Qxd8+ Kxd8'),
  line('ruy-lopez-exchange', 'Ruy Lopez, Exchange Variation',
    'e4 e5 Nf3 Nc6 Bb5 a6 Bxc6 dxc6 O-O f6 d4 exd4 Nxd4 c5 Nb3 Qxd1 Rxd1'),
  line('ruy-lopez-schliemann', 'Ruy Lopez, Schliemann Defence',
    'e4 e5 Nf3 Nc6 Bb5 f5 Nc3 fxe4 Nxe4 d5 Nxe5 dxe4 Nxc6 Qg5 Qe2 Nf6 f4 Qxf4 Ne5+ c6'),
  line('italian-pianissimo', 'Italian Game, Giuoco Pianissimo',
    'e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6 d3 d6 O-O O-O Re1 a6 Bb3 Ba7'),
  line('italian-giuoco-piano', 'Italian Game, Giuoco Piano',
    'e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6 d4 exd4 cxd4 Bb4+ Bd2 Bxd2+ Nbxd2 d5 exd5 Nxd5 Qb3 Nce7'),
  line('evans-gambit', 'Italian Game, Evans Gambit',
    'e4 e5 Nf3 Nc6 Bc4 Bc5 b4 Bxb4 c3 Ba5 d4 exd4 O-O'),
  line('two-knights', 'Italian Game, Two Knights Defence',
    'e4 e5 Nf3 Nc6 Bc4 Nf6 Ng5 d5 exd5 Na5 Bb5+ c6 dxc6 bxc6 Be2 h6 Nf3 e4 Ne5'),
  line('scotch-classical', 'Scotch Game, Classical Variation',
    'e4 e5 Nf3 Nc6 d4 exd4 Nxd4 Bc5 Be3 Qf6 c3 Nge7 Bc4'),
  line('scotch-mieses', 'Scotch Game, Mieses Variation',
    'e4 e5 Nf3 Nc6 d4 exd4 Nxd4 Nf6 Nxc6 bxc6 e5 Qe7 Qe2 Nd5 c4 Ba6'),
  line('petrov-classical', 'Petrov’s Defence, Classical Attack',
    'e4 e5 Nf3 Nf6 Nxe5 d6 Nf3 Nxe4 d4 d5 Bd3 Nc6 O-O Be7 c4 Nb4 Be2 O-O Nc3 Bf5'),
  line('four-knights-spanish', 'Four Knights Game, Spanish Variation',
    'e4 e5 Nf3 Nc6 Nc3 Nf6 Bb5 Bb4 O-O O-O d3 d6 Bg5 Bxc3 bxc3'),
  line('four-knights-scotch', 'Four Knights Game, Scotch Variation',
    'e4 e5 Nf3 Nc6 Nc3 Nf6 d4 exd4 Nxd4 Bb4 Nxc6 bxc6 Bd3 d5 exd5 cxd5 O-O O-O Bg5 c6'),
  line('kings-gambit-kieseritzky', 'King’s Gambit Accepted, Kieseritzky Gambit',
    'e4 e5 f4 exf4 Nf3 g5 h4 g4 Ne5 Nf6 Bc4 d5 exd5 Bd6'),
  line('kings-gambit-fischer', 'King’s Gambit Accepted, Fischer Defence',
    'e4 e5 f4 exf4 Nf3 d6 d4 g5 h4 g4 Ng1'),
  line('kings-gambit-falkbeer', 'King’s Gambit Declined, Falkbeer Countergambit',
    'e4 e5 f4 d5 exd5 e4 d3 Nf6 dxe4 Nxe4 Nf3 Bc5'),
  line('vienna-gambit', 'Vienna Game, Vienna Gambit',
    'e4 e5 Nc3 Nf6 f4 d5 fxe5 Nxe4 Nf3 Be7'),
  line('philidor-exchange', 'Philidor Defence, Exchange Variation',
    'e4 e5 Nf3 d6 d4 exd4 Nxd4 Nf6 Nc3 Be7 Be2 O-O O-O'),
  line('centre-game', 'Centre Game',
    'e4 e5 d4 exd4 Qxd4 Nc6 Qe3 Nf6 Nc3 Bb4 Bd2 O-O O-O-O Re8'),
  line('danish-gambit', 'Danish Gambit Accepted',
    'e4 e5 d4 exd4 c3 dxc3 Bc4 cxb2 Bxb2 d5 Bxd5 Nf6 Bxf7+ Kxf7 Qxd8 Bb4+ Qd2 Bxd2+ Nxd2'),
  line('bishops-opening', 'Bishop’s Opening, Berlin Defence',
    'e4 e5 Bc4 Nf6 d3 Bc5 Nf3 d6 c3 O-O O-O'),
  line('ponziani', 'Ponziani Opening, Jaenisch Counterattack',
    'e4 e5 Nf3 Nc6 c3 Nf6 d4 Nxe4 d5 Ne7 Nxe5 Ng6'),

  // ------------------------------------------------------------------ 1.e4 c5
  line('najdorf-english', 'Sicilian Defence, Najdorf Variation, English Attack',
    'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6 Be3 e5 Nb3 Be6 f3 Be7 Qd2 O-O O-O-O Nbd7'),
  line('najdorf-main', 'Sicilian Defence, Najdorf Variation, Main Line',
    'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6 Bg5 e6 f4 Be7 Qf3 Qc7 O-O-O Nbd7'),
  line('dragon-yugoslav', 'Sicilian Defence, Dragon Variation, Yugoslav Attack',
    'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 g6 Be3 Bg7 f3 O-O Qd2 Nc6 Bc4 Bd7 O-O-O'),
  line('sveshnikov', 'Sicilian Defence, Sveshnikov Variation',
    'e4 c5 Nf3 Nc6 d4 cxd4 Nxd4 Nf6 Nc3 e5 Ndb5 d6 Bg5 a6 Na3 b5 Bxf6 gxf6 Nd5 f5'),
  line('scheveningen', 'Sicilian Defence, Scheveningen Variation',
    'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 e6 Be2 Be7 O-O O-O f4 Nc6 Be3 a6 a4'),
  line('scheveningen-keres', 'Sicilian Defence, Scheveningen Variation, Keres Attack',
    'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 e6 g4 h6 h4 Nc6 Rg1'),
  line('taimanov', 'Sicilian Defence, Taimanov Variation',
    'e4 c5 Nf3 e6 d4 cxd4 Nxd4 Nc6 Nc3 Qc7 Be3 a6 Qd2 Nf6 O-O-O Bb4 f3 Ne5'),
  line('kan', 'Sicilian Defence, Kan Variation',
    'e4 c5 Nf3 e6 d4 cxd4 Nxd4 a6 Bd3 Nf6 O-O Qc7 Qe2 d6 c4'),
  line('accelerated-dragon', 'Sicilian Defence, Accelerated Dragon, Maroczy Bind',
    'e4 c5 Nf3 Nc6 d4 cxd4 Nxd4 g6 c4 Bg7 Be3 Nf6 Nc3 O-O Be2 d6 O-O Bd7'),
  line('richter-rauzer', 'Sicilian Defence, Richter-Rauzer Attack',
    'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 Nc6 Bg5 e6 Qd2 a6 O-O-O Bd7 f4 Be7'),
  line('alapin', 'Sicilian Defence, Alapin Variation',
    'e4 c5 c3 d5 exd5 Qxd5 d4 Nf6 Nf3 Bg4 Be2 e6 h3 Bh5 O-O Nc6 Be3 cxd4 cxd4 Be7'),
  line('closed-sicilian', 'Sicilian Defence, Closed Variation',
    'e4 c5 Nc3 Nc6 g3 g6 Bg2 Bg7 d3 d6 f4 e6 Nf3 Nge7 O-O O-O'),
  line('rossolimo', 'Sicilian Defence, Rossolimo Variation',
    'e4 c5 Nf3 Nc6 Bb5 g6 O-O Bg7 c3 Nf6 Re1 O-O d4 cxd4 cxd4 d5 e5 Ne4'),
  line('moscow', 'Sicilian Defence, Moscow Variation',
    'e4 c5 Nf3 d6 Bb5+ Bd7 Bxd7+ Qxd7 c4 Nc6 Nc3 g6 d4 cxd4 Nxd4 Bg7'),
  line('smith-morra', 'Sicilian Defence, Smith-Morra Gambit Accepted',
    'e4 c5 d4 cxd4 c3 dxc3 Nxc3 Nc6 Nf3 d6 Bc4 e6 O-O Nf6 Qe2 Be7 Rd1 e5'),
  line('kalashnikov', 'Sicilian Defence, Kalashnikov Variation',
    'e4 c5 Nf3 Nc6 d4 cxd4 Nxd4 e5 Nb5 d6 c4 Be7 N1c3 a6 Na3'),
  line('grand-prix', 'Sicilian Defence, Grand Prix Attack',
    'e4 c5 Nc3 Nc6 f4 g6 Nf3 Bg7 Bb5 Nd4'),

  // ------------------------------------------------------------------ 1.e4 e6
  line('french-winawer', 'French Defence, Winawer Variation, Poisoned Pawn',
    'e4 e6 d4 d5 Nc3 Bb4 e5 c5 a3 Bxc3+ bxc3 Ne7 Qg4 Qc7 Qxg7 Rg8 Qxh7 cxd4 Ne2 Nbc6'),
  line('french-classical', 'French Defence, Classical Variation',
    'e4 e6 d4 d5 Nc3 Nf6 Bg5 Be7 e5 Nfd7 Bxe7 Qxe7 f4 O-O Nf3 c5'),
  line('french-steinitz', 'French Defence, Steinitz Variation',
    'e4 e6 d4 d5 Nc3 Nf6 e5 Nfd7 f4 c5 Nf3 Nc6 Be3 cxd4 Nxd4 Bc5 Qd2 O-O'),
  line('french-advance', 'French Defence, Advance Variation',
    'e4 e6 d4 d5 e5 c5 c3 Nc6 Nf3 Qb6 a3 c4'),
  line('french-milner-barry', 'French Defence, Advance Variation, Milner-Barry Gambit',
    'e4 e6 d4 d5 e5 c5 c3 Nc6 Nf3 Qb6 Bd3 cxd4 cxd4 Bd7 O-O Nxd4 Nxd4 Qxd4 Nc3'),
  line('french-tarrasch', 'French Defence, Tarrasch Variation',
    'e4 e6 d4 d5 Nd2 c5 exd5 exd5 Ngf3 Nc6 Bb5 Bd6 dxc5 Bxc5 O-O Ne7 Nb3 Bd6'),
  line('french-rubinstein', 'French Defence, Rubinstein Variation',
    'e4 e6 d4 d5 Nc3 dxe4 Nxe4 Nd7 Nf3 Ngf6 Nxf6+ Nxf6'),
  line('french-exchange', 'French Defence, Exchange Variation',
    'e4 e6 d4 d5 exd5 exd5 Nf3 Nf6 Bd3 Bd6 O-O O-O Bg5 Bg4'),

  // ------------------------------------------------------------------ 1.e4 c6
  line('caro-kann-classical', 'Caro-Kann Defence, Classical Variation',
    'e4 c6 d4 d5 Nc3 dxe4 Nxe4 Bf5 Ng3 Bg6 h4 h6 Nf3 Nd7 h5 Bh7 Bd3 Bxd3 Qxd3'),
  line('caro-kann-advance', 'Caro-Kann Defence, Advance Variation, Short Variation',
    'e4 c6 d4 d5 e5 Bf5 Nf3 e6 Be2 c5 Be3'),
  line('caro-kann-panov', 'Caro-Kann Defence, Panov-Botvinnik Attack',
    'e4 c6 d4 d5 exd5 cxd5 c4 Nf6 Nc3 e6 Nf3 Be7 cxd5 Nxd5'),
  line('caro-kann-exchange', 'Caro-Kann Defence, Exchange Variation',
    'e4 c6 d4 d5 exd5 cxd5 Bd3 Nc6 c3 Nf6 Bf4 Bg4'),
  line('caro-kann-two-knights', 'Caro-Kann Defence, Two Knights Attack',
    'e4 c6 Nc3 d5 Nf3 Bg4 h3 Bxf3 Qxf3 e6'),

  // ------------------------------------------------------------------ other replies to 1.e4
  line('pirc-austrian', 'Pirc Defence, Austrian Attack',
    'e4 d6 d4 Nf6 Nc3 g6 f4 Bg7 Nf3 O-O Bd3'),
  line('alekhine-modern', 'Alekhine’s Defence, Modern Variation',
    'e4 Nf6 e5 Nd5 d4 d6 Nf3 Bg4 Be2 e6 O-O Be7 c4 Nb6 h3 Bh5 Nc3 O-O Be3'),
  line('alekhine-four-pawns', 'Alekhine’s Defence, Four Pawns Attack',
    'e4 Nf6 e5 Nd5 d4 d6 c4 Nb6 f4 dxe5 fxe5 Nc6 Be3 Bf5 Nc3 e6 Nf3'),
  line('scandinavian', 'Scandinavian Defence, Main Line',
    'e4 d5 exd5 Qxd5 Nc3 Qa5 d4 Nf6 Nf3 c6 Bc4 Bf5 Bd2 e6'),

  // ------------------------------------------------------------------ 1.d4 d5
  line('qgd-orthodox', 'Queen’s Gambit Declined, Orthodox Defence',
    'd4 d5 c4 e6 Nc3 Nf6 Bg5 Be7 e3 O-O Nf3 Nbd7 Rc1 c6 Bd3 dxc4 Bxc4 Nd5'),
  line('qgd-exchange', 'Queen’s Gambit Declined, Exchange Variation',
    'd4 d5 c4 e6 Nc3 Nf6 cxd5 exd5 Bg5 c6 e3 Be7 Bd3 Nbd7 Qc2 O-O Nge2 Re8'),
  line('qgd-tartakower', 'Queen’s Gambit Declined, Tartakower Defence',
    'd4 d5 c4 e6 Nc3 Nf6 Bg5 Be7 e3 O-O Nf3 h6 Bh4 b6'),
  line('qgd-ragozin', 'Queen’s Gambit Declined, Ragozin Defence',
    'd4 d5 c4 e6 Nc3 Nf6 Nf3 Bb4 cxd5 exd5 Bg5 Nbd7'),
  line('qgd-cambridge-springs', 'Queen’s Gambit Declined, Cambridge Springs Defence',
    'd4 d5 c4 e6 Nc3 Nf6 Bg5 Nbd7 e3 c6 Nf3 Qa5'),
  line('qgd-semi-tarrasch', 'Queen’s Gambit Declined, Semi-Tarrasch Defence',
    'd4 Nf6 c4 e6 Nf3 d5 Nc3 c5 cxd5 Nxd5 e4 Nxc3 bxc3 cxd4 cxd4 Bb4+ Bd2 Bxd2+ Qxd2'),
  line('tarrasch', 'Tarrasch Defence',
    'd4 d5 c4 e6 Nc3 c5 cxd5 exd5 Nf3 Nc6 g3 Nf6 Bg2 Be7 O-O O-O'),
  line('qga-classical', 'Queen’s Gambit Accepted, Classical Defence',
    'd4 d5 c4 dxc4 Nf3 Nf6 e3 e6 Bxc4 c5 O-O a6 dxc5 Bxc5 Qxd8+ Kxd8'),
  line('slav-czech', 'Slav Defence, Czech Variation',
    'd4 d5 c4 c6 Nf3 Nf6 Nc3 dxc4 a4 Bf5 e3 e6 Bxc4 Bb4 O-O O-O Qe2'),
  line('semi-slav-meran', 'Semi-Slav Defence, Meran Variation',
    'd4 d5 c4 c6 Nf3 Nf6 Nc3 e6 e3 Nbd7 Bd3 dxc4 Bxc4 b5 Bd3 Bb7 O-O a6 e4 c5'),
  line('semi-slav-botvinnik', 'Semi-Slav Defence, Botvinnik Variation',
    'd4 d5 c4 c6 Nf3 Nf6 Nc3 e6 Bg5 dxc4 e4 b5 e5 h6 Bh4 g5 Nxg5 hxg5 Bxg5 Nbd7'),
  line('semi-slav-moscow', 'Semi-Slav Defence, Moscow Variation',
    'd4 d5 c4 c6 Nf3 Nf6 Nc3 e6 Bg5 h6 Bxf6 Qxf6 e3 Nd7 Bd3 dxc4 Bxc4 g6'),
  line('chigorin', 'Queen’s Gambit, Chigorin Defence',
    'd4 d5 c4 Nc6 Nf3 Bg4 cxd5 Bxf3 gxf3 Qxd5 e3 e5 Nc3 Bb4 Bd2 Bxc3'),
  line('albin', 'Albin Countergambit',
    'd4 d5 c4 e5 dxe5 d4 Nf3 Nc6 g3 Be6 Nbd2 Qd7 Bg2 O-O-O'),
  line('london', 'London System',
    'd4 d5 Bf4 Nf6 e3 e6 Nf3 c5 c3 Nc6 Nbd2 Bd6 Bg3 O-O Bd3'),
  line('colle', 'Colle System',
    'd4 d5 Nf3 Nf6 e3 e6 Bd3 c5 c3 Nc6 Nbd2 Bd6 O-O O-O dxc5 Bxc5 e4'),

  // ------------------------------------------------------------------ 1.d4 Nf6 and others
  line('kid-mar-del-plata', 'King’s Indian Defence, Classical, Mar del Plata Variation',
    'd4 Nf6 c4 g6 Nc3 Bg7 e4 d6 Nf3 O-O Be2 e5 O-O Nc6 d5 Ne7 Ne1 Nd7 Nd3 f5'),
  line('kid-saemisch', 'King’s Indian Defence, Sämisch Variation',
    'd4 Nf6 c4 g6 Nc3 Bg7 e4 d6 f3 O-O Be3 Nc6 Nge2 a6 Qd2 Rb8'),
  line('kid-fianchetto', 'King’s Indian Defence, Fianchetto Variation',
    'd4 Nf6 c4 g6 Nf3 Bg7 g3 O-O Bg2 d6 O-O Nbd7 Nc3 e5 e4 c6 h3'),
  line('kid-four-pawns', 'King’s Indian Defence, Four Pawns Attack',
    'd4 Nf6 c4 g6 Nc3 Bg7 e4 d6 f4 O-O Nf3 c5 d5 e6 Be2 exd5 cxd5'),
  line('kid-averbakh', 'King’s Indian Defence, Averbakh Variation',
    'd4 Nf6 c4 g6 Nc3 Bg7 e4 d6 Be2 O-O Bg5'),
  line('grunfeld-exchange', 'Grünfeld Defence, Exchange Variation',
    'd4 Nf6 c4 g6 Nc3 d5 cxd5 Nxd5 e4 Nxc3 bxc3 Bg7 Bc4 c5 Ne2 Nc6 Be3 O-O O-O'),
  line('grunfeld-russian', 'Grünfeld Defence, Russian Variation',
    'd4 Nf6 c4 g6 Nc3 d5 Nf3 Bg7 Qb3 dxc4 Qxc4 O-O e4 a6'),
  line('nimzo-rubinstein', 'Nimzo-Indian Defence, Rubinstein Variation',
    'd4 Nf6 c4 e6 Nc3 Bb4 e3 O-O Bd3 d5 Nf3 c5 O-O Nc6 a3 Bxc3 bxc3 dxc4 Bxc4 Qc7'),
  line('nimzo-classical', 'Nimzo-Indian Defence, Classical Variation',
    'd4 Nf6 c4 e6 Nc3 Bb4 Qc2 O-O a3 Bxc3+ Qxc3 b6 Bg5 Bb7'),
  line('queens-indian', 'Queen’s Indian Defence',
    'd4 Nf6 c4 e6 Nf3 b6 g3 Ba6 b3 Bb4+ Bd2 Be7 Bg2 c6 Bc3 d5'),
  line('bogo-indian', 'Bogo-Indian Defence',
    'd4 Nf6 c4 e6 Nf3 Bb4+ Bd2 Qe7 g3 Nc6 Nc3 Bxc3 Bxc3 Ne4'),
  line('catalan-open', 'Catalan Opening, Open Variation',
    'd4 Nf6 c4 e6 g3 d5 Bg2 Be7 Nf3 O-O O-O dxc4 Qc2 a6 Qxc4 b5 Qc2 Bb7'),
  line('modern-benoni', 'Modern Benoni, Classical Variation',
    'd4 Nf6 c4 c5 d5 e6 Nc3 exd5 cxd5 d6 e4 g6 Nf3 Bg7 Be2 O-O O-O Re8'),
  line('benko', 'Benko Gambit, Fully Accepted',
    'd4 Nf6 c4 c5 d5 b5 cxb5 a6 bxa6 Bxa6 Nc3 d6 e4 Bxf1 Kxf1 g6 g3 Bg7 Kg2 O-O'),
  line('budapest', 'Budapest Gambit',
    'd4 Nf6 c4 e5 dxe5 Ng4 Bf4 Nc6 Nf3 Bb4+ Nbd2 Qe7 e3 Ngxe5 Nxe5 Nxe5'),
  line('trompowsky', 'Trompowsky Attack',
    'd4 Nf6 Bg5 Ne4 Bf4 c5 f3 Qa5+ c3 Nf6'),
  line('dutch-leningrad', 'Dutch Defence, Leningrad Variation',
    'd4 f5 g3 Nf6 Bg2 g6 Nf3 Bg7 O-O O-O c4 d6 Nc3 Qe8'),
  line('dutch-stonewall', 'Dutch Defence, Stonewall Variation',
    'd4 f5 c4 Nf6 g3 e6 Bg2 d5 Nf3 c6 O-O Bd6'),

  // ------------------------------------------------------------------ 1.c4
  line('english-symmetrical', 'English Opening, Symmetrical Variation',
    'c4 c5 Nc3 Nc6 g3 g6 Bg2 Bg7 Nf3 Nf6 O-O O-O d4 cxd4 Nxd4'),
  line('english-hedgehog', 'English Opening, Symmetrical Variation, Hedgehog',
    'c4 c5 Nf3 Nf6 Nc3 e6 g3 b6 Bg2 Bb7 O-O Be7 d4 cxd4 Qxd4 d6'),
  line('english-four-knights', 'English Opening, Four Knights Variation',
    'c4 e5 Nc3 Nf6 Nf3 Nc6 g3 d5 cxd5 Nxd5 Bg2 Nb6 O-O Be7 d3 O-O'),
  line('english-botvinnik', 'English Opening, Botvinnik System',
    'c4 e5 Nc3 Nc6 g3 g6 Bg2 Bg7 d3 d6 e4'),

  // ------------------------------------------------------------------ 1.Nf3 and flank openings
  line('reti', 'Réti Opening',
    'Nf3 d5 c4 e6 g3 Nf6 Bg2 Be7 O-O O-O b3 c5 Bb2 Nc6 e3'),
  line('kings-indian-attack', 'King’s Indian Attack',
    'Nf3 d5 g3 Nf6 Bg2 c6 O-O Bg4 d3 Nbd7 Nbd2 e5 e4'),
  line('bird', 'Bird’s Opening',
    'f4 d5 Nf3 Nf6 e3 g6 b3 Bg7 Bb2 O-O Be2 c5 O-O Nc6'),
  line('bird-from', 'Bird’s Opening, From’s Gambit',
    'f4 e5 fxe5 d6 exd6 Bxd6 Nf3 g5'),
  line('nimzo-larsen', 'Nimzo-Larsen Attack',
    'b3 e5 Bb2 Nc6 e3 d5 Bb5 Bd6'),
];

const keyOf = fen => String(fen).trim().split(/\s+/).slice(0, 4).join(' ');
const BOOK = new Map();     // position key -> [san]
const LINES = [];           // bookLines()
let replayed = 0;           // OPENINGS[0 .. replayed) are in BOOK and LINES

// Replays the next line into BOOK and LINES; true while lines remain.
function step() {
  if (replayed >= OPENINGS.length) return false;
  const o = OPENINGS[replayed++];
  const c = new Chess();
  const moves = [];
  for (const san of o?.moves || []) {
    const k = keyOf(c.fen());
    let m = null;
    try { m = c.move(san); } catch { m = null; }
    if (!m) break;
    let list = BOOK.get(k);
    if (!list) BOOK.set(k, (list = []));
    if (!list.includes(m.san)) list.push(m.san);
    moves.push(m.san);
  }
  if (moves.length) LINES.push({ id: o.id, name: String(o.name || ''), moves, fen: c.fen() });
  return replayed < OPENINGS.length;
}

// A slice lasts as long as the browser's idle period (at most IDLE_MS), or SLICE_MS when it ran
// because the browser had no idle time for a while (or has no requestIdleCallback).
const SLICE_MS = 8, IDLE_MS = 30;
let warming = null;
export function bookReady() {
  if (replayed >= OPENINGS.length) return Promise.resolve();
  warming ||= new Promise(resolve => {
    const later = typeof requestIdleCallback === 'function'
      ? fn => requestIdleCallback(fn, { timeout: 100 }) : fn => setTimeout(fn, 0);
    const slice = idle => {
      const end = performance.now() + Math.min(IDLE_MS, Math.max(SLICE_MS, idle?.timeRemaining?.() || 0));
      while (step() && performance.now() < end) { /* next line */ }
      if (replayed < OPENINGS.length) later(slice); else resolve();
    };
    later(slice);
  });
  return warming;
}

export function bookLines() {
  while (step()) { /* finish the replay */ }
  return LINES;
}

export function bookMoves(fen) {
  if (typeof fen !== 'string' || !fen.trim()) return [];
  while (step()) { /* finish the replay */ }
  let key;
  try { key = keyOf(new Chess(fen).fen()); } catch { key = keyOf(fen); }
  const list = BOOK.get(key);
  return list ? list.slice() : [];
}
