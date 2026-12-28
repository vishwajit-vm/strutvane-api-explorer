/**
 * The explorer's error codes and its error class.
 *
 * Every problem the explorer answers with (RFC 9457, RFC-0003) carries a stable, lowercase
 * `snake_case` `code` and a hint that says how to fix it, so a client never has to parse an
 * English message. Messages are fixed strings or built from our own validated values: they never
 * echo raw request input.
 *
 * @module
 */

/**
 * The stable problem codes.
 *
 * @example
 * const code: ApiExplorerErrorCode = 'api_explorer_not_found'
 */
export type ApiExplorerErrorCode =
  | 'api_explorer_invalid_config'
  | 'api_explorer_not_found'
  | 'api_explorer_method_not_allowed'
  | 'api_explorer_no_document'
  | 'api_explorer_internal_error'

/** One catalog entry: the HTTP status, the title and how to fix it. */
export interface ApiExplorerProblem {
  readonly status: number
  readonly title: string
  readonly hint: string
}

/**
 * The catalog: the HTTP status, title and fix for each code.
 *
 * @example
 * PROBLEMS.api_explorer_not_found.status // 404
 */
export const PROBLEMS: Readonly<Record<ApiExplorerErrorCode, ApiExplorerProblem>> = Object.freeze({
  api_explorer_invalid_config: {
    status: 500,
    title: 'The API explorer is misconfigured',
    hint: 'Fix the setting named in the message in config/api-explorer.ts.',
  },
  api_explorer_not_found: {
    status: 404,
    title: 'Not found',
    hint: 'The explorer serves its page at its path, and assets/app.js, assets/app.css and openapi.json under it.',
  },
  api_explorer_method_not_allowed: {
    status: 405,
    title: 'Method not allowed',
    hint: 'The explorer is read-only: use GET. Try-it-out requests go to your API, not here.',
  },
  api_explorer_no_document: {
    status: 404,
    title: 'The explorer has no document of its own here',
    hint: 'With source "openapi" the page reads the document your app serves at specPath; set source to "routes" (or "auto") to have the explorer build one from the route table.',
  },
  api_explorer_internal_error: {
    status: 500,
    title: 'The API explorer failed',
    hint: 'The app log has the details (module api-explorer).',
  },
})

/**
 * An error the explorer raises on purpose: a code, a fixed message and a hint.
 *
 * @example
 * throw new ApiExplorerError('api_explorer_invalid_config', 'path: must start with /')
 */
export class ApiExplorerError extends Error {
  /** The stable, lowercase code. */
  readonly code: ApiExplorerErrorCode
  /** How to fix it. */
  readonly hint: string
  /** The HTTP status this error answers with. */
  readonly status: number

  constructor(code: ApiExplorerErrorCode, message?: string, hint?: string) {
    const known = PROBLEMS[code]
    super(message ?? known.title)
    this.name = 'ApiExplorerError'
    this.code = code
    this.hint = hint ?? known.hint
    this.status = known.status
  }
}

/**
 * Is `value` an {@link ApiExplorerError}?
 *
 * @example
 * if (isApiExplorerError(error)) logger.warn(error.message)
 */
export function isApiExplorerError(value: unknown): value is ApiExplorerError {
  return value instanceof ApiExplorerError
}
