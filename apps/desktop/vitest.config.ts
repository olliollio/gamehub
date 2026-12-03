import { defineConfig } from 'vitest/config';

/** Unit tests in test/ (vite.config.ts points at the interface folder, so tests get their own config). */
export default defineConfig({
  test: { root: import.meta.dirname, include: ['test/**/*.test.ts'] },
});
