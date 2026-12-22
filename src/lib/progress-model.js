// Derives course status from saved progress (used by the home and progress views).
import { DRILLS, PUZZLE_SETS, ENDGAMES, STAGES, BLIND_LEVELS } from './curriculum.js';
import PUZZLES from '../data/puzzles.json' with { type: 'json' };

// The ids of each puzzle set's puzzles in the data. Saved progress can name a puzzle that was taken out of a set
// since: it no longer counts, here as in the Puzzles view.
const puzzleIds = new Map();
function idsOf(setId) {
  if (!puzzleIds.has(setId)) {
    const list = PUZZLES?.sets && Object.hasOwn(PUZZLES.sets, setId) && Array.isArray(PUZZLES.sets[setId]) ? PUZZLES.sets[setId] : [];
    puzzleIds.set(setId, new Set(list.map(p => p?.id).filter(id => typeof id === 'string')));
  }
  return puzzleIds.get(setId);
}

// { solved, tried } puzzles of a set (a solved puzzle was tried too), counting only puzzles still in the set.
export function puzzleCounts(store, setId) {
  const ids = idsOf(setId), p = store.puzzleSet(setId) || {};
  const count = m => (m && typeof m === 'object' ? Object.keys(m).filter(id => ids.has(id)).length : 0);
  return { solved: count(p.solved), tried: count(p.tried) };
}

// True once anything is recorded: a drill run, a puzzle tried, a game (won or not) or a practice day.
export function started(store) {
  return Object.keys(DRILLS).some(id => (store.drill(id).runs || 0) > 0)
    || Object.keys(PUZZLE_SETS).some(id => puzzleCounts(store, id).tried > 0)
    || store.games().length > 0
    || Object.keys(store.data?.days || {}).length > 0;
}

// Status of one roadmap item: { kind, id, name, done, value, target, label, go:{view, id?, mode?} }
// go.mode 'game' opens Play on the Game tab (a blind game, not the endgame chosen last).
export function itemStatus(store, [kind, id]) {
  if (kind === 'drill') {
    const m = DRILLS[id], d = store.drill(id);
    const unit = m.kind === 'level' ? 'level' : m.kind === 'timed' ? `in ${m.seconds} s` : `of ${m.questions}`;
    const label = m.kind === 'level' ? `Best level ${d.best || 0} of ${m.levels} · target ${m.target}` : `Best ${d.best || 0} ${unit} · target ${m.target}`;
    return { kind, id, name: m.name, done: (d.best || 0) >= m.target, value: d.best || 0, target: m.target, label, runs: d.runs || 0, go: { view: 'drills', id } };
  }
  if (kind === 'puzzles') {
    const m = PUZZLE_SETS[id], n = puzzleCounts(store, id).solved;
    return { kind, id, name: m.name, done: n >= m.target, value: n, target: m.target, label: `${n} solved · target ${m.target}`, go: { view: 'puzzles', id } };
  }
  if (kind === 'endgame') {
    const m = ENDGAMES[id];
    // No number of wins here and below: the store lets old games go, but keeps the last win of each kind.
    const won = store.games().some(g => g.kind === 'endgame' && g.id === id && g.result === 'win');
    return { kind, id, name: m.name, done: won, value: won ? 1 : 0, target: 1, label: won ? 'Won' : 'Not yet won', go: { view: 'play', id } };
  }
  // ['game', 'blind']: win a full or reduced game with no board shown (blind level 3+)
  const won = store.games().some(g => g.kind === 'game' && g.result === 'win' && (g.blind ?? 0) >= 3);
  return { kind, id, name: 'Win a blind game', done: won, value: won ? 1 : 0, target: 1,
    label: won ? 'Won with no board' : `Win at “${BLIND_LEVELS[3].name}” or harder`, go: { view: 'play', mode: 'game' } };
}

export function stageStatus(store) {
  let currentFound = false;
  return STAGES.map(st => {
    const items = st.items.map(it => itemStatus(store, it));
    const done = items.filter(i => i.done).length;
    const complete = done === items.length;
    const current = !complete && !currentFound;
    if (current) currentFound = true;
    return { ...st, items, done, total: items.length, complete, current };
  });
}

// The single next thing to do: first unfinished item of the current stage.
export function nextItem(store) {
  const stages = stageStatus(store);
  const cur = stages.find(s => s.current);
  if (!cur) return { stage: stages[stages.length - 1], item: stages[stages.length - 1].items[stages[stages.length - 1].items.length - 1], allDone: true };
  return { stage: cur, item: cur.items.find(i => !i.done), allDone: false };
}

// A three-step daily session: warm-up, main work, finish.
export function todayPlan(store) {
  const stages = stageStatus(store);
  const cur = stages.find(s => s.current) || stages[stages.length - 1];
  const main = cur.items.find(i => !i.done) || cur.items[0];
  // Warm-up: an earlier drill to keep it fresh (fast timed drills are ideal), or square colour in
  // stage 1. Never the main task itself (stage 1 can have square colour as its main task).
  const timed = Object.keys(DRILLS).filter(id => DRILLS[id].kind === 'timed' && DRILLS[id].stage <= Math.max(1, cur.id - 1) && id !== main.id);
  const warmId = cur.id <= 1 && main.id !== 'square-color' ? 'square-color' : timed[(new Date().getDate()) % timed.length];
  const warm = itemStatus(store, ['drill', warmId]);
  let finish;
  if (cur.id <= 2) finish = { name: 'Blind mate in one', go: { view: 'puzzles', id: 'mate1' }, why: 'Two or three puzzles in words only, to see where the course is heading.' };
  else if (cur.id <= 4) finish = { name: 'Queen mate', go: { view: 'play', id: 'kqk' }, why: 'Choose “Empty board”, and mate a lone king with your queen while the pieces are invisible.' };
  else if (cur.id === 5) finish = { name: 'Rook mate', go: { view: 'play', id: 'krk' }, why: 'Choose “Empty board” or harder. This mate takes more moves than the one with the queen.' };
  else if (main.kind === 'game') finish = { name: 'Blind mate in two', go: { view: 'puzzles', id: 'mate2' }, why: 'Two or three puzzles in words only, to keep calculating without the board.' };
  else finish = { name: 'A blind game', go: { view: 'play', mode: 'game' }, why: 'Kings and pawns first if full games still feel heavy.' };
  return [
    { when: '5 min', title: 'Warm up', name: warm.name, go: warm.go, why: 'About five quick runs.' },
    { when: '10 min', title: `Stage ${cur.id}: ${cur.name}`, name: main.name, go: main.go, why: main.label },
    { when: '5 min', title: 'Finish', name: finish.name, go: finish.go, why: finish.why },
  ];
}
