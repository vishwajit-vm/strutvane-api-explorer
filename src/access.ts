/**
 * Who may open the API explorer. **Closed by default.**
 *
 * The page lists the app's routes and lets the visitor send requests with their own session, so a
 * developer tool must not be open to every visitor. The rules are the inspector's, kept identical
 * on purpose (one set of rules to learn and review):
 *
 * 1. **Same origin only.** A request whose `Sec-Fetch-Site` is anything but `same-origin` or
 *    `none` (or absent, for non-browser clients) is refused in every mode, so a page on another
 *    site can't read the explorer or its document through the visitor's browser, whatever the
 *    app's CORS settings.
 * 2. If the app bound a gate ({@link ApiExplorerGate}), the gate decides. {@link permissionGate}
 *    is the usual one: a signed-in **platform** actor (tenant actors only with `tenants: true`)
 *    holding the exact `api-explorer.view` grant (a wildcard that reaches it doesn't count; list
 *    `api-explorer` in auth's `wildcardExclude` so `*` doesn't).
 * 3. With no gate, the explorer is closed, except in *local mode*, which needs all of:
 *    - `APP_ENV=local` and the `local` setting on;
 *    - no trusted proxies (`TRUST_PROXY` 0): with proxies trusted, the client address the
 *      framework reports comes from forwarding headers;
 *    - no forwarding headers on the request (`Forwarded`, `X-Forwarded-For`,
 *      `X-Forwarded-Host`, `X-Forwarded-Proto`, `X-Real-IP`, `Via`): a proxy or tunnel on the
 *      same machine connects from loopback on behalf of others;
 *    - a loopback client address and a loopback host name (`localhost`, `127.x.y.z`, `[::1]`),
 *      both in the request URL and in the **`Host` header** (a missing `Host` denies). The
 *      framework's server builds the request URL from its bind address or `APP_URL`, not from
 *      `Host`, so only the header shows the name the client asked for: a reverse proxy or tunnel
 *      on the same machine connects from loopback but forwards a public `Host`.
 *
 *    Local mode is for your own machine only: never turn it on behind a reverse proxy or tunnel.
 * 4. A gate that throws or returns anything but `true` denies (fail closed).
 *
 * @module
 */
import { randomBytes } from 'node:crypto'
import type { Actor, Logger, Permission, PermissionProvider } from '@strutvane/framework/contracts'

/** The permission {@link permissionGate} asks for by default. */
export const API_EXPLORER_VIEW_PERMISSION = 'api-explorer.view'

/**
 * The log messages of the access rules (RFC-0003: messages come from a catalog, so they can be
 * reviewed and translated in one place, and tests assert the key, not the wording).
 *
 * @example
 * logger.warn(ACCESS_MESSAGES.wildcardRefused.message, { hint: ACCESS_MESSAGES.wildcardRefused.hint })
 */
export const ACCESS_MESSAGES: Readonly<
  Record<'wildcardRefused', { readonly message: string; readonly hint: string }>
> = Object.freeze({
  wildcardRefused: Object.freeze({
    message:
      'api-explorer: refused an actor who is allowed the gate permission, because a wildcard (such as *) also reaches it, so the gate cannot tell an exact grant from the wildcard',
    hint: "Keep the exact grant on the role and add the permission's resource (for example 'api-explorer') to wildcardExclude in config/auth.ts, so * no longer reaches it; or grant it on a role without wildcards.",
  }),
})

/** Headers that show a request came through a proxy or tunnel. */
export const FORWARDING_HEADERS: readonly string[] = Object.freeze([
  'forwarded',
  'x-forwarded-for',
  'x-forwarded-host',
  'x-forwarded-proto',
  'x-real-ip',
  'via',
])

/**
 * What a gate is told about the caller.
 *
 * @example
 * const context: ApiExplorerAccessContext = { actor, ip: '10.0.0.5', permissions }
 */
export interface ApiExplorerAccessContext {
  /** The actor `@strutvane/auth` (or the app) resolved; `null` when anonymous. */
  readonly actor: Actor | null
  /**
   * The client address the framework reports (`clientAddress`). This is the socket peer only
   * while no proxy is trusted; with `TRUST_PROXY` > 0 it is read from forwarding headers. Don't
   * base access on it alone.
   */
  readonly ip: string | undefined
  /** The app's permission provider, when one is bound. */
  readonly permissions: PermissionProvider | undefined
  /**
   * The explorer's logger, when the caller has one. {@link permissionGate} uses it to say why it
   * refused an actor whose grant it can't tell from a wildcard (the page itself answers the app's
   * plain 404, so the log is the only place that explains it).
   */
  readonly logger?: Logger
}

/**
 * Decides whether a caller may open the explorer. Only `true` admits.
 *
 * @example
 * const gate: ApiExplorerGate = ({ actor }) => actor?.id === 'ops-1'
 */
export type ApiExplorerGate = (context: ApiExplorerAccessContext) => boolean | Promise<boolean>

