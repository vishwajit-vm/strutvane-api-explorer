/**
 * The `routes` source (RFC §2): a minimal OpenAPI 3.1 document built from the app's compiled
 * route table, for v2 apps whose framework serves no OpenAPI document yet (framework 0.4.2).
 *
 * It describes only what the route table knows: methods, the path template, path parameters,
 * the route name and its middleware. It has **no request or response bodies**: those live in the
 * controllers and form requests, which the framework does not describe yet. Resource routes are
 * marked with `x-strutvane-resource-path` and `x-strutvane-resource-action`, so the page can add
 * field schemas from the per-actor manifest and hide what the actor can't use (RFC §6).
 *
 * The document is plain data built from app code (route URIs and names), never from a request,
 * and it is only served to callers the explorer admits.
 *
 * @module
 */

/**
 * One route, as the explorer reads it from `app.routes` (a structural subset of the framework's
 * `CompiledRoute`, so the explorer depends on no internal type).
 *
 * @example
 * const route: RouteInfo = { methods: ['GET', 'HEAD'], uri: '/api/customers', name: 'customers.index', middleware: ['api'], parameters: [], resourceAction: 'index' }
 */
export interface RouteInfo {
  readonly methods: readonly string[]
  readonly uri: string
  readonly name?: string | undefined
  readonly middleware?: readonly string[] | undefined
  readonly parameters?: readonly { readonly name: string }[] | undefined
  readonly resourceAction?: string | undefined
  readonly fallback?: boolean | undefined
}

/**
 * Options for {@link buildRoutesDocument}.
 *
 * @example
 * const options: RoutesDocumentOptions = { title: 'Shop', apiPrefix: '/api' }
 */
export interface RoutesDocumentOptions {
  /** The app's name, shown as the document title. */
  readonly title: string
  /** Only routes under this prefix are listed (`/` lists every route). */
  readonly apiPrefix: string
  /** Most routes read; the rest are counted in `x-strutvane-api-explorer.truncated`. Default 5,000. */
  readonly maxRoutes?: number
}

/** The most routes read by default. */
export const MAX_ROUTES = 5_000

/** Methods a document operation may have, in OpenAPI's order. */
const METHODS = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch'] as const

/** Resource actions the manifest has a capability for. */
const RESOURCE_ACTIONS: ReadonlySet<string> = new Set([
  'index',
  'store',
  'show',
  'update',
  'destroy',
])

type Json = Record<string, unknown>

/**
 * `{post:slug}` → `post`, `{id?}` → `id`; the names OpenAPI path templates use.
 *
 * @example
 * templateName('post:slug') // 'post'
 */
export function templateName(inner: string): string {
  return inner.replace(/\?$/, '').split(':')[0] ?? inner
}

/**
 * The OpenAPI path for a route URI: placeholders keep only their name.
 *
 * @example
 * openApiPath('/api/posts/{post:slug}') // '/api/posts/{post}'
 */
export function openApiPath(uri: string): string {
  return uri.replace(/\{([^{}]+)\}/g, (_whole, inner: string) => `{${templateName(inner)}}`)
}

/**
 * The manifest path a resource route serves (`customers` for `/api/customers` and
 * `/api/customers/{customer}`), or `undefined` for nested or odd shapes (the manifest leaves
 * nested resources out, RFC §6).
 *
 * @example
 * resourcePath('/api/customers/{customer}', '/api', 'show') // 'customers'
 */
export function resourcePath(uri: string, apiPrefix: string, action: string): string | undefined {
  const base = apiPrefix === '/' ? '' : apiPrefix
  if (!uri.startsWith(`${base}/`)) return undefined
  const segments = uri.slice(base.length + 1).split('/')
  const [first, second] = segments
  if (first === undefined || first === '' || first.includes('{')) return undefined
  if (action === 'index' || action === 'store') return segments.length === 1 ? first : undefined
  return segments.length === 2 && second !== undefined && /^\{[^{}]+\}$/.test(second)
    ? first
    : undefined
}

