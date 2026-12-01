import { describe, expect, it } from 'vitest';
import { isRoleplay } from '../src/renderer/src/lib/roleplay';

describe('isRoleplay', () => {
  it('finds roleplay servers by name', () => {
    for (const name of ['Badlands RP | Whitelist', '[RP] Chernarus Life', 'Roleplay Deer Isle', 'Role-Play Namalsk', 'DayZRP | Lifeline', 'SemiRP PvE', 'Light-RP | Livonia', 'PvE/RP Server', 'Hardcore RP|PVP', 'AbsoluteStalkerRP', 'AtlantisRP', 'ProstranstvoRp', 'STALKER.TaleRP', 'DayzUnderground.com - Livonia - OrganicRP Enhanced Vanilla'])
      expect(isRoleplay(name), name).toBe(true);
  });
  it('ignores RP inside other words', () => {
    for (const name of ['RPG Community', 'Sharp Shooters PvP', 'Warp Zone', 'Purple Haze | Vanilla+', 'DayZ Underground', 'Your mom erps on Resonite', "Sc0rp's DayZ BADLANDS", 'Post Apocalyptic Pimps RPVPVE', 'Stalker RPG PVE', 'ESP | PVE/PVP | ROLES | TRADER']) expect(isRoleplay(name), name).toBe(false);
  });
});
