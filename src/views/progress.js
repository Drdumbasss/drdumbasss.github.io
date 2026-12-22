// Progress: KPI row, meter lists for drills and puzzle sets, recent games, backup/restore.
import { $, esc, toast, modal } from '../lib/ui.js';
import { DRILLS, PUZZLE_SETS, ENDGAMES, GAME_SETUPS, BLIND_LEVELS } from '../lib/curriculum.js';
import { puzzleCounts } from '../lib/progress-model.js';
import { goTag, onSite } from '../lib/links.js';
import { MAX_GAMES } from '../lib/store.js';

let ctx;

// Where progress is kept right now: in this browser, in the Claude account, both, or nowhere.
function storageNote(s) {
  const synced = s.syncState === 'synced';
  if (s.localOk && synced) return 'Progress is saved in this browser and synced to your Claude account, so it follows you to other devices. You can also copy it as a backup.';
  if (s.localOk) return 'Progress is saved in this browser. Copy it to move it to another browser or keep a backup.';
  if (synced) return 'Progress is synced to your Claude account, so it follows you to other devices. You can also copy it as a backup.';
  if (onSite()) return 'New progress cannot be saved in this browser and is lost when you leave the page where you made it. Either the browser’s settings block cookies and site data for this site, or the storage they allow it is full.';
  return 'Progress is not being saved and will be lost when you close the page. Use Copy progress to keep a backup.';
}

export function init(c) {
  ctx = c;
  ctx.store.onChange(() => { if (ctx.view === 'progress') render(); });
  $('#pg-copy').addEventListener('click', copy);
  $('#pg-import-open').addEventListener('click', () => {
    const box = $('#pg-import');
    box.hidden = !box.hidden;
    if (box.hidden) importError(''); else $('#pg-import-text').focus();
  });
  $('#pg-import-text').addEventListener('input', () => importError(''));
  $('#pg-import-go').addEventListener('click', importText);
  $('#pg-reset').addEventListener('click', reset);
}
export function show() { render(); }
export function hide() {}

// 'Dec 17', with the year when it is not this year: 'Dec 17, 2025'. (fmtDate and spark are exported for test/app.test.mjs.)
export const fmtDate = t => {
  const d = new Date(t);
  return d.toLocaleDateString(undefined, d.getFullYear() === new Date().getFullYear()
    ? { month: 'short', day: 'numeric' } : { year: 'numeric', month: 'short', day: 'numeric' });
};

// Small trend line of recent scores: the dashed line is the target (progress.html says so), the latest score is the
// accent dot with its number at the line's end. The image's name gives every point and the target.
export function spark(points, target, max) {
  const pts = points.map(v => { const n = Number(v); return Number.isFinite(n) ? n : 0; });
  target = Number(target) || 0;
  if (pts.length < 2) return '<span class="spark-empty small muted">' + (pts.length ? '1 run' : 'No runs yet') + '</span>';
  const last = pts[pts.length - 1];
  const w = 120, h = 30, pad = 4;
  const end = w - 9 - 7.5 * Math.max(2, String(last).length); // the line's right end: room after it for the number
  const top = Math.max(Number(max) || 0, target, ...pts) || 1, low = Math.min(0, target, ...pts); // (a pasted backup can hold anything)
  const x = i => pad + (i * (end - pad)) / (pts.length - 1);
  const y = v => h - pad - ((v - low) / (top - low)) * (h - 2 * pad);
  const d = pts.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join(' ');
  const yl = Math.min(h - 6, Math.max(6, y(last))) + 4.2; // the number's baseline, centred on the dot, inside the box
  return `<svg class="spark" viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(`Recent scores: ${pts.join(', ')}; target ${target}`)}">
    <line x1="${pad}" x2="${end.toFixed(1)}" y1="${y(target).toFixed(1)}" y2="${y(target).toFixed(1)}" class="spark-target"/>
    <path d="${d}" class="spark-line"/>
    <circle cx="${end.toFixed(1)}" cy="${y(last).toFixed(1)}" r="4" class="spark-dot"/>
    <text x="${(end + 8).toFixed(1)}" y="${yl.toFixed(1)}" class="spark-val">${esc(last)}</text></svg>`;
}

function meterRow({ name, value, target, figure, done, extra = '', go }) {
  const pct = Math.min(100, Math.round((value / (target || 1)) * 100));
  return `<li class="mrow ${done ? 'done' : ''}">
    ${goTag(go, esc(name), { cls: 'mname' })}
    <div class="mbar" title="${esc(figure)}"><div class="meter ${done ? 'good' : ''}"><i style="width:${pct}%"></i></div></div>
    <span class="mfig">${esc(figure)}${done ? ' <span class="chip ok">Mastered</span>' : ''}</span>
    ${extra}
  </li>`;
}

