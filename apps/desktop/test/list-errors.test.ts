import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, expect, it } from 'vitest';
import { ListHttpError, classifyListFailure, describeListFailure, isLocalAddress } from '../src/main/list-errors';

const online = async () => true;
const offline = async () => false;

/** A real failed fetch: nothing listens on the port any more. */
async function refusedError(): Promise<unknown> {
  const server = createServer();
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address() as AddressInfo;
  await new Promise<void>((r) => server.close(() => r()));
  return fetch(`http://127.0.0.1:${port}/v1/servers`).then(
    () => null,
    (err: unknown) => err,
  );
}

describe('server list failures', () => {
  it('recognises local addresses', () => {
    expect(isLocalAddress('http://127.0.0.1:8787')).toBe(true);
    expect(isLocalAddress('http://localhost:8787')).toBe(true);
    expect(isLocalAddress('https://api.gamehub.example')).toBe(false);
  });

  it('tells a stopped local API apart from being offline', async () => {
    const err = await refusedError();
    expect(err).toBeInstanceOf(TypeError);
    expect(await classifyListFailure(err, 'http://127.0.0.1:8787', offline)).toBe('local-api-down');
    expect(await describeListFailure(err, { game: 'DayZ', baseUrl: 'http://127.0.0.1:8787', internet: online })).toMatch(/npm run api/);
  });

  it('blames the internet only when the PC is offline', async () => {
    const err = await refusedError();
    expect(await classifyListFailure(err, 'https://api.gamehub.example', offline)).toBe('offline');
    expect(await classifyListFailure(err, 'https://api.gamehub.example', online)).toBe('api-unreachable');
    const timeout = new DOMException('timed out', 'TimeoutError');
    expect(await classifyListFailure(timeout, 'https://api.gamehub.example', online)).toBe('api-unreachable');
  });

  it('names HTTP errors and unreadable data', async () => {
    expect(await describeListFailure(new ListHttpError(503), { game: 'DayZ', baseUrl: 'https://x.example', internet: online })).toMatch(/error 503/);
    expect(await classifyListFailure(new Error('bad shape'), 'https://x.example', online)).toBe('bad-data');
  });
});
