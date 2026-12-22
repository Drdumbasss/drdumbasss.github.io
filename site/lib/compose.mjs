// Puts together the inside of <main> for each type of page, from the views' own markup
// (src/content/*.html), the guide's sections and the page texts (site/text/). The views then draw
// into it (render.mjs), as they do in the app.
import fs from 'node:fs';
import { parseHTML } from 'linkedom';
import { PAGES, COURSE } from '../pages.mjs';
import { escape, crumbsOf, relatedOf } from './document.mjs';
import { SECTIONS } from '../../src/views/learn.js';
import { pathOf } from '../../src/lib/routes.js';
import { positionToText, sanToWords } from '../../src/lib/movetext.js';
import { numberedLine } from '../../src/views/puzzle-logic.js';
import PUZZLES from '../../src/data/puzzles.json' with { type: 'json' };

const read = rel => fs.readFileSync(new URL('../../' + rel, import.meta.url), 'utf8');
const doc = html => parseHTML(`<!DOCTYPE html><html><body>${html}</body></html>`).document;
const q = (d, sel) => { const el = d.querySelector(sel); if (!el) throw new Error(`compose: no ${sel}`); return el; };
const inner = d => d.body.innerHTML;

// ------------------------------------------------------------------------------ parts

const crumbs = page => {
  const c = crumbsOf(page);
  return c.length < 2 ? '' : `<nav class="wrap crumbs" aria-label="Breadcrumb"><ol>${c.map((x, i) =>
    `<li>${i < c.length - 1 ? `<a href="/${x.path}">${escape(x.name)}</a>` : `<span aria-current="page">${escape(x.name)}</span>`}</li>`).join('')}</ol></nav>`;
};

const card = (p, kind = '') => `<li><a class="page-card" href="/${p.path}">${kind ? `<span class="page-card-kind">${kind}</span>` : ''}<span class="page-card-name">${escape(p.name)}</span><span class="page-card-sum">${escape(p.summary)}</span></a></li>`;

const more = page => {
  const rel = relatedOf(page, COURSE);
  return rel.length ? `<nav class="wrap more" aria-label="Where to go next"><ul class="page-cards">${rel.map(r => card(r.page, r.kind)).join('')}</ul></nav>` : '';
};

const noscript = (text = 'The interactive part of this page needs JavaScript, which is switched off in your browser. The text works without it.') => `<noscript><p class="wrap noscript">${text}</p></noscript><div class="wrap" id="load-note" role="status"></div>`;   // load-note: document.mjs, EARLY

// Directives in a page text:
//   <!-- @pages chapter -->     cards that link to every other page of a type
//   <!-- @puzzle mate1/id -->   a puzzle in words, with its answer behind a click
//   <!-- @contact -->           who runs the site and how to reach them, if site/config.json says
export function directives(text, site = {}, page = null) {
  return text
    .replace(/<!-- @contact -->/g, () => contact(site))
    .replace(/<!-- @pages (\w+) -->/g, (m, type) => {
      const pages = PAGES.filter(p => p.type === type && p !== page);
      if (!pages.length) throw new Error(`${m}: no such pages`);
      return `<ul class="page-cards">${pages.map(p => card(p)).join('')}</ul>`;
    })
    .replace(/<!-- @puzzle (\w+)\/([\w-]+) -->/g, (m, set, id) => {
      const p = PUZZLES.sets[set]?.find(x => x.id === id);
      if (!p) throw new Error(`${m}: no such puzzle`);
      return puzzle(p);
    })
    .replace(/<!-- @\w[\s\S]*?-->/g, m => { throw new Error(`unknown directive ${m}`); });
}

