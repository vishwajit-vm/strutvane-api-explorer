/**
 * `config/api-explorer.ts`, validated.
 *
 * The config file is plain data read from `.env` (so `node strut config:cache` can cache it).
 * Every value has a safe default, and the defaults are the cautious ones: **off**, refused in
 * production, local mode only on your own machine. An unknown key or a wrong type stops the boot
 * with `api_explorer_invalid_config` naming the setting, because a typo such as
 * `enabeld: false` silently keeping a developer tool on is exactly the mistake to avoid.
 *
 * @module
 */
import { ApiExplorerError } from './errors.ts'

/** The config key (`config('apiExplorer')`, from `config/api-explorer.ts`). */
export const CONFIG_KEY = 'apiExplorer'

/** The default URL path of the explorer page. */
export const DEFAULT_PATH = '/_strutvane/api-explorer'

/**
 * Where the page reads the API description from (RFC §2):
 * - `openapi`: the OpenAPI document the app serves at `specPath`, fetched by the browser;
 * - `routes`: a minimal document the explorer builds from the app's route table;
 * - `auto`: `openapi` when the app has a `GET` route at `specPath` (or no route table), else
 *   `routes`.
 *
 * @example
 * const source: DocumentSource = 'auto'
 */
export type DocumentSource = 'auto' | 'openapi' | 'routes'

/** The accepted {@link DocumentSource} values. */
export const DOCUMENT_SOURCES: readonly DocumentSource[] = Object.freeze([
  'auto',
  'openapi',
  'routes',
])

/**
 * The resolved settings.
 *
 * @example
 * const settings = resolveSettings({ enabled: true })
 */
export interface ApiExplorerSettings {
  /** Serve the explorer (`API_EXPLORER_ENABLED`). Default `false`. */
  readonly enabled: boolean
  /** Allow `enabled` when `APP_ENV=production` (`API_EXPLORER_ALLOW_PRODUCTION`). Default `false`. */
  readonly allowProduction: boolean
  /** URL path of the page. Default `/_strutvane/api-explorer`. */
  readonly path: string
  /** Open on a loopback socket while `APP_ENV=local` and no gate is bound. Default `true`. */
  readonly local: boolean
  /** Where the API description comes from. Default `auto`. */
  readonly source: DocumentSource
  /** Same-origin path of the app's OpenAPI document (the `openapi` source). Default `/openapi.json`. */
  readonly specPath: string
  /** Same-origin path of the per-actor manifest. Default `/.well-known/strutvane.json`. */
  readonly manifestPath: string
  /** The API prefix of `withRouting({ apiPrefix })`: the `routes` source lists routes under it. Default `/api`. */
  readonly apiPrefix: string
  /** Show the try-it-out form. Default `true`. */
  readonly tryItOut: boolean
  /** Largest OpenAPI document the page reads, in bytes. Default 5 MiB. */
  readonly maxSpecBytes: number
  /** Most response bytes try-it-out reads and shows. Default 1 MiB. */
  readonly maxResponseBytes: number
}

