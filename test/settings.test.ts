/**
 * Settings validation: safe defaults, every documented setting, and refusals that name the
 * setting (a typo must stop the boot, never silently keep a developer tool on, and no path
 * setting may point the page at another origin).
 */
import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { ApiExplorerError, isApiExplorerError, PROBLEMS } from '../src/errors.ts'
import { DEFAULT_PATH, resolveSettings } from '../src/settings.ts'

describe('resolveSettings', () => {
  it('is off with cautious defaults when there is no config', () => {
    for (const raw of [undefined, null, {}]) {
      expect(resolveSettings(raw)).toEqual({
        enabled: false,
        allowProduction: false,
        path: DEFAULT_PATH,
        local: true,
        source: 'auto',
        specPath: '/openapi.json',
        manifestPath: '/.well-known/strutvane.json',
        apiPrefix: '/api',
        tryItOut: true,
        maxSpecBytes: 5 * 1024 * 1024,
        maxResponseBytes: 1024 * 1024,
      })
    }
  })

  it('accepts every documented setting', () => {
    const settings = resolveSettings({
      enabled: true,
      allowProduction: true,
      path: '/dev/explorer',
      local: false,
      source: 'routes',
      specPath: '/docs/openapi.v1.json',
      manifestPath: '/.well-known/strutvane.json',
      apiPrefix: '/',
      tryItOut: false,
      maxSpecBytes: 64 * 1024,
      maxResponseBytes: 1024,
    })
    expect(settings).toMatchObject({
      enabled: true,
      allowProduction: true,
      path: '/dev/explorer',
      local: false,
      source: 'routes',
      specPath: '/docs/openapi.v1.json',
      apiPrefix: '/',
      tryItOut: false,
      maxSpecBytes: 64 * 1024,
      maxResponseBytes: 1024,
    })
    expect(Object.isFrozen(settings)).toBe(true)
  })

  it.each([
    [{ enabeld: true }, 'enabeld'],
    ['yes', 'config/api-explorer.ts'],
    [[], 'config/api-explorer.ts'],
    [{ enabled: 'true' }, 'enabled'],
    [{ local: 1 }, 'local'],
    [{ path: 'api-explorer' }, 'path'],
    [{ path: '/x/' }, 'path'],
    [{ path: '//x' }, 'path'],
    [{ path: '/x?y' }, 'path'],
    [{ source: 'swagger' }, 'source'],
    [{ maxSpecBytes: 10 }, 'maxSpecBytes'],
    [{ maxSpecBytes: 1.5 }, 'maxSpecBytes'],
    [{ maxResponseBytes: 10 ** 9 }, 'maxResponseBytes'],
    [{ apiPrefix: '/api/' }, 'apiPrefix'],
    [{ path: '/api' }, 'path'],
    [{ path: '/api/explorer' }, 'path'],
    [{ path: '/v1', apiPrefix: '/v1/api' }, 'path'],
    [{ path: '/openapi.json' }, 'path'],
    [{ path: '/.well-known' }, 'path'],
  ])('refuses %j naming %s', (raw, setting) => {
    try {
      resolveSettings(raw)
      expect.unreachable()
    } catch (error) {
      expect(isApiExplorerError(error)).toBe(true)
      const e = error as ApiExplorerError
      expect(e.code).toBe('api_explorer_invalid_config')
      expect(e.status).toBe(500)
      expect(e.message).toContain(`"${setting}"`)
      expect(e.hint).toBe(PROBLEMS.api_explorer_invalid_config.hint)
    }
  })

  it.each([
    'https://evil.example/openapi.json',
    '//evil.example/openapi.json',
    '/\\evil.example',
    'openapi.json',
    '/a/../openapi.json',
    '/./openapi.json',
    '/openapi.json?x=1',
    '/openapi.json#x',
    'javascript:alert(1)',
    '/a b',
  ])('refuses %j as a path the page would fetch', (value) => {
    for (const key of ['specPath', 'manifestPath', 'apiPrefix'])
      expect(() => resolveSettings({ [key]: value })).toThrow(ApiExplorerError)
  })

  it('every accepted fetch path is a same-origin path (property)', async () => {
    await fc.assert(
      fc.property(fc.string({ maxLength: 40 }), (value) => {
        let accepted: string | undefined
        try {
          accepted = resolveSettings({ specPath: value }).specPath
        } catch {
          accepted = undefined
        }
        if (accepted === undefined) return
        expect(accepted.startsWith('/')).toBe(true)
        expect(accepted.startsWith('//')).toBe(false)
        expect(new URL(accepted, 'http://localhost').origin).toBe('http://localhost')
      }),
    )
  })

  it('the error class keeps an explicit message and hint', () => {
    const error = new ApiExplorerError('api_explorer_not_found', 'gone', 'look elsewhere')
    expect(error).toMatchObject({ message: 'gone', hint: 'look elsewhere', status: 404 })
    expect(new ApiExplorerError('api_explorer_internal_error').message).toBe(
      PROBLEMS.api_explorer_internal_error.title,
    )
    expect(isApiExplorerError(new Error('x'))).toBe(false)
  })
})
