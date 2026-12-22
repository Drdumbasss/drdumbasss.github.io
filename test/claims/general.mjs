// Claims of the home page, the overview pages and the About page.
import { readdirSync, readFileSync } from 'node:fs';
import { emptyData } from '../../src/lib/store.js';
import MODULES from '../../src/drills/index.js';

// Every script, style sheet and page of the app and of the website: [name, text].
function code(dirs = ['src/', 'site/']) {
  const out = [], walk = (dir, name) => {
    for (const e of readdirSync(new URL(name, dir), { withFileTypes: true })) {
      if (e.isDirectory()) walk(dir, `${name}${e.name}/`);
      else if (/\.(m?js|css|html)$/.test(e.name)) out.push([name + e.name, readFileSync(new URL(name + e.name, dir), 'utf8')]);
    }
  };
  for (const name of dirs) walk(new URL('../../', import.meta.url), name);
  return out;
}
// The one request a page makes by itself: is a file of the site that did not load still there? It carries no data.
const ASKS = `fetch(u,{method:'HEAD',cache:'no-store'})`;
const NONE = {
  sent: [/\bfetch\s*\(|XMLHttpRequest|sendBeacon|WebSocket|EventSource/, 'sends or fetches something'],
  cookies: [/document\s*\.\s*cookie|cookieStore/, 'works with cookies'],
  watched: [/google-analytics|googletagmanager|\bgtag\b|plausible\.io|matomo|goatcounter|cloudflareinsights|doubleclick|adsbygoogle/i, 'has a service for analytics or advertising'],
  elsewhere: [/<(?:script|img|iframe|audio|video|source)\b[^>]*\bsrc=["']?(?:https?:)?\/\/|<link\b[^>]*rel=["']?(?:stylesheet|preload|icon)[^>]*href=["']?(?:https?:)?\/\/|url\(["']?(?:https?:)?\/\/|@import\s+["'](?:https?:)?\/\/|\bimport\s*\(?["']https?:/, 'loads something from another address'],
};

export default ({ assert, DRILLS, sourceText }) => ({
  claims: {
    // what the About page promises about data, looked up in all the code of the app and of the site
    private(ctx, ...what) {
      const files = code(); assert.ok(files.length > 60, `only ${files.length} files found`);
      for (const [name, text] of files) for (const w of what) { const hit = text.replace(ASKS, '').match(NONE[w][0]); assert.ok(!hit, `${name} ${NONE[w][1]}: ${hit?.[0].slice(0, 80)}`); }
      ctx.whole(what.includes('sent') ? 'They are not sent anywhere.' : 'The site sets no cookies and uses no analytics or advertising. Its fonts, pictures and scripts all come from the site itself.');
    },
    // the only other thing that is stored, and only for the tab
    'open-puzzle'(ctx) {
      const uses = code(['site/boot/', 'src/']).filter(([, text]) => /sessionStorage/.test(text)).map(([name]) => name);
      assert.deepEqual(uses, ['site/boot/puzzles.js']);
      assert.match(sourceText('site/boot/puzzles.js'), /sessionStorage\.setItem\(LEFT, JSON\.stringify\(puzzles\.snapshot\(\)\)\)/);
      ctx.whole('The puzzle you have open is kept until you close the tab.');
    },
    // every timed drill lasts this many seconds
    'timed-seconds'(ctx, n) {
      const timed = Object.values(DRILLS).filter(d => d.kind === 'timed');
      assert.ok(timed.length && timed.every(d => d.seconds === +n), timed.map(d => `${d.name} ${d.seconds}`).join(', '));
      ctx.says(`${n} seconds`);
    },
    // every drill can read its questions aloud, except these, which show a board
    'reads-aloud'(ctx, ...silent) {
      const mute = Object.keys(MODULES).filter(id => !(MODULES[id].options || []).some(o => o.key === 'speak' && o.speech));
      assert.deepEqual(mute.sort(), silent.sort());
      ctx.contains('The drills that ask their questions without a board can read them aloud');
    },
    // Copy progress copies the store's data: these lists, and beside them only the days of practice
    copied(ctx, ...lists) {
      assert.match(sourceText('src/views/progress.js'), /const text = JSON\.stringify\(ctx\.store\.data\);/);
      assert.deepEqual(Object.keys(emptyData()).filter(k => !['v', 'days', 'resetAt'].includes(k)).sort(), lists.sort());
      assert.deepEqual([...lists].sort(), ['drills', 'games', 'puzzles']);
      ctx.contains('copies your scores, solved puzzles and finished games, but not the settings');
    },
  },
});
