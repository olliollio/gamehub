import { readdirSync, statSync } from 'node:fs';
import path from 'node:path';

/** DayZ writes its client logs (*.RPT) to %LOCALAPPDATA%\DayZ. */
export function defaultRptDir(): string | null {
  const base = process.env.LOCALAPPDATA;
  return base ? path.join(base, 'DayZ') : null;
}

export function findLatestRpt(dir: string | null = defaultRptDir()): { file: string; mtimeMs: number } | null {
  if (!dir) return null;
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return null;
  }
  let latest: { file: string; mtimeMs: number } | null = null;
  for (const name of names) {
    if (!name.toUpperCase().endsWith('.RPT')) continue;
    const file = path.join(dir, name);
    try {
      const { mtimeMs } = statSync(file);
      if (!latest || mtimeMs > latest.mtimeMs) latest = { file, mtimeMs };
    } catch {
      // file vanished between readdir and stat
    }
  }
  return latest;
}

export interface RptReport {
  /** `ip:port` from the command line header, when DayZ was started with -connect. */
  connectAddress: string | null;
  /** PBOs the game could not find, with the workshop id parsed from their path. */
  missingMods: Array<{ workshopId: string; pboName: string }>;
  /** `[ErrorModuleHandler]` errors with the mods named in them. */
  errors: Array<{ code: string; mods: string[] }>;
  /** True when the log lacks DayZ's clean-shutdown marker. */
  crashed: boolean;
}

export function parseRpt(content: string): RptReport {
  const connect = content.match(/-connect=([\w.-]+)(?:\s+-port=(\d+))?/);
  const connectAddress = connect ? (connect[2] ? `${connect[1]}:${connect[2]}` : connect[1] ?? null) : null;

  const missing = new Map<string, { workshopId: string; pboName: string }>();
  for (const section of content.match(/#STR_ve_missing_pbo[\s\S]{0,500}/g) ?? []) {
    for (const m of section.matchAll(/[\\/]221100[\\/](\d+)[\\/][^\n]*?[\\/]([^\\/\n]+\.pbo)/gi)) {
      const workshopId = m[1]!;
      const pboName = m[2]!;
      missing.set(`${workshopId}:${pboName}`, { workshopId, pboName });
    }
  }

  const errors: RptReport['errors'] = [];
  for (const m of content.matchAll(/\[ErrorModuleHandler\] :: Error thrown:\s*(0x[0-9A-Fa-f]+)\s*(?:\(([^)]*)\))?/g)) {
    errors.push({
      code: m[1]!,
      mods: (m[2] ?? '').split(';').map((s) => s.trim()).filter(Boolean),
    });
  }

  return {
    connectAddress,
    missingMods: [...missing.values()],
    errors,
    crashed: !content.includes('--- Termination successfully completed ---'),
  };
}
