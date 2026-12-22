/**
 * The installer through the framework's real installer kit (staged, transactional writes), on a
 * skeleton-shaped app, plus the text patcher on every shape it must (and must not) edit.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { checkIdempotent, runInstaller } from '@strutvane/framework/devkit'
import { afterEach, describe, expect, it } from 'vitest'
import {
  addToConfigIndex,
  addToProviders,
  CONFIG_INDEX_EDIT,
  PROVIDER_EDIT,
  removeFromConfigIndex,
  removeFromProviders,
} from '../src/install/patch.ts'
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
      'bootstrap/providers.ts has a shape the installer does not edit',
    )
    expect(warnings.join('\n')).toContain('config/index.ts not found')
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

  it('a dry run writes nothing', async () => {
    const root = skeleton()
    const result = await runInstaller(installer, { projectRoot: root, dryRun: true })
    expect(result.committed).toBe(false)
    expect(existsSync(join(root, CONFIG_PATH))).toBe(false)
    expect(read(root, 'bootstrap/providers.ts')).toBe(PROVIDERS)
  })
})

describe('patch', () => {
  it('adds to a one-line list and an empty list, keeping quote and semicolon style', () => {
    expect(addToProviders(PROVIDERS, PROVIDER_EDIT)).toContain(
      '[AppServiceProvider, ApiExplorerServiceProvider]',
    )
    const empty = addToProviders(
      'import type { AnyProvider } from "x";\nconst providers: AnyProvider[] = []\n',
      PROVIDER_EDIT,
    )
    expect(empty).toContain('= [ApiExplorerServiceProvider]')
    expect(empty).toContain(
      'import { ApiExplorerServiceProvider } from "@strutvane/api-explorer/provider";',
    )
    expect(addToProviders('const providers = [ A ]\n', PROVIDER_EDIT)).toBe(
      "import { ApiExplorerServiceProvider } from '@strutvane/api-explorer/provider'\nconst providers = [ A, ApiExplorerServiceProvider ]\n",
    )
  })

  it('adds to a multi-line list with its indentation and trailing comma', () => {
    const source = "import x from 'x'\n\nconst providers = [\n    A,\n    B,\n]\n"
    const out = addToProviders(source, PROVIDER_EDIT)
    expect(out).toContain('const providers = [\n    A,\n    B,\n    ApiExplorerServiceProvider,\n]')
    expect(addToProviders('const providers = [\n  A\n]\n', PROVIDER_EDIT)).toContain(
      '[\n  A,\n  ApiExplorerServiceProvider,\n]',
    )
    expect(addToProviders('const providers = [\n]\n', PROVIDER_EDIT)).toContain(
      '[\n  ApiExplorerServiceProvider,\n]',
    )
  })

  it('is idempotent, refuses a name already listed without our import, and unknown shapes', () => {
    const once = addToProviders(PROVIDERS, PROVIDER_EDIT) ?? ''
    expect(addToProviders(once, PROVIDER_EDIT)).toBe(once)
    expect(
      addToProviders('const providers = [ApiExplorerServiceProvider]\n', PROVIDER_EDIT),
    ).toBeUndefined()
    expect(addToProviders('export default []\n', PROVIDER_EDIT)).toBeUndefined()
    // A nested list: the edit would land in the inner array, so the file is left alone.
    expect(
      addToProviders('const providers = [A, ...(debug ? [B] : [])]\n', PROVIDER_EDIT),
    ).toBeUndefined()
    expect(
      addToConfigIndex(
        "import x from 'x'\nexport default { app, nested: { a } }\n",
        CONFIG_INDEX_EDIT,
      ),
    ).toBeUndefined()
    expect(addToConfigIndex('export default config\n', CONFIG_INDEX_EDIT)).toBeUndefined()
  })

  it('removal restores the original byte for byte, in every list shape', () => {
    for (const source of [
      PROVIDERS,
      "import x from 'x'\nconst providers = [\n  A,\n  B,\n]\n",
      "import x from 'x'\nconst providers = []\n",
    ]) {
      const added = addToProviders(source, PROVIDER_EDIT) ?? ''
      expect(removeFromProviders(added, PROVIDER_EDIT)).toBe(source)
    }
    const config = addToConfigIndex(CONFIG_INDEX, CONFIG_INDEX_EDIT) ?? ''
    expect(removeFromConfigIndex(config, CONFIG_INDEX_EDIT)).toBe(CONFIG_INDEX)
    expect(removeFromProviders(PROVIDERS, PROVIDER_EDIT)).toBe(PROVIDERS)
    expect(
      removeFromProviders(
        "import { ApiExplorerServiceProvider } from '@strutvane/api-explorer/provider'\nexport default x\n",
        PROVIDER_EDIT,
      ),
    ).toBe('export default x\n')
  })

  it('puts the import first in a file without imports', () => {
    expect(addToProviders('const providers = []\n', PROVIDER_EDIT)).toBe(
      "import { ApiExplorerServiceProvider } from '@strutvane/api-explorer/provider'\nconst providers = [ApiExplorerServiceProvider]\n",
    )
  })
})
