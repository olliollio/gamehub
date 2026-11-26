/** Manual check against the Steam install on this machine: npx tsx scripts/local-check.ts */
import { findSteamPath, getSteamLibraries, findDayZPath, getLocalDayZBuild } from '../src/steam.js';
import { scanInstalledMods } from '../src/workshop-local.js';
import { ModUpdateChecker } from '../src/mod-updates.js';

const steam = findSteamPath();
console.log('steam:', steam);
const libs = getSteamLibraries(steam);
console.log('libraries:', libs.map((l) => `${l.path} (${l.appIds.length} apps)`));
console.log('dayz:', findDayZPath(steam), getLocalDayZBuild(steam));
const t = Date.now();
const scan = scanInstalledMods(libs.map((l) => l.path));
console.log(`mods: ${scan.mods.length} in ${Date.now() - t} ms, junction names: ${Object.keys(scan.junctionMap).length}`);
console.log(scan.mods.slice(0, 5).map((m) => `${m.workshopId} ${m.name} ${m.size}`));
const report = await new ModUpdateChecker().check(scan.mods);
console.log('updates:', { outdated: report.outdated.length, upToDate: report.upToDate.length, recent: report.recentlyUpdated.length, unknown: report.unknown.length, apiError: report.apiError });
