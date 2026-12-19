import { describe, expect, it } from 'vitest';
import { linksIn } from '../src/renderer/src/lib/links';

describe('linksIn', () => {
  it('finds Discord invites and websites, without trailing punctuation, once each', () => {
    const text = 'Custom Economy - Discord: https://discord.gg/dawnpz. Join us (discord.gg/dawnpz) or www.example.org, see https://7dtd.pobx.eu/landing/!';
    expect(linksIn(text)).toEqual(['https://discord.gg/dawnpz', 'https://www.example.org', 'https://7dtd.pobx.eu/landing/']);
  });
  it('is empty without text', () => {
    expect(linksIn(null)).toEqual([]);
    expect(linksIn('No links here.')).toEqual([]);
  });
});

import { discordInviteIn } from '../src/renderer/src/lib/links';

describe('discordInviteIn', () => {
  it('takes the first invite code from any of the texts', () => {
    expect(discordInviteIn('Loot Respawn - Discord: https://discord.gg/dawnpz')).toBe('dawnpz');
    expect(discordInviteIn(null, 'https://www.discord.com/invite/Ab-12')).toBe('Ab-12');
    expect(discordInviteIn('see https://7dtd.pobx.eu/landing/')).toBeNull();
  });
});
