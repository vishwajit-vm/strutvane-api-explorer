/**
 * `@strutvane/api-explorer`: an interactive API explorer for Strutvane apps. Most apps only need
 * the provider (`@strutvane/api-explorer/provider`, listed by the installer),
 * `API_EXPLORER_ENABLED=true` in `.env`, and a gate; this entry exposes the building blocks for
 * custom setups and tests: settings, the activation rule, access rules, the `routes` document
 * builder, the page and the HTTP handler.
 *
 * ```ts
 * import { ApiExplorerGateToken, permissionGate } from '@strutvane/api-explorer/provider'
 * app.container.value(ApiExplorerGateToken, permissionGate())
 * ```
 *
 * @module
 */
export {
  API_EXPLORER_VIEW_PERMISSION,
  type ApiExplorerAccessContext,
  type ApiExplorerGate,
  admits,
  FORWARDING_HEADERS,
  hasLoopbackHostHeader,
  hostHeaderName,
  isCrossOrigin,
  isForwarded,
  isLoopback,
  isLoopbackHost,
  type PermissionGateOptions,
  permissionGate,
  trustedProxyCount,
} from './access.ts'
export {
  type Activation,
  type ActivationReason,
  DEVELOPMENT_ENVIRONMENTS,
  decideActivation,
} from './activation.ts'
export { clientScript } from './client/explorer.ts'
export {
  buildRoutesDocument,
  MAX_ROUTES,
  openApiPath,
  type RouteInfo,
  type RoutesDocumentOptions,
  resourcePath,
} from './document/routes.ts'
export {
  ApiExplorerError,
  type ApiExplorerErrorCode,
  type ApiExplorerProblem,
  isApiExplorerError,
  PROBLEMS,
} from './errors.ts'
export { pageScript, STYLE } from './http/assets.ts'
export {
  type ApiExplorerHandler,
  type ApiExplorerHandlerOptions,
  createApiExplorerHandler,
  type Described,
} from './http/handler.ts'
export { escapeHtml, type PageOptions, pageCsp, renderPage } from './http/page.ts'
export {
  type ApiExplorerSettings,
  CONFIG_KEY,
  DEFAULT_PATH,
  DOCUMENT_SOURCES,
  type DocumentSource,
  resolveSettings,
} from './settings.ts'
