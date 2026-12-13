/**
 * Should the explorer run in this process? One pure function, so the rule that keeps a developer
 * tool out of production is easy to read and fully tested.
 *
 * @module
 */
import type { ApiExplorerSettings } from './settings.ts'

/**
 * The environments the explorer runs in without the production override. Anything else
 * (`production`, but also `prod`, `live`, a typo) is treated like production: an unknown
 * environment is more likely a real deployment than a laptop.
 */
export const DEVELOPMENT_ENVIRONMENTS: readonly string[] = Object.freeze([
  'local',
  'development',
  'testing',
  'staging',
])

/**
 * Why the explorer is on or off.
 *
 * - `disabled`: `API_EXPLORER_ENABLED` is not `true`.
 * - `production_refused`: enabled, but `APP_ENV` is not one of
 *   {@link DEVELOPMENT_ENVIRONMENTS} and `API_EXPLORER_ALLOW_PRODUCTION` is not set.
 * - `production_allowed`: enabled there because the override is set (warned at boot).
 * - `enabled`: enabled in a development environment.
 *
 * @example
 * const reason: ActivationReason = 'production_refused'
 */
export type ActivationReason = 'disabled' | 'production_refused' | 'production_allowed' | 'enabled'

/**
 * The decision.
 *
 * @example
 * const decision: Activation = { active: false, reason: 'disabled' }
 */
export interface Activation {
  readonly active: boolean
  readonly reason: ActivationReason
}

/**
 * Decide whether to serve the explorer.
 *
 * **Why off rather than a failed boot in production:** a developer tool switched on by mistake must
 * never take production down; off is the safe state, and the provider logs a warning naming both
 * keys so the mistake is visible.
 *
 * @example
 * decideActivation({ enabled: true, allowProduction: false }, 'production') // { active: false, reason: 'production_refused' }
 */
export function decideActivation(
  settings: Pick<ApiExplorerSettings, 'enabled' | 'allowProduction'>,
  environment: string,
): Activation {
  if (!settings.enabled) return { active: false, reason: 'disabled' }
  // Compared case-insensitively and trimmed: `Production` must not slip past the check.
  if (!DEVELOPMENT_ENVIRONMENTS.includes(environment.trim().toLowerCase())) {
    return settings.allowProduction
      ? { active: true, reason: 'production_allowed' }
      : { active: false, reason: 'production_refused' }
  }
  return { active: true, reason: 'enabled' }
}
