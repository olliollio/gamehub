import { beforeEach, describe, expect, it, vi } from 'vitest';

/** A fresh start of the app on what is stored. */
async function start(stored: Record<string, string>) {
  vi.resetModules();
  vi.stubGlobal('localStorage', { getItem: (k: string) => stored[k] ?? null, setItem: (k: string, v: string) => void (stored[k] = v) });
  return import('../src/renderer/src/lib/folds');
}

describe('folded sections', () => {
  beforeEach(() => vi.unstubAllGlobals());

  it('are open at first, except the mod names of Project Zomboid', async () => {
    const f = await start({});
    expect([f.isOpen('players'), f.isOpen('info'), f.isOpen('mods'), f.isOpen('pzMods')]).toEqual([true, true, true, false]);
  });

  it('stay as the player left them after a restart', async () => {
    const stored = {};
    (await start(stored)).setOpen('info', false);
    const f = await start(stored);
    expect([f.isOpen('info'), f.isOpen('mods')]).toEqual([false, true]);
  });

  it('takes over a player chart folded in before', async () => {
    expect((await start({ 'gamehub.playerChart': '7d,closed' })).isOpen('players')).toBe(false);
  });

  it('survives unreadable data', async () => {
    expect((await start({ 'gamehub.folds': '{oops' })).isOpen('info')).toBe(true);
  });
});
