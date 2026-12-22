// Controls that open another screen. In the single-page app they are buttons: main.js opens the
// view named in data-go, or the view handles the click itself. On the website every screen is a page
// with its own address, so there they are real links. Views draw them with goTag() either way.
//
// The website calls useLinks() before a view draws anything (site/boot/boot.js in the browser,
// site/lib/render.mjs when the pages are built); the app never does.
import { esc } from './ui.js';

let hrefOf = null;   // on the website: go -> address, relative to the page

export function useLinks(fn) { hrefOf = fn; }
export const onSite = () => hrefOf !== null;
export const hrefFor = go => hrefOf(go);

// go: { view, id?, mode?, anchor? }, as for ctx.go(view, params).
export const goAttrs = go => `data-go="${esc(go.view)}"${go.id ? ` data-id="${esc(go.id)}"` : ''}${go.mode ? ` data-mode="${esc(go.mode)}"` : ''}`;

// A button (app) or link (website) to a screen. inner: trusted HTML. cls and attrs go on both;
// app: the app's attributes instead of data-go, for a view that handles the click itself.
export function goTag(go, inner, { cls = '', attrs = '', app = goAttrs(go) } = {}) {
  const own = (cls ? ` class="${cls}"` : '') + (attrs ? ' ' + attrs : '');
  return hrefOf ? `<a${own} href="${esc(hrefOf(go))}">${inner}</a>` : `<button type="button"${own} ${app}>${inner}</button>`;
}

// The attributes of a link to a screen, for an <a> in running text.
export const linkAttrs = go => (hrefOf ? `href="${esc(hrefOf(go))}"` : `href="#${esc(go.view)}" ${goAttrs(go)}`);
