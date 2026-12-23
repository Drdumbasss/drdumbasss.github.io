# Blindfold chess trainer — architecture and contracts

A program that teaches blindfold chess: a written guide, visualization drills, blind puzzles, and
blindfold games/endgames against a built-in computer opponent. Plain ES modules bundled by esbuild;
the only runtime dependency is chess.js 1.4.0 (bundled). No frameworks. The same source makes two
things:

- **the app**, one page in one file (`node build.mjs` → `dist/standalone.html`; the same code also runs
  as a claude.ai artifact);
- **the website**, a page per screen and per guide chapter (`node build-site.mjs` → `dist-site/`), see
  "Website" at the end.

## Build, run, test

- `node build.mjs [--out <dir>]` → `<dir>/index.html`, `<dir>/app.js`, `<dir>/standalone.html`
  (default dir `dist/`). Builds that run at the same time need a directory each (`--out`).
- `src/index.html` is a template: `/*@css*/` is replaced by `src/css/base.css` + every other
  `src/css/*.css`; `<!-- @include content/x.html -->` by `src/content/x.html`; `<!-- @sprite -->`
  by the piece sprite (symbols `#pc-wK` … `#pc-bP`, viewBox `0 0 800 800`).
- `src/lib/engine-worker.js` is bundled separately and reaches the app as a string via
  `import WORKER_SRC from 'virtual:engine-worker-src'` (used by `engine-client.js` to start a
  Worker from a Blob URL).
- Unit tests: `node --test "test/*.test.mjs"` or `npm test` (Node 22 built-in runner, `*.test.mjs`, ESM). package.json has
  `"type": "module"`, so `src/**/*.js` import fine from Node tests. Tests must not need a browser.
- Browser smoke test: `node tools/smoke.cjs <buildDir> <shotDir> [view ...] [--width 400] [--dark]`
  serves the build, opens `#view` for each view, prints console errors, horizontal overflow, and
  writes screenshots. It needs Playwright with Chromium, which is not among the project's own
  packages; the browser tests below do too.

## Where the app runs

The app also has to work in the sandboxed frame of a claude.ai artifact:

- `alert/confirm/prompt`, downloads, `window.open`, microphone/SpeechRecognition are blocked there.
  Use `modal()` from `src/lib/ui.js`; offer Copy buttons instead of downloads.
- Speech goes through `src/lib/speech.js` only (it uses the platform `tts`/`dictation`
  capabilities when offered and browser fallbacks otherwise). `speech.listen()` must be called
  synchronously inside a click/keypress handler (nothing awaited before it).
- localStorage may be missing; persistence goes through `src/lib/store.js` only.
- Routing: `location.hash` is a plain view name: `#home #learn #drills #puzzles #play #progress`.
  Never put other state in the hash. Navigate with `ctx.go(view, params)` or any element with
  `data-go="<view>"` (its other `data-*` attributes become params, e.g.
  `<button data-go="drills" data-id="square-color">` → `drills.show({ go:'drills', id:'square-color' })`).
- Hash names that are not views but match an element id inside `#v-learn` open the guide at
  that section (`learn.hasAnchor(id)` decides).

## Design rules (all UI work)

Monochrome page + stone-grey board + one red accent (the blindfold). Use only the CSS
variables and classes in `src/css/base.css`; never hard-code new colours. Fonts: `--display`
(Archivo, headings/prompts) and `--font` (Inter).

- Shared classes: `.wrap` (centred 1240px column with gutters), `.band` (vertical section
  padding), `.split` (board + panel two-column ≥880px, stacked below), `.board-col`, `.panel`,
  `.stack`, `.row`, `.btn` (`.primary` red, `.dark`, `.ghost`, `.big`, `.wide`, `.good`, `.bad`,
  `[aria-pressed=true]`), `.seg` (segmented buttons, `aria-pressed`), `.input` (`.big`),
  `label.lab`, `.check`, `kbd`, `.chip` (`.on`, `.ok`), `.meter>i` (`.accent`, `.good`),
  `.prompt` (huge drill prompt; `.md` smaller), `.feedback` (`.good`/`.bad`), `.notation`,
  `.movelist`, `.muted`, `.small`, tables (`.stack-t` stacks on phones).
- Module CSS goes in your own `src/css/<module>.css`, scoped under your view id
  (`#v-drills …`). Keep it small.
- Must work at 320–400px wide with no horizontal scroll, beside a chat (~700px) and on desktop.
  Touch targets ≥ 44px, inputs 16px+, visible focus, stable element ids.
