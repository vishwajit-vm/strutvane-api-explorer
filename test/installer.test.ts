/**
 * The installer through the framework's real installer kit (staged, transactional writes), on a
 * skeleton-shaped app. The provider and config-index edits are the devkit's `AppPatcher`; its own
 * shape rules are tested in the framework, so here only the files real apps have are covered.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { checkIdempotent, runInstaller } from '@strutvane/framework/devkit'
import { afterEach, describe, expect, it } from 'vitest'
import { CONFIG_PATH, CONFIG_SOURCE } from '../src/install/stubs.ts'
import installerDefault, { installer } from '../src/installer.ts'
import { resolveSettings } from '../src/settings.ts'

const temps: string[] = []
afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  temps.push(dir)
  return dir
}

const PROVIDERS = `// The service providers that run at boot.
import type { AnyProvider } from '@strutvane/framework'
import { AppServiceProvider } from '../app/providers/app.provider.ts'

const providers: readonly AnyProvider[] = [AppServiceProvider]

export default providers
`

const CONFIG_INDEX = `import type { ConfigFiles } from '@strutvane/framework'
import app from './app.ts'
import cache from './cache.ts'

export default { app, cache } satisfies ConfigFiles
`

/** `bootstrap/providers.ts` as create-strutvane renders it for an app with auth (skeleton template). */
const GENERATED_PROVIDERS = `// The service providers that run at boot, in order (Laravel's bootstrap/providers.php).
// Sign-in, sessions and the auth endpoints under /api/auth (node strut add auth adds it).
import auth from '@strutvane/auth/provider'
import type { AnyProvider } from '@strutvane/framework'
import { AppServiceProvider } from '../app/providers/app.provider.ts'
import { AuthMailServiceProvider } from '../app/providers/auth-mail.provider.ts'

const providers: readonly AnyProvider[] = [
  AppServiceProvider,
  // Where auth's mail goes (app/mail/auth-mailer.ts); before auth, which uses it.
  AuthMailServiceProvider,
  auth,
]

export default providers
`

/** `config/index.ts` as create-strutvane renders it for an app with auth and the UI. */
const GENERATED_CONFIG_INDEX = `// Every config file, keyed by file name: \`config('app.name')\` reads config/app.ts.
import { type ConfigFiles, defineConfig } from '@strutvane/framework'
import app from './app.ts'
import authSettings from './auth.ts'
import cache from './cache.ts'
import database from './database.ts'
import tenancySettings from './tenancy.ts'
import uiSettings from './ui.ts'

export default {
  app,
  auth: defineConfig(() => authSettings),
  cache,
  database,
  tenancy: defineConfig(() => tenancySettings),
  ui: defineConfig(() => uiSettings),
} satisfies ConfigFiles
`

function skeleton(): string {
  const root = tempDir('api-explorer-install-')
  mkdirSync(join(root, 'bootstrap'), { recursive: true })
  mkdirSync(join(root, 'config'), { recursive: true })
  writeFileSync(join(root, 'bootstrap', 'providers.ts'), PROVIDERS)
  writeFileSync(join(root, 'config', 'index.ts'), CONFIG_INDEX)
  writeFileSync(join(root, '.env'), 'APP_NAME=Blog\n')
  writeFileSync(join(root, '.env.example'), 'APP_NAME=\n')
  writeFileSync(join(root, 'package.json'), '{ "name": "blog", "private": true }\n')
  return root
}

const read = (root: string, path: string) => readFileSync(join(root, path), 'utf8')

/**
 * Load the config file exactly as the installer writes it (through the real `defineConfig` of
 * `@strutvane/framework`) and evaluate it with an env reader.
 */
