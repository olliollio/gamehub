import { describe, expect, it } from 'vitest';
import { searchFor } from '../src/renderer/src/lib/search';

const names = ['Badlands RP | Whitelist', 'Roleplay Livonia', 'StalkerRP Livonia', 'Purple Haze | Livonia PvP'];
const found = (search: string) => names.filter((name) => searchFor(search)!({ name, address: '1.2.3.4:2302' }));

describe('searchFor', () => {
  it('finds text in name, address and map', () => {
    expect(searchFor('  ')).toBeNull();
    expect(found('LIVONIA')).toEqual(names.slice(1));
    expect(found('1.2.3')).toEqual(names);
    expect(searchFor('ragnarok')!({ name: 'A', address: '1.2.3.4:1', also: 'Ragnarok' })).toBe(true);
  });
  it('finds every roleplay server, however roleplay is spelled', () => {
    for (const search of ['Role play', 'roleplay', 'role-play', 'Role Playing']) expect(found(search), search).toEqual(names.slice(0, 3));
    expect(found('role play livonia')).toEqual(names.slice(1, 3));
    expect(searchFor('role play')!({ name: 'Rusty Town', address: '1.2.3.4:1', roleplay: true })).toBe(true);
  });
  it('leaves other words alone', () => {
    expect(found('role player')).toEqual([]);
    expect(found('rp')).toEqual(names.filter((n) => /rp/i.test(n)));
  });
});
