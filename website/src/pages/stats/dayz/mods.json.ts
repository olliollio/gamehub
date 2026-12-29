/* Every mod in use, for the search on the stats page (ModStatsPage.astro): gamehubdb.io/stats/dayz/mods.json */
import mods from '../../../data/stats/mods.json';

export const GET = () => new Response(JSON.stringify(mods), { headers: { 'Content-Type': 'application/json' } });
