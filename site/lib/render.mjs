// Draws a page's view and boards at build time: the app's own code runs on the page's document
// (linkedom), in a fake browser with an empty storage, no timers and no size.
import * as esbuild from 'esbuild';
import { fileURLToPath } from 'node:url';

const noop = () => {};
const never = () => 0;   // timers: nothing happens later while a page is built

// Storage as a first visitor has it: it works, and nothing is in it.
function emptyStorage() {
  const kept = new Map();
  return { getItem: k => kept.get(k) ?? null, setItem: (k, v) => { kept.set(k, String(v)); }, removeItem: k => { kept.delete(k); } };
}

// Returns draw(window) -> { view(name, params), fill(element) }.
export async function createRenderer() {
  const bundle = await esbuild.build({
    entryPoints: [fileURLToPath(new URL('./prerender-entry.js', import.meta.url))],
    bundle: true, write: false, format: 'iife', target: 'es2022', logLevel: 'warning',
    plugins: [{
      name: 'no-engine',   // the computer opponent does not run while pages are built
      setup(b) {
        b.onResolve({ filter: /^virtual:engine-worker-src$/ }, () => ({ path: 'none', namespace: 'none' }));
        b.onLoad({ filter: /.*/, namespace: 'none' }, () => ({ contents: 'export default "";' }));
      },
    }],
  });
  const code = bundle.outputFiles[0].text;

  return function draw(window) {
    const { document } = window;
    window.scrollTo = noop;
    // Most browsers speak and listen: draw those controls, or the page would jump when they appear.
    window.SpeechRecognition = function SpeechRecognition() {};
    const speechSynthesis = { cancel: noop, speak: noop };
    const steady = Object.create(Math, { random: { value: () => 0 } });   // the same pages from the same sources
    const out = {};
    const names = {
      __out: out, window, document, Math: steady, speechSynthesis,
      globalThis: { claude: undefined, localStorage: emptyStorage(), speechSynthesis }, localStorage: undefined,
      navigator: { language: 'en' }, matchMedia: () => ({ matches: false, addEventListener: noop }),
      requestAnimationFrame: never, cancelAnimationFrame: noop, setTimeout: never, clearTimeout: noop, setInterval: never, clearInterval: noop,
      requestIdleCallback: undefined, getComputedStyle: () => ({ position: 'static', top: '0', transform: 'none' }),
      addEventListener: noop, removeEventListener: noop, scrollTo: noop, scrollBy: noop, scrollY: 0, innerHeight: 900,
      location: { hash: '' }, history: { replaceState: noop }, MutationObserver: undefined, Worker: undefined,
    };
    new Function(...Object.keys(names), code)(...Object.values(names));
    return out;
  };
}
