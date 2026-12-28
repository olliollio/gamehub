// Everyone may read everything, AI assistants included: being found is the point of this site.
import type { APIRoute } from 'astro';
import { pathOf } from '../i18n';

export const GET: APIRoute = ({ site, url }) =>
  new Response(`User-agent: *\nAllow: /\n\nSitemap: ${new URL(`${pathOf('en')}sitemap.xml`, site ?? url).href}\n`, {
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
