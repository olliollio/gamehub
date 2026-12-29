import { createHash, createPublicKey, verify } from 'node:crypto';
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseLatestJson } from './releases.js';

/**
 * Keeps the launcher's newest release in a local folder, so the VPS can serve updates without anybody
 * uploading files to it. It looks at the given places for a `latest.json`, takes the newest version,
 * downloads the installer and checks its signature with GameHub's update key before anything is
 * offered. A release that does not check out is never served, and never replaces the one in place.
 */

/** GameHub's public update key (`plugins.updater.pubkey` in tauri.conf.json; a test keeps them equal). */
export const UPDATE_PUBKEY =
  'dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IEI5ODFDQUQxNEI3MjMwNjMKUldSak1ISkwwY3FCdWFOQm1nRVFCZldjRlRjbTRxdFlTY25pWmZjSDJyMlFDdEo0bWVMZWt2MnEK';

const MAX_JSON = 256 * 1024;
const MAX_INSTALLER = 200 * 1024 * 1024;
const INSTALLERS_KEPT = 3;
const TIMEOUT_MS = 120_000;

const lines = (base64: string): string[] => Buffer.from(base64, 'base64').toString('utf8').split(/\r?\n/);
const ed25519 = (raw: Buffer) => createPublicKey({ key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), raw]), format: 'der', type: 'spki' });

/**
 * Checks a Tauri update signature (minisign, base64 of the whole .sig file) the way the app does.
 * Returns the signed ("trusted") comment, which names the file that was signed, or null.
 */
export function verifySignature(data: Buffer, signature: string, pubkey: string = UPDATE_PUBKEY): string | null {
  try {
    const key = Buffer.from(lines(pubkey)[1] ?? '', 'base64');
    const [, sigLine = '', commentLine = '', globalLine = ''] = lines(signature);
    const sig = Buffer.from(sigLine, 'base64');
    const comment = commentLine.replace(/^trusted comment: /, '');
    if (key.length !== 42 || sig.length !== 74 || comment === commentLine || !key.subarray(2, 10).equals(sig.subarray(2, 10))) return null;
    const algorithm = sig.toString('latin1', 0, 2);
    if (algorithm !== 'ED' && algorithm !== 'Ed') return null;
    const signed = algorithm === 'ED' ? createHash('blake2b512').update(data).digest() : data;
    const publicKey = ed25519(key.subarray(10));
    if (!verify(null, signed, publicKey, sig.subarray(10))) return null;
    if (!verify(null, Buffer.concat([sig.subarray(10), Buffer.from(comment, 'utf8')]), publicKey, Buffer.from(globalLine, 'base64'))) return null;
    return comment;
  } catch {
    return null;
  }
}

/** Below 0 when version a is older than b. */
export function compareVersions(a: string, b: string): number {
  const [x, y] = [a, b].map((v) => v.split('.').map(Number)) as [number[], number[]];
  return x[0]! - y[0]! || x[1]! - y[1]! || x[2]! - y[2]!;
}

interface Release {
  version: string;
  file: string;
  signature: string;
  publishedAt: number;
  json: Record<string, unknown>;
}

function parseRelease(text: string): Release | null {
  const info = parseLatestJson(text);
  // Only released versions under their usual name: both end up in a path.
  if (!info || !/^\d+\.\d+\.\d+$/.test(info.version) || info.file !== `GameHub-Setup-${info.version}.exe`) return null;
  const json = JSON.parse(text) as Record<string, unknown> & { platforms: Record<string, { signature?: unknown }> };
  const signature = json.platforms['windows-x86_64']?.signature;
  if (typeof signature !== 'string') return null;
  return { version: info.version, file: info.file, signature, publishedAt: Date.parse(info.releaseDate ?? '') || 0, json };
}

const newer = (a: Release, b: Release): boolean => (compareVersions(a.version, b.version) || a.publishedAt - b.publishedAt) > 0;

export interface MirrorOptions {
  /** Folder of the update files; they go into `win/`. */
  updatesDir: string;
  /** Folders to look in, each with a `latest.json` next to its installer. */
  sources: string[];
  /** Address installed apps download from; written into our copy of latest.json. */
  publicUrl: string;
  pubkey?: string;
  fetch?: typeof fetch;
  log?: { info: (...args: unknown[]) => void; warn: (...args: unknown[]) => void };
}

