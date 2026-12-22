// Starts a page of the website. The page already holds what its view draws for a new visitor
// (site/lib/render.mjs); here the same view takes it over with the visitor's own progress. A page
// has one view, and every other screen is a page with its own address.
import { store } from '../../src/lib/store.js';
import { speech } from '../../src/lib/speech.js';
import { useLinks } from '../../src/lib/links.js';
import { pathOf } from '../../src/lib/routes.js';
import { footerNote } from '../../src/lib/store-note.js';

const root = document.documentElement.dataset.root;   // the way to the site's root: './', '../../'
const address = go => root + pathOf(go);

// view: a module of src/views; params: what to show on it, as for the view's show(). task(), where the
// page asks something from the start: a text that names it.
export function boot(name, view, params = {}, task = () => '') {
  const asked = task();
  const box = window.typed && document.getElementById(window.typed), typed = box?.value;
  useLinks(address);
  try { store.load(); } catch (e) { console.error('Saved progress could not be loaded:', e); }   // the page still works, from empty progress
  const voice = () => { speech.enabled = store.prefs.voice !== false; speech.rate = store.prefs.voiceRate || 1; };
  voice();
  const ctx = { store, speech, view: name, go: (to, more) => { location.href = address({ view: to, ...more }); } };
  for (const el of document.querySelectorAll('[data-redraw]')) el.replaceChildren();   // boards: drawn again, to be live
  view.init(ctx);
  view.show({ ...params, still: true });
  footerNote(store);
  store.onChange(() => footerNote(store));

  // What was typed and pressed while the scripts were still loading (document.mjs remembers it)
  // counts now, unless the visitor's own progress has brought up another task.
  window.booted = true;
  document.getElementById('load-note')?.replaceChildren();
  if (task() === asked) {
    if (typed) box.value = typed;
    if (window.tapped) document.getElementById(window.tapped)?.click();
  }

  // Back and Forward can bring a page back exactly as it was left: stopped, and without what other
  // pages have saved since.
  addEventListener('pagehide', () => view.hide());
  addEventListener('pageshow', e => {
    if (!e.persisted) return;
    store.refresh();
    voice();
    view.show({ ...params, still: true, back: true });
  });
}
