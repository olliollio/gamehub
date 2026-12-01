import { createLucideIcon } from 'lucide-react';

/**
 * Mods: outline puzzle piece (tabs at the top and left, notches at the right and bottom),
 * tilted a little (Olli, 2026-12-01). Drawn on Lucide's 24 grid so stroke width, size and
 * the nav's pop animation work like the other icons; scaled to 92 % so the tilted corners fit.
 */
export const PuzzleTilted = createLucideIcon('puzzle-tilted', [
  [
    'path',
    {
      d: 'M6.5 6.5H12V4.5A2 2 0 0 1 16 4.5V6.5H21.5V12H20A2 2 0 0 0 20 16H21.5V21.5H16V20A2 2 0 0 0 12 20V21.5H6.5V16H4.5A2 2 0 0 1 4.5 12H6.5Z',
      transform: 'translate(12 12) rotate(15) scale(0.92) translate(-12 -12)',
      key: 'puzzle-tilted',
    },
  ],
]);