/**
 * Build the document (see the module docs). Deterministic for the same routes.
 *
 * @example
 * buildRoutesDocument(app.routes, { title: 'Shop', apiPrefix: '/api' })
 */
export function buildRoutesDocument(
  routes: readonly RouteInfo[],
  options: RoutesDocumentOptions,
): Json {
  const max = options.maxRoutes ?? MAX_ROUTES
  const prefix = options.apiPrefix === '/' ? '' : options.apiPrefix
  const paths: Record<string, Record<string, Json>> = {}
  const usedIds = new Set<string>()
  let read = 0
  let truncated = 0
  for (const route of routes) {
    if (route.fallback === true) continue
    if (prefix !== '' && route.uri !== prefix && !route.uri.startsWith(`${prefix}/`)) continue
    if (read >= max) {
      truncated++
      continue
    }
    read++
    const path = openApiPath(route.uri)
    const methods = new Set(route.methods.map((method) => method.toLowerCase()))
    // HEAD rides along with GET in the router; list it only for a HEAD-only route.
    if (methods.has('get')) methods.delete('head')
    for (const method of METHODS) {
      if (!methods.has(method)) continue
      const item = paths[path] ?? {}
      if (item[method] !== undefined) continue
      item[method] = operation(route, method, path, options.apiPrefix, usedIds)
      paths[path] = item
    }
  }
  return {
    openapi: '3.1.0',
    info: {
      title: options.title,
      version: 'routes',
      description:
        'Built by @strutvane/api-explorer from the route table: methods, paths, path parameters, route names and middleware. Request and response bodies are not described (the framework does not generate an OpenAPI document for this app yet); resource routes get field schemas from the manifest in the explorer.',
    },
    paths,
    'x-strutvane-api-explorer': { source: 'routes', truncated },
  }
}

function operation(
  route: RouteInfo,
  method: string,
  path: string,
  apiPrefix: string,
  usedIds: Set<string>,
): Json {
  const names = [...path.matchAll(/\{([^{}]+)\}/g)].map((match) => match[1] ?? '')
  const parameters = names.map((name) => ({
    name,
    in: 'path',
    required: true,
    schema: { type: 'string' },
  }))
  const relative = path.startsWith(apiPrefix) ? path.slice(apiPrefix.length) : path
  const tag = relative.split('/').find((segment) => segment !== '' && !segment.includes('{'))
  const out: Json = {
    operationId: uniqueId(route.name, method, path, usedIds),
    summary: route.name ?? `${method.toUpperCase()} ${path}`,
    tags: [tag ?? 'other'],
    ...(parameters.length > 0 ? { parameters } : {}),
    responses: {
      default: { description: 'Not described: the route table has no response schemas.' },
    },
  }
  if (route.name !== undefined) out['x-strutvane-route-name'] = route.name
  const middleware = (route.middleware ?? []).slice(0, 50)
  if (middleware.length > 0) out['x-strutvane-middleware'] = middleware
  const action = route.resourceAction
  if (action !== undefined && RESOURCE_ACTIONS.has(action)) {
    const resource = resourcePath(route.uri, apiPrefix, action)
    if (resource !== undefined) {
      out['x-strutvane-resource-path'] = resource
      out['x-strutvane-resource-action'] = action
    }
  }
  return out
}

/** A unique operation id: the route name (made safe), else `method_path`. */
function uniqueId(
  name: string | undefined,
  method: string,
  path: string,
  usedIds: Set<string>,
): string {
  const raw = name !== undefined && name !== '' ? `${name}.${method}` : `${method}${path}`
  const base = raw.replace(/[^A-Za-z0-9_.-]+/g, '_').slice(0, 200) || method
  let id = base
  for (let n = 2; usedIds.has(id); n++) id = `${base}_${n}`
  usedIds.add(id)
  return id
}
