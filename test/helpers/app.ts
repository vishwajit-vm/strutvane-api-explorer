/**
 * Shared test setup: a memory logger and a real booted Application with the explorer provider.
 */
import { randomBytes } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Application, defineConfig } from '@strutvane/framework'
import type {
  Actor,
  LogFields,
  Logger,
  LogLevel,
  PermissionProvider,
} from '@strutvane/framework/contracts'
import { LoggerToken, PermissionProviderToken } from '@strutvane/framework/core'
import { afterEach, expect } from 'vitest'
import type { ApiExplorerGate } from '../../src/access.ts'
import { ApiExplorerGateToken, ApiExplorerServiceProvider } from '../../src/provider.ts'

/** A generated 32-byte key (never a fixed test value). */
export const APP_KEY: string = `base64:${randomBytes(32).toString('base64')}`

/** A logger that keeps every entry. */
export class MemoryLogger implements Logger {
  readonly entries: { level: LogLevel; message: string; fields: LogFields | undefined }[] = []
  trace(message: string, fields?: LogFields): void {
    this.entries.push({ level: 'trace', message, fields })
  }
  debug(message: string, fields?: LogFields): void {
    this.entries.push({ level: 'debug', message, fields })
  }
  info(message: string, fields?: LogFields): void {
    this.entries.push({ level: 'info', message, fields })
  }
  warn(message: string, fields?: LogFields): void {
    this.entries.push({ level: 'warn', message, fields })
  }
  error(message: string, fields?: LogFields): void {
    this.entries.push({ level: 'error', message, fields })
  }
  fatal(message: string, fields?: LogFields): void {
    this.entries.push({ level: 'fatal', message, fields })
  }
  child(): Logger {
    return this
  }
  isLevelEnabled(): boolean {
    return true
  }
  async flush(): Promise<void> {}
  /** Messages at one level. */
  messages(level: LogLevel): string[] {
    return this.entries.filter((e) => e.level === level).map((e) => e.message)
  }
}

const temps: string[] = []
const cleanups: (() => Promise<void>)[] = []

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup().catch(() => undefined)
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true })
})

/** Tenant id (the framework requires UUIDs). */
export const TENANT_A = '01937e2a-0000-7000-8000-00000000000a'

/** Actors for the access matrix. */
export const ACTORS: {
  readonly operator: Actor
  readonly other: Actor
  readonly tenantAdmin: Actor
} = {
  operator: { id: 'ops-1', type: 'user', roles: ['admin'], attrs: {} },
  other: { id: 'ops-2', type: 'user', roles: ['support'], attrs: {} },
  tenantAdmin: { id: 'a-1', type: 'user', roles: ['admin'], tenantId: TENANT_A, attrs: {} },
}

/** A PermissionProvider granting each actor id exactly the listed permissions. */
export function permissionsFor(
  grants: Readonly<Record<string, readonly string[]>>,
): PermissionProvider {
  return {
    async can(actor, permission) {
      const allowed = actor !== null && (grants[actor.id] ?? []).includes(permission)
      return allowed
        ? { allowed: true, reason: 'allow:test' }
        : { allowed: false, reason: 'default-deny' }
    },
    async filterFor() {
      throw new Error('not used by the explorer')
    },
  }
}

/**
 * A PermissionProvider that allows whatever matches one of the grant patterns (`*`, `a.*`, `*.b`,
 * `a.b`), for every actor, with `@strutvane/auth`'s `wildcardExclude` semantics: a resource
 * wildcard (`*`, `*.b`) never reaches an excluded resource, which only grants naming it open.
 */
export function wildcard(
  patterns: readonly string[],
  wildcardExclude: readonly string[] = [],
): PermissionProvider {
  return {
    async can(_actor, permission) {
      const [resource = '', action] = permission.split('.')
      const excluded = wildcardExclude.includes(resource)
      const allowed = patterns.some((pattern) => {
        if (pattern === '*') return !excluded
        const [r, a] = pattern.split('.')
        return (r === '*' ? !excluded : r === resource) && (a === '*' || a === action)
      })
      return { allowed, reason: allowed ? 'allow:test' : 'default-deny' }
    },
    async filterFor() {
      throw new Error('not used by the explorer')
    },
  }
}

/**
 * How {@link ExplorerApp.call} is called. `host` is the `Host` header (default `localhost`;
 * `null` sends none). The request URL always uses {@link BIND_ORIGIN}, like the framework's
 * server, which builds it from its bind address, never from `Host`.
 */
export type CallInit = RequestInit & { actor?: Actor | null; ip?: string; host?: string | null }

/** The origin request URLs carry, as the framework's Node server builds them (bind address). */
export const BIND_ORIGIN = 'http://127.0.0.1:3000'

/** The explorer's default path. */
export const PAGE = '/_strutvane/api-explorer'