- Text sizes are written in px and built in rem (`textInRem` in `tools/parts.mjs`), so that they follow the
  text size set in the browser. A size that must stay with its box, such as the coordinates on a board, is
  written `PX`. Media queries stay in px, except the ones for narrow tables, which depend on the text.
- A phone held sideways (`max-height:479px`; in practice 568 to 1000px wide and 300 to 450px high) shows the
  task and its answers without scrolling: the whole board, all keys, the move and the box to type the next one.
  Boards take their size from the height that is left (`--dr-other` in the drills, `100svh` in Play and Puzzles).
  Below 760px wide the card of a drill with a big board reaches the edges of the screen, so that the board and
  the keys or pieces fit side by side.
- Light and dark themes come from the tokens (`light-dark()`); check both (`--dark` in smoke).
- Contrast: red text uses `--accent-text` (`--accent` is for fills, rings and marks); text on an
  accent fill uses `--accent-ink`, on a good fill `--good-ink`. Never fade text with `opacity`.
  Text needs 4.5:1 and control borders, rings and selected states 3:1, in both themes. A state
  shown only by a background or shadow also needs a sign in forced colours (see the
  `@media (forced-colors:active)` block in base.css).
- Sentence-case labels. No emoji or icon fonts, no ALL-CAPS letter-spaced labels, no "01/02"
  numbering, no slogans or filler text. Text is short, concrete and correct.
- Spelling: British words with -ize endings (colour, centre, practise as a verb, analyse; memorize,
  recognize, visualization). Curly quotes and apostrophes (“ ” ’), en dashes in ranges (a1–h8).
- Values derived from data or user input go into the DOM via `textContent` or `esc()`.
- Keyboard: every drill/puzzle/game is fully playable from the keyboard (Enter submits, shortcuts
  shown with `<kbd>`), and on a phone by touch. Handle Enter in a keydown listener on the input
  (preventDefault, once per press, not during an IME composition) and on the submit button's click: a
  frame sandboxed without allow-forms never fires the form's submit event, which stays only as a
  fallback that never sends twice.
- When a button that was pressed disappears (Start, Try again, Next), the focus goes on to what took its place:
  the box to type in, or on a touch screen, where that would open the keyboard, the card or the heading
  (`tabindex="-1"`). It never falls back to the page. The drill runner does this after Start and Continue; a drill
  calls `api.keepFocus()` when it hides or disables a button of its own. A held Enter presses only the first
  button, not also the one that has the focus next (a listener in `ui.js`), except in `[data-held]`: Back and Next
  in the review of a game. A held answer key in a drill answers one question.
- Drills, puzzles and Play scroll the page themselves so that the task stays in view. The browser's own scroll anchoring
  would move it once more when a part of the page grows or is replaced, so it is off there (`overflow-anchor` in
  drills.css and puzzles.css) and for hidden texts (`.visually-hidden`).
- Unavailable buttons (`.btn[disabled]`, `.btn[aria-disabled=true]`) get their look from base.css
  (--ink-2 text, --line border, GrayText in forced colours). Never fade a control with opacity, which
  also fades its focus ring. A button that can go off by its own press (Peek, Take back, Next at the end of a
  review) must keep the focus: turn it off with `setOff` (aria-disabled). Its click handler then has to ask
  `isOff`, or to answer such a press itself.
- What a screen reader is to hear goes into one live region in one piece (`#dr-live`, `#pz-live`, `#play-live`): lines
  that change together, and the parts of a line with a bold word in it, are read in any order, and a panel that is
  drawn often would be read again and again.
- The header is sticky from 760px and keeps to one row there; its height is `--head-h` (61px, unset
  below 760px and 0 on screens under 480px high, where it scrolls away). Sticky offsets and scroll padding
  use `calc(var(--head-h) + Npx)`.

## Shared modules

### `src/lib/squares.js`
`FILES, RANKS, SQUARES (a1..h8), fileIdx(sq), rankIdx(sq), sqName(f,r), isSquare(s), isLight(sq),
colorName(sq), sameFile, sameRank, sameDiagonal(a,b), DIRS {'up-right':[1,1],…}, DIAGONAL_DIRS,
ray(sq, dir) (squares to the edge, exclusive), rayEnd(sq, dir), between(a,b), knightMoves(sq),
kingMoves(sq), isKnightJump(a,b), knightDistance(a,b), knightPath(a,b), emptyBoardReach(type, sq),
randomSquare()`.