function contact({ author, contact: given }) {
  const to = String(given || '').trim().replace(/^mailto:/i, '');
  const mail = /^[^\s/@]+@[^\s/@]+\.[^\s/@]+$/.test(to), web = /^https?:\/\/[^\s/]+\.[^\s/]+(\/\S*)?$/.test(to);
  if (to && !mail && !web) throw new Error(`site/config.json: “contact” has to be an e-mail address or a web address that begins with https://, but is ${given}`);
  const link = to && `<a href="${escape(mail ? 'mailto:' + to : to)}"${web ? ' rel="noreferrer"' : ''}>${escape(to.replace(/^https?:\/\//, '').replace(/\/$/, ''))}</a>`;
  if (author) return `<p>This site is run by ${escape(author)}${link ? ` (${link})` : ''}.</p>`;
  return link ? `<p>Questions and corrections: ${link}.</p>` : '';
}

// The puzzle as the app gives it: the position in words, or the moves that lead to it.
const GOAL = { mate1: 'mate in one', mate2: 'mate in two', mate3: 'mate in three', win: 'find the winning move' };
function puzzle(p) {
  const { words, toMove } = positionToText(p.fen);
  const given = p.moves
    ? `<span class="notation">${p.moves.map((m, i) => (i % 2 ? m : `${i / 2 + 1}.${m}`)).join(' ')}</span>`
    : escape(words.replace(/ (White|Black) to move\.$/, ''));
  const mine = p.line.filter((san, i) => !(i % 2)).map(sanToWords).join(', then ');
  return `<div class="ln-example page-puzzle"><p>${given}</p><p><b>${toMove} to move: ${GOAL[p.goal]}.</b></p>
<details><summary>Show the answer</summary><p><span class="notation">${escape(p.line.length > 1 ? numberedLine(p.fen, p.line) : p.line[0])}</span>, in words: ${escape(mine)}.${p.note ? ` ${escape(p.note)}` : ''}</p></details></div>`;
}

let site = {};   // site/config.json, for the page being put together
const textOf = page => directives(read(`site/text/${page.text}`), site, page);
const article = page => `<div class="guide page-text"><div class="wrap ln-body">${textOf(page)}</div></div>`;
const head = page => `<div class="wrap ln-head"><h1>${escape(page.h1)}</h1>${page.lede ? `<p class="ln-lede">${escape(page.lede)}</p>` : ''}</div>`;

const view = (name, html) => `<section class="view" id="v-${name}">${html}</section><span id="tool-read" hidden></span>`;   // tool-read: document.mjs

// ------------------------------------------------------------------------------ types

