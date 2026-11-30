import { describe, expect, it } from 'vitest';
import { isPublicIpv4, parseServerList } from '../src/main/server-list-schema';

const server = (over: Record<string, unknown> = {}) => ({
  address: '45.1.2.3:2302',
  queryPort: 27016,
  name: 'Test server',
  map: 'chernarusplus',
  players: 10,
  maxPlayers: 60,
  queue: null,
  version: '1.26',
  perspective: '1PP',
  gameTime: '12:00',
  battlEye: true,
  modded: true,
  modIds: ['1559212036'],
  modsIncomplete: false,
  lastPopulated: 1,
  passwordProtected: false,
  ...over,
});

describe('isPublicIpv4', () => {
  it('accepts public addresses', () => {
    for (const ip of ['1.1.1.1', '45.1.2.3', '185.207.214.10', '100.63.0.1', '172.32.0.1']) expect(isPublicIpv4(ip)).toBe(true);
  });
  it('refuses private, local, multicast and broadcast addresses', () => {
    for (const ip of ['10.0.0.1', '127.0.0.1', '192.168.1.1', '172.16.0.1', '169.254.1.1', '100.64.0.1', '0.0.0.0', '224.0.0.1', '255.255.255.255', 'example.com', '1.2.3']) {
      expect(isPublicIpv4(ip)).toBe(false);
    }
  });
});

describe('parseServerList', () => {
  it('keeps valid servers and mod names', () => {
    const list = parseServerList({ generatedAt: 5, servers: [server()], modNames: { '1559212036': 'CF' } });
    expect(list.generatedAt).toBe(5);
    expect(list.servers).toHaveLength(1);
    expect(list.servers[0]!.address).toBe('45.1.2.3:2302');
    expect(list.modNames).toEqual({ '1559212036': 'CF' });
  });

  it('drops broken or dangerous entries instead of failing the whole list', () => {
    const list = parseServerList({
      generatedAt: 1,
      servers: [
        server(),
        server({ address: '192.168.0.10:2302' }),
        server({ address: '45.1.2.4:99999' }),
        server({ address: 'evil.example.com:2302' }),
        server({ address: '45.1.2.5:2302', queryPort: 0 }),
        server({ address: '45.1.2.6:2302', modIds: ['../../x'] }),
        server({ address: '45.1.2.3:2302', name: 'duplicate' }),
        'not an object',
      ],
      modNames: { 'not-an-id': 'x', '123': 7 },
    });
    expect(list.servers.map((s) => s.address)).toEqual(['45.1.2.3:2302']);
    expect(list.servers[0]!.name).toBe('Test server');
    expect(list.modNames).toEqual({});
  });

  it('fills optional fields older API versions do not send', () => {
    const { passwordProtected: _, ...old } = server({ perspective: 'weird' });
    const list = parseServerList({ generatedAt: 1, servers: [old] });
    expect(list.servers[0]!.passwordProtected).toBeNull();
    expect(list.servers[0]!.perspective).toBeNull();
  });

  it('shortens over-long texts', () => {
    const list = parseServerList({ generatedAt: 1, servers: [server({ name: 'x'.repeat(5000) })] });
    expect(list.servers[0]!.name).toHaveLength(256);
  });

  it('throws when the answer is not a server list', () => {
    expect(() => parseServerList(null)).toThrow();
    expect(() => parseServerList({ servers: 'nope' })).toThrow();
  });
});
