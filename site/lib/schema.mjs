// Structured data (schema.org, JSON-LD): what a page is, for search engines. Everything stated here
// is also on the page. Needs the site's address, so it is left out of a build without one.
export function structuredData({ page, site, crumbs, questions }) {
  const url = p => site.url + p;
  const here = url(page.path), id = { site: url('#site') };
  const graph = [];
  const lang = { inLanguage: 'en' };

  // Not marked up as an app (WebApplication): Google calls that invalid without ratings, and there are none.
  if (page.type === 'home') {
    graph.push({ '@type': 'WebSite', '@id': id.site, name: site.name, url: url(''), description: page.description, ...lang });
  }
  if (page.type === 'chapter' || page.type === 'guide') {
    graph.push({
      '@type': 'Article', headline: page.h1, description: page.description, url: here, mainEntityOfPage: here, image: url('share.png'),
      datePublished: page.published, dateModified: page.updated, isAccessibleForFree: true, isPartOf: { '@id': id.site }, ...lang,
    });
  }
  if (['drill', 'set', 'endgame', 'play', 'drills', 'puzzles'].includes(page.type)) {
    graph.push({
      '@type': 'LearningResource', name: page.h1, description: page.description, url: here, learningResourceType: LEARNING[page.type],
      interactivityType: 'active', educationalUse: 'practice', teaches: 'Blindfold chess', isAccessibleForFree: true, dateModified: page.updated,
      isPartOf: { '@id': id.site }, ...lang,
    });
  }
  if (questions.length) {
    graph.push({
      '@type': 'FAQPage', url: here,
      mainEntity: questions.map(({ q, a }) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })),
    });
  }
  if (crumbs.length > 1) {
    graph.push({
      '@type': 'BreadcrumbList',
      itemListElement: crumbs.map((c, i) => ({ '@type': 'ListItem', position: i + 1, name: c.name, item: url(c.path) })),
    });
  }
  // '</' would end the script element
  return graph.length ? JSON.stringify({ '@context': 'https://schema.org', '@graph': graph }).replace(/</g, '\\u003c') : '';
}

const LEARNING = { drill: 'Exercise', drills: 'Exercise', set: 'Puzzle', puzzles: 'Puzzle', endgame: 'Exercise', play: 'Game' };
