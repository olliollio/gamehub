import { describe, expect, it } from 'vitest';
import type { BrowseServer } from '../src/shared/ipc';
import { linkedFirst } from '../src/renderer/src/lib/useLinkedServer';

const server = (address: string) => ({ address }) as BrowseServer;
const [a, b, c] = [server('1.1.1.1:1'), server('2.2.2.2:2'), server('3.3.3.3:3')];

describe('linkedFirst', () => {
  it('puts the server a link opened at the top, once', () => {
    expect(linkedFirst([a, b, c], [a, b, c], { address: c.address })).toEqual([c, a, b]);
  });
  it('also when search or filters hide it', () => {
    expect(linkedFirst([a], [a, b, c], { address: b.address })).toEqual([b, a]);
  });
  it('leaves the list alone without a link, or when the server is not listed', () => {
    expect(linkedFirst([a, b], [a, b, c], null)).toEqual([a, b]);
    expect(linkedFirst([a, b], [a, b, c], { address: '9.9.9.9:9' })).toEqual([a, b]);
  });
});
