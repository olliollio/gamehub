import { mkdtempSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { defaultDzsaDirs, parseDzsaServerCache, parseDzsaSettings, readDzsaData } from '../src/dzsa.js';

const settings = {
  guid: 'x',
  lastpassword: 'secret',
  ingamename: 'Survivor',
  favourites: [{ ip: '5.252.100.197', port: 2305 }, { ip: '5.252.100.197', port: 2305 }, { ip: 'evil', port: 1 }, { ip: '85.209.54.6', port: 27019 }],
  latestjoined: [
    { joined: '2025-07-11T18:37:26.047132+02:00', endpoint: { ip: '208.115.234.194', port: 2323 } },
    { joined: '2025-08-01T10:00:00+02:00', endpoint: { ip: '51.68.218.220', port: 27016 } },
    { joined: 'bad', endpoint: { ip: '1.2.3.4', port: 99999 } },
  ],
};

describe('parseDzsaSettings', () => {
  it('reads favourites and history as query endpoints, newest first, without duplicates', () => {
    const r = parseDzsaSettings(settings);
    expect(r.favourites).toEqual([
      { ip: '5.252.100.197', queryPort: 2305 },
      { ip: '85.209.54.6', queryPort: 27019 },
    ]);
    expect(r.recent.map((x) => x.ip)).toEqual(['51.68.218.220', '208.115.234.194']);
    expect(r.recent[1]!.joined).toBe(Date.parse('2025-07-11T18:37:26.047132+02:00'));
    expect(r.profileName).toBe('Survivor');
    expect(JSON.stringify(r)).not.toContain('secret');
  });

  it('copes with missing or broken fields', () => {
    expect(parseDzsaSettings(null)).toEqual({ favourites: [], recent: [], profileName: null });
  });
});

describe('parseDzsaServerCache', () => {
  it('maps query endpoints to game ports', () => {
    const known = parseDzsaServerCache([{ endpoint: { ip: '85.209.54.6', port: 27019 }, gamePort: 2302, name: 'Test' }, { endpoint: {}, gamePort: 1 }]);
    expect([...known]).toEqual([['85.209.54.6:27019', { gamePort: 2302, name: 'Test' }]]);
  });
});

describe('readDzsaData', () => {
  it('reports found only when settings.json exists', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'dzsa-'));
    expect(readDzsaData(dir).found).toBe(false);
    writeFileSync(path.join(dir, 'settings.json'), JSON.stringify(settings));
    const data = readDzsaData(dir);
    expect(data.found).toBe(true);
    expect(data.favourites).toHaveLength(2);
    expect(data.known.size).toBe(0);
  });

  it('picks the candidate folder whose settings.json changed last', () => {
    const missing = mkdtempSync(path.join(tmpdir(), 'dzsa-none-'));
    const older = mkdtempSync(path.join(tmpdir(), 'dzsa-old-'));
    const newer = mkdtempSync(path.join(tmpdir(), 'dzsa-new-'));
    writeFileSync(path.join(older, 'settings.json'), JSON.stringify({ favourites: [] }));
    writeFileSync(path.join(newer, 'settings.json'), JSON.stringify(settings));
    utimesSync(path.join(older, 'settings.json'), new Date(2020, 0, 1), new Date(2020, 0, 1));
    const data = readDzsaData([missing, older, newer]);
    expect(data.found).toBe(true);
    expect(data.dir).toBe(newer);
    expect(data.favourites).toHaveLength(2);
    expect(readDzsaData([missing]).found).toBe(false);
    expect(readDzsaData([]).found).toBe(false);
  });
});

describe('defaultDzsaDirs', () => {
  it('lists the AppData folder and the Documents folder', () => {
    const dirs = defaultDzsaDirs('D:\\Docs');
    expect(dirs.at(-1)).toBe(path.join('D:\\Docs', 'dzsalauncher'));
    if (process.env['LOCALAPPDATA']) expect(dirs[0]).toBe(path.join(process.env['LOCALAPPDATA'], 'DZSALauncher', 'data'));
  });
});
