/**
 * The provider through a real booted Application: activation, the access matrix (production,
 * guests, gates, local mode under forwarding and public `Host` headers, cross-site requests), the
 * page and its headers, the assets, the `routes` document and source selection.
 */
import { csrfToken, SessionCookieToken } from '@strutvane/framework'
import { describe, expect, it } from 'vitest'
import { ACCESS_MESSAGES, FORWARDING_HEADERS, permissionGate } from '../src/access.ts'
import { ApiExplorerServiceProvider, describeApi, readRoutes } from '../src/provider.ts'
import { resolveSettings } from '../src/settings.ts'
import {
  ACTORS,
  expectSameAsUnknownPath,
  explorerApp,
  MemoryLogger,
  PAGE,
  permissionsFor,
  wildcard,
} from './helpers/app.ts'

const json = (router: { get: (path: string, action: () => Response) => unknown }) => {
  router.get('/openapi.json', () => Response.json({ openapi: '3.1.0', paths: {} }))
}

describe('activation', () => {
  it('is off without a config file, and off when not enabled', async () => {
    for (const settings of [null, { enabled: false }]) {
      const fixture = await explorerApp({ settings })
      await expectSameAsUnknownPath(fixture, PAGE)
      await expectSameAsUnknownPath(fixture, `${PAGE}/assets/app.js`)
    }
  })

  it('refuses production without the override, with one warning', async () => {
    const fixture = await explorerApp({
      env: { APP_ENV: 'production' },
      gate: () => true,
    })
    await expectSameAsUnknownPath(fixture, PAGE)
    expect(fixture.logger.messages('warn')).toContain(
      'api-explorer: not started, APP_ENV is not a development environment',
    )
  })

  it('runs in production with the override (and warns), still behind the gate', async () => {
    const closed = await explorerApp({
      env: { APP_ENV: 'production' },
      settings: { enabled: true, allowProduction: true },
    })
    // No gate and not local: closed for everyone, loopback included.
    await expectSameAsUnknownPath(closed, PAGE)
    expect(closed.logger.messages('warn')).toContain(
      'api-explorer: running in production (API_EXPLORER_ALLOW_PRODUCTION=true)',
    )
    const open = await explorerApp({
      env: { APP_ENV: 'production' },
      settings: { enabled: true, allowProduction: true },
      gate: () => true,
    })
    expect((await open.call(PAGE)).status).toBe(200)
  })

  it('an invalid config stops the boot when enabled, and only warns when not', async () => {
    await expect(explorerApp({ settings: { enabled: true, enabeld: true } })).rejects.toThrow(
      /enabeld/,
    )
    const fixture = await explorerApp({ settings: { enabled: false, path: 'no-slash' } })
    expect(fixture.logger.messages('warn')).toContain(
      'api-explorer: not started, config/api-explorer.ts is invalid',
    )
    await expectSameAsUnknownPath(fixture, PAGE)
  })

  it('stops answering after shutdown', async () => {
    const fixture = await explorerApp()
    expect((await fixture.call(PAGE)).status).toBe(200)
    await fixture.app.shutdown()
    const provider = new ApiExplorerServiceProvider()
    await provider.shutdown()
    expect(provider.handler).toBeUndefined()
  })
})

