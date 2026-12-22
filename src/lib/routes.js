// The website's addresses (build-site.mjs, site/): every screen and guide chapter is a page of its
// own. The single-page app does not use them, there a screen is a hash (src/main.js).
//
// Slugs are permanent once the site is public, because links and search results point at them: to
// change one, also list its old path in REDIRECTS (site/pages.mjs).
export const DRILL_SLUGS = {
  'find-square': 'find-the-square',
  'name-square': 'name-the-square',
  'square-color': 'square-colour',
  'same-diagonal': 'same-diagonal',
  'diagonal-end': 'diagonal-ends',
  'knight-jump': 'knight-jump',
  'knight-distance': 'knight-distance',
  'knight-route': 'knight-route',
  'line-of-sight': 'line-of-sight',
  'move-memory': 'follow-the-moves',
  recall: 'position-recall',
};

export const PUZZLE_SLUGS = {
  patterns: 'mating-patterns',
  mate1: 'mate-in-one',
  mate2: 'mate-in-two',
  traps: 'opening-traps',
  games: 'game-finishes',
};

export const ENDGAME_SLUGS = { kqk: 'queen-mate', krk: 'rook-mate', kpk: 'pawn-ending' };

// The guide's sections (SECTIONS in src/views/learn.js), one page each.
export const CHAPTER_SLUGS = {
  'how-it-works': 'how-blindfold-chess-works',
  roadmap: 'course',
  notation: 'chess-notation',
  squares: 'chess-board-squares',
  lines: 'diagonals',
  knights: 'knight-moves',
  'following-moves': 'following-moves',
  'in-game': 'playing-a-blind-game',
  patterns: 'mating-patterns',
  mistakes: 'common-mistakes',
  plan: 'training-plan',
  history: 'history-and-records',
  further: 'further-reading',
};

const BY_VIEW = { drills: DRILL_SLUGS, puzzles: PUZZLE_SLUGS, play: ENDGAME_SLUGS, learn: CHAPTER_SLUGS };

// The path of a screen from the site's root, without a leading slash: '' for home, 'drills/',
// 'drills/square-colour/', 'learn/knight-moves/'. go: { view, id } as for ctx.go; for the guide,
// `anchor` (or id) names the section. An unknown id gives the view's own page.
export function pathOf({ view, id, anchor } = {}) {
  if (view === 'progress') return 'progress/';
  const slugs = BY_VIEW[view], key = anchor ?? id;
  if (!slugs) return '';
  return `${view}/${typeof key === 'string' && Object.hasOwn(slugs, key) ? slugs[key] + '/' : ''}`;
}
