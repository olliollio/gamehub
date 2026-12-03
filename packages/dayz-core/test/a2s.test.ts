import { describe, expect, it } from 'vitest';
import {
  SplitPacketAssembler,
  buildRequest,
  decodeDayZRules,
  parseInfo,
  parseRules,
  queryDayZServer,
  textRules,
  unescapeRulesBlob,
  type RawRule,
} from '../src/a2s.js';

const cstr = (s: string) => Buffer.concat([Buffer.from(s, 'utf8'), Buffer.from([0])]);
const u16 = (n: number) => {
  const b = Buffer.alloc(2);
  b.writeUInt16LE(n);
  return b;
};
const u32 = (n: number) => {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(n);
  return b;
};

/** Applies DayZ's byte stuffing so the blob contains no 0x00 or 0xFF. */
function escape(blob: Buffer): Buffer {
  const out: number[] = [];
  for (const b of blob) {
    if (b === 0x01) out.push(0x01, 0x01);
    else if (b === 0x00) out.push(0x01, 0x02);
    else if (b === 0xff) out.push(0x01, 0x03);
    else out.push(b);
  }
  return Buffer.from(out);
}

function modEntry(id: bigint, name: string, hash: number): Buffer {
  const idBytes: number[] = [];
  for (let v = id; v > 0n; v >>= 8n) idBytes.push(Number(v & 0xffn));
  const nameBuf = Buffer.from(name, 'utf8');
  return Buffer.concat([u32(hash), Buffer.from([0x10 | idBytes.length, ...idBytes]), Buffer.from([nameBuf.length]), nameBuf]);
}

function dayzBlob(): Buffer {
  return Buffer.concat([
    Buffer.from([2, 0]), // protocol, overflow
    u16(0b110), // two DLC bits set
    u32(0xdeadbeef),
    u32(0x01020304),
    Buffer.from([3]), // mod count
    modEntry(1559212036n, 'Community Framework', 0x11111111),
    modEntry(2545327648n, 'Dabs Framework', 0x000000ff),
    modEntry(3171576913n, '@MuchFramework', 0x01010101),
    Buffer.from([1, 4]),
    Buffer.from('dayz', 'utf8'),
  ]);
}

function chunked(blob: Buffer, size: number): RawRule[] {
  const escaped = escape(blob);
  const rules: RawRule[] = [];
  for (let i = 0, idx = 1; i < escaped.length; i += size, idx++) {
    rules.push({ key: Buffer.from([idx, 0x04]), value: escaped.subarray(i, i + size) });
  }
  return rules.reverse(); // order on the wire must not matter
}

describe('unescapeRulesBlob', () => {
  it('decodes all three escape sequences in one pass', () => {
    expect([...unescapeRulesBlob(Buffer.from([0x01, 0x01, 0x02, 0x01, 0x02, 0x01, 0x03, 0x41]))]).toEqual([
      0x01, 0x02, 0x00, 0xff, 0x41,
    ]);
  });
});

describe('decodeDayZRules', () => {
  it('returns the mod list from chunked, escaped rules', () => {
    const result = decodeDayZRules(chunked(dayzBlob(), 7));
    expect(result).not.toBeNull();
    expect(result!.protocolVersion).toBe(2);
    expect(result!.dlcFlags).toBe(6);
    expect(result!.mods.map((m) => [m.workshopId, m.name])).toEqual([
      ['1559212036', 'Community Framework'],
      ['2545327648', 'Dabs Framework'],
      ['3171576913', '@MuchFramework'],
    ]);
    expect(result!.mods[1]!.hash).toBe(0xff);
    expect(result!.signatures).toEqual(['dayz']);
    expect(result!.truncated).toBe(false);
  });

  it('flags a blob that ends inside the mod list', () => {
    const blob = dayzBlob();
    const result = decodeDayZRules(chunked(blob.subarray(0, 40), 50));
    expect(result!.truncated).toBe(true);
    expect(result!.mods.length).toBeLessThan(3);
  });

  it('returns null for vanilla servers without binary rules', () => {
    expect(decodeDayZRules([{ key: Buffer.from('island'), value: Buffer.from('chernarusplus') }])).toBeNull();
  });
});

