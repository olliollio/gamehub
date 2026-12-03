import { describe, expect, it } from 'vitest';
import { extractDiscordInvites } from '../src/discord.js';

describe('extractDiscordInvites', () => {
  it('finds invite codes in names and descriptions', () => {
    expect(extractDiscordInvites('DOWNBAD | EU2 | discord.gg/downbaddayz')).toEqual(['downbaddayz']);
    expect(extractDiscordInvites('[url=https://discord.com/invite/AbC123]Join[/url] or https://discordapp.com/invite/xyz-1 or discord.gg/abc123')).toEqual(['AbC123', 'xyz-1']);
    expect(extractDiscordInvites('Join our Discord!')).toEqual([]);
    expect(extractDiscordInvites(null)).toEqual([]);
  });
});
