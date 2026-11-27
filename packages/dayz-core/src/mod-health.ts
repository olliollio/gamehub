import { readdirSync, statSync } from 'node:fs';
import path from 'node:path';

export type ModHealthIssue = 'missing-folder' | 'empty-folder' | 'no-addons' | 'no-pbo' | 'empty-pbo';

export interface ModHealth {
  ok: boolean;
  issues: ModHealthIssue[];
  pboCount: number;
}

/**
 * Quick check that a mod folder can load: an `addons` folder with at least one non-empty .pbo.
 * Does not hash anything (big mods have gigabytes); it catches the usual breakage: half-deleted
 * folders, interrupted downloads that left 0-byte files, and folders with nothing to load.
 */
export function checkModFolder(dir: string | null): ModHealth {
  if (!dir) return { ok: false, issues: ['missing-folder'], pboCount: 0 };
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return { ok: false, issues: ['missing-folder'], pboCount: 0 };
  }
  if (entries.length === 0) return { ok: false, issues: ['empty-folder'], pboCount: 0 };

  const addons = entries.find((e) => e.toLowerCase() === 'addons');
  if (!addons) return { ok: false, issues: ['no-addons'], pboCount: 0 };

  let files: string[];
  try {
    files = readdirSync(path.join(dir, addons));
  } catch {
    return { ok: false, issues: ['no-addons'], pboCount: 0 };
  }
  const pbos = files.filter((f) => f.toLowerCase().endsWith('.pbo'));
  if (pbos.length === 0) return { ok: false, issues: ['no-pbo'], pboCount: 0 };

  const issues: ModHealthIssue[] = [];
  for (const pbo of pbos) {
    try {
      if (statSync(path.join(dir, addons, pbo)).size === 0) {
        issues.push('empty-pbo');
        break;
      }
    } catch {
      issues.push('empty-pbo');
      break;
    }
  }
  return { ok: issues.length === 0, issues, pboCount: pbos.length };
}

export function describeModHealth(issue: ModHealthIssue): string {
  switch (issue) {
    case 'missing-folder':
      return 'The mod folder is missing.';
    case 'empty-folder':
      return 'The mod folder is empty.';
    case 'no-addons':
      return 'The mod has no addons folder.';
    case 'no-pbo':
      return 'The addons folder holds no .pbo files.';
    case 'empty-pbo':
      return 'At least one .pbo file is empty (download was interrupted).';
  }
}
