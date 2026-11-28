import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
    // The tests' database adapter uses node:sqlite, which Node 22 still flags as experimental at every start.
    execArgv: ['--disable-warning=ExperimentalWarning'],
    // Engine tests run the real voice activity model and Opus decoder over minutes of audio, and GitHub's runners
    // take four to five times as long as a laptop: 5 s, the default, failed a test that takes 1 s on a laptop.
    testTimeout: 30_000,
  },
});