### `src/lib/ui.js`
`$, $$, esc, h(html), anew(el, text), setOff(button, off), isOff(button), steadyPress(), atFirstTouch(fn), pick, randInt(lo,hi),
shuffle, sleep, todayKey, fmtClock(sec),
Timer(seconds,{onTick,onEnd}).start()/.stop(), toast(msg,{kind:'info'|'good'|'bad', ms}),
modal({title, html, actions:[{label, primary, danger, value}]}) → Promise<value|label|null>,
onKeys(map,{inInputs:[]}) → unbind, reducedMotion()`.
- `anew`: the text for a live region that may already hold the same words (a second refused move). A browser
  reports only what has changed, so equal words get a space at the end that nobody sees or hears.
- `steadyPress`: for a group of buttons whose press can move them on the screen (a list opens, the page goes to a hint).
  After a press that has moved its button, a tap on another one of the group within 600 ms is the second half of a
  double tap and does nothing.
- `toast`: the live region exists from start-up; `bad` messages stay 8 s, others 2.6 s (`ms` overrides).
- `modal`: focus starts on the first action that is not `danger` (a `danger` action is styled like
  `primary`), so list the safe choice first. While open, the rest of the page is inert, Tab stays in
  the dialog, keys never reach the view's shortcuts, and a held Enter/Space or one pressed within
  300 ms of opening does nothing. The body text is the dialog's description (form controls in it
  are left out). Escape, a click on the backdrop and a change of view resolve `null`.

### `src/lib/board.js`
```js
const b = new Board(containerEl, { orientation:'white'|'black', coords:true, mode:'pieces'|'dots'|'ghost'|'blank', onSquare:(sq, ev)=>{}, label, describe:true });
b.setPosition(fen | placement | {e4:'wP', …}); b.position → map; b.put(sq, code|null)
b.setMode(mode); b.setOrientation('white'|'black'); b.flip(); b.setCoords(bool); b.setOnSquare(fn)
b.mark(sqOrList, cls); b.unmark(sqOrList, cls); b.clearMarks(cls?); b.flash(sqOrList, cls, ms)
   // mark classes styled in base.css: last, sel, hint, target, focus, good, bad, check, path
   // sel, hint, focus and good carry an inset --ink ring (≥3:1 against both squares, both themes);
   // bad has a dashed --ink outline, so right and wrong differ without colour
b.setLastMove(from, to); b.setLabels({ e4:'1' }); b.setArrows([[from,to,cls?]])  // cls '', 'alt', 'good', 'bad'
b.setVeil(text|false)   // opaque cover with the red blindfold band and a label
await b.peek(ms)        // show pieces (no veil) for ms, then restore mode/veil
b.destroy()
fenToMap(fen), mapToPlacement(map), PIECE_NAMES {k:'king',…}
describePosition(map)   // 'White: king e1, rooks a1 and h1. Black: king e8.' ('' for none); positionToText's words without the side to move
```
Piece codes are `'wK','wQ','wR','wB','wN','wP','bK',…`.
Accessibility: the board is one image (`role="img"`) named by `label` (or `b.el`'s `aria-label`,
which a view may update); its squares are hidden from assistive technology. Its description
(`aria-describedby`, kept up to date by the board) is what it draws, read from the squares themselves:
the shown pieces in words (`describePosition`), nothing in the dots, ghost and blank modes, and only the
veil's text while veiled (a peek describes the pieces while they show). So it never says more than the
board shows, and a label must not either. `describe:false` leaves the description out.
Board text keeps its contrast on marks: coordinates sit on a patch of their square's colour, and a label
on a filled mark or on a board with arrows gets a badge (labels are drawn above the arrows). A label grows with
the text size only up to 45% of its square, and the rings for right and wrong are thinner on squares under
30px, so that the mark can be seen around it.
Illustrations in static HTML: `<div class="static-board" data-fen="…" data-mode="pieces"
data-orientation="white" data-coords="true" data-marks="e4:hint,d5:target"
data-arrows="g1-f3,f3-e5:alt" data-labels="e4:1,f6:2" aria-label="…"></div>` is rendered
automatically (`ctx.renderStaticBoards(root)` for content added later).

