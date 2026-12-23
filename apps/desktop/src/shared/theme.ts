/**
 * The theme lives in renderer/src/styles.css (@theme tokens). The backend cannot read CSS,
 * so the window background shown before the first paint is mirrored here;
 * test/theme.test.ts fails if the two drift apart.
 */
export const WINDOW_BACKGROUND = '#0e0f0d';

/**
 * Colours of the small theme previews (first start, Settings → Theme) only. The real colours live
 * in styles.css; these just sketch how each mode looks, so both can be shown side by side
 * whatever mode is active.
 */
export const THEME_SKETCH = {
  dark: {
    bg: 'oklch(0.166 calc(0.0044 * var(--tint)) calc(var(--accent-hue) + 13))',
    panel: 'oklch(0.246 calc(0.0136 * var(--tint)) calc(var(--accent-hue) + 10))',
    line: 'oklch(0.302 calc(0.0184 * var(--tint)) calc(var(--accent-hue) + 10))',
    ink: 'oklch(0.921 calc(0.0122 * var(--tint)) calc(var(--accent-hue) - 20))',
    accent: 'oklch(0.787 var(--accent-chroma-dark) var(--accent-hue))',
  },
  light: {
    bg: 'oklch(0.93 calc(0.0107 * var(--tint)) calc(var(--accent-hue) - 15))',
    panel: 'oklch(0.972 calc(0.008 * var(--tint)) calc(var(--accent-hue) - 17))',
    line: 'oklch(0.871 calc(0.0149 * var(--tint)) calc(var(--accent-hue) - 14))',
    ink: 'oklch(0.231 calc(0.0116 * var(--tint)) calc(var(--accent-hue) + 6))',
    accent: 'oklch(0.537 var(--accent-chroma-light) var(--accent-hue))',
  },
} as const;
