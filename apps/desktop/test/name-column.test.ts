import { describe, expect, it } from 'vitest';
import { gridLevels, nameLayout } from '../src/renderer/src/lib/name-column';

/** Shaped as in BrowsePage (DayZ) and RustBrowsePage. */
const DAYZ = gridLevels(
  'grid grid-cols-[28px_minmax(0,1fr)_56px_64px_28px] items-center gap-2 @lg:grid-cols-[28px_minmax(0,1fr)_88px_56px_64px_28px] @3xl:grid-cols-[28px_minmax(0,4fr)_var(--played-col,)_minmax(140px,1fr)_72px_120px_96px_32px] @3xl:gap-3 @4xl:grid-cols-[28px_minmax(0,4fr)_var(--played-col,)_minmax(140px,1fr)_72px_72px_120px_96px_32px]',
);
const RUST = gridLevels(
  'grid grid-cols-[28px_minmax(0,1fr)_64px_80px_28px] items-center gap-2 @lg:grid-cols-[28px_minmax(0,1fr)_72px_64px_80px_28px] @3xl:grid-cols-[28px_minmax(0,4fr)_var(--played-col,)_80px_88px_112px_72px_96px_32px] @3xl:gap-3',
);

describe('gridLevels', () => {
  it('reads columns, gaps and the shared Map column', () => {
    expect(DAYZ.map((l) => [l.from, l.columns.length, l.gap, l.shared])).toEqual([
      [0, 5, 8, null],
      [512, 6, 8, null],
      [768, 7, 12, 2],
      [896, 8, 12, 2],
    ]);
  });
});

describe('nameLayout', () => {
  it('leaves the list alone without a width, or with one the name has anyway', () => {
    const { auto, sized } = nameLayout(DAYZ, 1080, null);
    expect(auto).toBe(396); // 1080 - 40 around - 560 columns - 84 gaps
    expect(sized).toBeNull();
    expect(nameLayout(DAYZ, 1080, auto).sized).toBeNull();
    expect(nameLayout(DAYZ, 1600, 700).sized).toBeNull();
  });

  it('drops the Time column first, then Mods, and gives the name the width asked for', () => {
    expect(nameLayout(DAYZ, 1080, 450).sized).toMatchObject({ name: 450, container: 895, drop: 0 });
    expect(nameLayout(DAYZ, 1080, 600).sized).toMatchObject({ name: 600, container: 767, drop: 0 });
  });

  it('never takes the room of Ping and Players', () => {
    const { max } = nameLayout(DAYZ, 1080, null);
    expect(nameLayout(DAYZ, 1080, 5000).sized).toMatchObject({ name: max, container: 511 });
  });

  it('drops the columns of the other games one by one', () => {
    const { auto } = nameLayout(RUST, 1080, null);
    expect(nameLayout(RUST, 1080, auto + 1).sized).toMatchObject({ container: 1080, drop: 1 });
    expect(nameLayout(RUST, 1080, auto + 150).sized).toMatchObject({ container: 767, drop: 0 });
  });

  it('gives up the Played column first', () => {
    const { auto } = nameLayout(RUST, 1100, null, true);
    expect(nameLayout(RUST, 1100, auto + 1, true).sized).toMatchObject({ container: 1023, drop: 0 });
  });

  it('fits every width into the list, and widening never gets a narrower name', () => {
    for (const levels of [DAYZ, RUST])
      for (const played of [false, true])
        for (let list = 300; list <= 2000; list += 37) {
          const { auto, max } = nameLayout(levels, list, null, played);
          for (let wanted = Math.max(1, auto + 1); wanted <= max; wanted += 13) {
            const s = nameLayout(levels, list, wanted, played).sized!;
            expect(s.name).toBe(wanted);
            const px = s.template.split(/ (?!\d+fr)/).map((c) => Number(/\d+/.exec(c)![0]));
            const gap = s.container >= 768 ? 12 : 8;
            expect(px.reduce((a, b) => a + b, 0) + gap * (px.length - 1) + 40).toBeLessThanOrEqual(list + 1);
          }
        }
  });
});