### `src/lib/store.js`
`store.prefs` (this page's copy), `store.setPref(k,v)`, `store.savedPref(k)` (what is stored now, by
whichever tab; undefined where nothing can be read), `store.recordDrill(id, score, extra?) → {best,isBest}`,
`store.drill(id) → {best, runs, last:[{s,t}], at}`, `store.markPuzzle(setId, puzzleId, solved)`,
`store.puzzleSet(setId) → {solved:{id:t}, tried:{id:t}}`,
`store.recordGame({ kind:'game'|'endgame', id, level, blind, color, result:'win'|'loss'|'draw'|'resign'|'abort', peeks, illegal, plies, aids? })`
(`aids`: `{ peek, mine, all, moves, takeback, explain }` counts; `peeks` is their sum without take-backs),
`store.games()` (the last 60, and of the older ones the last win of each kind the course asks for, so that what
is done stays done), `store.streak()`, `store.onChange(fn)` (also called for other tabs' and devices' saves
and when `localOk`/`syncState` change), `store.importData(backup) → bool` (false, changing nothing, when
the backup cannot be read), `store.reset({ account }?)` (clears this browser and its other tabs, and the
cloud doc only when `account` is true; default `store.hasAccount`), `store.hasAccount` (the viewer's
account doc is known: signed in, with `db` and `user`), `store.localOk` (localStorage saves work),
`store.syncState` (`'off'|'syncing'|'synced'`).
Copies are merged, never replaced: each save merges what localStorage holds, other tabs arrive through
the `storage` event, and the cloud doc `data/users/<id>/progress` is followed with `onSnapshot` (or
`get()` with retries), written only after a server read has answered, one `set()` at a time (a slow one
is waited for, never overlapped), never with empty data. `merge(a, b)` never throws, whatever the size or
shape of its input (malformed parts are left out; kept values are plain JSON), and honours `data.resetAt`:
a copy with an older `resetAt` keeps only what it recorded after the newer reset. A reset made without the
account never applies to the account's doc: its progress comes back into this browser at the next sync.
Never assign `store.data`.
Prefs keys in use: `voice` (bool), `voiceRate`, `orientation`, `blind` (0–4), `level` (1–8),
`color`, `setup`. Add your own prefs with a module prefix (`drills.orientation`, `puzzles.view`).

### `src/lib/speech.js`
`speech.ready` (Promise), `speech.canSpeak()`, `speech.canListen()`, `speech.speak(text,{rate})`
(Promise, never rejects; does nothing when `speech.enabled` is false), `speech.stopSpeaking()`,
`speech.listen({ onPartial(text), onFinal(text, alternatives?), onState(state, reason) }) → bool`
(call synchronously from the click handler), `speech.stopListening()`, `speech.onAvailability(fn)`.
Hide mic buttons when `!speech.canListen()` and speaker toggles when `!speech.canSpeak()`;
re-check on `onAvailability`.
One voice, newest text only: in claude.ai, `speak()` waits for the capability check, and once the
Claude voice is offered nothing is read by the browser voice (an error skips that text). A newer
`speak()` or `stopSpeaking()` resolves the earlier call at once and it is never said later. When
the viewer turns the Claude voice off, `canSpeak()` becomes false and `onAvailability` fires.
`speech.enabled` is read when `speak()` is called.

### `src/lib/curriculum.js`
`DRILLS` (id → {name, stage, kind 'timed'|'count'|'level', seconds|questions|levels, target, blurb}),
`PUZZLE_SETS`, `ENDGAMES` (kqk/krk/kpk with moveLimit), `GAME_SETUPS`, `BLIND_LEVELS` (0–4),
`STAGES`. Ids are permanent (saved progress uses them).

### `src/main.js`
Router + `ctx = { store, speech, go(view, params), view, renderStaticBoards }`.
Each view module exports `init(ctx)` (once), `show(params)`, `hide()`, and optionally
`snapshot()` → plain JSON and `restore(state)` (used to survive a page republish).
Only VIEWS' own names count (`Object.hasOwn`); unknown names open Home. The claude.hot snapshot is
`{ view, views }`: with an empty hash, main.js puts the view back with `history.replaceState` (the guide
at its section) before any `restore()` runs. Nothing takes focus on the first route or a restore; after a
later navigation main.js focuses the view's h1 (or the guide section's h2) without a ring or scrolling.
`document.title` does not change. A button with `data-mode="game"` and `data-go="play"` opens Play's
Game tab; every button that opens a blind game carries it.

## Modules and their contracts

### Engine — `src/lib/engine.js`, `src/lib/engine-worker.js`, `src/lib/engine-client.js`
`engine.js` is pure JS: no DOM, **no imports** (it runs in a Worker, the page and Node).
```js
export const LEVELS = [{ level:1, name, desc }, … up to 8]   // names in sentence case, no Elo claims
export function legalMovesUci(fen) → string[]               // 'e2e4', 'e7e8q', 'e1g1' (castling as king move)
export function perft(fen, depth) → number
export function bestMove(fen, { level=4, history=[], depth, timeMs } = {})
   → { uci, score /*cp, side to move*/, mate /*moves to mate, ±, or null*/, depth, nodes, pv:[uci] }
   // history: FENs of earlier positions of the game, for repetition draws. depth/timeMs override level.
export function mateMoves(fen, n) → string[]   // every first move (uci) that forces mate in ≤ n (n = 1..3)
```
`engine-worker.js`: `onmessage({data:{id, cmd:'bestMove'|'mateMoves', fen, opts, n}})` →
`postMessage({id, result})` or `{id, error}`.
`engine-client.js`: `export { LEVELS }` and
`export function createEngine() → { bestMove(fen, opts) → Promise, mateMoves(fen, n) → Promise, stop(), terminate() }`
using a Worker from a Blob of `WORKER_SRC`, falling back to calling `engine.js` directly
(after a `setTimeout` yield) if Workers fail.

