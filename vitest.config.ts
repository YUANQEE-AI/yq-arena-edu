import { defineConfig } from 'vitest/config';
import path from 'node:path';

export default defineConfig({
  resolve: {
    alias: {
      '@yq-edu/shared': path.resolve(__dirname, 'packages/shared/src/index.ts'),
      '@yq-edu/sim-engine': path.resolve(__dirname, 'packages/sim-engine/src/index.ts'),
      '@yq-edu/curriculum': path.resolve(__dirname, 'packages/curriculum/src/index.ts'),
    },
  },
  test: {
    globals: true,
    environment: 'node',
    include: ['packages/**/tests/**/*.test.ts', 'apps/**/tests/**/*.test.ts', 'tests/**/*.test.ts'],
    testTimeout: 30000,
  },
});
