// Board component: an 8x8 grid that draws pieces from the SVG sprite (#pc-wK ... #pc-bP).
// It knows nothing about chess rules; views decide what clicks mean.
//
//   const b = new Board(containerEl, { orientation: 'white', coords: true, mode: 'pieces', onSquare: sq => ... });
//   b.setPosition(fenOrPlacementOrMap); b.setMode('pieces' | 'dots' | 'ghost' | 'blank');
//   b.mark(['e2','e4'], 'last'); b.clearMarks('last'); b.flash('e4', 'good');
//   b.setArrows([['g1','f3'], ['f3','e5','alt']]); b.setLabels({ e4: '1' });
//   b.setVeil(true | 'Board hidden'); await b.peek(3000);
//
// Accessibility: the board is one image (role="img") named by the `label` option (a view may also
// set `b.el`'s aria-label); its squares are hidden from assistive technology. Its description
// (aria-describedby) says what the board draws, read from the squares themselves (so also after a
// view edits them): the pieces in words (describePosition) when they are shown, nothing in the blind
// modes (dots, ghost, blank) and only the veil's text while veiled. It never says more than the
// board shows, and a label must not either. `describe: false` leaves the description out.
import { SQUARES, FILES, isLight, fileIdx, rankIdx } from './squares.js';