### Move text — `src/lib/movetext.js`
Uses chess.js (`import { Chess } from 'chess.js'`).
```js
export function parseMove(chess, text) →
   { ok:true, move:{ from, to, promotion?, san } }
 | { ok:false, code:'empty'|'unrecognized'|'ambiguous'|'illegal', message, candidates?:[san] }
export const EXAMPLES = 'e4, Nf3 or knight to f3'   // named by the messages when no piece was given
export function sanToWords(san) → string        // 'Nxf3+' → 'Knight takes f3, check'
export function pieceList(fen) → { w:['Kg1','Qd1','Rf1','f2',…], b:[…] }   // K Q R B N then pawns (pawns as bare squares)
export function positionToText(fen) → {
  white: 'Kg1, Qd1, Ra1, Rf1, f2, g2, h2',      // compact list, same order as pieceList
  black: 'Kg8, f7, g7, h7',
  toMove: 'White' | 'Black',
  words: 'White: king g1, queen d1, rooks a1 and f1, pawns f2, g2 and h2. Black: king g8, pawns f7, g7 and h7. White to move.'
}
```
`chess` is a chess.js `Chess` instance; `parseMove` must not mutate it.
A file or rank the learner names is never dropped to make a move fit ('a-rook to e8' is refused when
only another rook can go there); the refusal then ends with a tip naming the piece that can, as SAN
('(for your rook on f1, write Rd1)'). A lower-case 'b' before a capture is the b-pawn when there is one.
A bare leading move number is ignored ('1 e4', 'one e4'). Several moves at once ('e4 e5') are
`'unrecognized'`; `'ambiguous'` can come with a single candidate when a spoken 'two'/'too' may name a
piece on rank 2 ('rook two a1'). Views count only `'illegal'` as a mistake.

### Data — `src/data/openings.js`, `src/data/puzzles.json`, `src/data/endgames.json`, `tools/*.mjs`
```js
// openings.js
export const OPENINGS = [{ id, name, moves:[san…] }]     // standard names, every line legal
export function bookMoves(fen) → san[]                    // continuations from OPENINGS for this position
export function bookLines() → [{ id, name, moves, fen }]  // the lines as replayed
export function bookReady() → Promise                     // replays the book in idle slices (drills call it early)
```
`src/views/play-logic.js` `bookIndex` builds its own index from `OPENINGS` in idle slices, so the
`{ id, name, moves }` shape is relied on outside `openings.js`.
`puzzles.json`: `{ version:1, sets:{ patterns:[…], mate1:[…], mate2:[…], traps:[…], games:[…] } }`
```jsonc
{
  "id": "m1-1wals5b",        // unique, stable: a hash of the content (saved progress is keyed by it)
  "fen": "…",                // position to solve; side to move = solver; without "moves" it is at move 1, which "note" follows
  "goal": "mate1" | "mate2" | "mate3" | "win",
  "level": 1 | 2 | 3,        // difficulty
  "title": "…",              // required for patterns/traps/games
  "intro": "…",              // optional text shown before solving
  "start": "…",              // move-sequence puzzles only: FEN the moves start from
  "moves": ["e4", "e5", …],  // move-sequence puzzles only: SAN from start to fen
  "tree": { "Qxf7#": {} },   // accepted solver moves (SAN) → node { reply?: SAN, next?: tree }
                              // no reply = goal reached after that move
  "line": ["Qxf7#"],         // main line: solver, reply, solver, …
  "note": "…"                // optional explanation shown after solving
}
```
`endgames.json`: `{ kqk:[{fen, moves}], krk:[{fen, moves}], kpk:[{fen, moves}] }` — White to move.
`moves` = number of White moves needed with best play by both sides to reach the goal
(checkmate for kqk/krk; promotion to a queen that cannot be captured at once, for kpk), computed by a
retrograde solver. Every kpk position is a theoretical win. Lists may be empty while the data is
being generated: the play view must then fall back to its own random legal positions.