function render() {
  const s = ctx.store;
  const drillIds = Object.keys(DRILLS);
  const mastered = drillIds.filter(id => (s.drill(id).best || 0) >= DRILLS[id].target).length;
  const solved = Object.keys(PUZZLE_SETS).reduce((n, id) => n + puzzleCounts(s, id).solved, 0);
  const games = s.games();
  const last = games.slice(-MAX_GAMES), blindWins = last.filter(g => g.result === 'win' && (g.blind ?? 0) >= 2).length;
  const streak = s.streak();
  const kpis = [
    ['Practice streak', `${streak} ${streak === 1 ? 'day' : 'days'}`],
    ['Drills mastered', `${mastered} of ${drillIds.length}`],
    ['Puzzles solved', String(solved)],
    [last.length < MAX_GAMES ? 'Wins without seeing pieces' : `Wins without seeing pieces, last ${MAX_GAMES} games`, String(blindWins)],
  ];
  $('#pg-kpis').innerHTML = kpis.map(([l, v]) => `<div class="kpi"><dt>${esc(l)}</dt><dd>${esc(v)}</dd></div>`).join('');

  $('#pg-drills').innerHTML = drillIds.map(id => {
    const m = DRILLS[id], d = s.drill(id), best = d.best || 0;
    const figure = m.kind === 'level' ? `Level ${best} of ${m.levels} · target ${m.target}` : `${best} / ${m.target}`;
    const pts = (d.last || []).map(e => e.s).slice(-12);
    const max = m.kind === 'level' ? m.levels : m.kind === 'count' ? m.questions : Math.max(m.target, ...pts, 1);
    return meterRow({ name: m.name, value: best, target: m.target, figure, done: best >= m.target, go: { view: 'drills', id },
      extra: `<span class="mspark">${spark(pts, m.target, max)}</span>` });
  }).join('');

  $('#pg-puzzles').innerHTML = Object.entries(PUZZLE_SETS).map(([id, m]) => {
    const { solved: n, tried } = puzzleCounts(s, id); // only puzzles still in the set, as in the Puzzles view
    return meterRow({ name: m.name, value: n, target: m.target, figure: `${n} / ${m.target}`, done: n >= m.target, go: { view: 'puzzles', id },
      extra: `<span class="mspark small muted">${tried ? `${tried} tried` : 'None tried yet'}</span>` });
  }).join('');

  const recent = games.slice(-15).reverse();
  const resultWord = { win: 'Won', loss: 'Lost', draw: 'Draw', resign: 'Resigned', abort: 'Abandoned' };
  // Stored values are shown only when they are of the kind the app records (a pasted or old copy may hold others).
  const str = v => (typeof v === 'string' ? v : ''), count = v => (Number.isFinite(v) ? v : 0);
  $('#pg-games').innerHTML = recent.length ? `<div class="scroll"><table class="stack-t">
      <thead><tr><th>Date</th><th>What</th><th>Board</th><th>Result</th><th>Board looks</th><th>Illegal tries</th></tr></thead>
      <tbody>${recent.map(g => {
        const what = g.kind === 'endgame' ? (Object.hasOwn(ENDGAMES, str(g.id)) ? ENDGAMES[g.id].name : str(g.id) || 'Endgame')
          : `${Object.hasOwn(GAME_SETUPS, str(g.id)) ? GAME_SETUPS[g.id].name : 'Game'}${count(g.level) ? `, level ${g.level}` : ''}`;
        return `<tr><td>${esc(fmtDate(g.t))}</td><td>${esc(what)}</td><td>${esc(BLIND_LEVELS[count(g.blind)]?.name || '')}</td>
          <td class="${g.result === 'win' ? 'res-win' : ''}">${esc(Object.hasOwn(resultWord, str(g.result)) ? resultWord[g.result] : str(g.result))}</td><td>${esc(count(g.peeks))}</td><td>${esc(count(g.illegal))}</td></tr>`;
      }).join('')}</tbody></table></div>`
    : `<p class="muted">No games yet. ${goTag({ view: 'play', mode: 'game' }, 'Play a blind game', { cls: 'btn' })}</p>`;

  $('#pg-store-note').textContent = storageNote(s);
}

async function copy() {
  const text = JSON.stringify(ctx.store.data);
  try {
    await navigator.clipboard.writeText(text);
    toast('Progress copied. Paste it somewhere safe.', { kind: 'good' });
  } catch {
    await modal({ title: 'Copy your progress', html: `<p>Select all of the text below and copy it.</p><textarea class="input" rows="6" readonly id="pg-copy-text">${esc(text)}</textarea>` });
  }
}

// The import error under the backup field, '' to clear it: it stays until the text changes or a merge works. A screen
// reader hears it once, from the toast; after that it is the description of the field.
function importError(msg) {
  const el = $('#pg-import-error'), field = $('#pg-import-text');
  if (el.textContent !== msg) el.textContent = msg;
  if (msg) field.setAttribute('aria-invalid', 'true'); else field.removeAttribute('aria-invalid');
}

function importText() {
  const raw = $('#pg-import-text').value.trim();
  const fail = msg => { importError(msg); toast(msg, { kind: 'bad' }); };
  let data;
  try { data = JSON.parse(raw); } catch { fail('That is not a progress backup (it is not valid JSON).'); return; }
  if (!data || typeof data !== 'object' || data.v !== 1) { fail('That text is not a progress backup from this trainer.'); return; }
  let ok = false;
  try { ok = ctx.store.importData(data); } catch (e) { console.error(e); }
  if (!ok) { fail('That backup could not be read.'); return; }
  importError('');
  $('#pg-import-text').value = '';
  $('#pg-import').hidden = true;
  toast('Backup merged into your progress.', { kind: 'good' });
}

// The reset clears what the dialog says, even if the account becomes known while it is open.
async function reset() {
  const account = ctx.store.hasAccount;
  const where = account ? 'in this browser and in your Claude account' : 'in this browser';
  const ok = await modal({
    title: 'Reset all progress?',
    html: `<p>This clears every drill score, solved puzzle and game record ${where}. Copy your progress first if you might want it back.</p>`,
    actions: [{ label: 'Keep my progress', value: false }, { label: 'Reset everything', danger: true, value: true }], // never the first focus
  });
  if (!ok) return;
  ctx.store.reset({ account });
  toast('Progress reset.');
}
