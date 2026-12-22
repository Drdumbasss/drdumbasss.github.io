import * as progress from '../../src/views/progress.js';
import { labelStackedTables } from '../../src/lib/stack-tables.js';
import { boot } from './boot.js';

const games = document.getElementById('pg-games');
new MutationObserver(() => labelStackedTables(games)).observe(games, { childList: true, subtree: true });
boot('progress', progress);
