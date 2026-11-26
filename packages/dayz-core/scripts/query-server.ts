/**
 * Manual smoke test against a live server:
 *   npm run query -w @gamehub/dayz-core -- 1.2.3.4:2302 [queryPort]
 */
import { queryDayZServer } from '../src/a2s.js';

const [address, queryPortArg] = process.argv.slice(2);
if (!address?.includes(':')) {
  console.error('usage: query-server <host:gamePort> [queryPort]');
  process.exit(1);
}
const [host, portText] = address.split(':') as [string, string];
const result = await queryDayZServer(host, Number(portText), {
  queryPort: queryPortArg ? Number(queryPortArg) : undefined,
  timeoutMs: 4000,
});
console.log(`${result.info.name} | ${result.info.map} | ${result.info.players}/${result.info.maxPlayers} | v${result.info.version}`);
console.log(`query port ${result.queryPort}, keywords: ${result.info.keywords.join(',')}`);
console.log('text rules:', result.rules);
if (result.dayz) {
  console.log(`protocol ${result.dayz.protocolVersion}, dlc flags ${result.dayz.dlcFlags}, truncated ${result.dayz.truncated}`);
  for (const mod of result.dayz.mods) console.log(`  ${mod.workshopId.padStart(10)}  ${mod.name}`);
} else {
  console.log('no mod list (vanilla server)');
}
