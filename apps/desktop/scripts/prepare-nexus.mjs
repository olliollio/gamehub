// Collects the version for Nexus Mods into apps/desktop/release-nexus:
//   GameHub-<version>-NexusMods.zip   installer, READ ME, licenses: the file to upload there
//
// Run by `npm run dist:nexus`. Stops if the program still contains anything of the updater, or its
// interface (dist) the share links: their page offers the version that updates itself.
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const repo = path.resolve(root, '../..');
const fail = (msg) => {
  console.error(`prepare-nexus: ${msg}`);
  process.exit(1);
};

const conf = JSON.parse(readFileSync(path.join(root, 'src-tauri', 'tauri.conf.json'), 'utf8'));
const { version } = conf;
// Cross builds (tests on Linux) land in target/<triple>/release.
const target = path.join(root, 'src-tauri', 'target', process.env.GAMEHUB_BUILD_TARGET ?? '', 'release');
const nsisDir = path.join(target, 'bundle', 'nsis');
const installer = existsSync(nsisDir) && readdirSync(nsisDir).find((f) => f.endsWith(`_${version}_x64-setup.exe`));
if (!installer) fail(`no installer for version ${version} in ${nsisDir}.`);

const program = readFileSync(path.join(target, 'GameHub.exe'));
const traces = ['updates/win/latest.json', conf.plugins.updater.pubkey, 'tauri-plugin-updater', 'tauri_plugin_updater'];
const found = traces.filter((t) => program.includes(t));
if (found.length) fail(`this program can still update itself (found: ${found.join(', ')}). Build it with npm run dist:nexus.`);
if (!program.includes('for Nexus Mods: does not update itself')) fail('this is not the program for Nexus Mods.');

const assets = path.join(root, 'dist', 'assets');
const shares = readdirSync(assets).filter((f) => f.endsWith('.js') && /label:\s*\w+\([`'"]Copy share link/.test(readFileSync(path.join(assets, f), 'utf8')));
if (shares.length) fail(`the interface still offers share links (${shares.join(', ')}). Build it with --mode nexus.`);

const outDir = path.join(root, 'release-nexus');
const name = `GameHub-${version}-NexusMods`;
const dir = path.join(outDir, name);
rmSync(outDir, { recursive: true, force: true });
mkdirSync(dir, { recursive: true });
copyFileSync(path.join(nsisDir, installer), path.join(dir, `GameHub-Setup-${version}-NexusMods.exe`));
copyFileSync(path.join(root, 'nexus', 'README.txt'), path.join(dir, 'README.txt'));
copyFileSync(path.join(repo, 'LICENSE'), path.join(dir, 'LICENSE.txt'));
copyFileSync(path.join(repo, 'THIRD_PARTY_NOTICES.md'), path.join(dir, 'THIRD_PARTY_NOTICES.txt'));

const zip = path.join(outDir, `${name}.zip`);
// Windows' own tar writes zip files; elsewhere zip does.
if (process.platform === 'win32') execFileSync(path.join(process.env.SystemRoot, 'System32', 'tar.exe'), ['-a', '-c', '-f', zip, '-C', outDir, name]);
else execFileSync('zip', ['-q', '-r', zip, name], { cwd: outDir });

console.log(`prepare-nexus: ${zip} (${(statSync(zip).size / 1024 / 1024).toFixed(1)} MB), no updater inside`);
