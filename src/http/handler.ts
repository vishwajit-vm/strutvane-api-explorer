/**
 * The explorer's HTTP surface, all read-only:
 *
 * | Method | Path | Answer |
 * |---|---|---|
 * | GET | `{path}` | the page (HTML shell, nonce'd CSP) |
 * | GET | `{path}/assets/app.js`, `{path}/assets/app.css` | the page's script and stylesheet |
 * | GET | `{path}/openapi.json` | the `routes` document (RFC §2); a 404 problem with the `openapi` source |
 *
 * Every request under `{path}` is checked by the access rules (`src/access.ts`) **first**. A
 * caller who is not admitted gets `undefined`: the provider then lets the request through, so the
 * app's own 404 answers and a hidden explorer can't be told from a path that doesn't exist.
 *
 * @module
 */
import { createHash } from 'node:crypto'
import type { Logger } from '@strutvane/framework/contracts'
import { type ApiExplorerAccessContext, type ApiExplorerGate, admits } from '../access.ts'
import type { ApiExplorerSettings } from '../settings.ts'
import { pageScript, STYLE } from './assets.ts'
import { createNonce, pageCsp, renderPage } from './page.ts'
import { json, problem, respond } from './respond.ts'

/**
 * The API description the page reads (RFC §2), decided by the provider.
 *
 * @example
 * const described: Described = { source: 'routes', specUrl: '/_strutvane/api-explorer/openapi.json', document: () => doc }
 */
export interface Described {
  readonly source: 'openapi' | 'routes'
  /** Where the page fetches the document from (same origin). */
  readonly specUrl: string
  /** The explorer's own document (the `routes` source only). */
  readonly document?: (() => unknown) | undefined
}

/**
 * What the handler needs.
 *
 * @example
 * createApiExplorerHandler({ settings, title: 'Shop', describe: () => described, gate: () => undefined, environment: 'local', trustedProxies: 0, logger })
 */
export interface ApiExplorerHandlerOptions {
  readonly settings: ApiExplorerSettings
  /** The app's name, shown in the page title. */
  readonly title: string
  /** The API description, decided per request (cached by the provider). */
  readonly describe: () => Described
  /** The app's gate, looked up per request (so a gate bound late is used). */
  readonly gate: () => ApiExplorerGate | undefined
  readonly environment: string
  /** How many proxies the app trusts (`TRUST_PROXY`); local mode needs 0. */
  readonly trustedProxies: number
  readonly logger: Logger
}

/**
 * The handler.
 *
 * @example
 * if (handler.matches(request)) return await handler.serve(request, context)
 */
export interface ApiExplorerHandler {
  /** Is this request under the explorer's path? */
  matches(request: Request): boolean
  /** Answer it, or `undefined` when the caller may not see the explorer (hidden). */
  serve(request: Request, context: ApiExplorerAccessContext): Promise<Response | undefined>
}

/**
 * Create the handler (see the module docs).
 *
 * @example
 * const handler = createApiExplorerHandler(options)
 */
export function createApiExplorerHandler(options: ApiExplorerHandlerOptions): ApiExplorerHandler {
  const { settings } = options
  const prefix = settings.path
  const log = options.logger.child({ module: 'api-explorer' })
  let version: string | undefined
  const assetVersion = (): string => {
    version ??= createHash('sha256').update(pageScript()).update(STYLE).digest('hex').slice(0, 12)
    return version
  }

  const matches = (request: Request): boolean => {
    const path = new URL(request.url).pathname
    return path === prefix || path.startsWith(`${prefix}/`)
  }

  const serve = async (
    request: Request,
    context: ApiExplorerAccessContext,
  ): Promise<Response | undefined> => {
    if (!matches(request)) return undefined
    const allowed = await admits({
      gate: options.gate(),
      local: settings.local,
      environment: options.environment,
      trustedProxies: options.trustedProxies,
      request,
      context,
    })
    if (!allowed) return undefined
    const head = request.method === 'HEAD'
    if (request.method !== 'GET' && !head)
      return problem('api_explorer_method_not_allowed', { allow: 'GET, HEAD' })
    try {
      const answer = route(new URL(request.url).pathname)
      return head ? new Response(null, answer) : answer
    } catch (error) {
      log.error('api-explorer: request failed', {
        error: error instanceof Error ? error.name : typeof error,
      })
      return problem('api_explorer_internal_error')
    }
  }

  const route = (path: string): Response => {
    if (path === prefix || path === `${prefix}/`) {
      const described = options.describe()
      const nonce = createNonce()
      return respond(
        200,
        renderPage({
          nonce,
          title: options.title,
          basePath: prefix,
          source: described.source,
          specUrl: described.specUrl,
          manifestUrl: settings.manifestPath,
          tryItOut: settings.tryItOut,
          maxSpecBytes: settings.maxSpecBytes,
          maxResponseBytes: settings.maxResponseBytes,
          assetVersion: assetVersion(),
        }),
        { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': pageCsp(nonce) },
      )
    }
    if (path === `${prefix}/assets/app.js`)
      return respond(200, pageScript(), { 'content-type': 'text/javascript; charset=utf-8' })
    if (path === `${prefix}/assets/app.css`)
      return respond(200, STYLE, { 'content-type': 'text/css; charset=utf-8' })
    if (path === `${prefix}/openapi.json`) {
      const described = options.describe()
      if (described.source !== 'routes' || described.document === undefined)
        return problem('api_explorer_no_document')
      return json(200, described.document())
    }
    return problem('api_explorer_not_found')
  }

  return { matches, serve }
}
