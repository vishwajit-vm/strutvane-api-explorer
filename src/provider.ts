/**
 * `@strutvane/api-explorer/provider`: wires the explorer into an app. The installer lists
 * {@link ApiExplorerServiceProvider} in `bootstrap/providers.ts`.
 *
 * It connects to the app only through the framework's public seams (integration map):
 *
 * - **Hook** `http.onRequest` (handler `api-explorer.serve`, after `auth.identity`): answers
 *   admitted requests under the explorer's path; everyone else gets the app's own 404.
 * - **Container tokens:** `HooksToken`, `LoggerToken`, `PermissionProviderToken` (when bound, for
 *   {@link permissionGate}), and the explorer's own {@link ApiExplorerGateToken}.
 * - **`app.routes`** (public on the framework's `Application`) for the `routes` source.
 * - The page reads the manifest and (with the `openapi` source) the app's OpenAPI document in the
 *   browser: **HTTP + manifest**. Nothing is fetched on the server.
 *
 * **It stays off** unless `config/api-explorer.ts` has `enabled: true`
 * (`API_EXPLORER_ENABLED=true`), and **refuses production** without `allowProduction`. **Access is
 * closed** until the app binds a gate (or uses local mode on your own machine):
 *
 * ```ts
 * import { ApiExplorerGateToken, permissionGate } from '@strutvane/api-explorer/provider'
 * app.container.value(ApiExplorerGateToken, permissionGate())
 * ```
 *
 * Failure scenarios:
 * - **Invalid `config/api-explorer.ts`:** with `enabled: true` the boot fails naming the setting;
 *   otherwise the explorer stays off and boot logs a warning naming it.
 * - **Enabled outside local/development/testing/staging without the override:** stays off, one
 *   warning.
 * - **The route table can't be read** (an app without one): the `auto` source falls back to
 *   `openapi`; the `routes` source serves an empty document and logs one warning.
 * - **The gate throws, or the handler fails before the gate answered:** no answer, so the app's
 *   404 (fail closed); the request is otherwise unaffected.
 *
 * @module
 */
import { type Application, ServiceProvider } from '@strutvane/framework'
import {
  HTTP_HOOKS,
  type HttpRequestHookPayload,
  type Logger,
} from '@strutvane/framework/contracts'
import {
  HooksToken,
  LoggerToken,
  PermissionProviderToken,
  type Token,
  token,
} from '@strutvane/framework/core'
import { type ApiExplorerGate, isLoopbackHost, trustedProxyCount } from './access.ts'
import { decideActivation } from './activation.ts'
import { buildRoutesDocument, openApiPath, type RouteInfo } from './document/routes.ts'
import { isApiExplorerError } from './errors.ts'
import {
  type ApiExplorerHandler,
  createApiExplorerHandler,
  type Described,
} from './http/handler.ts'
import { type ApiExplorerSettings, CONFIG_KEY, resolveSettings } from './settings.ts'

export {
  API_EXPLORER_VIEW_PERMISSION,
  type ApiExplorerAccessContext,
  type ApiExplorerGate,
  type PermissionGateOptions,
  permissionGate,
} from './access.ts'

/**
 * The gate the app grants: bind it in a service provider to decide who may open the explorer.
 *
 * @example
 * app.container.value(ApiExplorerGateToken, permissionGate())
 */
export const ApiExplorerGateToken: Token<ApiExplorerGate> = token<ApiExplorerGate>(
  'strutvane.api-explorer.gate',
)

/** Name of the `http.onRequest` handler, for other packages' ordering hints. */
export const HOOK_NAME = 'api-explorer.serve'

/**
 * Read the app's route table, or `undefined` when the app has none or it can't be read (an
 * Application from before routing, a `createHttpApp` app).
 *
 * @example
 * readRoutes(app)?.length
 */
