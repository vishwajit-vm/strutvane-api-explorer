import { defineConfig, mergeConfig } from 'vitest/config'
import { clientTextPlugin } from './scripts/client-text-plugin.mjs'
import { sharedConfig } from './vitest.shared.ts'

// No Docker and no database: the explorer has no tables. The HTTP tests boot a real Application;
// the page's script runs in jsdom (files marked `@vitest-environment jsdom`).
export default mergeConfig(
  sharedConfig,
  defineConfig({
    // The page script as a string literal, as in the build (scripts/client-text-plugin.mjs).
    plugins: [clientTextPlugin()],
    test: {
      testTimeout: 30_000,
      hookTimeout: 60_000,
    },
  }),
)