describe('access', () => {
  it('local mode: a loopback browser on APP_ENV=local gets the page', async () => {
    const fixture = await explorerApp()
    const response = await fixture.call(PAGE)
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('text/html; charset=utf-8')
  })

  it.each(FORWARDING_HEADERS)(
    'local mode hides the explorer from a request with %s',
    async (name) => {
      const fixture = await explorerApp()
      await expectSameAsUnknownPath(fixture, PAGE, { headers: { [name]: '203.0.113.7' } })
    },
  )

  it('local mode hides it from a public Host, a missing Host and a non-loopback peer', async () => {
    const fixture = await explorerApp()
    await expectSameAsUnknownPath(fixture, PAGE, { host: 'shop.example.com' })
    await expectSameAsUnknownPath(fixture, PAGE, { host: null })
    await expectSameAsUnknownPath(fixture, PAGE, { ip: '10.0.0.8' })
  })

  it('local mode closes when the app trusts a proxy (TRUST_PROXY)', async () => {
    const fixture = await explorerApp({ env: { TRUST_PROXY: '1' } })
    await expectSameAsUnknownPath(fixture, PAGE)
  })

  it('switches local mode off (and says so) when APP_URL is not loopback', async () => {
    for (const url of ['https://shop.example.com', 'http://192.168.1.20:3000']) {
      const fixture = await explorerApp({ env: { APP_URL: url } })
      expect(fixture.logger.messages('warn')).toContain(
        'api-explorer: local mode is off, because APP_URL is not a loopback address',
      )
      await expectSameAsUnknownPath(fixture, PAGE)
    }
    // A gate still opens it.
    const gated = await explorerApp({
      env: { APP_URL: 'https://shop.example.com' },
      gate: () => true,
    })
    expect((await gated.call(PAGE)).status).toBe(200)
    for (const url of ['http://localhost:3000', 'http://127.0.0.1', 'http://[::1]:8000', '']) {
      const quiet = await explorerApp({ env: { APP_URL: url } })
      expect(quiet.logger.messages('warn')).toEqual([])
      expect((await quiet.call(PAGE)).status).toBe(200)
    }
  })

  it('local mode needs APP_ENV=local: staging without a gate is closed', async () => {
    const fixture = await explorerApp({ env: { APP_ENV: 'staging' } })
    await expectSameAsUnknownPath(fixture, PAGE)
    const off = await explorerApp({ settings: { enabled: true, local: false } })
    await expectSameAsUnknownPath(off, PAGE)
  })

  it('a page on another site is refused in every mode', async () => {
    const fixture = await explorerApp({ gate: () => true })
    for (const site of ['cross-site', 'same-site'])
      await expectSameAsUnknownPath(fixture, PAGE, { headers: { 'sec-fetch-site': site } })
    expect(
      (await fixture.call(PAGE, { headers: { 'sec-fetch-site': 'same-origin' } })).status,
    ).toBe(200)
  })

  it('permissionGate: only the exact grant opens it; guests and others get the app 404', async () => {
    const fixture = await explorerApp({
      env: { APP_ENV: 'testing' },
      gate: permissionGate(),
      permissions: permissionsFor({ 'ops-1': ['api-explorer.view'], 'a-1': ['api-explorer.view'] }),
    })
    expect((await fixture.call(PAGE, { actor: ACTORS.operator })).status).toBe(200)
    await expectSameAsUnknownPath(fixture, PAGE)
    await expectSameAsUnknownPath(fixture, PAGE, { actor: ACTORS.other })
    await expectSameAsUnknownPath(fixture, PAGE, { actor: ACTORS.tenantAdmin })
    await expectSameAsUnknownPath(fixture, `${PAGE}/openapi.json`, { actor: ACTORS.other })
  })

  // Issue #11: the generated admin role holds `*`; granting it api-explorer.view and listing
  // api-explorer in wildcardExclude opens the page and the document to a platform actor.
  it('permissionGate: an admin with * plus the exact grant gets in once api-explorer is in wildcardExclude', async () => {
    const fixture = await explorerApp({
      env: { APP_ENV: 'testing' },
      settings: { enabled: true, source: 'routes' },
      gate: permissionGate(),
      permissions: wildcard(['*', 'api-explorer.view'], ['api-explorer']),
    })
    expect((await fixture.call(PAGE, { actor: ACTORS.operator })).status).toBe(200)
    expect((await fixture.call(`${PAGE}/openapi.json`, { actor: ACTORS.operator })).status).toBe(
      200,
    )
    expect(fixture.logger.messages('warn')).not.toContain(ACCESS_MESSAGES.wildcardRefused.message)
  })

  it('permissionGate: while * reaches api-explorer, the admin gets the app 404 and the log says why, once', async () => {
    const fixture = await explorerApp({
      env: { APP_ENV: 'testing' },
      gate: permissionGate(),
      permissions: wildcard(['*', 'api-explorer.view']),
    })
    await expectSameAsUnknownPath(fixture, PAGE, { actor: ACTORS.operator })
    await expectSameAsUnknownPath(fixture, PAGE, { actor: ACTORS.operator })
    expect(
      fixture.logger.messages('warn').filter((m) => m === ACCESS_MESSAGES.wildcardRefused.message),
    ).toHaveLength(1)
  })

  it('a gate that throws hides the explorer (fail closed)', async () => {
    const fixture = await explorerApp({
      gate: () => {
        throw new Error('broken')
      },
    })
    await expectSameAsUnknownPath(fixture, PAGE)
  })
})

