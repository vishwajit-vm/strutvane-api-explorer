/**
 * Activation and access rules: production refusal, loopback detection, local mode, the
 * permission gate, and fail-closed gates.
 */

import type { PermissionProvider } from '@strutvane/framework/contracts'
import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  type ApiExplorerAccessContext,
  admits,
  FORWARDING_HEADERS,
  hasLoopbackHostHeader,
  hostHeaderName,
  isCrossOrigin,
  isForwarded,
  isLoopback,
  isLoopbackHost,
  permissionGate,
  trustedProxyCount,
} from '../src/access.ts'
import { decideActivation } from '../src/activation.ts'
import { ACTORS, BIND_ORIGIN, permissionsFor } from './helpers/app.ts'

describe('decideActivation', () => {
  it.each([
    [false, false, 'local', { active: false, reason: 'disabled' }],
    [false, true, 'production', { active: false, reason: 'disabled' }],
    [true, false, 'local', { active: true, reason: 'enabled' }],
    [true, false, 'staging', { active: true, reason: 'enabled' }],
    [true, false, 'production', { active: false, reason: 'production_refused' }],
    [true, true, 'production', { active: true, reason: 'production_allowed' }],
  ])('enabled=%s allowProduction=%s APP_ENV=%s', (enabled, allowProduction, env, expected) => {
    expect(decideActivation({ enabled, allowProduction }, env)).toEqual(expected)
  })

  it('refuses production however it is spelled', async () => {
    await fc.assert(
      fc.property(
        fc.array(fc.boolean(), { minLength: 10, maxLength: 10 }),
        fc.constantFrom('', ' ', '\t'),
        (upper, pad) => {
          const env = [...'production'].map((c, i) => (upper[i] ? c.toUpperCase() : c)).join('')
          expect(
            decideActivation({ enabled: true, allowProduction: false }, `${pad}${env}${pad}`)
              .active,
          ).toBe(false)
        },
      ),
    )
  })
})

describe('isLoopback / isLoopbackHost', () => {
  it.each([
    ['127.0.0.1', true],
    ['127.255.0.9', true],
    ['::1', true],
    ['0:0:0:0:0:0:0:1', true],
    ['::ffff:127.0.0.1', true],
    ['10.0.0.1', false],
    ['::ffff:10.0.0.1', false],
    ['128.0.0.1', false],
    ['127.0.0.256', false],
    ['127.0.0', false],
    ['localhost', false],
    ['', false],
    [undefined, false],
  ])('isLoopback(%s) = %s', (ip, expected) => {
    expect(isLoopback(ip)).toBe(expected)
  })

  it.each([
    ['localhost', true],
    ['LOCALHOST.', true],
    ['app.localhost', true],
    ['[::1]', true],
    ['127.0.0.1', true],
    ['shop.example.com', false],
    ['localhost.example.com', false],
  ])('isLoopbackHost(%s) = %s', (host, expected) => {
    expect(isLoopbackHost(host)).toBe(expected)
  })
})

const context = (over: Partial<ApiExplorerAccessContext> = {}): ApiExplorerAccessContext => ({
  actor: null,
  ip: '127.0.0.1',
  permissions: undefined,
  ...over,
})

/**
 * A request as the framework's Node server builds it: the URL from the bind address, the name the
 * client asked for only in the `Host` header (`null`: no `Host` header).
 */
const req = (host: string | null = 'localhost', headers: Record<string, string> = {}): Request =>
  new Request(`${BIND_ORIGIN}/_strutvane/api-explorer`, {
    headers: host === null ? headers : { ...headers, host },
  })

