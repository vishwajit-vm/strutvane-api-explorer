/**
 * `@strutvane/api-explorer/installer`: what `node strut add api-explorer` (and, from framework
 * 0.5, `node strut install:api-explorer`) does to an app. Declared in package.json
 * `strutvane.installer`.
 *
 * Install:
 * 1. writes `config/api-explorer.ts` (never overwriting yours);
 * 2. adds `API_EXPLORER_ENABLED=false` and `API_EXPLORER_ALLOW_PRODUCTION=false` to `.env` and
 *    `.env.example` (installing never switches the explorer on);
 * 3. lists `ApiExplorerServiceProvider` in `bootstrap/providers.ts` and `apiExplorer` in
 *    `config/index.ts`, through the devkit's `AppPatcher` (`ctx.app`), the same parser every
 *    other add-on uses, so the files create-strutvane generates (comments in the list,
 *    `defineConfig(() => …)` entries) are edited too (api-explorer#12).
 *
 * Every step is idempotent and independent of other packages, so the install order never changes
 * the result (ECOSYSTEM rule 3). A file in a shape the installer doesn't recognise is left
 * untouched, with the exact line to add printed instead. There are no migrations: the explorer
 * keeps no data.
 *
 * Uninstall removes the provider, the config-index entry and the env keys, and keeps the config
 * file.
 *
 * @module
 */
import type { DevkitInstallContext, DevkitInstaller } from '@strutvane/framework/devkit'
import { CONFIG_PATH, CONFIG_SOURCE } from './install/stubs.ts'

const PROVIDER = {
  specifier: '@strutvane/api-explorer/provider',
  name: 'ApiExplorerServiceProvider',
}
const CONFIG = { specifier: './api-explorer.ts', name: 'apiExplorer' }
const ENV_KEYS = ['API_EXPLORER_ENABLED', 'API_EXPLORER_ALLOW_PRODUCTION'] as const

/**
 * The installer (see the module docs).
 *
 * @example
 * await runInstaller(installer, { projectRoot: '/srv/shop' })
 */
export const installer: DevkitInstaller = {
  name: '@strutvane/api-explorer',
  description: 'API explorer: config, env keys and provider',
  async install(ctx: DevkitInstallContext): Promise<void> {
    if (await ctx.fs.exists(CONFIG_PATH)) ctx.log.info(`${CONFIG_PATH} exists; kept as it is.`)
    else await ctx.fs.write(CONFIG_PATH, CONFIG_SOURCE)
    await ctx.env.add('API explorer (@strutvane/api-explorer)', [
      {
        key: 'API_EXPLORER_ENABLED',
        value: 'false',
        comment: 'Serve the API explorer page at /_strutvane/api-explorer (development only)',
      },
      {
        key: 'API_EXPLORER_ALLOW_PRODUCTION',
        value: 'false',
        comment: 'Let API_EXPLORER_ENABLED work when APP_ENV=production (keep false)',
      },
    ])
    await ctx.app.addProvider(PROVIDER)
    await ctx.app.addConfig(CONFIG)
    ctx.log.info(
      'Set API_EXPLORER_ENABLED=true in .env, then open /_strutvane/api-explorer. It is closed until you grant access: app.container.value(ApiExplorerGateToken, permissionGate()) in a provider plus the api-explorer.view permission (a role holding * also needs api-explorer in wildcardExclude in config/auth.ts), or APP_ENV=local on localhost.',
    )
  },
  async uninstall(ctx: DevkitInstallContext): Promise<void> {
    await ctx.app.removeProvider(PROVIDER)
    await ctx.app.removeConfig(CONFIG)
    await ctx.env.remove(ENV_KEYS)
    ctx.log.info(`Kept ${CONFIG_PATH}. Remove it yourself if you no longer need it.`)
  },
}

export default installer