export function readRoutes(app: unknown): readonly RouteInfo[] | undefined {
  try {
    const routes: unknown = (app as { readonly routes?: unknown }).routes
    return Array.isArray(routes) ? (routes as readonly RouteInfo[]) : undefined
  } catch {
    return undefined
  }
}

/**
 * Decide the API description the page reads (RFC §2).
 *
 * @example
 * describeApi(settings, app.routes, 'Shop', logger).source // 'routes'
 */
export function describeApi(
  settings: ApiExplorerSettings,
  routes: readonly RouteInfo[] | undefined,
  title: string,
  logger: Logger,
): Described {
  const servesSpec =
    routes?.some(
      (route) =>
        route.methods.some((method) => method.toUpperCase() === 'GET') &&
        openApiPath(route.uri) === settings.specPath,
    ) ?? true
  const source = settings.source === 'auto' ? (servesSpec ? 'openapi' : 'routes') : settings.source
  if (source === 'openapi') return { source, specUrl: settings.specPath }
  if (routes === undefined)
    logger.warn('api-explorer: the app has no route table to describe', {
      hint: 'Set source: "openapi" in config/api-explorer.ts and serve an OpenAPI document at specPath.',
    })
  let document: unknown
  return {
    source,
    specUrl: `${settings.path}/openapi.json`,
    document: () => {
      document ??= buildRoutesDocument(routes ?? [], { title, apiPrefix: settings.apiPrefix })
      return document
    },
  }
}

/**
 * The service provider (see the module docs).
 *
 * @example
 * // bootstrap/providers.ts
 * const providers: readonly AnyProvider[] = [AppServiceProvider, ApiExplorerServiceProvider]
 */
export class ApiExplorerServiceProvider extends ServiceProvider {
  #settings: ApiExplorerSettings | undefined
  #handler: ApiExplorerHandler | undefined
  #configProblem: string | undefined
  readonly #stops: (() => void)[] = []

  /** The handler this provider mounted, when the explorer is on. */
  get handler(): ApiExplorerHandler | undefined {
    return this.#handler
  }

  override register(app: Application): void {
    const repository = app.configRepository
    const raw: unknown = repository.has(CONFIG_KEY) ? repository.get(CONFIG_KEY) : undefined
    try {
      this.#settings = resolveSettings(raw)
    } catch (error) {
      // Enabled with a bad config: stop the boot naming the setting. Not enabled: a bad config
      // must not break an app that doesn't run the explorer; it stays off and boot warns.
      if (!isApiExplorerError(error) || explicitlyEnabled(raw)) throw error
      this.#configProblem = error.message
      this.#settings = resolveSettings(undefined)
    }
  }