describe('admits', () => {
  const base = {
    gate: undefined,
    local: true,
    environment: 'local',
    trustedProxies: 0,
    request: req(),
  }

  it('local mode needs no gate, local on, APP_ENV=local, no proxies, a loopback client and host', async () => {
    expect(await admits({ ...base, context: context() })).toBe(true)
    expect(await admits({ ...base, local: false, context: context() })).toBe(false)
    expect(await admits({ ...base, environment: 'staging', context: context() })).toBe(false)
    expect(await admits({ ...base, context: context({ ip: '10.1.1.1' }) })).toBe(false)
    expect(await admits({ ...base, context: context({ ip: undefined }) })).toBe(false)
    expect(await admits({ ...base, request: req('shop.example.com'), context: context() })).toBe(
      false,
    )
  })

  it('local mode checks the Host header, not only the request URL (which the server builds from its bind address)', async () => {
    // A public Host from a loopback peer without forwarding headers: a reverse proxy or tunnel on
    // the same machine, or DNS rebinding. The URL host is loopback either way.
    for (const host of [
      'shop.example.com',
      'shop.example.com:443',
      '203.0.113.9',
      'localhost.example.com',
      '[2001:db8::1]:3000',
    ])
      expect(await admits({ ...base, request: req(host), context: context() })).toBe(false)
    for (const host of [
      'localhost',
      'localhost:3000',
      'LOCALHOST',
      '127.0.0.1',
      '127.0.0.1:3000',
      '127.9.8.7',
      '[::1]',
      '[::1]:3000',
      'app.localhost:5173',
    ])
      expect(await admits({ ...base, request: req(host), context: context() })).toBe(true)
    // No Host header, or garbage: denied.
    for (const host of [
      null,
      '',
      ' ',
      'user@localhost',
      'localhost/x',
      'local host',
      '[::1',
      'localhost:abc',
    ])
      expect(await admits({ ...base, request: req(host), context: context() })).toBe(false)
    // With a bound gate the gate decides (the Host rule belongs to local mode only).
    expect(
      await admits({
        ...base,
        gate: () => true,
        request: req('shop.example.com'),
        context: context(),
      }),
    ).toBe(true)
  })

  it('hostHeaderName reads the name without the port, and refuses what is not an authority', async () => {
    expect(hostHeaderName('Localhost:3000')).toBe('localhost')
    expect(hostHeaderName('[::1]:3000')).toBe('[::1]')
    expect(hostHeaderName('localhost.')).toBe('localhost')
    expect(hostHeaderName(null)).toBeUndefined()
    expect(hostHeaderName('a@b')).toBeUndefined()
    expect(hostHeaderName('a b')).toBeUndefined()
    expect(hostHeaderName('x'.repeat(300))).toBeUndefined()
    expect(hasLoopbackHostHeader(req('localhost'))).toBe(true)
    expect(hasLoopbackHostHeader(req(null))).toBe(false)
    await fc.assert(
      fc.property(fc.string({ maxLength: 80 }), (value) => {
        const name = hostHeaderName(value)
        if (name !== undefined) expect(name).toMatch(/^[^\s/\\?#@]*$/)
      }),
    )
  })

  it('local mode refuses when the app trusts proxies', async () => {
    for (const trustedProxies of [1, 2, 32])
      expect(await admits({ ...base, trustedProxies, context: context() })).toBe(false)
  })

  it.each(FORWARDING_HEADERS)('local mode refuses a request carrying %s', async (name) => {
    const request = req('localhost', { [name]: '127.0.0.1' })
    expect(await admits({ ...base, request, context: context() })).toBe(false)
  })

  it.each([
    ['cross-site', false],
    ['same-site', false],
    ['CROSS-SITE', false],
    ['same-origin', true],
    ['none', true],
  ])('Sec-Fetch-Site %s → %s, with or without a gate', async (site, expected) => {
    const request = req('localhost', { 'sec-fetch-site': site })
    expect(await admits({ ...base, request, context: context() })).toBe(expected)
    expect(await admits({ ...base, request, gate: () => true, context: context() })).toBe(expected)
  })

  it('a bound gate replaces local mode, and only `true` admits', async () => {
    const withGate = { ...base, context: context() }
    expect(await admits({ ...withGate, gate: () => false })).toBe(false)
    expect(await admits({ ...withGate, gate: () => 'yes' as unknown as boolean })).toBe(false)
    expect(await admits({ ...withGate, gate: async () => true })).toBe(true)
    expect(
      await admits({
        ...withGate,
        gate: () => {
          throw new Error('broken')
        },
      }),
    ).toBe(false)
    expect(await admits({ ...withGate, gate: () => Promise.reject(new Error('broken')) })).toBe(
      false,
    )
  })
})

describe('trustedProxyCount / isForwarded / isCrossOrigin', () => {
  it.each([
    [undefined, undefined, 0],
    [0, '0', 0],
    [undefined, '', 0],
    [1, undefined, 1],
    [undefined, '2', 2],
    [0, '3', 3],
    [undefined, 'abc', 1],
    ['x', undefined, 1],
    [-1, undefined, 1],
    [0.5, undefined, 1],
  ])('trustedProxyCount(%j, %j) = %d', (configured, env, expected) => {
    expect(trustedProxyCount(configured, env)).toBe(expected)
  })

  it('reads the forwarding and fetch-metadata headers', () => {
    expect(isForwarded(req())).toBe(false)
    expect(isForwarded(req('localhost', { Forwarded: 'for=1.2.3.4' }))).toBe(true)
    expect(isCrossOrigin(req())).toBe(false)
    expect(isCrossOrigin(req('localhost', { 'sec-fetch-site': ' same-origin ' }))).toBe(false)
  })

  it.each([
    ['http://localhost', 'localhost', false],
    ['http://localhost:3000', 'localhost:3000', false],
    ['https://LOCALHOST:3000', 'localhost:3000', false],
    ['http://localhost:3001', 'localhost:3000', true],
    ['https://evil.example', 'localhost:3000', true],
    ['null', 'localhost', true],
    ['not a url', 'localhost', true],
    ['file:///x', 'localhost', true],
    ['http://localhost', null, true],
  ])(
    'Origin %s with Host %s is cross-origin: %s (browsers without fetch metadata)',
    (origin, host, expected) => {
      expect(isCrossOrigin(req(host, { origin }))).toBe(expected)
    },
  )
})

describe('permissionGate', () => {
  const permissions = permissionsFor({
    'ops-1': ['api-explorer.view'],
    'ops-2': ['debug.view'],
    'a-1': ['api-explorer.view'],
  })

  it('admits a platform actor granted api-explorer.view', async () => {
    expect(await permissionGate()(context({ actor: ACTORS.operator, permissions }))).toBe(true)
  })

  it('refuses anonymous callers, missing providers, tenant actors and ungranted actors', async () => {
    const gate = permissionGate()
    expect(await gate(context({ permissions }))).toBe(false)
    expect(await gate(context({ actor: ACTORS.operator }))).toBe(false)
    expect(await gate(context({ actor: ACTORS.tenantAdmin, permissions }))).toBe(false)
    expect(await gate(context({ actor: ACTORS.other, permissions }))).toBe(false)
  })

  it('admits tenant actors only with tenants: true', async () => {
    expect(
      await permissionGate({ tenants: true })(context({ actor: ACTORS.tenantAdmin, permissions })),
    ).toBe(true)
    expect(
      await permissionGate({ tenants: false })(context({ actor: ACTORS.tenantAdmin, permissions })),
    ).toBe(false)
  })

  it('asks for a custom permission when told to', async () => {
    const gate = permissionGate({ permission: 'debug.view' })
    expect(await gate(context({ actor: ACTORS.other, permissions }))).toBe(true)
    expect(await gate(context({ actor: ACTORS.operator, permissions }))).toBe(false)
  })
})

describe('permissionGate: probes', () => {
  it('asks the same two probe permissions on every call (no unbounded growth in a provider cache)', async () => {
    const asked = new Set<string>()
    const provider: PermissionProvider = {
      async can(_actor, permission) {
        asked.add(permission)
        return { allowed: permission === 'api-explorer.view', reason: 'test' }
      },
      async filterFor() {
        throw new Error('not used')
      },
    }
    const gate = permissionGate()
    for (let i = 0; i < 20; i++)
      expect(await gate(context({ actor: ACTORS.operator, permissions: provider }))).toBe(true)
    expect(asked.size).toBe(3)
  })
})

describe('permissionGate: exact grants only', () => {
  /** A provider that allows whatever matches one of the actor's grant patterns (`*`, `a.*`, `*.b`). */
  const wildcard = (patterns: readonly string[]): PermissionProvider => ({
    async can(_actor, permission) {
      const [resource, action] = permission.split('.')
      const allowed = patterns.some((pattern) => {
        if (pattern === '*') return true
        const [r, a] = pattern.split('.')
        return (r === '*' || r === resource) && (a === '*' || a === action)
      })
      return { allowed, reason: allowed ? 'allow:test' : 'default-deny' }
    },
    async filterFor() {
      throw new Error('not used')
    },
  })

  it.each([['*'], ['api-explorer.*'], ['*.view'], ['*.*']])(
    'refuses the wildcard grant %s',
    async (pattern) => {
      const gate = permissionGate()
      expect(
        await gate(context({ actor: ACTORS.operator, permissions: wildcard([pattern]) })),
      ).toBe(false)
    },
  )

  // Documented in the README: the probes can't tell an exact grant held next to a wildcard from
  // the wildcard alone, so an admin with `*` stays refused after also being granted the exact
  // permission (deny by default; grant it on a role without wildcards, or bind another gate).
  it.each([['*'], ['api-explorer.*'], ['*.view']])(
    'refuses %s even when the exact grant is held too',
    async (pattern) => {
      const gate = permissionGate()
      expect(
        await gate(
          context({
            actor: ACTORS.operator,
            permissions: wildcard([pattern, 'api-explorer.view']),
          }),
        ),
      ).toBe(false)
    },
  )

  it('admits the exact grant', async () => {
    const gate = permissionGate()
    expect(
      await gate(
        context({
          actor: ACTORS.operator,
          permissions: wildcard(['api-explorer.view', 'posts.view']),
        }),
      ),
    ).toBe(true)
  })
})

describe('decideActivation: development environments only', () => {
  it.each(['local', 'development', 'testing', 'staging', ' Staging '])('runs in %s', (env) => {
    expect(decideActivation({ enabled: true, allowProduction: false }, env).active).toBe(true)
  })

  it.each(['production', 'prod', 'live', 'qa-prod', ''])('treats %j like production', (env) => {
    expect(decideActivation({ enabled: true, allowProduction: false }, env)).toEqual({
      active: false,
      reason: 'production_refused',
    })
    expect(decideActivation({ enabled: true, allowProduction: true }, env).reason).toBe(
      'production_allowed',
    )
  })
})