/**
 * Options for {@link permissionGate}.
 *
 * @example
 * permissionGate({ permission: 'debug.view' })
 */
export interface PermissionGateOptions {
  /** The permission to require. Default `api-explorer.view`. */
  readonly permission?: `${string}.${string}`
  /**
   * Admit tenant actors who hold the grant too (an integrator on a customer's team). Default
   * `false`: the explorer lists the routes of the whole app, which a developer tool shows to the
   * app's own people first; every call it sends still runs as the actor.
   */
  readonly tenants?: boolean
}

/**
 * The usual gate: a signed-in platform actor (tenant actors only with `tenants: true`) whom the
 * app's `PermissionProvider` grants the permission **exactly**. Without a permission provider
 * nobody is admitted.
 *
 * **Why exact:** an administrator role often holds `*` (or `api-explorer.*`, `*.view`). A
 * developer tool should be granted on purpose. A `PermissionProvider` says only *whether* a
 * permission is allowed, not *how*, so the gate also asks for permissions nobody is granted by
 * name, made from a random word fixed per gate:
 *
 * 1. a random action on the permission's resource (`api-explorer.<random>`): allowed means a
 *    wildcard such as `*` or `api-explorer.*` reaches this resource, so the gate refuses;
 * 2. the permission's action on a random resource (`<random>.view`): allowed means a wildcard
 *    such as `*.view` or `*` is held somewhere. When a random action on a random resource
 *    (`<random>.<random>`) is allowed too, the actor holds a full `*`, and probe 1 has already
 *    shown it doesn't reach this resource (in `@strutvane/auth`, because the resource is in
 *    `wildcardExclude`), so the exact grant decides. Otherwise the action wildcard (`*.view`)
 *    may be what grants the permission, and the gate refuses.
 *
 * So an `admin` with `*` is admitted once the role also grants `api-explorer.view` and
 * `config/auth.ts` lists `api-explorer` in `wildcardExclude`. When the gate refuses an actor who
 * is allowed the permission only because of such a wildcard, it logs one warning (per gate) that
 * says this, on `context.logger`. A provider that matches patterns inside a segment
 * (`api-explorer.v*`) or by regular expression can't be detected this way: grant the exact
 * permission.
 *
 * @example
 * app.container.value(ApiExplorerGateToken, permissionGate())
 */
export function permissionGate(options: PermissionGateOptions = {}): ApiExplorerGate {
  const permission = options.permission ?? API_EXPLORER_VIEW_PERMISSION
  const dot = permission.indexOf('.')
  const resource = permission.slice(0, dot)
  const action = permission.slice(dot + 1)
  // Made once per gate: fixed random names, so a PermissionProvider that caches per permission
  // string never grows from the probes.
  const probe = `zprobe${randomBytes(8).toString('hex')}`
  const anyActionProbe: Permission = `${resource}.${probe}`
  const anyResourceProbe: Permission = `${probe}.${action}`
  const fullWildcardProbe: Permission = `${probe}.${probe}`
  let warned = false
  return async ({ actor, permissions, logger }) => {
    if (actor === null || permissions === undefined) return false
    if (actor.tenantId !== undefined && options.tenants !== true) return false
    if ((await permissions.can(actor, permission)).allowed !== true) return false
    const [anyAction, anyResource] = await Promise.all([
      permissions.can(actor, anyActionProbe),
      permissions.can(actor, anyResourceProbe),
    ])
    // Asked only when an action wildcard showed up, so the usual exact grant costs three checks.
    const wildcardReaches =
      anyAction.allowed === true ||
      (anyResource.allowed === true &&
        (await permissions.can(actor, fullWildcardProbe)).allowed !== true)
    if (!wildcardReaches) return true
    if (!warned && logger !== undefined) {
      warned = true
      const { message, hint } = ACCESS_MESSAGES.wildcardRefused
      logger.warn(message, { permission, resource, hint })
    }
    return false
  }
}

/**
 * Is `ip` a loopback address (`127.0.0.0/8`, `::1`, or IPv4-mapped `::ffff:127.x.y.z`)?
 *
 * @example
 * isLoopback('127.0.0.1') // true
 * isLoopback('10.0.0.1') // false
 */
export function isLoopback(ip: string | undefined): boolean {
  if (ip === undefined) return false
  const address = ip.trim().toLowerCase()
  if (address === '::1' || address === '0:0:0:0:0:0:0:1') return true
  const v4 = address.startsWith('::ffff:') ? address.slice(7) : address
  const parts = v4.split('.')
  if (parts.length !== 4) return false
  if (!parts.every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255)) return false
  return parts[0] === '127'
}

/**
 * Is `host` (a URL host name, without port) a loopback name: `localhost`, `*.localhost`,
 * `127.x.y.z` or `[::1]`?
 *
 * @example
 * isLoopbackHost('localhost') // true
 * isLoopbackHost('shop.example.com') // false
 */
