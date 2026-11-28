import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
    // The tests' database adapter uses node:sqlite, which Node 22 still flags as experimental at every start.
    execArgv: ['--disable-warning=ExperimentalWarning'],
  },
});
