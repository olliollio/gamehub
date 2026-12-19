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
