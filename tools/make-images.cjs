// Draws the website's icons and the picture for shared links into site/static/, from the app's mark
// (src/index.html), the pieces and a built site. Needed only when one of those changes; the results
// are kept in the repository. Needs Playwright with Chromium:
//
//   node build-site.mjs && node tools/make-images.cjs [site dir]
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'site', 'static');

// An .ico file that holds PNG images: { size, data }[].
function ico(images) {
  const head = Buffer.alloc(6 + 16 * images.length);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(images.length, 4);
  let at = head.length;
  images.forEach(({ size, data }, i) => {
    const e = 6 + 16 * i;
    head.writeUInt8(size % 256, e);
    head.writeUInt8(size % 256, e + 1);
    head.writeUInt16LE(1, e + 4);
    head.writeUInt16LE(32, e + 6);
    head.writeUInt32LE(data.length, e + 8);
    head.writeUInt32LE(at, e + 12);
    at += data.length;
  });
  return Buffer.concat([head, ...images.map(i => i.data)]);
}

(async () => {
  const { pieceArt } = await import('./parts.mjs');
  const { serve } = await import('./serve.mjs');
  const band = fs.readFileSync(path.join(ROOT, 'src/index.html'), 'utf8').match(/class="mark-band" d="([^"]+)"/)[1];
  const RED = '#d92b20', RED_DARK = '#ff5a4c';
  const black = pieceArt('bN').inner, white = pieceArt('wN').inner;

  // the tab icon: the black knight, or the white one where the browser is dark
  fs.writeFileSync(path.join(OUT, 'icon.svg'), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="40 40 720 720"><style>.d{display:none}.b{fill:${RED}}@media(prefers-color-scheme:dark){.l{display:none}.d{display:inline}.b{fill:${RED_DARK}}}</style><g class="l">${black}</g><g class="d">${white}</g><path class="b" d="${band}"/></svg>\n`);

  const browser = await chromium.launch();
  const page = await browser.newPage();
  // size: pixels; scale: the mark's share of the square; round: corner radius as a share of the size
  const icon = async (size, { scale, round = 0 }) => {
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(`<style>html,body{margin:0;background:transparent}div{width:${size}px;height:${size}px;background:#fff;border-radius:${round * 100}%;display:grid;place-items:center}</style>
      <div><svg width="${size * scale}" height="${size * scale}" viewBox="60 60 680 680">${black}<path fill="${RED}" d="${band}"/></svg></div>`);
    return page.screenshot({ omitBackground: true });
  };
  fs.writeFileSync(path.join(OUT, 'apple-touch-icon.png'), await icon(180, { scale: 0.8 }));
  fs.writeFileSync(path.join(OUT, 'icon-192.png'), await icon(192, { scale: 0.84, round: 0.2 }));
  fs.writeFileSync(path.join(OUT, 'icon-512.png'), await icon(512, { scale: 0.84, round: 0.2 }));
  fs.writeFileSync(path.join(OUT, 'icon-maskable-512.png'), await icon(512, { scale: 0.62 }));
  const small = [];
  for (const size of [16, 32, 48]) small.push({ size, data: await icon(size, { scale: 0.94, round: 0.18 }) });
  fs.writeFileSync(path.join(OUT, 'favicon.ico'), ico(small));

  // the picture for shared links: the home page's board beside the name, in the site's own styles
  const { server, url } = await serve(process.argv[2] || path.join(ROOT, 'dist-site'));
  await page.setViewportSize({ width: 1200, height: 630 });
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto(url, { waitUntil: 'load' });
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(() => {
    const board = document.getElementById('home-board').firstElementChild, mark = document.querySelector('.brand .mark');
    const sprite = document.querySelector('body > svg');
    const card = document.createElement('div');
    card.style.cssText = 'position:fixed;inset:0;z-index:99;background:#fff;color:#121212;display:grid;grid-template-columns:1fr 486px;gap:52px;align-items:center;padding:0 64px';
    card.innerHTML = '<div><div class="m"></div><p style="margin:26px 0 22px;font:800 84px/1 var(--display);font-stretch:80%;letter-spacing:-.01em">Blindfold chess trainer</p><p style="margin:0;font:500 31px/1.35 var(--font);color:#545454;max-width:none">Learn to play without seeing the board. Free drills, puzzles and games.</p></div><div class="b" id="v-home"></div>';
    mark.style.cssText = 'width:92px;height:92px;display:block;margin-left:-14px';   // its box is wider than the drawing
    card.querySelector('.m').append(mark);
    card.querySelector('.b').append(board);
    document.body.replaceChildren(sprite, card);
  });
  fs.writeFileSync(path.join(OUT, 'share.png'), await page.screenshot());
  await browser.close();
  server.close();
  for (const f of fs.readdirSync(OUT)) console.log(f, fs.statSync(path.join(OUT, f)).size);
})().catch(e => { console.error(e); process.exit(1); });