/** What {@link explorerApp} returns. */
export interface ExplorerApp {
  readonly app: Application
  readonly logger: MemoryLogger
  /** Call the app as `actor` (default: anonymous) from `ip` (default loopback). */
  call(path: string, init?: CallInit): Promise<Response>
}

/** A router as the routes callbacks receive it (only what the tests use). */
export interface TestRouter {
  get(path: string, action: () => Response): unknown
  post(path: string, action: () => Response): unknown
}

/** Options for {@link explorerApp}. */
export interface ExplorerAppOptions {
  /** `config/api-explorer.ts` (default `{ enabled: true }`); `null` for no config file at all. */
  readonly settings?: Readonly<Record<string, unknown>> | null
  readonly env?: Readonly<Record<string, string>>
  readonly gate?: ApiExplorerGate
  readonly permissions?: PermissionProvider
  /** `routes/api.ts` and `routes/web.ts` as callbacks. */
  readonly api?: (router: TestRouter) => void
  readonly web?: (router: TestRouter) => void
  /** Extra app config (`config/app.ts` values). */
  readonly appConfig?: Readonly<Record<string, unknown>>
}

/** A real Application with the explorer provider, booted (APP_ENV=local by default). */
export async function explorerApp(options: ExplorerAppOptions = {}): Promise<ExplorerApp> {
  const basePath = mkdtempSync(join(tmpdir(), 'api-explorer-app-'))
  temps.push(basePath)
  mkdirSync(join(basePath, 'storage', 'framework'), { recursive: true })
  mkdirSync(join(basePath, 'storage', 'logs'), { recursive: true })
  const env = {
    APP_NAME: 'Explorer Test',
    APP_ENV: 'local',
    APP_DEBUG: 'false',
    APP_URL: 'http://localhost',
    APP_KEY,
    ...options.env,
  }
  const settings = options.settings === undefined ? { enabled: true } : options.settings
  let builder = Application.configure({ basePath, env })
    .withConfig({
      app: defineConfig((reader) => ({
        name: reader.string('APP_NAME', 'app'),
        env: reader.string('APP_ENV', 'production'),
        debug: reader.boolean('APP_DEBUG', false),
        url: reader.string('APP_URL', 'http://localhost'),
        key: reader.string('APP_KEY', ''),
        ...options.appConfig,
      })),
      ...(settings === null ? {} : { apiExplorer: defineConfig(() => settings) }),
    })
    .withProviders([ApiExplorerServiceProvider])
  if (options.api !== undefined || options.web !== undefined)
    builder = builder.withRouting({
      ...(options.api === undefined ? {} : { api: options.api }),
      ...(options.web === undefined ? {} : { web: options.web }),
    } as unknown as Parameters<typeof builder.withRouting>[0])
  const app = builder.create()
  const logger = new MemoryLogger()
  app.container.value(LoggerToken, logger)
  if (options.gate !== undefined) app.container.value(ApiExplorerGateToken, options.gate)
  if (options.permissions !== undefined)
    app.container.value(PermissionProviderToken, options.permissions)
  await app.boot()
  cleanups.push(async () => {
    await app.shutdown()
  })
  const call: ExplorerApp['call'] = (path, init = {}) => {
    const { actor = null, ip = '127.0.0.1', host = 'localhost', ...rest } = init
    const headers = new Headers(rest.headers)
    if (host === null) headers.delete('host')
    else headers.set('host', host)
    return app.handle(new Request(`${BIND_ORIGIN}${path}`, { ...rest, headers }), {
      ip,
      testing: { ...(actor === null ? {} : { actor }) },
    })
  }
  return { app, logger, call }
}

/** A response reduced to what doesn't change per request (request id, nonces left out). */
export async function comparable(response: Response): Promise<{
  status: number
  headers: readonly (readonly [string, string])[]
  body: unknown
}> {
  const text = await response.text()
  let body: unknown = text
  try {
    const parsed: unknown = JSON.parse(text)
    if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const { traceId: _trace, instance: _instance, ...rest } = parsed as Record<string, unknown>
      body = rest
    }
  } catch {
    // Not JSON: compared as text.
  }
  const headers = [...response.headers]
    .filter(([name]) => name !== 'x-request-id')
    .map(([name, value]) => [name, value.replace(/'nonce-[^']+'/g, "'nonce-*'")] as const)
  return { status: response.status, headers, body }
}

/** Assert that `path` answers exactly like a path the app doesn't have. */
export async function expectSameAsUnknownPath(
  fixture: ExplorerApp,
  path: string,
  init: CallInit = {},
): Promise<void> {
  const answer = await comparable(await fixture.call(path, init))
  const unknown = await comparable(await fixture.call('/no-such-path-in-this-app', init))
  expect(answer).toEqual(unknown)
}
