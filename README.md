# Blindfold chess trainer

This trainer teaches you to play chess without seeing the board. It has a written guide, 11 drills, 270 puzzles given in words, three endings and whole games against a computer. Visitors need no account, the site does not track them, and their progress is stored in their own browser.

The website is at **https://drdumbasss.github.io/**.

The same source makes two versions: a website, with a page for every drill, puzzle set, ending and chapter of the guide, and a single HTML file that works without a server.

## Try it

You need [Node.js](https://nodejs.org/) 22 or newer.

```
npm install
npm run site       # builds the website into dist-site/
npm run preview    # shows it at http://localhost:8080/
```

`npm run build` makes the one-file version instead: `dist/standalone.html`, which opens in a browser with a double click. When the computer is online, that version loads its typefaces from Google Fonts. The website loads nothing from other sites.

## Put it online with GitHub Pages

`.github/workflows/site.yml` tests, builds and publishes the site after every push to the `main` branch. It has to be switched on once:

1. Open the repository on GitHub, then **Settings → Pages**.
2. Under **Build and deployment**, set **Source** to **GitHub Actions**. GitHub then suggests workflows such as “Static HTML”: leave them alone, this repository has its own.
3. Open **Actions → Website → Run workflow**, or push a change.

A run that started before step 2 stops with the error “Get Pages site failed”. Step 3 starts a new one.

For a repository named `<owner>.github.io`, GitHub switches Pages on by itself, but with **Source** set to **Deploy from a branch**. Step 2 is needed there as well: otherwise this README takes the place of the home page after every change, for a minute or, if a test fails, until the next change that passes.

On a free GitHub account this works only while the repository is public. The address is then `https://<owner>.github.io/<repository>/`.

If you name the repository `<owner>.github.io` instead (in lower-case letters), the address is `https://<owner>.github.io/`. Google then treats it as a site of its own: it can show the site’s icon and name in its results, and it reads `robots.txt`. With the repository’s name in the address it does none of this, and some owners report that Google does not fetch the list of pages there either. An account can have only one such repository. Decide before you publish: when a repository is renamed, GitHub does not send visitors from the old address of its site to the new one.

**With your own domain:** enter it in **Settings → Pages → Custom domain**, then set up the DNS records that [GitHub’s instructions](https://docs.github.com/en/pages/configuring-a-custom-domain-for-your-github-pages-site/managing-a-custom-domain-for-your-github-pages-site) list. Tick **Enforce HTTPS** when GitHub offers it, which can take up to a day, and run the workflow again so that the pages carry the new address. It is best to do this before you tell people about the site: visitors’ saved progress belongs to the address and does not move with it.

## Tell Google and Bing about the site

No other site links to a new one, and at an address like `https://<owner>.github.io/<repository>/` search engines do not find the list of its pages by themselves. Tell them once the site is online:

1. Open [Google Search Console](https://search.google.com/search-console), choose **URL prefix** and enter the full address of the site, up to and including the last `/`. The other choice, **Domain**, works only with a domain of your own.
2. Google asks for proof that the site is yours. Under **HTML file**, download the file and do not change it. On GitHub, open the folder `site/static`, choose **Add file → Upload files**, add the file and commit. When **Actions → Website** shows a green tick, press **Verify** in Search Console. Leave the file there, because Google checks again from time to time.
3. Open **Sitemaps**, enter `sitemap.xml` and press **Submit**. For addresses at github.io Google often shows “Couldn’t fetch”, sometimes for months. If the address of the site followed by `sitemap.xml` opens in your browser, the file is in order, and Google can still reach every page through the links.
4. Enter the address of the home page in the search field at the top and choose **Request indexing**.
5. In [Bing Webmaster Tools](https://www.bing.com/webmasters), choose **Import** to take the site over from Search Console. If that does not work, add the address by hand and put the file `BingSiteAuth.xml`, which Bing gives you, into `site/static` as in step 2.

It can take days or weeks until the pages appear. If you move to your own domain, add the new address in the same way.

## Things to set

`site/config.json`:

| Field | Use |
|---|---|
| `name` | the site’s name for search engines, in shared links and when somebody installs the site as an app |
| `shortName` | the name under the icon of the installed app; keep it to about 15 letters |
| `url` | the address, needed only if the site is built somewhere other than GitHub Actions |
| `author`, `contact` | shown on the About page if filled in; the contact is an e-mail address or a web address that begins with `https://` |
| `googleVerification`, `bingVerification` | only if you verify with an HTML tag instead of a file: the code between the quotation marks after `content=`, not the whole tag |

The name at the top of the pages is written in `src/index.html`, and the one in their titles in `site/pages.mjs`. It also stands in the picture for shared links (`site/static/share.png`) and its description (`site/lib/document.mjs`), on the page for a missing address (`site/text/404.html`) and in the “Site” line of a game copied as PGN (`src/views/play-logic.js`). To change the picture, replace it with one of 1200 × 630 pixels, or change the words in `tools/make-images.cjs` and run it; its first lines say how.

The About page says that GitHub Pages hosts the site and that it uses no cookies, analytics or advertising. If you change the host or add statistics, change `site/text/about.html` too.

## Change something

| What | Where |
|---|---|
| A page’s title or description | `site/pages.mjs` |
| The home page | `src/content/home.html` for the part with the course, `site/text/home.html` for the text below it; the names and aims of the six stages are in `src/lib/curriculum.js` and, in the same words, in `src/content/learn.html` |
| The address of a drill, puzzle set, ending or chapter | `src/lib/routes.js`, and the links to it in `site/text/`; put the old address into `REDIRECTS` in `site/pages.mjs`, so that links from other sites keep working |
| The text below a drill, puzzle set or ending, and the About page | `site/text/` |
| A chapter of the guide | `src/content/learn.html` |
| A new puzzle | `src/data/puzzles.json`, after the last one of its level (`tools/gen-puzzles.mjs` explains the sets). `node tools/verify-data.mjs` checks it, and `npm test` names each page whose numbers it changes |

**On GitHub itself:** open the file, click the pencil, change the text and click **Commit changes**. **Actions** shows what becomes of it. With a green tick the change is online; a browser can show the old page for ten more minutes. With a red cross the site stays as it was: open the run, then **build** and **Run npm test**. The reason stands at the end, under “failing tests”.

The tests refuse a text with

- straight quotation marks or apostrophes: write “ ” and ’ (copy them from another sentence)
- I, we, my or our: who runs the site goes into `author` and `contact` in `site/config.json`
- a marked statement that is wrong, or true but in other words than its test. Statements about squares, moves, positions and numbers, such as “a knight needs 4 moves”, have the mark `data-claim` in the file, and the tests work them out again. The message shows the words that the test knows: use those. Other words, even true ones, have to be changed in the tests as well: look for the old words, without the full stop at the end, in the whole folder `test/`. If they are not there, or the message comes again, the test puts them together from squares and numbers: then keep the words of the message. Other pages may say the same sentence; `npm test` then names them, and they need the new words too
- a number in digits without such a mark, or a square without one in a sentence about lines, moves or colours (`ARCHITECTURE.md` explains the marks). No test can tell whether the other sentences are true, so check those yourself
- a link to another site that is not in `docs/research-notes.md`, or that lacks `rel="noreferrer"`
- a title with fewer than 15 or more than 60 characters, or a description with fewer than 100 or more than 160
- more than 480 words below a drill or a puzzle set, 560 below an ending or 650 on Play blind. Most of these pages are nearly full, so shorten another sentence when you add one

When a page says something new, enter the day in its entry in `site/pages.mjs`, for example `updated: '2027-03-01'`. Search engines read it.

On your own computer:

```
npm test                       # about a minute
node tools/verify-data.mjs     # checks every puzzle and ending again
```

`ARCHITECTURE.md` describes how everything fits together.

## Credits

- [chess.js](https://github.com/jhlywa/chess.js) by Jeff Hlywa: BSD-2-Clause
- [Chessnut pieces](https://github.com/LexLuengas/chessnut-pieces) by Alexis Luengas, in the smaller files that Lichess made of it: Apache-2.0
- [Archivo](https://github.com/Omnibus-Type/Archivo) and [Inter](https://github.com/rsms/inter): SIL Open Font License 1.1
