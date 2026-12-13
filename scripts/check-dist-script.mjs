#!/usr/bin/env node
// @ts-check
// Runs after `tsdown` in `npm run ci`: loads the BUILT package (dist/index.mjs), takes the page
// script it would serve, and runs it in a fresh jsdom window against a tiny OpenAPI document.
//
// Why: the page script is the source text of functions in src/client/explorer.ts
// (Function.prototype.toString). The tests prove that for the source under Vitest; this proves it
// for the bundle that is published, so a bundler change (renamed helpers, injected `__name`
// calls, split chunks) can't ship a script that breaks in the browser. Exit code 1 on failure.
import { JSDOM } from 'jsdom'

const dist = await import(new URL('../dist/index.mjs', import.meta.url).href)
const script = dist.pageScript()
const page = dist
  .renderPage({
    nonce: 'n',
    title: 'Check',
    basePath: '/_strutvane/api-explorer',
    source: 'openapi',
    specUrl: '/openapi.json',
    manifestUrl: '/.well-known/strutvane.json',
    tryItOut: true,
    maxSpecBytes: 1024 * 1024,
    maxResponseBytes: 1024,
    assetVersion: '1',
  })
  .replace(/<script[^>]*><\/script>/, '')
const dom = new JSDOM(page, {
  url: 'http://localhost:3000/_strutvane/api-explorer',
  runScripts: 'outside-only',
})
dom.window.fetch = /** @type {typeof fetch} */ (
  async (/** @type {string} */ url) =>
    url === '/openapi.json'
      ? Response.json({
          openapi: '3.1.0',
          paths: { '/api/ping': { get: { summary: 'Ping', responses: {} } } },
        })
      : new Response('', { status: 404 })
)
dom.window.eval(script)
const status = () => dom.window.document.getElementById('status')?.textContent
for (let i = 0; i < 100 && status() !== '1 operation(s).'; i++)
  await new Promise((resolve) => setTimeout(resolve, 20))
const ok = status() === '1 operation(s).'
dom.window.close()
if (!ok) {
  process.stderr.write(
    `check-dist-script: the built page script did not render (status: ${status()})\n`,
  )
  process.exit(1)
}
process.stdout.write('check-dist-script: the built page script runs and renders.\n')