Puzzle set rules (checked by `tools/verify-data.mjs` and `test/data.test.mjs`): within each set the
puzzles run from level 1 to 3 in list order, and the view serves them in that order. No exercise
appears twice in a set, mirrored or colour-swapped copies included (`checkSetRules` with
`exerciseKeys`). In mate1 and mate2, neighbours within a level never have the same material. In a
`win` puzzle the best move scores at least 200 cp at depth 9 and beats every other move by at least
250 cp.

Current data: 104 opening lines; puzzles patterns 15, mate1 120, mate2 80, traps 15, games 40;
endgames kqk 40, krk 40, kpk 40. Rebuild and check:
`node tools/gen-puzzles.mjs [--only set,…] [--cache file.json] [--out file.json] [--keep file.json|none]`
(deterministic: the computer games are seeded; `--keep`, default `src/data/puzzles.json`, keeps every
shipped mate1, mate2 and games puzzle unless it now fails a check or a hard rule, because saved progress
is keyed by the ids; `test/data.test.mjs` pins the shipped ids, and m1-026axbg was retired as the
colour-swapped duplicate of m1-15gjqlt), `node tools/gen-endgames.mjs`, `node tools/verify-data.mjs` (brute-force
check with chess.js, about 50 s), `node --test test/data.test.mjs`. Both checkers accept
`PUZZLES_JSON=file` and `ENDGAMES_JSON=file`. Guide navigation in Chromium:
`GUIDE_BROWSER=<build dir> node --test test/guide-claims.test.mjs`, `SHELL_BROWSER=<build dir> node --test
test/shell.test.mjs` and `APP_BROWSER=<build dir> node --test test/app.test.mjs` after a build.

### Views (each owns `src/views/<v>.js`, `src/content/<v>.html`, `src/css/<v>.css`)
- **Guide** (`learn`): the written course. Running text is held to `--ln-text` (34em, about 70
  characters a line). Its `data-claim` types (endgame-limits, echo, spoken, refusal, command, board-look,
  quiz-tap, …) are checked against the app by test/guide-claims.test.mjs, so changing those messages
  means updating the guide.
- **Drills** (`drills`): drill picker + runner framework (`src/views/drills.js`) and drill modules
  `src/drills/<id>.js`, one per id in `DRILLS`. Drill module contract:
  ```js
  export default {
    id: 'square-color',
    mount(el, api) {},   // build the drill's play area once in el (empty element)
    start(api) {},       // begin a run (new questions; timed drills are timed by the framework)
    stop() {},           // stop timers/listeners/speech of the current run
  }
  // api (from the framework):
  // api.meta (DRILLS[id]); api.answer(correct, { expected, given, explain }) — counts the answer,
  // shows feedback, keeps score; api.end(score?) — finish the run (count/level drills call it;
  // timed drills end automatically); api.board(el, opts) → Board; api.running; api.score;
  // api.store, api.speech, api.toast, api.onKeys(map) (auto-unbound when the run stops);
  // api.setStatus(text) — small status line under the drill (e.g. "Level 3 · 8 moves").
  ```
  Level drills (`move-memory`, `recall`) report the highest level passed via `api.end(level)`.
  The full drill API (review, pause, wait, later, feedback, keepFocus, keys, opt, say, choices, squareEntry,
  dock, touch, the `show` element of `answer` and `pause`, data-fit boards, and the optional module
  fields options, how, tap, tip, wide, disabled, idle, option) is documented in the header comment of
  `src/views/drills.js`; that comment is the reference. A count run is recorded as soon as its last
  question is answered; other stopped runs are never recorded. Escape behaves like Stop and does
  nothing inside a text field; the runner ignores an Enter whose default was prevented. restore()
  reopens the drill that was open, on its start screen. A run starts with its card at the top of the
  screen; on a phone held sideways with the part marked `data-top`, one per drill, right under the score. It goes back
  there when a phone is turned during a run; while a wrong answer is explained, the explanation comes into view
  instead, with its button and its board (`run.explain`).
  A drill with a big board (`wide: true`) has the whole width during a run up to 1179px: beside the text there
  would be no room for the clock, the pieces or the keys next to the board.
- **Puzzles** (`puzzles`): set picker + blind solving UI over `puzzles.json`. `puzzle-logic.js`
  `usable()` is a cheap check when a set is listed and `playable()` checks the tree's moves when a
  puzzle opens; a puzzle that fails is left out of its set. Its snapshot keeps the moves played and the tries and
  help so far, also while the moves before the puzzle are read again; the moves are replayed on restore only if
  they still match the tree. An unfinished puzzle keeps its tries and help while others are opened on the same
  visit (`opened`). A puzzle whose solution was just shown counts as tried, not as solved, until another one has
  been opened. Another puzzle of the open set opens with its task and the move box in view (`showWhole`). After a
  typed move the reply and the move box are brought into view together (`showBox`), and after a refused one the box
  with its message; a hint comes into view with the box too. When a phone is turned, what the learner was looking at
  comes into view again, unless they have scrolled away from the puzzle. What happens by itself does not move a
  learner who has scrolled away: the end of the moves being read (`inPlace`) and, in Play as well, the message that
  nothing was heard after Speak (`from`).
