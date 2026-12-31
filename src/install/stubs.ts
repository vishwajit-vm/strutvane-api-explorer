/**
 * The file the installer (`node strut add api-explorer`) writes into an app:
 * `config/api-explorer.ts`. The app owns it afterwards (the Laravel way).
 *
 * @module
 */

/** Where the installer writes the config file, relative to the app root. */
export const CONFIG_PATH = 'config/api-explorer.ts'

/**
 * The config file's source: plain data read from `.env`, so it can be cached with
 * `node strut config:cache`. The gate is code and lives in a provider (see the README).
 *
 * @example
 * await fs.write(CONFIG_PATH, CONFIG_SOURCE)
 */
export const CONFIG_SOURCE: string = `// The API explorer (@strutvane/api-explorer): browse your API's operations and try them with your
// own session. Every value has a safe default; delete what you don't change.
//
// It is OFF unless API_EXPLORER_ENABLED=true, and it refuses to run with APP_ENV=production unless
// API_EXPLORER_ALLOW_PRODUCTION=true as well. The page at /_strutvane/api-explorer is CLOSED until
// your app grants access: bind a gate in a provider
// (app.container.value(ApiExplorerGateToken, permissionGate())) and grant api-explorer.view (on a
// role that holds *, also add 'api-explorer' to wildcardExclude in config/auth.ts), or open it on your own machine with APP_ENV=local (loopback only, never behind a proxy or tunnel).
import { defineConfig } from '@strutvane/framework'

export default defineConfig((env) => ({
  enabled: env.boolean('API_EXPLORER_ENABLED', false),
  /** Allow it when APP_ENV=production. Keep this false unless you know why you need it. */
  allowProduction: env.boolean('API_EXPLORER_ALLOW_PRODUCTION', false),
  path: '/_strutvane/api-explorer',
  /** Open on localhost, without a gate, while APP_ENV=local (never in production, never behind a proxy or tunnel). */
  local: true,
  /**
   * Where the operations come from: 'openapi' (the OpenAPI document your app serves at specPath),
   * 'routes' (built from your route table), or 'auto' (openapi when a GET route serves specPath).
   */
  source: 'auto',
  specPath: '/openapi.json',
  /** The apiPrefix you pass to withRouting (the routes source lists the routes under it). */
  apiPrefix: '/api',
  /** Show the "Try it" form (requests are sent by your browser, with your own session). */
  tryItOut: true,
}))
`
