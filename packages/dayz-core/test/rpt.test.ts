import { describe, expect, it } from 'vitest';
import { parseRpt } from '../src/rpt.js';

const sample = String.raw`== "C:\Program Files (x86)\Steam\steamapps\common\DayZ\DayZ_x64.exe" -connect=1.2.3.4 -port=2302 -mod=...
12:00:01 Mod loading...
#STR_ve_missing_pbo
(C:\Program Files (x86)\Steam\steamapps\workshop\content\221100\1559212036\addons\JM_CF_Scripts.pbo)
#STR_ve_missing_pbo
(C:\Program Files (x86)\Steam\steamapps\workshop\content\221100\1559212036\addons\JM_CF_Scripts.pbo)
12:00:02 [ErrorModuleHandler] :: Error thrown: 0x00040031 (@CF; @Expansion)
`;

describe('parseRpt', () => {
  it('extracts address, missing PBOs, errors and crash state', () => {
    const r = parseRpt(sample);
    expect(r.connectAddress).toBe('1.2.3.4:2302');
    expect(r.missingMods).toEqual([{ workshopId: '1559212036', pboName: 'JM_CF_Scripts.pbo' }]);
    expect(r.errors).toEqual([{ code: '0x00040031', mods: ['@CF', '@Expansion'] }]);
    expect(r.crashed).toBe(true);
  });

  it('recognises a clean shutdown', () => {
    expect(parseRpt('--- Termination successfully completed ---').crashed).toBe(false);
  });
});
