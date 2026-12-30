// Collects a signed release build into apps/desktop/release for upload to the server:
//   GameHub-Setup-<version>.exe  the installer (renamed: no spaces in the download address)
//   latest.json                  what installed copies read to find and verify the update
//
// Run after `npm run dist:release` (needs TAURI_SIGNING_PRIVATE_KEY, and
// GAMEHUB_RELEASE_API_URL so the address of the installer can be written into latest.json).
// GAMEHUB_DOWNLOAD_URL (optional): the server the installer is uploaded to, when that is another one than
// the app asks from then on. Copies already installed then never depend on the new server for this update.
// Release notes ("What's new"): GAMEHUB_RELEASE_NOTES if set, otherwise release-notes/<version>.md.
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fail = (msg) => {
  console.error(`prepare-release: ${msg}`);
  process.exit(1);
};

const base = (process.env.GAMEHUB_RELEASE_API_URL ?? '').trim().replace(/\/+$/, '');
if (!/^https:\/\//.test(base)) fail('set GAMEHUB_RELEASE_API_URL to the https address of the GameHub server.');
const download = (process.env.GAMEHUB_DOWNLOAD_URL ?? '').trim().replace(/\/+$/, '') || base;
if (!/^https:\/\//.test(download)) fail('GAMEHUB_DOWNLOAD_URL must be an https address.');

const conf = JSON.parse(readFileSync(path.join(root, 'src-tauri', 'tauri.conf.json'), 'utf8'));
const version = conf.version;
const nsisDir = path.join(root, 'src-tauri', 'target', 'release', 'bundle', 'nsis');
if (!existsSync(nsisDir)) fail(`no installer found in ${nsisDir}. Run npm run dist:release first.`);
const installer = readdirSync(nsisDir).find((f) => f.endsWith(`_${version}_x64-setup.exe`));
if (!installer) fail(`no installer for version ${version} in ${nsisDir}.`);
const sigFile = path.join(nsisDir, `${installer}.sig`);
if (!existsSync(sigFile)) fail(`${installer}.sig is missing: the build was not signed (TAURI_SIGNING_PRIVATE_KEY not set?).`);

const outDir = path.join(root, 'release');
mkdirSync(outDir, { recursive: true });
const file = `GameHub-Setup-${version}.exe`;
copyFileSync(path.join(nsisDir, installer), path.join(outDir, file));

const notesFile = path.join(root, 'release-notes', `${version}.md`);
const notes = (process.env.GAMEHUB_RELEASE_NOTES ?? '').trim() || (existsSync(notesFile) ? readFileSync(notesFile, 'utf8').trim() : '');
if (!notes) console.warn(`prepare-release: no release notes (add ${path.relative(root, notesFile)}), "What's new" stays empty.`);

const latest = {
  version,
  notes,
  pub_date: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
  platforms: {
    'windows-x86_64': {
      // The signature covers the file's bytes, so renaming the installer keeps it valid.
      signature: readFileSync(sigFile, 'utf8').trim(),
      url: `${download}/updates/win/${file}`,
    },
  },
};
writeFileSync(path.join(outDir, 'latest.json'), `${JSON.stringify(latest, null, 2)}\n`);
console.log(`prepare-release: ${path.join('release', file)} and release/latest.json for version ${version}`);