const TYPES = {
  home(page) {
    const d = doc(read('src/content/home.html'));
    q(d, 'h1').textContent = page.h1;
    const b = q(d, '#home-continue'), a = d.createElement('a');   // a link here (home.js gives it its address)
    a.className = b.className;
    a.id = b.id;
    b.replaceWith(a);
    return view('home', inner(d)) + article(page);
  },

  guide: page => crumbs(page) + `<div class="guide page-text">${head(page)}<div class="wrap ln-body">${textOf(page)}</div></div>`,

  chapter(page) {
    const d = doc(read('src/content/learn.html'));
    const section = q(d, `.ln-sec#${page.id}`);
    const toc = q(d, '#ln-toc');
    toc.removeAttribute('id');
    toc.setAttribute('aria-label', 'Guide chapters');
    for (const a of toc.querySelectorAll('a')) {
      const id = a.getAttribute('href').slice(1);
      if (!SECTIONS.includes(id)) throw new Error(`guide links: ${id}`);
      a.setAttribute('href', '/' + pathOf({ view: 'learn', id }));
      if (id === page.id) a.setAttribute('aria-current', 'page');
    }
    // on a narrow screen the row starts at the chapter being read
    const start = `<script>(function(a){a.parentNode.scrollLeft=a.offsetLeft-24})(document.querySelector('.ln-toc [aria-current]'))</script>`;
    return crumbs(page) + `<article class="guide">${head(page)}${toc.outerHTML}${start}<div class="wrap ln-body">${section.outerHTML}</div></article>` + more(page);
  },

  drills(page) {
    const d = doc(read('src/content/drills.html'));
    q(d, 'h1').textContent = page.h1;
    q(d, '.dr-lead').textContent = page.lede;
    return crumbs(page) + view('drills', q(d, '#dr-picker').outerHTML) + article(page);
  },

  drill(page) {
    const d = doc(read('src/content/drills.html'));
    const runner = q(d, '#dr-runner');
    runner.removeAttribute('hidden');
    q(d, '#dr-back').remove();   // the breadcrumb leads back
    q(d, '#dr-name').textContent = page.h1;
    for (const el of d.querySelectorAll('[data-only=app]')) el.remove();
    return crumbs(page) + noscript() + view('drills', runner.outerHTML) + article(page) + more(page);
  },

  puzzles(page) {
    const d = doc(read('src/content/puzzles.html'));
    q(d, 'h1').textContent = page.h1;
    q(d, '.pz-lead').textContent = page.lede;
    return crumbs(page) + view('puzzles', q(d, '#pz-sets').outerHTML) + article(page);
  },

  set(page) {
    const d = doc(read('src/content/puzzles.html'));
    const set = q(d, '#pz-set');
    set.removeAttribute('hidden');
    q(d, '#pz-back').remove();
    const h1 = q(d, '#pz-title'), h2 = d.createElement('h2');   // the page's heading is the set's name
    for (const { name, value } of [...h1.attributes]) h2.setAttribute(name, value);
    h1.replaceWith(h2);
    set.insertAdjacentHTML('afterbegin', `<div class="set-head"><h1>${escape(page.h1)}</h1><p class="muted">${escape(page.summary)}</p></div>`);
    return crumbs(page) + noscript() + view('puzzles', set.outerHTML) + article(page) + more(page);
  },

  play(page) {
    const d = doc(read('src/content/play.html'));
    q(d, '.play-intro h1').textContent = page.h1;
    q(d, '.play-intro p').textContent = page.type === 'endgame' ? page.summary : page.lede;
    const mode = PAGES.filter(p => p.nav === 'play').map(p =>
      `<a href="/${p.path}"${p === page ? ' aria-current="page"' : ''}>${p.id === 'game' ? 'Game' : escape(p.name)}</a>`).join('');
    q(d, '#play-mode').outerHTML = `<nav class="seg play-mode" aria-label="What to play">${mode}</nav>`;
    if (page.type === 'endgame') {
      q(d, '#play-game-opts').remove();
      q(d, '#play-end-opts').outerHTML = `<p class="play-end-status" data-status="${page.id}"></p>`;   // 'Solved'
    } else {
      q(d, '#play-end-opts').remove();
    }
    const h1 = q(d, '#play-title'), h2 = d.createElement('h2');
    for (const { name, value } of [...h1.attributes]) h2.setAttribute(name, value);
    h2.textContent = h1.textContent;
    h1.replaceWith(h2);
    return crumbs(page) + noscript() + view('play', inner(d)) + article(page) + more(page);
  },
  endgame: page => TYPES.play(page),

  progress(page) {
    return crumbs(page) + noscript('This page needs JavaScript to show what you have practised. It is switched off in your browser.') + view('progress', read('src/content/progress.html'));
  },

  text: page => crumbs(page) + `<div class="guide page-text">${head(page)}<div class="wrap ln-body">${textOf(page)}</div></div>`,
};

export function mainOf(page, config = {}) {
  site = config;
  return TYPES[page.type](page);
}

// ------------------------------------------------------------------------------ after the views have drawn

// What a view draws on each type of page: [name, params for show()].
export function viewOf(page) {
  switch (page.type) {
    case 'home': return ['home', {}];
    case 'drills': return ['drills', {}];
    case 'drill': return ['drills', { id: page.id }];
    case 'puzzles': return ['puzzles', {}];
    case 'set': return ['puzzles', { id: page.id }];
    case 'play': return ['play', { mode: 'game' }];
    case 'endgame': return ['play', { id: page.id }];
    case 'progress': return ['progress', {}];
    default: return null;
  }
}

