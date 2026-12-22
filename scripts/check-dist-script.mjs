#!/usr/bin/env node
// @ts-check
// Runs after `tsdown` in `npm run ci`. Proves, on the BUILT package, that the page script works:
//
// 1. dist/index.mjs as published: its page script runs in a fresh jsdom window and renders.
// 2. dist/index.mjs re-bundled the way an app might bundle its server (Rolldown with `minify`, and
//    with `keepNames`): the page script is still identical and still runs. The script is a string
//    literal made at build time (scripts/client-text-plugin.mjs), so no later tool may change it.
//
// Exit code 1 on any failure.
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { JSDOM } from 'jsdom'
import { rolldown } from 'rolldown'

const entry = new URL('../dist/index.mjs', import.meta.url)

/**
 * Run a built module's page script in jsdom; resolves to the status line it rendered.
 * @param {string} moduleUrl
 * @returns {Promise<{ script: string, status: string | null | undefined }>}
 */
async function render(moduleUrl) {
  const dist = await import(moduleUrl)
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
  const result = { script, status: status() }
  dom.window.close()
  return result
}

const failures = []
const published = await render(entry.href)
if (published.status !== '1 operation(s).')
  failures.push(`dist/index.mjs: the page script did not render (status: ${published.status})`)

// Inside the repo (git-ignored .vitest/), so the re-bundled file still resolves the framework peer.
const scratch = fileURLToPath(new URL('../.vitest/', import.meta.url))
mkdirSync(scratch, { recursive: true })
const dir = mkdtempSync(join(scratch, 'rebundle-'))
try {
  for (const [label, output] of /** @type {const} */ ([
    ['minify', { minify: true }],
    ['keepNames', { keepNames: true }],
  ])) {
    const bundle = await rolldown({
      input: fileURLToPath(entry),
      platform: 'node',
      external: [/^@strutvane\//, /^node:/],
      logLevel: 'silent',
    })
    const file = join(dir, `${label}.mjs`)
    await bundle.write({ file, format: 'esm', ...output })
    await bundle.close()
    const rebundled = await render(pathToFileURL(file).href)
    if (rebundled.script !== published.script)
      failures.push(`re-bundled with ${label}: the page script changed`)
    if (rebundled.status !== '1 operation(s).')
      failures.push(`re-bundled with ${label}: did not render (status: ${rebundled.status})`)
  }
} finally {
  rmSync(dir, { recursive: true, force: true })
}

if (failures.length > 0) {
  process.stderr.write(`check-dist-script:\n- ${failures.join('\n- ')}\n`)
  process.exit(1)
}
process.stdout.write(
  'check-dist-script: the built page script runs, also after re-bundling (minify, keepNames).\n',
)
