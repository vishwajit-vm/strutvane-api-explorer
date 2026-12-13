import { defineConfig, mergeConfig } from 'vitest/config'
import { sharedConfig } from './vitest.shared.ts'

// No Docker and no database: the explorer has no tables. The HTTP tests boot a real Application;
// the page's script runs in jsdom (files marked `@vitest-environment jsdom`).
export default mergeConfig(
  sharedConfig,
  defineConfig({
    test: {
      testTimeout: 30_000,
      hookTimeout: 60_000,
    },
  }),
)
