import { describe, expect, it } from 'vitest';
import { linkParts, linksIn } from '../src/renderer/src/lib/links';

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

describe('linkParts', () => {
  it('keeps the text around the links', () => {
    expect(linkParts('Rules: www.a.example/x.\nDiscord (discord.gg/abc)')).toEqual([
      { text: 'Rules: ' },
      { text: 'www.a.example/x', url: 'https://www.a.example/x' },
      { text: '.\nDiscord (' },
      { text: 'discord.gg/abc', url: 'https://discord.gg/abc' },
      { text: ')' },
    ]);
  });
  it('leaves out addresses that pass for another site or are none', () => {
    const text = 'https://steamcommunity.com@evil.example/x https://localhost/ https://%%';
    expect(linkParts(text)).toEqual([{ text }]);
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