- **Play** (`play`): blindfold games and endgame drills against the engine. One game can be unfinished,
  the pref `play.current`, and all tabs share it: the tab that moves saves it (`save`), another tab that
  sees a different one puts its own away and offers the saved one (`catchUp`), and a tab that closes saves
  only if nobody else has since (`leave`). Every new game goes through `makeRoom`: if a move was played in the
  unfinished game, this tab's or another's, it asks first, and then records that game as abandoned, once, as it
  stands by then. A game that ends is stored as null; where nothing is stored at all (not allowed, or the site's
  data were cleared) a tab keeps the game it has. Screen readers hear the last move, and the board check that
  follows it, as one text (`tell`). After Start a phone goes to the game; a wider screen stays at the top of
  the page if the board, the last move and the move box are whole there, and otherwise goes on to them (`scrollToGame`).
  Where the move box sticks to the bottom of the screen, the page goes on until it no longer covers the last move or
  the start position. Board checks, long messages, a list asked for, the board of a peek and the result are scrolled
  into view no further than needed (`reveal`). After a peek the page stays there: a way back would move the board
  under a finger that is about to play. The
  examples beside the move box and in its messages are moves of the game's own kind and colour (`moveExamples`,
  put in the place of `EXAMPLES` by `refusalText`). Until a view of the board is
  chosen, a game starts with Dots and an ending with Empty board (`viewOf`). At Move list only and
  Fully blind a refused move shows only a message that reveals nothing; Explain (or typing 'why')
  gives the full reason and is counted as an aid (`aids.explain`). The result's 'Board looks' stat is
  `peekCount`, the same number as Progress's column. Voice input goes through `play-logic.js`
  `parseSpoken`, shared with Puzzles: other transcripts are tried only when the best one is
  'unrecognized' or 'empty', and never one that drops a named piece, file or rank.
- **Home** and **Progress**: `progress-model.js` `puzzleCounts(store, setId)` counts only
  ids in the set's current list; `started(store)` is true once anything is recorded. store.js merge()
  leaves out entries stamped more than a day ahead (a device clock that was ahead).

## Website (`build-site.mjs`, `site/`)

- Build: `node build-site.mjs [--site https://example.com/] [--out <dir>] [--dev]` (default `dist-site/`).
  The address goes into canonical links, sitemap, shared links and structured data; it comes from
  `--site`, else `SITE_URL`, else `url` in `site/config.json`, and without one those parts are left out.
  Look at the result with `node tools/serve.mjs <dir> [--base /folder/]`.
- Tests: `node --test test/site.test.mjs` (the page list, every text, every built page) and, in Chromium,
  `SITE_BROWSER=<dir> node --test test/site-browser.test.mjs`.

| Part | What it holds |
|---|---|
| `site/pages.mjs` | the list of pages: address, title, description, heading, text file, the days it was published and updated |
| `site/text/*.html` | what is written on each page below its tool, or the whole page |
| `site/lib/compose.mjs` | the inside of `<main>` for each type of page, from `src/content/*.html`, the guide's sections and the texts |
| `site/lib/render.mjs`, `prerender-entry.js` | run the real views in a fake browser (linkedom), so that pages are complete without a script |
| `site/lib/document.mjs`, `schema.mjs`, `links.mjs` | head, header, footer; structured data; links made relative and checked |
| `site/lib/assets.mjs` | styles per page (with `light-dark()` turned into media rules), scripts per page, fonts |
| `site/boot/*.js` | start a page in the browser: the same view takes over what is already there |
| `site/fonts/`, `site/static/` | made by `tools/make-fonts.py` and `tools/make-images.cjs`; `tools/fallbacks.cjs` measures the stand-in fonts |
| `site/config.json` | name, `shortName` (below the icon on a phone), address, who runs the site, codes for Search Console and Bing; `readConfig` in `build-site.mjs` names what is wrong in it |

Rules that keep one set of views good for both:

- A page has one view. A screen that is not on it lives at its own address, so a view that misses the
  element it needs calls `ctx.go(view, params)`; `src/lib/routes.js` turns that into the address. Links
  drawn by views get their address from `hrefFor` in `src/lib/links.js`, buttons with `data-go` in the
  page's HTML become links at build time.
