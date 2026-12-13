// @ts-check
// A Rolldown/Vite plugin (used by tsdown.config.ts and vitest.config.ts): the virtual module
// `virtual:strutvane-api-explorer-client` exports the page script as a STRING LITERAL.
//
// Why: the script is written in TypeScript (src/client/explorer.ts) and assembled from the text of
// its functions (`clientScript()`). If that happened at runtime in the published package, an app
// that bundles or minifies its server would rename or wrap those functions and break the page.
// Built into a string here, it is data to every later tool, so the page works however the app is
// built. The module is imported with Node's own type stripping (Node 24), so the text is the
// source minus its types; no other transform touches it.
import { readFileSync } from 'node:fs'

export const CLIENT_MODULE = 'virtual:strutvane-api-explorer-client'
const RESOLVED = `\0${CLIENT_MODULE}`
const SOURCE = new URL('../src/client/explorer.ts', import.meta.url)

/** @returns {{ name: string, resolveId(id: string): string | null, load(id: string): Promise<string | null> }} */
export function clientTextPlugin() {
  return {
    name: 'strutvane-api-explorer-client-text',
    resolveId(id) {
      return id === CLIENT_MODULE ? RESOLVED : null
    },
    async load(id) {
      if (id !== RESOLVED) return null
      // A fresh copy per build (the query busts Node's module cache in watch mode).
      const version = readFileSync(SOURCE).length
      const module = await import(`${SOURCE.href}?v=${version}-${Date.now()}`)
      const text = module.clientScript()
      if (typeof text !== 'string' || !text.includes('explorerMain(window)'))
        throw new Error('client-text-plugin: clientScript() did not return the page script')
      return `export default ${JSON.stringify(text)}\n`
    },
  }
}
