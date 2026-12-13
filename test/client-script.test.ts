/**
 * The served script itself (the text of `src/client/explorer.ts`'s functions, made a string literal
 * at build time by `scripts/client-text-plugin.mjs`): it is self-contained (runs in a fresh
 * browser-like window with nothing else loaded), and it contains none of the HTML-string or
 * code-string sinks the XSS rule forbids.
 */
import { JSDOM } from 'jsdom'
import { describe, expect, it } from 'vitest'
import { CLIENT_FUNCTIONS, clientScript } from '../src/client/explorer.ts'
import { pageScript, STYLE } from '../src/http/assets.ts'
import { renderPage } from '../src/http/page.ts'

const PAGE = '/_strutvane/api-explorer'

describe.each([
  ['served (build-time string)', pageScript()],
  ['assembled at test time', clientScript()],
])('the %s script', (_label, script) => {
  it('is every listed function, once, inside one strict scope', () => {
    expect(script.startsWith("(function () {\n'use strict';")).toBe(true)
    expect(script.trimEnd().endsWith('})();')).toBe(true)
    for (const fn of CLIENT_FUNCTIONS) expect(script).toContain(`function ${fn.name}(`)
    expect(pageScript()).toBe(pageScript())
  })

  it('uses no HTML-string or code-string sink, no style or event attribute, no module system', () => {
    for (const sink of [
      /\.innerHTML\b/,
      /\.outerHTML\b/,
      /insertAdjacentHTML/,
      /document\.write/,
      /\beval\s*\(/,
      /new Function\b/,
      /setAttribute\(\s*['"](?:on|style|href|src|srcdoc|formaction)/i,
      /\.(?:href|src|srcdoc)\s*=/,
      /\.style\b/,
      /\bimport\s*\(/,
      /\brequire\s*\(/,
      /__name|__vite|__vi_/,
    ])
      expect(script).not.toMatch(sink)
  })

  it('the stylesheet has no imports or external URLs', () => {
    expect(STYLE).not.toMatch(/@import|url\(/)
  })

  it('runs on its own in a fresh window and renders the operations', async () => {
    const html = renderPage({
      nonce: 'n',
      title: 'Shop',
      basePath: PAGE,
      source: 'openapi',
      specUrl: '/openapi.json',
      manifestUrl: '/.well-known/strutvane.json',
      tryItOut: true,
      maxSpecBytes: 1024 * 1024,
      maxResponseBytes: 1024,
      assetVersion: '1',
    }).replace(/<script[^>]*><\/script>/, '')
    const dom = new JSDOM(html, { url: `http://localhost:3000${PAGE}`, runScripts: 'outside-only' })
    const calls: string[] = []
    dom.window.fetch = (async (url: string) => {
      calls.push(url)
      if (url === '/openapi.json')
        return Response.json({
          openapi: '3.1.0',
          paths: { '/api/ping': { get: { summary: 'Ping', responses: {} } } },
        })
      return new Response('', { status: 404 })
    }) as typeof fetch
    dom.window.eval(script)
    const document = dom.window.document
    await expect.poll(() => document.getElementById('status')?.textContent).toBe('1 operation(s).')
    expect(document.querySelector('summary')?.textContent).toBe('GET/api/pingPing')
    expect(calls).toEqual(['/openapi.json', '/.well-known/strutvane.json'])
    // Nothing leaked to the global scope.
    expect((dom.window as unknown as Record<string, unknown>)['explorerMain']).toBeUndefined()
    dom.window.close()
  })
})
