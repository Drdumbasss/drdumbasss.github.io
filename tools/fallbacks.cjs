// Measures the stand-in fonts of the website (FALLBACKS in site/lib/assets.mjs): how much Arial and
// Roboto have to be scaled to take the room that Inter and Archivo take, in the weights and widths
// the styles use. Needed only when a font or its settings change. Needs Playwright with Chromium,
// and Arial or Liberation Sans, which has the same widths. For Roboto, Android's font, give the
// folder with the files of the @fontsource/roboto package; without it only Arial is measured:
//
//   node tools/fallbacks.cjs [folder]
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const FILES = path.join(__dirname, '../site/fonts');
const ROBOTO = process.argv[2];
const font = (f, dir = FILES) => `url(data:font/woff2;base64,${fs.readFileSync(path.join(dir, f)).toString('base64')})`;

(async () => {
  // the words that are set in each face, from a built page of text and one of headings
  const learn = fs.readFileSync(path.join(__dirname, '../src/content/learn.html'), 'utf8');
  const text = re => [...learn.matchAll(re)].map(m => m[1].replace(/<[^>]+>/g, '').replace(/&\w+;/g, ' ').replace(/\s+/g, ' ').trim()).join(' ');
  const body = text(/<(?:p|li)\b[^>]*>([\s\S]*?)<\/(?:p|li)>/g).slice(0, 20000), heads = text(/<h[12]\b[^>]*>([\s\S]*?)<\/h[12]>/g);

  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.setContent(`<style>
    @font-face{font-family:T1;src:${font('inter.woff2')};font-weight:400 700}
    @font-face{font-family:T2;src:${font('archivo.woff2')};font-weight:800;font-stretch:75% 100%}
    @font-face{font-family:F1;src:local('Arial'),local('Liberation Sans')}
    @font-face{font-family:F1;src:local('Arial Bold'),local('Liberation Sans Bold');font-weight:600 900}
    @font-face{font-family:F2;src:local('Arial Bold'),local('Liberation Sans Bold');font-weight:600 900}
    ${ROBOTO ? `@font-face{font-family:R1;src:${font('roboto-latin-400-normal.woff2', ROBOTO)}}
    @font-face{font-family:R1;src:${font('roboto-latin-700-normal.woff2', ROBOTO)};font-weight:600 900}` : ''}
    span{white-space:nowrap;font-size:100px;position:absolute}</style><span id="s"></span>`);
  const measure = (sample, family, weight, stretch) => page.evaluate(async ([sample, family, weight, stretch]) => {
    const s = document.getElementById('s');
    s.style.fontFamily = family; s.style.fontWeight = weight; s.style.fontStretch = stretch; s.textContent = sample;
    await document.fonts.load(`${weight} 100px ${family}`);
    await document.fonts.ready;
    const c = document.createElement('canvas').getContext('2d');
    c.font = `${weight} 1000px ${family}`;
    const m = c.measureText('x');
    return { width: s.getBoundingClientRect().width, up: m.fontBoundingBoxAscent / 1000, down: m.fontBoundingBoxDescent / 1000 };
  }, [sample, family, weight, stretch]);

  const show = async (name, sample, face, local, cases) => {
    for (const [weight, stretch] of cases) {
      const a = await measure(sample, face, weight, stretch), b = await measure(sample, local, weight, '100%');
      const k = a.width / b.width, pc = x => (100 * x).toFixed(1) + '%';
      console.log(`${name} ${weight} ${stretch}: size-adjust ${pc(k)}, ascent-override ${pc(a.up / k)}, descent-override ${pc(a.down / k)}`);
    }
  };
  const INTER = [[400, '100%'], [600, '100%'], [700, '100%']], ARCHIVO = [[800, '80%'], [800, '82%'], [800, '85%']];
  await show('Inter with Arial', body, 'T1', 'F1', INTER);
  await show('Archivo with Arial', heads, 'T2', 'F2', ARCHIVO);
  if (ROBOTO) {
    await show('Inter with Roboto', body, 'T1', 'R1', INTER);
    await show('Archivo with Roboto', heads, 'T2', 'R1', ARCHIVO);
  }
  await browser.close();
})().catch(e => { console.error(e); process.exit(1); });