const DEFAULTS: ApiExplorerSettings = Object.freeze({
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

/** Integer settings and their allowed range. */
const RANGES = {
  maxSpecBytes: [64 * 1024, 50 * 1024 * 1024],
  maxResponseBytes: [1024, 16 * 1024 * 1024],
} as const satisfies Record<string, readonly [number, number]>

const KNOWN = new Set<string>([
  'enabled',
  'allowProduction',
  'path',
  'local',
  'source',
  'specPath',
  'manifestPath',
  'apiPrefix',
  'tryItOut',
  ...Object.keys(RANGES),
])

/** The explorer's own path: letters, digits, `_ - /`, no trailing slash. */
const PAGE_PATH = /^\/[A-Za-z0-9_\-/]{1,120}$/
/** A same-origin path the browser fetches: no scheme, no `//`, no `\`, no query or fragment. */
const FETCH_PATH = /^\/[A-Za-z0-9_\-./~]{0,200}$/

/**
 * Validate `config('apiExplorer')` (or `undefined` when the app has no config file: the explorer
 * stays off).
 *
 * @throws ApiExplorerError `api_explorer_invalid_config` naming the first bad setting
 *
 * @example
 * resolveSettings({ enabled: true, source: 'routes' }).path // '/_strutvane/api-explorer'
 */
export function resolveSettings(raw: unknown): ApiExplorerSettings {
  if (raw === undefined || raw === null) return DEFAULTS
  if (typeof raw !== 'object' || Array.isArray(raw)) fail('config/api-explorer.ts', 'an object')
  const input = raw as Record<string, unknown>
  for (const key of Object.keys(input)) {
    if (!KNOWN.has(key)) fail(key, `one of the documented settings (${[...KNOWN].join(', ')})`)
  }
  const path = input['path'] ?? DEFAULTS.path
  if (
    typeof path !== 'string' ||
    !PAGE_PATH.test(path) ||
    path.endsWith('/') ||
    path.includes('//')
  )
    fail('path', 'a path such as /_strutvane/api-explorer (letters, digits, _ - /; no trailing /)')
  const source = input['source'] ?? DEFAULTS.source
  if (typeof source !== 'string' || !(DOCUMENT_SOURCES as readonly string[]).includes(source))
    fail('source', `one of ${DOCUMENT_SOURCES.join(', ')}`)
  const ranges = {} as Record<keyof typeof RANGES, number>
  for (const [key, [min, max]] of Object.entries(RANGES) as [
    keyof typeof RANGES,
    readonly [number, number],
  ][]) {
    const value = input[key] ?? DEFAULTS[key]
    if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max)
      fail(key, `a whole number from ${min} to ${max}`)
    ranges[key] = value
  }
  const apiPrefix = fetchPath(input, 'apiPrefix', DEFAULTS.apiPrefix)
  if (apiPrefix.length > 1 && apiPrefix.endsWith('/'))
    fail('apiPrefix', 'the prefix without a trailing / (e.g. /api)')
  const specPath = fetchPath(input, 'specPath', DEFAULTS.specPath)
  const manifestPath = fetchPath(input, 'manifestPath', DEFAULTS.manifestPath)
  // The explorer answers everything under `path` for admitted callers, so `path` must not cover
  // (or sit inside) the app's API, its document or its manifest.
  for (const [key, other] of [
    ['apiPrefix', apiPrefix],
    ['specPath', specPath],
    ['manifestPath', manifestPath],
  ] as const) {
    if (other === '/') continue
    if (path === other || path.startsWith(`${other}/`) || other.startsWith(`${path}/`))
      fail('path', `a path apart from ${key} (${other}), such as ${DEFAULT_PATH}`)
  }
  return Object.freeze({
    enabled: bool(input, 'enabled', DEFAULTS.enabled),
    allowProduction: bool(input, 'allowProduction', DEFAULTS.allowProduction),
    path,
    local: bool(input, 'local', DEFAULTS.local),
    source: source as DocumentSource,
    specPath,
    manifestPath,
    apiPrefix,
    tryItOut: bool(input, 'tryItOut', DEFAULTS.tryItOut),
    ...ranges,
  })
}

/**
 * A path the browser fetches on the page's own origin. `//host` (protocol-relative), `\`,
 * schemes, `..` segments, queries and fragments are refused, so a setting can never point the
 * page at another origin.
 */
function fetchPath(input: Record<string, unknown>, key: string, fallback: string): string {
  const value = input[key] ?? fallback
  if (
    typeof value !== 'string' ||
    !FETCH_PATH.test(value) ||
    value.startsWith('//') ||
    value.split('/').some((segment) => segment === '.' || segment === '..')
  )
    fail(key, 'a path on this origin such as /openapi.json (no scheme, host, //, .. or query)')
  return value
}

function bool(input: Record<string, unknown>, key: string, fallback: boolean): boolean {
  const value = input[key]
  if (value === undefined) return fallback
  if (typeof value !== 'boolean') fail(key, 'true or false')
  return value
}

function fail(setting: string, expected: string): never {
  throw new ApiExplorerError(
    'api_explorer_invalid_config',
    `config/api-explorer.ts: "${setting.slice(0, 64)}" must be ${expected}.`,
  )
}