// Buttons and links into the app (data-go, in the guide and the page texts) become links.
export function linkGo(document) {
  for (const el of document.querySelectorAll('[data-go]')) {
    const { go, id, mode } = el.dataset;
    const a = document.createElement('a');
    for (const { name, value } of [...el.attributes]) if (!/^(data-(go|id|mode)|type|href)$/.test(name)) a.setAttribute(name, value);
    a.setAttribute('href', '/' + pathOf({ view: go, id, mode }));
    a.innerHTML = el.innerHTML;
    el.replaceWith(a);
  }
}

// “h-pawn” and “d-file” do not break at the hyphen, nor does a diagonal or a knight's route such as
// “b1–c3–d5–f6–g8” (of up to five squares, so that it fits on a phone).
export function keepTogether(document) {
  const NAME = /\b([a-h]-(?:files?|pawns?|knights?|bishops?|rooks?)|(?<!–)[a-h][1-8](?:–[a-h][1-8]){1,4}(?!–))\b/;
  const walk = el => {
    for (const n of [...el.childNodes]) {
      if (n.nodeType === 1) walk(n);
      else if (n.nodeType === 3 && NAME.test(n.data)) {
        n.replaceWith(...n.data.split(NAME).map((t, i) => {
          if (!(i % 2)) return document.createTextNode(t);
          const span = document.createElement('span');
          span.className = 'nb';
          span.textContent = t;
          return span;
        }));
      }
    }
  };
  for (const body of document.querySelectorAll('.ln-body')) walk(body);
}

// Questions and answers for the structured data: every h3 in an element with data-faq, and what
// follows it.
export function questionsOf(document) {
  const out = [];
  for (const h of document.querySelectorAll('[data-faq] h3')) {
    const parts = [];
    for (let el = h.nextElementSibling; el && el.tagName !== 'H3'; el = el.nextElementSibling) parts.push(el.textContent.replace(/\s+/g, ' ').trim());
    out.push({ q: h.textContent.trim(), a: parts.join(' ') });
  }
  return out;
}

// Attributes that only checks and the app use.
const BUILD_ONLY = ['data-claim', 'data-position', 'data-line', 'data-moves', 'data-target', 'data-min', 'data-ready', 'data-faq', 'data-fen', 'data-mode', 'data-marks',
  'data-arrows', 'data-labels', 'data-knight-from', 'data-orientation', 'data-coords'];

// Leaves what the browser needs. Boards that the script draws again are emptied or marked: a board
// that is hidden at first is not worth its weight, and a drawn one would not react.
export function tidy(document) {
  document.querySelector('.toasts')?.remove();
  const dock = document.getElementById('dr-dock');
  if (dock) { document.getElementById('dr-play').append(dock); document.getElementById('dr-mounts').replaceChildren(); }
  for (const id of ['pz-board', 'pz-peek-board', 'play-board']) document.getElementById(id)?.replaceChildren();
  for (const id of ['home-board', 'play-preview']) document.getElementById(id)?.setAttribute('data-redraw', '');
  // the views number their boards from 1 again when they start: other names for the ones drawn here
  const rename = s => s.replace(/\bbd(\d+)/g, 'pre$1');
  for (const el of document.querySelectorAll('main [id^=bd], main [aria-describedby*=bd], main [marker-end*=bd]')) {
    for (const a of ['id', 'aria-describedby', 'marker-end']) if (el.hasAttribute(a)) el.setAttribute(a, rename(el.getAttribute(a)));
  }
  for (const board of document.querySelectorAll('.static-board')) for (const a of BUILD_ONLY) board.removeAttribute(a);
  for (const a of BUILD_ONLY) {
    if (['data-mode', 'data-marks'].includes(a)) continue;   // the views use these names too
    for (const el of document.querySelectorAll(`.guide [${a}]`)) el.removeAttribute(a);
  }
  for (const h of document.querySelectorAll('.guide h2[tabindex]')) h.removeAttribute('tabindex');   // the guide view focuses them; a page does not
}
