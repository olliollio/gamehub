// The list of all pages for search engines, with the address of every translation (robots.txt points here).
import type { APIRoute } from 'astro';
import { DEFAULT_LANG, LANGUAGES, pathOf } from '../i18n';
import { PAGES } from '../site-pages';

export const GET: APIRoute = ({ site, url }) => {
  const address = (path: string) => new URL(path, site ?? url).href;
  const entries = PAGES.filter((p) => p.listed).flatMap((p) => {
    const versions = [
      ...LANGUAGES.map((l) => ({ lang: l.code as string, href: address(pathOf(l.code, p.path)) })),
      { lang: 'x-default', href: address(pathOf(DEFAULT_LANG, p.path)) },
    ];
    const links = versions.map((v) => `    <xhtml:link rel="alternate" hreflang="${v.lang}" href="${v.href}"/>`);
    const updated = p.updated ? [`    <lastmod>${p.updated.toISOString()}</lastmod>`] : [];
    return LANGUAGES.map((l) =>
      ['  <url>', `    <loc>${address(pathOf(l.code, p.path))}</loc>`, ...updated, ...links, '  </url>'].join('\n'),
    );
  });
  const xml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">',
    ...entries,
    '</urlset>',
    '',
  ].join('\n');
  return new Response(xml, { headers: { 'Content-Type': 'application/xml; charset=utf-8' } });
};
