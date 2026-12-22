// The page of all puzzle sets, and the page of one set (<main data-id="mate1">).
import * as puzzles from '../../src/views/puzzles.js';
import { boot } from './boot.js';

// After a reload or Back, a page comes back with the puzzle that was open on it and the moves played in it.
// (A phone also loads a page again when it had to put it away.)
const LEFT = `bct.puzzle ${location.pathname}`;
if (document.wasDiscarded || ['reload', 'back_forward'].includes(performance.getEntriesByType('navigation')[0]?.type)) {
  try {
    const left = JSON.parse(sessionStorage.getItem(LEFT));
    if (left?.id && !left.over) puzzles.restore(left);
  } catch { /* the first unsolved puzzle, as on any other visit */ }
}

// Someone who has solved the first puzzles gets the next one instead: a move typed for the first does not fit it.
boot('puzzles', puzzles, { id: document.getElementById('main').dataset.id }, () => document.getElementById('pz-title')?.textContent);

const keep = () => { try { sessionStorage.setItem(LEFT, JSON.stringify(puzzles.snapshot())); } catch { /* nothing can be stored here */ } };
addEventListener('pagehide', keep);
document.addEventListener('visibilitychange', keep);   // a phone that puts the page away sends no pagehide
