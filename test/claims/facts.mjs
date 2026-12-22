// Facts about players, records and research, and about the services the site uses. No program can work them out, so
// a sentence marked with note, score or boards-text has to stand here word for word. Each of these was compared
// with docs/research-notes.md, which names the sources. To change such a sentence: compare it with the notes,
// then change it in the text and here.
export default () => ({
  facts: [
    // src/content/learn.html, How it works
    'Blind players hold relationships, not a photograph',
    'It looks like a feat of photographic memory. It is not.',
    'The psychologist Alfred Binet put a questionnaire to blindfold players in the magazine La Stratégie in 1892 and published the results in 1893–94. He concluded that blindfold play relies on several kinds of memory, abstract knowledge of the position and verbal recall of the moves, rather than on a photograph-like picture.',
    'Timur Gareyev, who played 48 blindfold games at once in 2016, used a memory palace, a technique in which you store what you want to remember in the rooms of an imagined building. UCLA researchers who studied him concluded that he does not have a photographic memory.',
    'In a study of 1973 by William Chase and Herbert Simon, a master, a weaker player and a beginner saw positions for five seconds and rebuilt them from memory. With positions from games the master was far ahead. With the same number of pieces placed at random the master did no better than the others; later experiments found that stronger players keep a small lead even there. Chase and Simon concluded that a master remembers familiar groups of pieces instead of single ones.',
    'In a small pilot study, players who solved tactics blindfold became faster and their rapid ratings rose, while their standard ratings did not change significantly.',
    // src/content/learn.html, Further reading
    'The book: Eliot Hearst and John Knott, Blindfold Chess: History, Psychology, Techniques, Champions, World Records and Important Games (McFarland, 2009).',
    'The Top 3 Methods to improve your Visualization, a video by IM Kostya Kavutskiy on Lichess.',
    '7 levels of blindfold chess exercises, a graded set ending with analysing your own games without a board.',
    '48 blindfold boards: the tale behind the record, on Gareyev’s preparation.',
    // src/content/learn.html, History and records; the year and the heading of each entry are in guide.mjs
    'Blindfold play is older than modern chess: the first known blindfold games in Europe were played in Florence in 1265 or 1266, more than two centuries before the queen and bishop took their modern moves in the late 15th century.',
    'Philidor plays blindfold games at once at the chess club in St James’s Street (Parsloe’s), in May 1783. Sources give the day as 9 or 27 May.',
    'Binet publishes the results of his survey of blindfold players, begun with a questionnaire in La Stratégie in 1892. He concludes that they rely on abstract knowledge of the position and verbal recall of the moves, not a photograph-like picture.',
    'Simultaneous blindfold exhibitions are officially banned in the USSR as a health hazard, according to a single source. Hearst and Knott’s book, listed under Further reading, suggests that the health risks claimed for blindfold play have been much exaggerated.',
    'An invitation-only event for the world’s best players, held in Monaco and nearby. From the second edition, in 1993, every pairing plays one rapid and one blindfold game.',
    'At the Café de la Régence, Morphy plays blindfold against eight of the strongest players in Paris at once: 6 wins and 2 draws.',
    '20 boards in Philadelphia on 28 April 1900, a record then.',
    'In Hanover on 2 August 1902, 21 blindfold games against players from the tournament’s reserve section, a near-master field: 3 wins, 11 draws and 7 losses.',
    'In Moscow in December 1902, 22 games: 17 wins, 4 draws and 1 loss.',
    'At the Chicago World’s Fair on 16 July 1933: 19 wins, 9 draws and 4 losses. Wikipedia’s article on blindfold chess gives 1934, but 1933 is better supported.',
    'On 20 September 1937: 24 wins, 10 draws and no losses, in about 13½ hours.',
    '39 wins, 4 draws and 2 losses. The record stands until 2011.',
    'In Germany, on 26–27 November 2011: 25 wins, 19 draws and 2 losses.',
    'At the University of Nevada, Las Vegas, on 3–4 December 2016: 35 wins, 7 draws and 6 losses in nearly 20 hours. Gareyev rides an exercise bike while he plays. Guinness World Records recognizes the result in March 2017, and it is still the official record.',
    'In Sweden, in May 2026: 35 wins, 12 draws and 2 losses in more than 29 hours. That is one board more than Gareyev, but it is not an official record, because the opponents were allowed breaks.',
    // site/text/learn/index.html
    'No. The psychologist Alfred Binet, whose survey of blindfold players appeared in 1893–94, concluded that they rely on abstract knowledge of the position and recall of the moves, not on a picture like a photograph.',
    'Researchers at UCLA who studied the record holder Timur Gareyev concluded that he does not have a photographic memory.',
    'In a small pilot study by Marchesich and Tamburini, published in 2024, players who solved tactics blindfold for three months became faster at solving, and their rapid ratings rose. Their standard ratings did not change significantly.',
    'Hearst and Knott’s book on blindfold chess suggests that the health risks have been much exaggerated.',
    'Blindfold exhibitions against many opponents at once were banned in the Soviet Union in 1930 as a health hazard, according to a single source.',
    'The official record is 48 games at once, by Timur Gareyev in Las Vegas in December 2016: 35 wins, 7 draws and 6 losses.',
    'In May 2026 Axel Smith played 49 in Sweden, which does not count as an official record because his opponents were allowed breaks.',
    // site/text/drills/index.html, site/text/about.html
    'The second exercise comes from a video by Kostya Kavutskiy.',
    'The pages are delivered by GitHub Pages, which logs and stores the IP address of every visitor for security.',
    'In some browsers the sound of your voice is sent to a web service to be recognized, and some voices that read aloud work through a remote service, which then receives the text.',
  ],
});
