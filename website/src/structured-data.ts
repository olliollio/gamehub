/*
 * Facts about GameHub and its pages for search engines and AI assistants (schema.org, JSON-LD in the
 * page head, see Base.astro). Only write what the page itself says too, and no ratings or reviews
 * while there are no real ones: Google penalises made-up ones.
 */
import type { Text } from './i18n';

type Schema = Record<string, unknown>;

/** The name is shared with a much better known app, so say plainly which GameHub this is. */
export const NOT_TO_CONFUSE = 'It is not the GameHub app by GameSir, which runs PC games on Android.';

/** Absolute addresses of this site. */
export interface Addresses {
  /** English start page, stands for the site as a whole. */
  home: string;
  /** Start page in the language of the page. */
  start: string;
  /** The page itself. */
  page: string;
  /** Preview picture of the page. */
  image: string;
  logo: string;
}

const appId = (a: Addresses) => `${a.home}#app`;
const makerId = (a: Addresses) => `${a.home}#organization`;

const maker = (a: Addresses): Schema => ({ '@type': 'Organization', '@id': makerId(a), name: 'GameHub', url: a.home, logo: a.logo });

/** Start page: the site, who makes it, the program and the FAQ. */
export function startSchema(a: Addresses, t: Text, lang: string): Schema[] {
  return [
    maker(a),
    { '@type': 'WebSite', '@id': `${a.home}#website`, name: 'GameHub', alternateName: ['GameHub Launcher', 'gamehubdb.io'], url: a.home, publisher: { '@id': makerId(a) } },
    {
      '@type': 'SoftwareApplication',
      '@id': appId(a),
      name: 'GameHub',
      alternateName: 'GameHub Launcher',
      description: t.meta.description,
      disambiguatingDescription: NOT_TO_CONFUSE,
      url: a.start,
      image: a.image,
      applicationCategory: 'GameApplication',
      applicationSubCategory: 'Server browser',
      operatingSystem: 'Windows 10, Windows 11',
      offers: { '@type': 'Offer', price: 0, priceCurrency: 'EUR' },
      featureList: t.features.items.map((f) => f.title),
      publisher: { '@id': makerId(a) },
    },
    {
      '@type': 'FAQPage',
      '@id': `${a.start}#faq`,
      inLanguage: lang,
      mainEntity: t.faq.items.map((f) => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })),
    },
  ];
}

/** Every other page: what it is about and its place under the start page. */
export function pageSchema(a: Addresses, page: { title: string; description: string; crumb: string; lang: string; about?: Schema }): Schema[] {
  return [
    {
      '@type': 'WebPage',
      '@id': a.page,
      url: a.page,
      name: page.title,
      description: page.description,
      inLanguage: page.lang,
      image: a.image,
      isPartOf: { '@id': `${a.home}#website` },
      ...(page.about && { about: page.about }),
    },
    {
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'GameHub', item: a.start },
        { '@type': 'ListItem', position: 2, name: page.crumb, item: a.page },
      ],
    },
  ];
}

/** The numbers of a statistics page as a data set, with the day they were counted. */
export function statsSchema(a: Addresses, page: { title: string; description: string }, lang: string, counted: Date): Schema {
  return {
    '@type': 'Dataset',
    '@id': `${a.page}#data`,
    name: page.title,
    description: page.description,
    url: a.page,
    inLanguage: lang,
    dateModified: counted.toISOString(),
    isAccessibleForFree: true,
    creator: maker(a),
  };
}