- Drawing a view must not need the browser: no measuring, `matchMedia`, storage or timers before the first
  user action without a fallback. What a visitor's own progress changes must not move the page.
- Nothing is loaded from other sites, and nothing takes the focus or scrolls when a page opens.
- The first paint waits for the mark after the tool (`#tool-read`), because a tool's parts do not all
  stand in the order of the file; on a slow line they would change place. A script that does not arrive
  or fails puts a sentence into `#load-note`.
- A page opens at its beginning, but after a reload or Back a puzzle page brings back the open puzzle and
  the moves played in it (`site/boot/puzzles.js`, in sessionStorage, for this tab only).
- An update takes the styles and scripts of the old build away, and browsers keep pages for ten minutes.
  A page that finds one of its own gone (404) loads itself again, once a minute at most (`AFRESH` in
  `site/lib/document.mjs`).
- Addresses are permanent. A page that moves keeps its old address in `REDIRECTS`. Change a page's
  `updated` day when what it says changes, and only then; its `published` day never changes.

### Page texts (`site/text/`)

A text is for someone who arrived from a search and may see only this page. It explains the skill
behind the tool above it, with worked examples, and says what the page's title promises. It does not
repeat the tool's own instructions, the guide chapter it links to, or another page.

- Form: `<section class="ln-sec"><h2>…</h2><div class="ln-text">…</div><figure class="ln-fig">…</figure></section>`,
  two to five sections, the figure optional. `site/text/drills/square-color.html` is the model. Tags and
  lengths are in `test/site.test.mjs`. No ids, styles or `data-go`; links are written from the site's
  root (`/drills/same-diagonal/`), and a page's name as link text leads to that page.
- Facts: everything checkable carries a claim, see below. Facts about players, research and other sites
  come from `docs/research-notes.md` with their source; a new one is added there first.
- Language: for a club player who has never played blind. Plain sentences, “you”, the main point first.
  No “we”, no praise of the site, no questions to lead in, no lists of three for rhythm. Buttons, drills,
  levels and paces are named as on the screen, without quotation marks (press Check); switches, settings and
  their values stand in them (set “Board seen from” to “Black”), and so do the views of the board and the
  starting positions in Play (“Empty board”, “Kings and pawns”).
- Boards: `<div class="static-board" data-fen data-marks="e4:hint" data-arrows="a1-h8" data-labels="e4:1"
  aria-label>` inside a figure with a caption; at least one claim in the figure. A position that matters is
  also given in words (`data-position`), as the reader would hear it.
- A page of type `guide` is an article under `/learn/` that only the website has, such as
  `learn/chess-visualization/`. The footer lists it below the chapters.
- “h-pawn”, “d-file”, “a1–h8” and routes of up to five squares stay on one line by themselves
  (`keepTogether` in `site/lib/compose.mjs`).
- `<!-- @pages endgame -->` puts in cards for every other page of a type, `<!-- @puzzle mate1/<id> -->` a puzzle
  with its answer behind a click, `<!-- @contact -->` the contact line.
- `node --test --test-name-pattern="drills/find-square" test/site.test.mjs` checks one text.

### Checked statements (`test/claims.mjs`)

The guide and the page texts are checked by one module. A statement about squares, moves, positions,
endings, numbers or the app carries `data-claim="type args; type args"` on the smallest element that says
it. The check works the fact out from chess.js, the endgame tables and the app's data, and asks for the
words that say it. Every word of a marked sentence has to be asked for by one of its claims, apart from a few
small ones such as “the”: a changed number, an added “not” or a word that no check knows is an error, which
names the line, the sentence and the words. So a change of wording usually needs the same change in the check.

- The types are the keys of `CLAIMS`, each with a comment. The general ones are in `test/claims.mjs`, those of
  single sentences in `test/claims/*.mjs`, one file for each group of pages (`gd-…` in `guide.mjs` is the guide).
- Statements about every square are in `RULES`, with the exact words in `RULE_TEXT` and shorter wordings in
  `RULE_ALSO`.
- Names of buttons and settings: `label <file> <Words_with_underscores>` looks them up in the file that shows them.
- Facts about people, records, research and other services cannot be worked out. Such a sentence stands word for
  word in `test/claims/facts.mjs`, after it was compared with `docs/research-notes.md`; only then does it pass.
- The description of a board (`aria-label`) is compared with its pieces, rings, arrows and numbers. The wordings
  it may use are in `test/claims/boards.mjs`.
- Squares in a sentence with a geometric word, and numbers in digits, must be marked, or the test fails. Other
  sentences without a mark are read by no test.
- `test/claims.test.mjs` shows each kind in use, and that one changed word makes it fail.
