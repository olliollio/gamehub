import { afterEach, describe, expect, it } from 'vitest';
import { HIDDEN_ADDRESS, standIn, setStreamerMode, streamerView } from '../src/renderer/src/lib/streamer-mode';

afterEach(() => setStreamerMode(false));

describe('streamer mode', () => {
  it('shows everything while it is off', () => {
    const view = streamerView();
    expect(view.name('Karma Krew #1')).toBe('Karma Krew #1');
    expect(view.address('1.2.3.4:2302')).toBe('1.2.3.4:2302');
    expect(view.friends(['Ann', 'Bo'])).toBe('Ann, Bo');
    expect(view.error('Invalid server address: 1.2.3.4')).toBe('Invalid server address: 1.2.3.4');
  });

  it('shows the same text for every server, so not even the length of a name tells anything', () => {
    setStreamerMode(true);
    const view = streamerView();
    expect(view.name('Karma Krew #1')).toBe('Hidden server');
    expect(view.name('A')).toBe(view.name('Karma Krew #1'));
    expect(view.address('1.2.3.4:2302')).toBe(HIDDEN_ADDRESS);
    expect(view.friends(['Ann'])).toBe('1 friend');
    expect(view.friends(['Ann', 'Bo'])).toBe('2 friends');
  });

  it('names only the maps that come with the game: owners type their own', () => {
    expect(streamerView().map('ВАЙП ПРЯМО СЕЙЧАС!')).toBe('ВАЙП ПРЯМО СЕЙЧАС!');
    setStreamerMode(true);
    const { map } = streamerView();
    for (const known of ['Procedural Map', 'Barren', 'Navezgane', 'Pregen06k01', 'Muldraugh, KY']) expect(map(known)).toBe(known);
    for (const own of ['ВАЙП ПРЯМО СЕЙЧАС!', 'Karma Krew Map', 'KarmaWorld;Muldraugh, KY']) expect(map(own)).toBeNull();
  });

  it('takes the address out of errors and leaves other errors alone', () => {
    setStreamerMode(true);
    const view = streamerView();
    expect(view.error('Invalid server address: 1.2.3.4')).toBe(`Invalid server address: ${HIDDEN_ADDRESS}`);
    expect(view.error('play.example.com has no IPv4 address')).toBe(`${HIDDEN_ADDRESS} has no IPv4 address`);
    expect(view.error('The server did not answer.')).toBe('The server did not answer.');
  });
});

describe('the text under the blur', () => {
  it('stays the same for a server and takes nothing from its name', () => {
    const real = 'Karma Krew #1 | EU | 1.2.3.4:2302';
    expect(standIn(real)).toBe(standIn(real));
    expect(standIn(real)).toMatch(/^[A-Z][a-z]{2,7}( [A-Z][a-z]{2,7}){2,4}$/);
    // A long name must not leave a long blur: every length comes up for short and long names alike.
    const longest = (of: string) => Math.max(...Array.from({ length: 300 }, (_, i) => standIn(`${i}${of}`).length));
    expect(Math.abs(longest('A') - longest('A'.repeat(120)))).toBeLessThan(8);
  });
});
