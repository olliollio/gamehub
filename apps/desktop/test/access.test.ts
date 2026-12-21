import { describe, expect, it } from 'vitest';
import { isWhitelistByName } from '../src/renderer/src/lib/access';

describe('isWhitelistByName', () => {
  it('finds whitelist servers by name', () => {
    for (const name of ['Badlands RP | Whitelist', 'Chernarus Life [Whitelisted]', 'White-List Roleplay', '[WL] Deer Isle RP', 'Stalker WL | PvE', 'WHITELISTED - Apply on Discord', 'No KOS | Whitelist RP'])
      expect(isWhitelistByName(name), name).toBe(true);
  });
  it('ignores servers that say they have none', () => {
    for (const name of ['No Whitelist | Semi-RP', 'Non-Whitelisted PvP', 'Livonia Life - keine Whitelist', 'RP without whitelist', 'Whitelist: off', 'Non-WL RP', 'Owls Nest PvP', 'BOWL Gaming', 'Vanilla 1PP'])
      expect(isWhitelistByName(name), name).toBe(false);
  });
});
