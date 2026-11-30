import { describe, expect, it } from 'vitest';
import { PingSweeper } from '../src/main/ping-sweeper';

const logger = { info: () => {}, warn: () => {} } as never;
const icmp = { ping: async () => null } as never;

describe('PingSweeper.snapshot', () => {
  it('returns everything first, then only what changed', () => {
    const sweeper = new PingSweeper(logger, icmp);
    sweeper.set('1.1.1.1:2302', 20);
    sweeper.set('2.2.2.2:2302', null);
    const first = sweeper.snapshot();
    expect(first.full).toBe(true);
    expect(first.pings).toEqual({ '1.1.1.1:2302': 20, '2.2.2.2:2302': null });

    expect(sweeper.snapshot(first.version)).toMatchObject({ full: false, pings: {} });

    sweeper.set('2.2.2.2:2302', 45);
    sweeper.set('1.1.1.1:2302', 20); // unchanged: not sent again
    const next = sweeper.snapshot(first.version);
    expect(next.pings).toEqual({ '2.2.2.2:2302': 45 });
    expect(next.version).toBeGreaterThan(first.version);
  });

  it('sends everything again for an unknown version', () => {
    const sweeper = new PingSweeper(logger, icmp);
    sweeper.set('1.1.1.1:2302', 20);
    expect(sweeper.snapshot(999).full).toBe(true);
  });

  it('reports progress without values', () => {
    expect(new PingSweeper(logger, icmp).status()).toEqual({ running: false, measured: 0, total: 0 });
  });
});
