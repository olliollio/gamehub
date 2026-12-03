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
  dark: { bg: '#0e0f0d', panel: '#1f221b', line: '#2c3026', ink: '#e7e5dc', accent: '#b5c45a' },
  light: { bg: '#e9e8e0', panel: '#f7f6f0', line: '#d6d5ca', ink: '#1c1e18', accent: '#5c7a12' },
} as const;
