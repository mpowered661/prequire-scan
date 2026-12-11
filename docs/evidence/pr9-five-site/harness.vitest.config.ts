// Config for the PR #9 evidence harness only. Kept separate so the harness (which
// makes live network requests) is never collected by the normal `vitest run`.
import { defineConfig } from 'vitest/config';
import path from 'node:path';

export default defineConfig({
  test: {
    environment: 'node',
    setupFiles: ['./vitest.setup.ts'],
    include: ['docs/evidence/pr9-five-site/harness.ts'],
    testTimeout: 180_000,
  },
  resolve: {
    alias: {
      '@': path.resolve(process.cwd()),
    },
  },
});
