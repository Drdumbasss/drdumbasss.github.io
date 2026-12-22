// All drill modules by id, for the single-page app (main.js puts them in drills.js's MODULES).
// A drill page of the website loads only its own module (site/boot/drill.js).
import findSquare from './find-square.js';
import nameSquare from './name-square.js';
import squareColor from './square-color.js';
import sameDiagonal from './same-diagonal.js';
import diagonalEnd from './diagonal-end.js';
import knightJump from './knight-jump.js';
import knightDistance from './knight-distance.js';
import knightRoute from './knight-route.js';
import lineOfSight from './line-of-sight.js';
import moveMemory from './move-memory.js';
import recall from './recall.js';

export default {
  'find-square': findSquare, 'name-square': nameSquare, 'square-color': squareColor,
  'same-diagonal': sameDiagonal, 'diagonal-end': diagonalEnd, 'knight-jump': knightJump,
  'knight-distance': knightDistance, 'knight-route': knightRoute, 'line-of-sight': lineOfSight,
  'move-memory': moveMemory, recall,
};
