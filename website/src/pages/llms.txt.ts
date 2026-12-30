// A short summary of GameHub for AI assistants (llmstxt.org), made from the English texts so it never goes stale.
import type { APIRoute } from 'astro';
import { LANGUAGES, fill, pathOf } from '../i18n';
import { en } from '../i18n/en';
import { GAMES, PLANNED } from '../games';
import { NOT_TO_CONFUSE } from '../structured-data';

export const GET: APIRoute = ({ site, url }) => {
  const link = (path: string) => new URL(pathOf('en', path), site ?? url).href;
  const text = `# GameHub

> ${en.hero.lead}

GameHub is a free Windows program (Windows 10 and 11), also called GameHub Launcher. ${NOT_TO_CONFUSE}

- Games: ${GAMES.map((g) => g.name).join(', ')}. Planned: ${PLANNED.join(', ')}.
- Price: free, no account, no subscription.
- Needs: Steam and at least one of the games.
- Interface languages: ${LANGUAGES.map((l) => l.name).join(', ')}.
- Download: ${link('')}#download

## Games

${GAMES.map((g) => `- [GameHub for ${g.name}](${link(`${g.slug}/`)}): ${en.gamePages[g.key].lead}`).join('\n')}

## More pages

${GAMES.map((g) => `- [${g.name}: ${en.serverList.eyebrow.toLowerCase()}](${link(`servers/${g.slug}/`)}): ${fill(en.serverList.description, { game: g.name })}`).join('\n')}
- [${en.gameStats.overview.eyebrow}](${link('stats/')}): ${en.gameStats.overview.description}
${GAMES.map((g) => `- [${fill(en.gameStats.crumb, { game: g.name })}](${link(`stats/${g.slug}/`)}): ${fill(en.gameStats.description, { game: g.name })}`).join('\n')}
- [${en.modStats.eyebrow}](${link('stats/dayz/mods/')}): ${en.modStats.description}
- [${en.owners.eyebrow}](${link('server-owners/')}): ${en.owners.description}
- [${en.claim.eyebrow}](${link('my-servers/')}): ${en.claim.description}
- [${en.changelog.eyebrow}](${link('changelog/')}): ${en.changelog.description}
- [${en.footer.privacy}](${link('privacy/')}): ${en.privacy.description}

## Questions and answers

${en.faq.items.map((f) => `### ${f.q}\n\n${f.a}`).join('\n\n')}
`;
  return new Response(text, { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
};
