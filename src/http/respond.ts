/**
 * Response helpers: every answer gets the same defensive headers and is `no-store` (the page and
 * the document describe the app's routes: never cached by a browser or a shared proxy), and
 * problems follow RFC 9457 with the explorer's stable codes.
 *
 * @module
 */
import { type ApiExplorerErrorCode, PROBLEMS } from '../errors.ts'

/** Headers on every answer. The page replaces the CSP with its own nonce'd one. */
export const BASE_HEADERS: Readonly<Record<string, string>> = Object.freeze({
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'cache-control': 'no-store',
  'x-frame-options': 'DENY',
  'cross-origin-resource-policy': 'same-origin',
  'cross-origin-opener-policy': 'same-origin',
  'x-robots-tag': 'noindex, nofollow',
  'content-security-policy': "default-src 'none'; frame-ancestors 'none'",
})

/**
 * An answer with the base headers (`extra` wins over them).
 *
 * @example
 * respond(200, 'body { }', { 'content-type': 'text/css; charset=utf-8' })
 */
export function respond(
  status: number,
  body: string | null,
  extra: Readonly<Record<string, string>> = {},
): Response {
  return new Response(body, { status, headers: { ...BASE_HEADERS, ...extra } })
}

/**
 * A JSON answer (`application/problem+json` for errors).
 *
 * @example
 * json(200, { openapi: '3.1.0' })
 */
export function json(
  status: number,
  value: unknown,
  extra: Readonly<Record<string, string>> = {},
): Response {
  const type = status >= 400 ? 'application/problem+json' : 'application/json; charset=utf-8'
  return respond(status, JSON.stringify(value), { 'content-type': type, ...extra })
}

/**
 * An RFC 9457 problem for a code (fixed title and hint; `detail` only from our own messages).
 *
 * @example
 * problem('api_explorer_not_found')
 */
export function problem(
  code: ApiExplorerErrorCode,
  extra: Readonly<Record<string, string>> = {},
): Response {
  const known = PROBLEMS[code]
  return json(
    known.status,
    { type: 'about:blank', title: known.title, status: known.status, code, hint: known.hint },
    extra,
  )
}