describe('parseRules / textRules', () => {
  it('keeps binary values intact and exposes text rules', () => {
    const binaryKey = Buffer.from([0x01, 0x04]);
    const payload = Buffer.concat([
      Buffer.from([0xff, 0xff, 0xff, 0xff, 0x45]),
      u16(2),
      cstr('allowedBuild'),
      cstr('0'),
      binaryKey,
      Buffer.from([0]),
      Buffer.from([0x80, 0x9f, 0x01, 0x03]),
      Buffer.from([0]),
    ]);
    const rules = parseRules(payload);
    expect(rules).toHaveLength(2);
    expect([...rules[1]!.value]).toEqual([0x80, 0x9f, 0x01, 0x03]);
    expect(textRules(rules)).toEqual({ allowedBuild: '0' });
  });
});

describe('parseInfo', () => {
  it('reads the extra data fields DayZ sends', () => {
    const steamId = Buffer.alloc(8);
    steamId.writeBigUInt64LE(90123456789012345n);
    const payload = Buffer.concat([
      Buffer.from([0xff, 0xff, 0xff, 0xff, 0x49, 17]),
      cstr('Test Server'),
      cstr('chernarusplus'),
      cstr('dayz'),
      cstr('DayZ'),
      u16(0),
      Buffer.from([42, 60, 0, 'd'.charCodeAt(0), 'w'.charCodeAt(0), 0, 1]),
      cstr('1.26.159040'),
      Buffer.from([0x80 | 0x10 | 0x20]),
      u16(2302),
      steamId,
      cstr('battleye,shard,lqs0,etm4.000000,08:15'),
    ]);
    const info = parseInfo(payload);
    expect(info).toMatchObject({
      name: 'Test Server',
      map: 'chernarusplus',
      players: 42,
      maxPlayers: 60,
      environment: 'w',
      vac: true,
      version: '1.26.159040',
      gamePort: 2302,
      steamId: '90123456789012345',
    });
    expect(info.keywords).toContain('battleye');
  });
});

describe('SplitPacketAssembler', () => {
  const fragment = (id: number, total: number, index: number, data: Buffer) =>
    Buffer.concat([Buffer.from([0xfe, 0xff, 0xff, 0xff]), u32(id), Buffer.from([total, index]), u16(1248), data]);

  it('reassembles fragments arriving out of order', () => {
    const a = new SplitPacketAssembler();
    expect(a.push(fragment(7, 3, 2, Buffer.from('C')))).toBeNull();
    expect(a.push(fragment(7, 3, 0, Buffer.from('A')))).toBeNull();
    expect(a.push(fragment(7, 3, 1, Buffer.from('B')))!.toString()).toBe('ABC');
  });

  it('rejects compressed responses', () => {
    expect(() => new SplitPacketAssembler().push(fragment(0x80000001, 1, 0, Buffer.from('x')))).toThrow(/compressed/);
  });
});

describe('buildRequest', () => {
  it('asks for a challenge first and echoes it afterwards', () => {
    expect([...buildRequest(0x56)]).toEqual([0xff, 0xff, 0xff, 0xff, 0x56, 0xff, 0xff, 0xff, 0xff]);
    expect([...buildRequest(0x56, Buffer.from([1, 2, 3, 4]))].slice(5)).toEqual([1, 2, 3, 4]);
    expect(buildRequest(0x54).toString('latin1')).toContain('Source Engine Query\0');
  });
});

describe('queryDayZServer', () => {
  it('returns the info with rulesError when the server withholds its rules (mod list)', async () => {
    const { default: dgram } = await import('node:dgram');
    const info = Buffer.concat([
      Buffer.from([0xff, 0xff, 0xff, 0xff, 0x49, 17]),
      cstr('Quiet Server'),
      cstr('chernarusplus'),
      cstr('dayz'),
      cstr('DayZ'),
      u16(0),
      Buffer.from([5, 60, 0, 'd'.charCodeAt(0), 'w'.charCodeAt(0), 0, 1]),
      cstr('1.28.1'),
      Buffer.from([0x80]),
      u16(2302),
    ]);
    const server = dgram.createSocket('udp4');
    // Answers A2S_INFO, stays silent on A2S_RULES (like Ground Zero US2, 2026-12-03).
    server.on('message', (msg, rinfo) => {
      if (msg[4] === 0x54) server.send(info, rinfo.port, rinfo.address);
    });
    await new Promise<void>((r) => server.bind(0, '127.0.0.1', () => r()));
    try {
      const result = await queryDayZServer('127.0.0.1', 2302, { queryPort: server.address().port, timeoutMs: 200 });
      expect(result.info.name).toBe('Quiet Server');
      expect(result.dayz).toBeNull();
      expect(result.rulesError).toMatch(/timeout/i);
    } finally {
      server.close();
    }
  });
});