  override boot(app: Application): void {
    const settings = this.#settings ?? resolveSettings(undefined)
    const container = app.container
    const logger = container.make(LoggerToken).child({ module: 'api-explorer' })
    if (this.#configProblem !== undefined) {
      logger.warn('api-explorer: not started, config/api-explorer.ts is invalid', {
        problem: this.#configProblem,
        hint: 'Fix the setting named in problem; the explorer stays off until then.',
      })
    }
    const activation = decideActivation(settings, app.environment)
    if (activation.reason === 'production_refused') {
      logger.warn('api-explorer: not started, APP_ENV is not a development environment', {
        hint: 'The API explorer runs with APP_ENV local, development, testing or staging. To run it anywhere else (production), set API_EXPLORER_ALLOW_PRODUCTION=true as well as API_EXPLORER_ENABLED=true.',
      })
    }
    if (!activation.active) return
    if (activation.reason === 'production_allowed') {
      logger.warn('api-explorer: running in production (API_EXPLORER_ALLOW_PRODUCTION=true)', {
        hint: 'Bind a gate (permissionGate()); switch it off when you are done.',
      })
    }
    const local = localModeUsable(app, settings, logger)
    const title = appName(app)
    let described: Described | undefined
    const handler = createApiExplorerHandler({
      settings: local === settings.local ? settings : { ...settings, local },
      title,
      // The route table is complete only once the app has booted, so it is read on the first
      // request, then kept: routes never change after boot.
      describe: () => {
        described ??= describeApi(settings, readRoutes(app), title, logger)
        return described
      },
      gate: () =>
        container.has(ApiExplorerGateToken) ? container.make(ApiExplorerGateToken) : undefined,
      environment: app.environment,
      trustedProxies: trustedProxyCount(
        app.configRepository.has('app.trustProxy')
          ? app.configRepository.get('app.trustProxy')
          : undefined,
        app.env('TRUST_PROXY'),
      ),
      logger,
    })
    this.#handler = handler
    const hooks = container.make(HooksToken)
    this.#stops.push(
      hooks.on(
        HTTP_HOOKS.request,
        async (payload, control) => {
          const p = payload as HttpRequestHookPayload
          if (!handler.matches(p.request)) return undefined
          // Resolved per request, so a PermissionProvider bound late (or rebound in tests) is used.
          const permissions = container.has(PermissionProviderToken)
            ? container.make(PermissionProviderToken)
            : undefined
          const response = await handler.serve(p.request, {
            actor: p.actor,
            ip: p.clientAddress,
            permissions,
            logger,
          })
          // Hidden: don't answer and don't stop the chain, so the app's router gives its normal
          // 404, the same as for any path that doesn't exist.
          if (response === undefined) return undefined
          control.stop()
          const answered: HttpRequestHookPayload = { ...p, response }
          return answered
        },
        // failSoft: a failure here must never fail the app's request; an error before the gate
        // answered means no answer, so the app's 404 (fail closed).
        { name: HOOK_NAME, after: ['auth.identity'], failSoft: true },
      ),
    )
  }

  override async shutdown(): Promise<void> {
    for (const stop of this.#stops.splice(0)) stop()
  }
}

export default ApiExplorerServiceProvider

/** The app's name (`config('app.name')`), for the page title. */
function appName(app: Application): string {
  const name: unknown = app.configRepository.has('app.name')
    ? app.configRepository.get('app.name')
    : undefined
  return typeof name === 'string' && name.trim() !== '' ? name.trim().slice(0, 100) : 'API'
}

/**
 * Local mode is for the developer's own machine. When it could apply (`local` on,
 * `APP_ENV=local`) but `APP_URL` names a host that isn't loopback, the app is reached under
 * another name, most likely through a reverse proxy or tunnel, so local mode is **switched off**
 * (one warning): only a bound gate opens the explorer then. A loopback `APP_URL` (or none) keeps
 * it; access is still decided per request (loopback peer, loopback `Host`, no forwarding
 * headers, no trusted proxies).
 *
 * @example
 * localModeUsable(app, settings, logger) // false when APP_URL=https://shop.example.com
 */
export function localModeUsable(
  app: Application,
  settings: ApiExplorerSettings,
  logger: Logger,
): boolean {
  if (!settings.local || app.environment.trim().toLowerCase() !== 'local') return settings.local
  const configured: unknown = app.configRepository.has('app.url')
    ? app.configRepository.get('app.url')
    : app.env('APP_URL')
  if (typeof configured !== 'string' || configured.trim() === '') return true
  let host: string | undefined
  try {
    host = new URL(configured.trim()).hostname
  } catch {
    host = undefined
  }
  if (host !== undefined && isLoopbackHost(host)) return true
  logger.warn('api-explorer: local mode is off, because APP_URL is not a loopback address', {
    hint: 'Local mode opens the explorer without signing in, on your own machine only; an app reached under another name is probably behind a proxy or tunnel. Bind a gate (permissionGate()) to use the explorer there, or set APP_URL to http://localhost:<port> if this really is your own machine.',
  })
  return false
}

function explicitlyEnabled(raw: unknown): boolean {
  return (
    raw !== null &&
    typeof raw === 'object' &&
    !Array.isArray(raw) &&
    (raw as Record<string, unknown>)['enabled'] === true
  )
}
