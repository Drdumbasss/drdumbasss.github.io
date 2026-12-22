// Browser smoke test: serves a build directory, opens views, reports console errors and
// writes screenshots.
//   node tools/smoke.cjs <buildDir> <screenshotDir> [view ...] [--width 1280] [--height 900] [--dark]
// Example: node tools/smoke.cjs dist /tmp/shots home drills play --width 400
// Exit code 1 if any page error / console error occurred.
const http = require('http');
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf(name); if (i < 0) return def; const v = args[i + 1]; args.splice(i, 2); return v; };
const flag = name => { const i = args.indexOf(name); if (i < 0) return false; args.splice(i, 1); return true; };
const width = +opt('--width', 1280), height = +opt('--height', 900), dark = flag('--dark');
const [dir, shotDir, ...views] = args;
if (!dir || !shotDir) { console.error('usage: node tools/smoke.cjs <buildDir> <screenshotDir> [view ...]'); process.exit(2); }
fs.mkdirSync(shotDir, { recursive: true });

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png' };
const server = http.createServer((req, res) => {
  const p = path.join(dir, decodeURIComponent(req.url.split('?')[0]).replace(/\/$/, '/index.html'));
  fs.readFile(p, (err, buf) => {
    if (err) { res.writeHead(404); res.end('not found'); return; }
    res.writeHead(200, { 'content-type': TYPES[path.extname(p)] || 'application/octet-stream' });
    res.end(buf);
  });
});

server.listen(0, async () => {
  const port = server.address().port;
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1, colorScheme: dark ? 'dark' : 'light' });
  const problems = [];
  page.on('pageerror', e => problems.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error' && !/fonts\.(googleapis|gstatic)/.test(m.text())) problems.push('console: ' + m.text()); });
  page.on('requestfailed', r => { if (!/fonts\.(googleapis|gstatic)/.test(r.url())) problems.push('requestfailed: ' + r.url()); });
  for (const v of (views.length ? views : ['home'])) {
    await page.goto(`http://localhost:${port}/index.html#${v}`);
    await page.waitForTimeout(700);
    const file = path.join(shotDir, `${v}-${width}${dark ? '-dark' : ''}.png`);
    await page.screenshot({ path: file, fullPage: true });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    if (overflow) problems.push(`horizontal overflow on #${v} at ${width}px`);
    console.log('shot', file);
  }
  await browser.close();
  server.close();
  if (problems.length) { console.log('PROBLEMS:\n' + problems.join('\n')); process.exit(1); }
  console.log('no console errors');
});
