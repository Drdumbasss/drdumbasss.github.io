// Home: hero illustration, the six-stage roadmap with live status, and today's session.
import { Board } from '../lib/board.js';
import { $, esc } from '../lib/ui.js';
import { fileIdx } from '../lib/squares.js';
import { goTag, onSite, hrefFor } from '../lib/links.js';
import { stageStatus, nextItem, todayPlan, started as hasStarted } from '../lib/progress-model.js';

let ctx, heroBoard;

const HERO_FEN = '3rkb1r/p2nqppp/5n2/1B2p1B1/4P3/1Q6/PPP2PPP/2KR3R w k - 3 13'; // Opera Game after 12...Rd8

export function init(c) {
  ctx = c;
  heroBoard = new Board($('#home-board'), { coords: true, mode: 'pieces', label: 'Position from the Opera Game, fading from pieces to dots to an empty board' });
  heroBoard.setPosition(HERO_FEN);
  // Files a–c keep their pieces, d–e become dots, f–h are empty: the course in one picture.
  for (const [sq, el] of Object.entries(heroBoard.sqEls)) {
    const f = fileIdx(sq);
    const code = heroBoard.map[sq];
    if (!code || f <= 2) continue;
    el.querySelector('.pc')?.remove();
    if (f <= 4) el.insertAdjacentHTML('beforeend', `<span class="dot ${code[0]}"></span>`);
  }
  heroBoard.el.classList.add('hero');
  // on the website it is a link, whose address render() keeps up to date
  if (!onSite()) $('#home-continue').addEventListener('click', () => {
    const { view, ...params } = nextItem(ctx.store).item.go;
    ctx.go(view, params);
  });
  ctx.store.onChange(() => { if (ctx.view === 'home') render(); });
}

export function show() { render(); }
export function hide() {}

const CHECK = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 10.5l4 4 8-9" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';

function render() {
  const store = ctx.store;
  const stages = stageStatus(store);
  const { item, stage, allDone } = nextItem(store);
  const started = hasStarted(store); // anything recorded, games and puzzle attempts too, not only roadmap progress

  const btn = $('#home-continue');
  btn.textContent = allDone ? 'Play a blind game' : started ? `Continue: ${item.name}` : 'Start with the first drill';
  if (onSite()) btn.setAttribute('href', hrefFor(item.go));
  const streak = store.streak();
  $('#home-meta').textContent = allDone
    ? 'Every stage is complete. Keep playing blind games and raise the computer level.'
    : started
      ? `Stage ${stage.id} of 6, ${stage.name.toLowerCase()}.${streak ? ` Practice streak: ${streak} ${streak === 1 ? 'day' : 'days'}.` : ''}`
      : 'New here? Begin with stage 1. It takes about a week of 20-minute sessions.';

  $('#home-stages').innerHTML = stages.map(s => {
    const cls = s.complete ? 'done' : s.current ? 'current' : '';
    const pct = Math.round((s.done / s.total) * 100);
    return `<li class="stage ${cls}">
      <div class="stage-num" aria-hidden="true">${s.complete ? CHECK : s.id}</div>
      <div class="stage-main">
        <h3>Stage ${s.id}: ${esc(s.name)}${s.current ? ' <span class="chip on">You are here</span>' : ''}</h3>
        <p class="muted">${esc(s.goal)}</p>
        <div class="stage-meter" title="${s.done} of ${s.total} done"><div class="meter ${s.complete ? 'good' : 'accent'}"><i style="width:${pct}%"></i></div><span class="small muted">${s.done} of ${s.total} done</span></div>
      </div>
      <ul class="stage-items">${s.items.map(i => `<li>${goTag(i.go, `
          <span class="item-name">${i.done ? CHECK : ''}${esc(i.name)}</span>
          <span class="item-meta">${esc(i.label)}</span>
        `, { cls: i.done ? 'item ok' : 'item' })}</li>`).join('')}</ul>
    </li>`;
  }).join('');

  $('#home-today').innerHTML = todayPlan(store).map(p => `<li class="today-step">
      <span class="today-when">${esc(p.when)}</span>
      <div class="today-body"><h3>${esc(p.title)}</h3><p class="muted">${esc(p.why)}</p></div>
      ${goTag(p.go, esc(p.name), { cls: 'btn' })}
    </li>`).join('');
}