async function configStub(env: Readonly<Record<string, string>>): Promise<unknown> {
  const repo = resolve(import.meta.dirname, '..')
  mkdirSync(join(repo, '.vitest'), { recursive: true })
  const dir = mkdtempSync(join(repo, '.vitest', 'config-'))
  try {
    const file = join(dir, 'api-explorer.ts')
    writeFileSync(file, CONFIG_SOURCE)
    const loaded = (await import(pathToFileURL(file).href)) as { default: unknown }
    const reader = {
      boolean: (key: string, fallback: boolean) =>
        env[key] === undefined ? fallback : env[key] === 'true',
      string: (key: string, fallback: string) => env[key] ?? fallback,
    }
    return (loaded.default as { build: (env: typeof reader) => unknown }).build(reader)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

describe('installer', () => {
  it('writes a config file the explorer accepts, off by default', async () => {
    const off = resolveSettings(await configStub({}))
    expect(off.enabled).toBe(false)
    expect(off.allowProduction).toBe(false)
    expect(off.local).toBe(true)
    expect(off.source).toBe('auto')
    const on = resolveSettings(await configStub({ API_EXPLORER_ENABLED: 'true' }))
    expect(on.enabled).toBe(true)
  })

  it('writes config, the env keys and registers provider + config', async () => {
    const root = skeleton()
    const result = await runInstaller(installer, { projectRoot: root })
    expect(result.committed).toBe(true)
    expect(read(root, CONFIG_PATH)).toBe(CONFIG_SOURCE)
    expect(read(root, '.env')).toMatch(/^API_EXPLORER_ENABLED=false$/m)
    expect(read(root, '.env')).toMatch(/^API_EXPLORER_ALLOW_PRODUCTION=false$/m)
    expect(read(root, '.env.example')).toMatch(/^API_EXPLORER_ENABLED=/m)
    expect(read(root, 'bootstrap/providers.ts')).toContain(
      "import { ApiExplorerServiceProvider } from '@strutvane/api-explorer/provider'",
    )
    expect(read(root, 'bootstrap/providers.ts')).toContain(
      '[AppServiceProvider, ApiExplorerServiceProvider]',
    )
    expect(read(root, 'config/index.ts')).toContain("import apiExplorer from './api-explorer.ts'")
    expect(read(root, 'config/index.ts')).toContain('{ app, cache, apiExplorer }')
    expect(result.messages.map((message) => message.message).join(' ')).toContain(
      'permissionGate()',
    )
    expect(installerDefault).toBe(installer)
  })

  it('is idempotent (a second run changes nothing) and keeps an existing config', async () => {
    const root = skeleton()
    await checkIdempotent(installer, { projectRoot: root })
    writeFileSync(join(root, CONFIG_PATH), '// mine\n')
    const again = await runInstaller(installer, { projectRoot: root })
    expect(read(root, CONFIG_PATH)).toBe('// mine\n')
    expect(again.messages.some((message) => message.message.includes('kept as it is'))).toBe(true)
  })

  it('leaves unrecognised files alone and says what to add', async () => {
    const root = skeleton()
    writeFileSync(join(root, 'bootstrap', 'providers.ts'), 'export default loadProviders()\n')
    rmSync(join(root, 'config', 'index.ts'))
    const result = await runInstaller(installer, { projectRoot: root })
    expect(read(root, 'bootstrap/providers.ts')).toBe('export default loadProviders()\n')
    const warnings = result.messages
      .filter((message) => message.level === 'warn')
      .map((message) => message.message)
    expect(warnings.join('\n')).toContain(
      'bootstrap/providers.ts was not changed (its shape is not one the installer edits)',
    )
    expect(warnings.join('\n')).toContain(
      "import { ApiExplorerServiceProvider } from '@strutvane/api-explorer/provider'",
    )
    expect(warnings.join('\n')).toContain(
      'config/index.ts was not changed (the file does not exist)',
    )
  })

  it('uninstall removes the provider, config entry and env keys; keeps the config', async () => {
    const root = skeleton()
    await runInstaller(installer, { projectRoot: root })
    await runInstaller(installer, { projectRoot: root, mode: 'uninstall' })
    expect(read(root, 'bootstrap/providers.ts')).toBe(PROVIDERS)
    expect(read(root, 'config/index.ts')).toBe(CONFIG_INDEX)
    expect(read(root, '.env')).not.toContain('API_EXPLORER_')
    expect(existsSync(join(root, CONFIG_PATH))).toBe(true)
  })

  // api-explorer#12: the files a generated app really has, with comments inside the provider list
  // and `defineConfig(() => …)` entries in the config index. Nine other installers edit these.
  it('edits the files create-strutvane generates (comments, defineConfig entries)', async () => {
    const root = skeleton()
    writeFileSync(join(root, 'bootstrap', 'providers.ts'), GENERATED_PROVIDERS)
    writeFileSync(join(root, 'config', 'index.ts'), GENERATED_CONFIG_INDEX)
    const result = await runInstaller(installer, { projectRoot: root })
    const warnings = result.messages.filter((message) => message.level === 'warn')
    expect(warnings).toEqual([])
    const providers = read(root, 'bootstrap/providers.ts')
    expect(providers).toContain(
      "import { ApiExplorerServiceProvider } from '@strutvane/api-explorer/provider'",
    )
    expect(providers).toMatch(/auth,\s*ApiExplorerServiceProvider,?\s*\]/)
    const config = read(root, 'config/index.ts')
    expect(config).toContain("import apiExplorer from './api-explorer.ts'")
    expect(config).toMatch(/\bapiExplorer\b[^\n]*\n\s*\} satisfies ConfigFiles/)
    await checkIdempotent(installer, { projectRoot: root })
    await runInstaller(installer, { projectRoot: root, mode: 'uninstall' })
    expect(read(root, 'bootstrap/providers.ts')).toBe(GENERATED_PROVIDERS)
    expect(read(root, 'config/index.ts')).toBe(GENERATED_CONFIG_INDEX)
  })

  it('a dry run writes nothing', async () => {
    const root = skeleton()
    const result = await runInstaller(installer, { projectRoot: root, dryRun: true })
    expect(result.committed).toBe(false)
    expect(existsSync(join(root, CONFIG_PATH))).toBe(false)
    expect(read(root, 'bootstrap/providers.ts')).toBe(PROVIDERS)
  })
})
