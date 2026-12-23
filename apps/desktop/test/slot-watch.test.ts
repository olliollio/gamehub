import { describe, expect, it } from 'vitest';
import { getSlotWatches, isFull, isWatched, toggleSlotWatch, unwatchSlot, watchSlot } from '../src/renderer/src/lib/slot-watch';

const A = { game: 'dayz' as const, address: '1.2.3.4:2302', queryPort: 27016, name: 'A' };

describe('watching for a free slot', () => {
  it('calls a server full while players wait in the queue', () => {
    expect(isFull({ players: 60, maxPlayers: 60, queue: null })).toBe(true);
    expect(isFull({ players: 59, maxPlayers: 60, queue: 4 })).toBe(true);
    expect(isFull({ players: 59, maxPlayers: 60, queue: 0 })).toBe(false);
    // Restarting servers report no slots at all.
    expect(isFull({ players: 0, maxPlayers: 0, queue: null })).toBe(false);
  });

  it('keeps each server once and forgets it when told', () => {
    watchSlot(A);
    watchSlot(A);
    expect(getSlotWatches()).toEqual([A]);
    unwatchSlot(A.address);
    expect(isWatched(A.address)).toBe(false);
    toggleSlotWatch(A);
    expect(isWatched(A.address)).toBe(true);
    toggleSlotWatch(A);
    expect(getSlotWatches()).toEqual([]);
  });
});
