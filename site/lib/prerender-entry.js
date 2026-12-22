// Bundled by site/lib/render.mjs and run at build time, once per page, on that page's document in a
// minimal stand-in for a browser. It draws what the scripts would draw for someone who has never
// been here, so that the page's HTML is complete before any script runs. `__out` comes from there.
import { store } from '../../src/lib/store.js';
import { speech } from '../../src/lib/speech.js';
import { useLinks } from '../../src/lib/links.js';
import { pathOf } from '../../src/lib/routes.js';
import { labelStackedTables } from '../../src/lib/stack-tables.js';
import { MODULES } from '../../src/views/drills.js';
import drillModules from '../../src/drills/index.js';
import { fillText } from '../../src/views/learn.js';
import * as home from '../../src/views/home.js';
import * as drills from '../../src/views/drills.js';
import * as puzzles from '../../src/views/puzzles.js';
import * as play from '../../src/views/play.js';
import * as progress from '../../src/views/progress.js';

const VIEWS = { home, drills, puzzles, play, progress };
Object.assign(MODULES, drillModules);
useLinks(go => '/' + pathOf(go));   // links.mjs makes them relative to the page

__out.view = (name, params) => {
  store.load();
  const ctx = { store, speech, get view() { return name; }, go() { throw new Error(`${name} left its page while it was drawn`); } };
  VIEWS[name].init(ctx);
  VIEWS[name].show({ ...params, still: true });
};
__out.fill = el => { fillText(el); labelStackedTables(el); };