export class ReleaseMirror {
  /** Outcome of the last look, for /health. */
  status: { version: string | null; checkedAt: number | null; problem: string | null } = { version: null, checkedAt: null, problem: null };
  private busy = false;

  constructor(private readonly options: MirrorOptions) {}

  private get dir(): string {
    return path.join(this.options.updatesDir, 'win');
  }

  private async current(): Promise<Release | null> {
    const text = await readFile(path.join(this.dir, 'latest.json'), 'utf8').catch(() => null);
    return text === null ? null : parseRelease(text);
  }

  private async download(url: string, max: number): Promise<Buffer> {
    const res = await (this.options.fetch ?? fetch)(url, { signal: AbortSignal.timeout(TIMEOUT_MS), headers: { 'Cache-Control': 'no-cache' } });
    if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      size += chunk.length;
      if (size > max) throw new Error('too large');
      chunks.push(chunk);
    }
    return Buffer.concat(chunks);
  }

  /** Looks once; true when a new release went into place. */
  async check(): Promise<boolean> {
    if (this.busy) return false;
    this.busy = true;
    try {
      const current = await this.current();
      const problems: string[] = [];
      const found: Array<{ release: Release; source: string }> = [];
      for (const source of this.options.sources) {
        const host = new URL(source).host;
        try {
          const release = parseRelease((await this.download(`${source}/latest.json`, MAX_JSON)).toString('utf8'));
          if (release) found.push({ release, source });
          else problems.push(`${host}: latest.json is not a GameHub release`);
        } catch (err) {
          problems.push(`${host}: ${(err as Error).message}`);
        }
      }
      found.sort((a, b) => (newer(a.release, b.release) ? -1 : newer(b.release, a.release) ? 1 : 0));

      let installed: Release | null = null;
      let refused: string | null = null;
      for (const { release, source } of found) {
        if (current && !newer(release, current)) break;
        try {
          await this.install(release, source);
          installed = release;
          break;
        } catch (err) {
          refused ??= `${release.version} from ${new URL(source).host} not taken: ${(err as Error).message}`;
        }
      }
      // One source not answering is normal (nothing on GitHub yet, Mittwald switched off one day).
      const problem = refused ?? (found.length ? null : problems.join('; '));
      if (problem && problem !== this.status.problem) this.options.log?.warn('[release]', problem);
      this.status = { version: (installed ?? current)?.version ?? null, checkedAt: Date.now(), problem };
      return installed !== null;
    } finally {
      this.busy = false;
    }
  }

  private async install(release: Release, source: string): Promise<void> {
    const installer = await this.download(`${source}/${release.file}`, MAX_INSTALLER);
    const comment = verifySignature(installer, release.signature, this.options.pubkey);
    if (comment === null) throw new Error('the signature does not match');
    // The signed comment names the build: an old installer cannot be passed off as a newer version.
    if (!comment.includes(`_${release.version}_`)) throw new Error('the signature belongs to another version');

    await mkdir(this.dir, { recursive: true });
    const url = `${this.options.publicUrl.replace(/\/+$/, '')}/updates/win/${release.file}`;
    const json = { ...release.json, platforms: { 'windows-x86_64': { signature: release.signature, url } } };
    // Installer first, latest.json last: the app reads latest.json and then asks for the file it names.
    await this.write(release.file, installer);
    await this.write('latest.json', `${JSON.stringify(json, null, 2)}\n`);
    this.options.log?.info(`[release] ${release.version} from ${new URL(source).host}, signature checked`);
    await this.prune();
  }

  private async write(name: string, data: Buffer | string): Promise<void> {
    const file = path.join(this.dir, name);
    await writeFile(`${file}.tmp`, data);
    await rename(`${file}.tmp`, file);
  }

  /** Older installers stay a while for people who read latest.json a moment earlier. */
  private async prune(): Promise<void> {
    const versions = (await readdir(this.dir)).flatMap((f) => /^GameHub-Setup-(\d+\.\d+\.\d+)\.exe$/.exec(f)?.[1] ?? []);
    versions.sort((a, b) => compareVersions(b, a));
    for (const old of versions.slice(INSTALLERS_KEPT)) await rm(path.join(this.dir, `GameHub-Setup-${old}.exe`), { force: true });
  }
}
