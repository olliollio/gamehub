import { describe, expect, it } from 'vitest';
import { gzipSync } from 'node:zlib';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { buildRegionTable, GeoRegions, RegionTable, regionFor } from '../src/geo.js';

async function* lines(text: string) {
  for (const l of text.trim().split('\n')) yield l;
}

const CSV = `
1.0.0.0,1.0.0.255,OC,AU,Queensland,"South Brisbane",-27.4767,153.017
5.9.0.0,5.9.255.255,EU,DE,Saxony,Falkenstein,50.4779,12.3713
5.10.0.0,5.10.255.255,EU,DE,Bavaria,Nuremberg,49.4478,11.0683
8.8.8.0,8.8.8.255,NA,US,California,"Mountain View",37.4229,-122.085
23.0.0.0,23.0.0.255,NA,US,Virginia,Ashburn,39.0438,-77.4874
41.0.0.0,41.0.0.255,AF,ZA,Gauteng,Johannesburg,-26.2023,28.0436
46.0.0.0,46.0.0.255,EU,UA,"Kyiv City",Kyiv,50.4547,30.5238
51.222.0.0,51.222.255.255,NA,CA,Quebec,Beauharnois,45.3151,-73.8779
77.88.0.0,77.88.0.255,EU,RU,Moscow,Moscow,55.7522,37.6156
88.0.0.0,88.0.0.255,AS,TR,Istanbul,"Istanbul, Old Town",41.0138,28.9497
101.0.0.0,101.0.0.255,AS,SG,Singapore,Singapore,1.28967,103.85
177.0.0.0,177.0.0.255,SA,BR,"Sao Paulo","Sao Paulo",-23.5475,-46.6361
190.0.0.0,190.0.0.255,NA,PA,Panama,"Panama City",8.9936,-79.5197
2001:db8::,2001:db8::ffff,EU,DE,Hesse,Frankfurt,50.1155,8.68417
`;

describe('regionFor', () => {
  it('splits North America at the Rockies and keeps the CIS apart', () => {
    expect(regionFor('NA', 'US', -122)).toBe('us-west');
    expect(regionFor('NA', 'US', -77)).toBe('us-east');
    expect(regionFor('NA', 'US', -96.8)).toBe('us-east'); // Dallas
    expect(regionFor('NA', 'US', -104.9)).toBe('us-west'); // Denver
    expect(regionFor('EU', 'RU', 37)).toBe('ru');
    expect(regionFor('AS', 'RU', 131)).toBe('ru'); // Vladivostok
    expect(regionFor('EU', 'UA', 30)).toBe('eu');
    expect(regionFor('AS', 'TR', 29)).toBe('eu');
    expect(regionFor('AN', 'AQ', 0)).toBeNull();
  });
});

describe('RegionTable', () => {
  it('looks up IPv4 addresses, merges neighbours and skips IPv6', async () => {
    const t = await buildRegionTable(lines(CSV), '2026-12');
    expect(t.lookup('5.9.1.2')).toBe('eu');
    expect(t.lookup('5.10.255.255')).toBe('eu');
    expect(t.lookup('8.8.8.8')).toBe('us-west');
    expect(t.lookup('23.0.0.10')).toBe('us-east');
    expect(t.lookup('51.222.4.4')).toBe('us-east');
    expect(t.lookup('77.88.0.1')).toBe('ru');
    expect(t.lookup('88.0.0.1')).toBe('eu');
    expect(t.lookup('101.0.0.9')).toBe('asia');
    expect(t.lookup('177.0.0.9')).toBe('sa');
    expect(t.lookup('41.0.0.9')).toBe('af');
    expect(t.lookup('1.0.0.1')).toBe('oce');
    expect(t.lookup('190.0.0.1')).toBe('sa');
    expect(t.lookup('9.9.9.9')).toBeNull();
    expect(t.lookup('not-an-ip')).toBeNull();
    // Both German ranges are next to each other: one entry.
    expect(t.size).toBe(12);
  });

  it('survives a round trip through its file format', async () => {
    const t = await buildRegionTable(lines(CSV), '2026-12');
    const back = RegionTable.fromBuffer(t.toBuffer())!;
    expect(back.month).toBe('2026-12');
    expect(back.size).toBe(t.size);
    expect(back.lookup('8.8.8.8')).toBe('us-west');
    expect(RegionTable.fromBuffer(Buffer.from('nope'))).toBeNull();
  });
});

describe('GeoRegions', () => {
  const log = { debug() {}, info() {}, warn() {}, error() {} };
  // Enough rows to pass the "cut-off download" check.
  const big = Array.from({ length: 1200 }, (_, i) => `10.${i >> 8}.${i & 255}.0,10.${i >> 8}.${i & 255}.255,${i % 2 ? 'EU,DE' : 'AS,JP'},x,y,1,${i % 2 ? 10 : 139}`).join('\n');

  it('downloads last month when this month is not out yet, and keeps it on disk', async () => {
    const dataDir = mkdtempSync(path.join(tmpdir(), 'geo-'));
    const asked: string[] = [];
    const fetchImpl = (async (url: string) => {
      asked.push(url);
      if (url.includes('2026-12')) return new Response(null, { status: 404 });
      return new Response(gzipSync(Buffer.from(big)));
    }) as unknown as typeof fetch;
    let changed = 0;
    const geo = new GeoRegions({ dataDir, log, fetchImpl, urlTemplate: 'https://x/{month}.csv.gz', now: () => new Date('2026-12-01T10:00:00Z') }, () => changed++);
    await geo.update();
    expect(asked).toEqual(['https://x/2026-12.csv.gz', 'https://x/2026-11.csv.gz']);
    expect(changed).toBe(1);
    expect(geo.lookup('10.0.1.5')).toBe('eu');
    expect(geo.lookup('10.0.0.5')).toBe('asia');

    const again = new GeoRegions({ dataDir, log });
    again.loadCached();
    expect(again.current?.month).toBe('2026-11');
    expect(again.lookup('10.0.1.5')).toBe('eu');
  });
});