export function isLoopbackHost(host: string): boolean {
  const name = host.trim().toLowerCase().replace(/\.$/, '')
  if (name === 'localhost' || name.endsWith('.localhost')) return true
  if (name === '[::1]') return true
  return isLoopback(name)
}

/**
 * Did a browser send this request from another origin? Yes when `Sec-Fetch-Site` is present and
 * not `same-origin` or `none`, or when an `Origin` header is present and is not the origin the
 * client asked for (its host and port must equal the `Host` header; `null`, a malformed
 * `Origin`, or an `Origin` without a `Host` count as foreign). The `Origin` check covers
 * browsers that don't send fetch metadata, where the app's CORS headers would otherwise let a
 * trusted cross-origin page read the explorer with the user's cookies.
 *
 * @example
 * isCrossOrigin(new Request('http://localhost/', { headers: { 'sec-fetch-site': 'cross-site' } })) // true
 * isCrossOrigin(new Request('http://localhost/', { headers: { origin: 'https://evil.example', host: 'localhost' } })) // true
 */
export function isCrossOrigin(request: Request): boolean {
  const site = request.headers.get('sec-fetch-site')
  if (site !== null) {
    const value = site.trim().toLowerCase()
    if (value !== 'same-origin' && value !== 'none') return true
  }
  const origin = request.headers.get('origin')
  if (origin === null) return false
  const host = request.headers.get('host')?.trim().toLowerCase()
  if (host === undefined || host === '' || !URL.canParse(origin)) return true
  const parsed = new URL(origin)
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return true
  return parsed.host !== host
}

/**
 * The host name of a `Host` header value, lowercase, without the port (`Localhost:3000` →
 * `localhost`, `[::1]:3000` → `[::1]`), or `undefined` when the header is missing or is not a
 * plain authority (userinfo, a path, spaces, garbage).
 *
 * @example
 * hostHeaderName('127.0.0.1:3000') // '127.0.0.1'
 * hostHeaderName(null) // undefined
 */
export function hostHeaderName(value: string | null): string | undefined {
  if (value === null) return undefined
  const trimmed = value.trim()
  if (trimmed === '' || trimmed.length > 255 || /[\s/\\?#@]/.test(trimmed)) return undefined
  if (!URL.canParse(`http://${trimmed}`)) return undefined
  return new URL(`http://${trimmed}`).hostname.toLowerCase().replace(/\.$/, '')
}

/**
 * Is the request's `Host` header a loopback name (`localhost`, `*.localhost`, `127.x.y.z`,
 * `[::1]`, with or without a port)? A missing or malformed header is not (fail closed).
 *
 * @example
 * hasLoopbackHostHeader(new Request('http://127.0.0.1:3000/', { headers: { host: 'localhost:3000' } })) // true
 */
export function hasLoopbackHostHeader(request: Request): boolean {
  const name = hostHeaderName(request.headers.get('host'))
  return name !== undefined && isLoopbackHost(name)
}

/**
 * Does the request carry any {@link FORWARDING_HEADERS}?
 *
 * @example
 * isForwarded(new Request('http://localhost/', { headers: { via: '1.1 proxy' } })) // true
 */
export function isForwarded(request: Request): boolean {
  return FORWARDING_HEADERS.some((name) => request.headers.has(name))
}

/**
 * Apply the rules in the module docs.
 *
 * @example
 * if (!(await admits({ gate, local: true, environment: 'local', trustedProxies: 0, request, context }))) return undefined
 */
export async function admits(options: {
  readonly gate: ApiExplorerGate | undefined
  readonly local: boolean
  readonly environment: string
  /** How many proxies the app trusts (`TRUST_PROXY`); anything but 0 closes local mode. */
  readonly trustedProxies: number
  readonly request: Request
  readonly context: ApiExplorerAccessContext
}): Promise<boolean> {
  if (isCrossOrigin(options.request)) return false
  if (options.gate === undefined) {
    return (
      options.local &&
      options.environment.trim().toLowerCase() === 'local' &&
      options.trustedProxies === 0 &&
      !isForwarded(options.request) &&
      isLoopback(options.context.ip) &&
      isLoopbackHost(new URL(options.request.url).hostname) &&
      hasLoopbackHostHeader(options.request)
    )
  }
  try {
    return (await options.gate(options.context)) === true
  } catch {
    return false
  }
}

/**
 * Read the app's trusted-proxy count from `config('app.trustProxy')` and `TRUST_PROXY`. Anything
 * that isn't a clean 0 (a positive number, a non-number) counts as "proxies trusted", so local
 * mode closes (fail closed).
 *
 * @example
 * trustedProxyCount(1, undefined) // 1
 * trustedProxyCount(undefined, 'abc') // 1
 */
export function trustedProxyCount(configured: unknown, env: string | undefined): number {
  const read = (value: unknown): number => {
    if (value === undefined || value === null || value === '' || value === false) return 0
    const n = typeof value === 'number' ? value : Number(String(value).trim())
    return Number.isFinite(n) && n >= 0 ? Math.ceil(n) : 1
  }
  return Math.max(read(configured), read(env))
}
