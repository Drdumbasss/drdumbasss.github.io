// Illustration boards written in HTML (the guide, the website's page texts), drawn once and not
// interactive:
// <div class="static-board" data-fen="..." data-mode="pieces|dots|ghost|blank" data-orientation="white|black"
//      data-coords="true|false" data-marks="e4:hint,d5:target" data-arrows="g1-f3,f3-e5:alt" data-labels="e4:1,f6:2"
//      aria-label="..."></div>
// The board inside is the image and carries the name: the wrapper's aria-label moves to it (a board drawn again
// later, e.g. by the guide, finds its name in boardNames).
import { Board } from './board.js';
import { $$ } from './ui.js';

const boardNames = new WeakMap();
export function renderStaticBoards(root = document) {
  for (const el of $$('.static-board:not([data-ready])', root)) {
    el.dataset.ready = '1';
    if (el.hasAttribute('aria-label')) { boardNames.set(el, el.getAttribute('aria-label')); el.removeAttribute('aria-label'); }
    const b = new Board(el, {
      orientation: el.dataset.orientation || 'white',
      coords: el.dataset.coords !== 'false',
      mode: el.dataset.mode || 'pieces',
      label: boardNames.get(el) || 'Illustration board',
    });
    b.setPosition(el.dataset.fen || '8/8/8/8/8/8/8/8');
    for (const m of (el.dataset.marks || '').split(',').filter(Boolean)) { const [sq, cls] = m.split(':'); b.mark(sq.trim(), (cls || 'hint').trim()); }
    if (el.dataset.arrows) b.setArrows(el.dataset.arrows.split(',').filter(Boolean).map(a => { const [mv, cls] = a.split(':'); const [f, t] = mv.trim().split('-'); return [f, t, cls]; }));
    if (el.dataset.labels) b.setLabels(Object.fromEntries(el.dataset.labels.split(',').filter(Boolean).map(x => x.split(':').map(s => s.trim()))));
  }
}
