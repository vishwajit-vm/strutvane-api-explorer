/**
 * Type-level tests: misuse of the public API fails to compile.
 */
import { describe, expectTypeOf, it } from 'vitest'
import type { ApiExplorerGate, PermissionGateOptions } from '../src/access.ts'
import type { ActivationReason } from '../src/activation.ts'
import { ApiExplorerError, type ApiExplorerErrorCode } from '../src/errors.ts'
import type { ApiExplorerSettings, DocumentSource } from '../src/settings.ts'

describe('public types', () => {
  it('sources, reasons and codes are closed unions', () => {
    expectTypeOf<DocumentSource>().toEqualTypeOf<'auto' | 'openapi' | 'routes'>()
    expectTypeOf<ActivationReason>().toEqualTypeOf<
      'disabled' | 'production_refused' | 'production_allowed' | 'enabled'
    >()
    // @ts-expect-error: not an error code
    const bad = new ApiExplorerError('api_explorer_whatever')
    expectTypeOf(bad.code).toEqualTypeOf<ApiExplorerErrorCode>()
  })

  it('gates return booleans; permissions must be resource.action', () => {
    const ok: ApiExplorerGate = async ({ actor }) => actor !== null
    expectTypeOf(ok).toMatchTypeOf<ApiExplorerGate>()
    // @ts-expect-error: a gate that returns a string is not a gate
    const notGate: ApiExplorerGate = () => 'yes'
    expectTypeOf(notGate).not.toBeAny()
    // @ts-expect-error: a permission without a dot
    const options: PermissionGateOptions = { permission: 'explorer' }
    expectTypeOf(options).not.toBeAny()
  })

  it('settings are read-only', () => {
    const settings = {} as ApiExplorerSettings
    // @ts-expect-error: readonly
    settings.enabled = true
    // @ts-expect-error: not a source
    const source: DocumentSource = 'swagger'
    expectTypeOf(source).not.toBeAny()
  })
})
