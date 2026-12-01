import { describe, expect, it } from 'vitest';
import { parseServerKeywords } from '../src/server-list.js';

describe('parseServerKeywords', () => {
  it('reads no3rd as first person only', () => {
    expect(parseServerKeywords('battleye,no3rd,external,privHive,lqs0,etm2.000000,mod,11:21').perspective).toBe('1PP');
    expect(parseServerKeywords('battleye,external,privHive,lqs0,etm4.000000,mod,09:19').perspective).toBe('3PP');
    expect(parseServerKeywords('').perspective).toBeNull();
  });

  it('reads queue, game time, BattlEye and mods', () => {
    expect(parseServerKeywords(['battleye', 'lqs3', 'mod', '14:05'])).toMatchObject({ battlEye: true, queue: 3, gameTime: '14:05', modded: true });
  });
});