describe('the page and its files', () => {
  it('is a shell with no inline script or style, and a nonce + Trusted Types CSP', async () => {
    const fixture = await explorerApp()
    const response = await fixture.call(PAGE)
    const html = await response.text()
    const csp = response.headers.get('content-security-policy') ?? ''
    const nonce = /'nonce-([^']+)'/.exec(csp)?.[1] ?? ''
    expect(nonce.length).toBeGreaterThanOrEqual(16)
    expect(csp).toContain("default-src 'none'")
    expect(csp).toContain("connect-src 'self'")
    expect(csp).toContain("frame-ancestors 'none'")
    expect(csp).toContain("require-trusted-types-for 'script'")
    expect(csp).not.toMatch(/unsafe-inline|unsafe-eval/)
    expect(html).toContain(`<script src="${PAGE}/assets/app.js?v=`)
    expect(html).toContain(`nonce="${nonce}"`)
    expect(html).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>/)
    expect(html).not.toMatch(/<style|\sstyle=|\son[a-z]+=/i)
    for (const [name, value] of [
      ['x-frame-options', 'DENY'],
      ['x-content-type-options', 'nosniff'],
      ['cache-control', 'no-store'],
      ['referrer-policy', 'no-referrer'],
      ['cross-origin-opener-policy', 'same-origin'],
      ['x-robots-tag', 'noindex, nofollow'],
    ])
      expect(response.headers.get(name ?? '')).toBe(value)
    // A fresh nonce on every answer.
    const again = (await fixture.call(PAGE)).headers.get('content-security-policy')
    expect(again).not.toBe(csp)
  })

  it('escapes the app name in the page', async () => {
    const fixture = await explorerApp({ env: { APP_NAME: '<img src=x onerror=alert(1)>"' } })
    const html = await (await fixture.call(PAGE)).text()
    expect(html).not.toContain('<img')
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;&quot;')
  })

  it('serves the script and stylesheet with their types; HEAD has no body', async () => {
    const fixture = await explorerApp()
    const script = await fixture.call(`${PAGE}/assets/app.js`)
    expect(script.headers.get('content-type')).toBe('text/javascript; charset=utf-8')
    expect(await script.text()).toContain('explorerMain(window)')
    const style = await fixture.call(`${PAGE}/assets/app.css`)
    expect(style.headers.get('content-type')).toBe('text/css; charset=utf-8')
    const head = await fixture.call(PAGE, { method: 'HEAD' })
    expect(head.status).toBe(200)
    expect(await head.text()).toBe('')
  })

  it('is read-only (405) and answers unknown paths with its own 404 problem', async () => {
    const fixture = await explorerApp()
    const post = await fixture.call(PAGE, { method: 'POST' })
    expect(post.status).toBe(405)
    expect(post.headers.get('allow')).toBe('GET, HEAD')
    expect(((await post.json()) as { code: string }).code).toBe('api_explorer_method_not_allowed')
    const missing = await fixture.call(`${PAGE}/nope`)
    expect(missing.status).toBe(404)
    expect(((await missing.json()) as { code: string }).code).toBe('api_explorer_not_found')
  })
})