export const PIECE_NAMES = { k: 'king', q: 'queen', r: 'rook', b: 'bishop', n: 'knight', p: 'pawn' };
const PLURAL_NAMES = { k: 'kings', q: 'queens', r: 'rooks', b: 'bishops', n: 'knights', p: 'pawns' };
const listWords = a => (a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`);

// { e1:'wK', a1:'wR', h1:'wR', e8:'bK' } -> 'White: king e1, rooks a1 and h1. Black: king e8.' ('' for no pieces).
// The words of movetext's positionToText(), without the side to move; a side with no pieces is left out.
export function describePosition(map) {
  const out = [];
  for (const [c, side] of [['w', 'White'], ['b', 'Black']]) {
    const groups = [];
    for (const t of 'kqrbnp') {
      const sqs = SQUARES.filter(sq => map?.[sq] === c + t.toUpperCase()).sort((a, b) => fileIdx(a) - fileIdx(b) || rankIdx(a) - rankIdx(b));
      if (sqs.length) groups.push(`${(sqs.length > 1 ? PLURAL_NAMES : PIECE_NAMES)[t]} ${listWords(sqs)}`);
    }
    if (groups.length) out.push(`${side}: ${groups.join(', ')}.`);
  }
  return out.join(' ');
}

// 'rnbqkbnr/pppppppp/8/...' (or a full FEN) -> { a8: 'bR', ..., e1: 'wK' }
export function fenToMap(fen) {
  const map = {};
  const rows = String(fen).trim().split(/\s+/)[0].split('/');
  if (rows.length !== 8) return map;
  rows.forEach((row, i) => {
    let f = 0;
    const r = 7 - i;
    for (const ch of row) {
      if (/\d/.test(ch)) { f += +ch; continue; }
      if (f < 8) map[FILES[f] + (r + 1)] = (ch === ch.toUpperCase() ? 'w' : 'b') + ch.toUpperCase();
      f++;
    }
  });
  return map;
}

// { e4: 'wP', ... } -> placement string 'rnbqkbnr/...'
export function mapToPlacement(map) {
  const rows = [];
  for (let r = 7; r >= 0; r--) {
    let row = '', empty = 0;
    for (let f = 0; f < 8; f++) {
      const p = map[FILES[f] + (r + 1)];
      if (!p) { empty++; continue; }
      if (empty) { row += empty; empty = 0; }
      row += p[0] === 'w' ? p[1].toUpperCase() : p[1].toLowerCase();
    }
    if (empty) row += empty;
    rows.push(row);
  }
  return rows.join('/');
}

const pieceSvg = code => `<svg class="pc" viewBox="0 0 800 800" aria-hidden="true"><use href="#pc-${code}"/></svg>`;

export class Board {
  constructor(container, opts = {}) {
    this.opts = { orientation: 'white', coords: true, mode: 'pieces', onSquare: null, label: 'Chessboard', describe: true, ...opts };
    this.map = {};
    this.marks = {};          // sq -> Set of classes
    this.labels = {};         // sq -> text
    this.arrows = [];         // [from, to, cls]  cls: '' | 'alt' | 'good' | 'bad'
    this.uid = 'bd' + (Board.count = (Board.count || 0) + 1);
    this.el = document.createElement('div');
    this.el.className = 'board';
    this.el.setAttribute('role', 'img');
    this.el.setAttribute('aria-label', this.opts.label);
    this.grid = document.createElement('div');
    this.grid.className = 'board-grid';
    this.grid.setAttribute('aria-hidden', 'true');
    this.svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    this.svg.setAttribute('class', 'board-arrows');
    this.svg.setAttribute('viewBox', '0 0 8 8');
    this.svg.setAttribute('aria-hidden', 'true');
    this.veil = document.createElement('div');
    this.veil.className = 'board-veil';
    this.veil.setAttribute('aria-hidden', 'true');
    this.veil.hidden = true;
    this.veil.innerHTML = '<div class="band"><span></span></div>';
    this.desc = document.createElement('span');   // the description: hidden, read through aria-describedby
    this.desc.id = this.uid + '-desc';
    this.desc.hidden = true;
    this.el.append(this.grid, this.svg, this.veil, this.desc);
    this.sqEls = {};
    for (const sq of SQUARES) {
      const d = document.createElement('div');
      d.className = 'sq ' + (isLight(sq) ? 'l' : 'd');
      d.dataset.sq = sq;
      this.sqEls[sq] = d;
    }
    this._onClick = e => {
      const s = e.target.closest?.('.sq');
      if (s && this.opts.onSquare) this.opts.onSquare(s.dataset.sq, e);
    };
    this.el.addEventListener('click', this._onClick);
    this.el.classList.toggle('clickable', !!this.opts.onSquare);
    this._layout();
    this.render();
    // A view may change what a square shows (home's hero turns pieces into dots): describe it again.
    if (typeof MutationObserver === 'function') {
      this._watch = new MutationObserver(() => this._describe());
      this._watch.observe(this.grid, { childList: true, subtree: true });
    }
    if (container) container.appendChild(this.el);
  }

  // ----- configuration -----
  setOrientation(color) { this.opts.orientation = color === 'black' || color === 'b' ? 'black' : 'white'; this._layout(); this.render(); return this; }
  flip() { return this.setOrientation(this.opts.orientation === 'white' ? 'black' : 'white'); }
  get orientation() { return this.opts.orientation; }
  setCoords(on) { this.opts.coords = !!on; this.render(); return this; }
  setMode(mode) { this.opts.mode = mode; this.el.dataset.mode = mode; this.render(); return this; }
  get mode() { return this.opts.mode; }
  setOnSquare(fn) { this.opts.onSquare = fn; this.el.classList.toggle('clickable', !!fn); return this; }

  // ----- content -----
  setPosition(pos) {
    this.map = typeof pos === 'string' ? fenToMap(pos) : { ...(pos || {}) };
    this.render();
    return this;
  }
  get position() { return { ...this.map }; }
  put(sq, code) { if (code) this.map[sq] = code; else delete this.map[sq]; this._renderSq(sq); this._describe(); return this; }

  mark(squares, cls) {
    for (const sq of [].concat(squares || [])) {
      if (!this.sqEls[sq]) continue;
      (this.marks[sq] ||= new Set()).add(cls);
      this.sqEls[sq].classList.add('m-' + cls);
    }
    return this;
  }
  unmark(squares, cls) {
    for (const sq of [].concat(squares || [])) {
      this.marks[sq]?.delete(cls);
      this.sqEls[sq]?.classList.remove('m-' + cls);
    }
    return this;
  }
  clearMarks(cls) {
    for (const sq of SQUARES) {
      if (!this.marks[sq]) continue;
      if (cls) { this.marks[sq].delete(cls); this.sqEls[sq].classList.remove('m-' + cls); }
      else { for (const c of this.marks[sq]) this.sqEls[sq].classList.remove('m-' + c); this.marks[sq].clear(); }
    }
    return this;
  }
  flash(squares, cls = 'good', ms = 650) {
    this.mark(squares, cls);
    setTimeout(() => this.unmark(squares, cls), ms);
    return this;
  }
  setLastMove(from, to) { this.clearMarks('last'); if (from && to) this.mark([from, to], 'last'); return this; }

  setLabels(labels) { this.labels = { ...(labels || {}) }; this.render(); return this; }
  setArrows(list) {
    this.arrows = (list || []).filter(a => a && a[0] && a[1]);
    this.el.classList.toggle('arrowed', this.arrows.length > 0);   // base.css: labels then get a badge
    this._drawArrows();
    return this;
  }

  // Hide the whole board behind the red blindfold band. text=false/null removes it.
  setVeil(text) {
    this.veil.hidden = !text;
    this.veil.querySelector('span').textContent = typeof text === 'string' ? text : 'Board hidden';
    this.el.classList.toggle('veiled', !!text);
    this._describe();
    return this;
  }
  get veiled() { return !this.veil.hidden; }

  // Temporarily show the full position (pieces, no veil), then restore. Resolves when restored.
  peek(ms = 3000) {
    const mode = this.opts.mode, veil = this.veiled ? this.veil.querySelector('span').textContent : null;
    clearTimeout(this._peekT);
    this.setVeil(null); this.setMode('pieces'); this.el.classList.add('peeking');
    return new Promise(res => {
      this._peekT = setTimeout(() => {
        this.el.classList.remove('peeking'); this.setMode(mode); if (veil) this.setVeil(veil); res();
      }, ms);
    });
  }

  destroy() { clearTimeout(this._peekT); this._watch?.disconnect(); this.el.removeEventListener('click', this._onClick); this.el.remove(); }

  // ----- internals -----
  _layout() {
    const order = this.opts.orientation === 'white'
      ? [...SQUARES].sort((a, b) => rankIdx(b) - rankIdx(a) || fileIdx(a) - fileIdx(b))
      : [...SQUARES].sort((a, b) => rankIdx(a) - rankIdx(b) || fileIdx(b) - fileIdx(a));
    this.grid.replaceChildren(...order.map(sq => this.sqEls[sq]));
    this.el.dataset.orientation = this.opts.orientation;
    this._drawArrows();
  }

  render() {
    this.el.dataset.mode = this.opts.mode;
    for (const sq of SQUARES) this._renderSq(sq);
    this._describe();
    if (this.arrows.length) this._drawArrows();
  }

  // The pieces drawn on the squares now, read from the squares (not the position: a view may have
  // changed them); none while the veil covers the board.
  _drawn() {
    const map = {};
    if (this.veiled) return map;
    for (const sq of SQUARES) {
      const m = /^#pc-([wb][KQRBNP])$/.exec(this.sqEls[sq].querySelector('.pc use')?.getAttribute('href') || '');
      if (m) map[sq] = m[1];
    }
    return map;
  }

  _describe() {
    if (!this.desc) return;
    const text = !this.opts.describe ? '' : this.veiled ? this.veil.querySelector('span').textContent : describePosition(this._drawn());
    if (this.desc.textContent !== text) this.desc.textContent = text;
    if (text) this.el.setAttribute('aria-describedby', this.desc.id);
    else this.el.removeAttribute('aria-describedby');
  }

  _renderSq(sq) {
    const d = this.sqEls[sq];
    const white = this.opts.orientation === 'white';
    let html = '';
    if (this.opts.coords) {
      if (fileIdx(sq) === (white ? 0 : 7)) html += `<span class="co rk">${sq[1]}</span>`;
      if (rankIdx(sq) === (white ? 0 : 7)) html += `<span class="co fl">${sq[0]}</span>`;
    }
    const p = this.map[sq];
    const mode = this.opts.mode;
    if (p) {
      if (mode === 'pieces') html += pieceSvg(p);
      else if (mode === 'dots') html += `<span class="dot ${p[0]}"></span>`;
      else if (mode === 'ghost') html += '<span class="dot g"></span>';
    }
    if (this.labels[sq] != null) html += `<span class="lbl">${String(this.labels[sq]).replace(/[<>&"]/g, '')}</span>`;
    d.innerHTML = html;
  }

  _center(sq) {
    const white = this.opts.orientation === 'white';
    const x = (white ? fileIdx(sq) : 7 - fileIdx(sq)) + 0.5;
    const y = (white ? 7 - rankIdx(sq) : rankIdx(sq)) + 0.5;
    return [x, y];
  }

  _drawArrows() {
    if (!this.svg) return;
    const kinds = ['', 'alt', 'good', 'bad'];
    const parts = ['<defs>' + kinds.map(k => `<marker id="${this.uid}-ah${k}" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="2.6" markerHeight="2.6" orient="auto-start-reverse"><path class="ah ${k}" d="M0 0 L10 5 L0 10 z"></path></marker>`).join('') + '</defs>'];
    for (const [from, to, cls = ''] of this.arrows) {
      const [x1, y1] = this._center(from), [x2, y2] = this._center(to);
      const len = Math.hypot(x2 - x1, y2 - y1) || 1;
      const ex = x2 - ((x2 - x1) / len) * 0.32, ey = y2 - ((y2 - y1) / len) * 0.32;
      // from a square with a piece or a dot on it, the arrow starts at its edge, so that it does not cover it
      const gap = this.map[from] ? { pieces: 0.38, dots: 0.28, ghost: 0.28 }[this.opts.mode] || 0 : 0;
      const sx = x1 + ((x2 - x1) / len) * gap, sy = y1 + ((y2 - y1) / len) * gap;
      const k = kinds.includes(cls) ? cls : '';
      parts.push(`<line class="arrow ${k}" x1="${sx.toFixed(3)}" y1="${sy.toFixed(3)}" x2="${ex.toFixed(3)}" y2="${ey.toFixed(3)}" marker-end="url(#${this.uid}-ah${k})"></line>`);
    }
    this.svg.innerHTML = parts.join('');
  }
}
