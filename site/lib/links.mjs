// Links between pages. Everywhere in the site's sources they are written from the site's root:
// '/drills/square-colour/'. Here they become relative to the page, so the finished site works under
// any address: a domain of its own or a folder such as name.github.io/blindfold-chess-trainer/.
import { SECTIONS } from '../../src/views/learn.js';
import { pathOf } from '../../src/lib/routes.js';

export const rootOf = path => '../'.repeat(path.split('/').length - 1) || './';

// The app's own links are hashes: '#drills', or a section of the guide, '#knights'.
const VIEWS = ['home', 'learn', 'drills', 'puzzles', 'play', 'progress'];
function fromHash(hash) {
  const name = hash.slice(1);
  if (VIEWS.includes(name)) return '/' + pathOf({ view: name });
  if (SECTIONS.includes(name)) return '/' + pathOf({ view: 'learn', id: name });
  return null;
}

// Rewrites every href and src in the document. root: what '/' becomes on this page; exists(path):
// whether the site has that page or file. Throws for a link that leads nowhere.
export function relativeLinks(document, { path, root, exists }) {
  const out = [];
  for (const el of document.querySelectorAll('[href], [src]')) {
    const attr = el.hasAttribute('href') ? 'href' : 'src';
    let url = el.getAttribute(attr);
    if (url.startsWith('#') && el.tagName.toLowerCase() === 'a') {
      if (document.getElementById(url.slice(1))) continue;
      const to = fromHash(url);
      if (!to) throw new Error(`${path}: nothing on the page has the id of ${url}`);
      url = to;
    }
    if (!url.startsWith('/') || url.startsWith('//')) {
      if (/^(https?:|mailto:|data:|#)/.test(url)) { if (/^https?:/.test(url)) out.push(url); continue; }
      throw new Error(`${path}: write the link ${url} from the site's root`);
    }
    const [, to, tail] = url.match(/^\/([^?#]*)(.*)$/);
    if (!exists(to)) throw new Error(`${path}: ${url} is not a page or file of the site`);
    el.setAttribute(attr, (root + to || './') + tail);
  }
  return out;   // the links that leave the site
}
