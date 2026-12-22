// A drill's page. build-site.mjs writes one small entry per drill, so that a page loads its own
// drill only: import mod from '<drill>'; import { drill } from './drill.js'; drill('<id>', mod);
import * as drills from '../../src/views/drills.js';
import { boot } from './boot.js';

export function drill(id, mod) {
  drills.MODULES[id] = mod;
  boot('drills', drills, { id });
}
