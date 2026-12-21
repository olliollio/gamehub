import { describe, expect, it } from 'vitest';
import { pvpMode } from '../src/renderer/src/lib/pvp-mode';

describe('pvpMode', () => {
  it('finds PvE servers by name', () => {
    for (const name of ['Belomorkanal PvE|Craft|Quests', '[CZ] Pripyat (PVE)', 'FragPVE', "Dreamwarrior's Badland P.V.E", '[STPC] Sakhal | Pv-eAI', 'Chill Server | No PvP | Traders', 'Friendly NoPvP Namalsk', '[GER] Kein PvP | Basebau', 'FacçãoZ │ DeerIsle │ PvE-PvIA'])
      expect(pvpMode(name), name).toBe('pve');
  });
  it('finds servers with both', () => {
    for (const name of ['RED MIRAGE|PvPvE|Weekend Raiding', 'STALKERS ZONE | PvEvP', 'Post Apocalyptic Pimps RPVPVE', 'Sugma Big Tasty Namalsk | PvE+PvP', 'The Outcasts | Deer Isle | PVE w/ PVP Zones', 'MONOLITH | S.T.A.L.K.E.R. | PVE | PVP', 'RESIDENT STALKER PVE/PVPzone'])
      expect(pvpMode(name), name).toBe('pvpve');
  });
  it('counts everything else as PvP, the DayZ default', () => {
    for (const name of ['BEERLOGA | DEER ISLE | PVP | CAZUAL', 'DAYZ URUGUAY | CHERNARUS | VANILLA | LATAM | 1PP', 'Fallen EchoZ 1PP Vanilla+ Map, 3PP Vehicle', 'STAGE | Classic+ | 6 MAX | 1PP-3PP Veh |'])
      expect(pvpMode(name), name).toBe('pvp');
  });
});
