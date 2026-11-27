/**
 * The theme lives in renderer/src/styles.css (@theme tokens). The main process cannot
 * read CSS, so the window background shown before the first paint is mirrored here;
 * test/theme.test.ts fails if the two drift apart.
 */
export const WINDOW_BACKGROUND = '#0e0f0d';