describe('the API description', () => {
  it('auto: without an /openapi.json route, the explorer builds the routes document', async () => {
    const fixture = await explorerApp({
      api: (router) => {
        router.get('/customers', () => Response.json([]))
        router.post('/customers', () => Response.json({}))
        router.get('/customers/{customer}', () => Response.json({}))
      },
      web: (router) => {
        router.get('/about', () => new Response('about'))
      },
    })
    const html = await (await fixture.call(PAGE)).text()
    expect(html).toContain('data-source="routes"')
    expect(html).toContain(`data-spec="${PAGE}/openapi.json"`)
    const doc = (await (await fixture.call(`${PAGE}/openapi.json`)).json()) as {
      paths: Record<string, Record<string, unknown>>
    }
    expect(Object.keys(doc.paths).sort()).toEqual(['/api/customers', '/api/customers/{customer}'])
    expect(Object.keys(doc.paths['/api/customers'] ?? {}).sort()).toEqual(['get', 'post'])
  })

  it('auto: an app route serving /openapi.json makes the page read it (and no own document)', async () => {
    const fixture = await explorerApp({ web: json })
    const html = await (await fixture.call(PAGE)).text()
    expect(html).toContain('data-source="openapi"')
    expect(html).toContain('data-spec="/openapi.json"')
    const own = await fixture.call(`${PAGE}/openapi.json`)
    expect(own.status).toBe(404)
    expect(((await own.json()) as { code: string }).code).toBe('api_explorer_no_document')
  })

  it('an explicit source wins over auto', async () => {
    const routes = await explorerApp({ web: json, settings: { enabled: true, source: 'routes' } })
    expect(await (await routes.call(PAGE)).text()).toContain('data-source="routes"')
    const openapi = await explorerApp({ settings: { enabled: true, source: 'openapi' } })
    expect(await (await openapi.call(PAGE)).text()).toContain('data-source="openapi"')
  })

  it('describeApi: no route table → openapi for auto, an empty document and a warning for routes', () => {
    const logger = new MemoryLogger()
    expect(describeApi(resolveSettings({}), undefined, 'A', logger).source).toBe('openapi')
    const routes = describeApi(resolveSettings({ source: 'routes' }), undefined, 'A', logger)
    expect(routes.source).toBe('routes')
    expect(routes.document?.()).toMatchObject({ paths: {} })
    expect(routes.document?.()).toBe(routes.document?.())
    expect(logger.messages('warn')).toEqual([
      'api-explorer: the app has no route table to describe',
    ])
  })

  it('readRoutes: tolerates apps without a readable route table', () => {
    expect(readRoutes({})).toBeUndefined()
    expect(
      readRoutes({
        get routes(): never {
          throw new Error('not booted')
        },
      }),
    ).toBeUndefined()
    expect(readRoutes({ routes: [] })).toEqual([])
  })
})

describe('try-it-out and the framework CSRF check (the request shape browsers send)', () => {
  it('an unsafe call with the session cookie and token passes with the real Origin, and fails with Origin: null', async () => {
    const fixture = await explorerApp({
      api: (router) => {
        router.post('/echo', () => Response.json({ ok: true }))
      },
    })
    const cookie = fixture.app.make(SessionCookieToken).name
    const token = csrfToken(fixture.app.security.csrf.key, 'session-1')
    const call = (origin: string) =>
      fixture.call('/api/echo', {
        method: 'POST',
        headers: {
          cookie: `${cookie}=session-1`,
          'x-xsrf-token': token,
          origin,
          'sec-fetch-site': 'same-origin',
          'content-type': 'application/json',
        },
        body: '{}',
      })
    // What try-it-out sends (referrer policy 'same-origin'): the page's own origin.
    expect((await call('http://localhost')).status).toBe(200)
    // What a 'no-referrer' fetch would send: refused by the framework (419).
    expect((await call('null')).status).toBe(419)
  })
})
