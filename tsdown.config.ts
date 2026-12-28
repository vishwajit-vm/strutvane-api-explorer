import { defineConfig } from 'tsdown'
import { clientTextPlugin } from './scripts/client-text-plugin.mjs'

export default defineConfig({
  entry: {
    index: 'src/index.ts',
    provider: 'src/provider.ts',
    installer: 'src/installer.ts',
  },
  format: 'esm',
  platform: 'node',
  target: 'node24',
  dts: true,
  sourcemap: true,
  clean: true,
  // The page script as a string literal (see scripts/client-text-plugin.mjs).
  plugins: [clientTextPlugin()],
  // The framework is a peer: an app has exactly one copy (container tokens rely on it).
  deps: { neverBundle: [/^@strutvane\//] },
})
