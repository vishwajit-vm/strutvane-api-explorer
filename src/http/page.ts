/**
 * The explorer's HTML page: a shell with **no inline script and no inline style**. The script and
 * the stylesheet are same-origin files (`<path>/assets/app.js`, `app.css`) that carry a
 * per-response CSP nonce, so nothing else can run or style the page.
 *
 * The values the script needs (paths, limits, the document source) reach it through escaped
 * `data-` attributes on `<body>`, never by string concatenation into code.
 *
 * @module
 */
import { randomBytes } from 'node:crypto'

/**
 * Escape text for an HTML attribute value or text node.
 *
 * @example
 * escapeHtml('<b>') // '&lt;b&gt;'
 */
export function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

/**
 * A fresh CSP nonce: 16 random bytes, base64 (the shape the framework's own nonces have).
 *
 * @example
 * createNonce().length // 24
 */
export function createNonce(): string {
  return randomBytes(16).toString('base64')
}

/**
 * What the page needs.
 *
 * @example
 * const options: PageOptions = { nonce, title: 'Shop', basePath: '/_strutvane/api-explorer', source: 'routes', specUrl: '/_strutvane/api-explorer/openapi.json', manifestUrl: '/.well-known/strutvane.json', tryItOut: true, maxSpecBytes: 5242880, maxResponseBytes: 1048576, assetVersion: '0.1.0' }
 */
export interface PageOptions {
  readonly nonce: string
  /** The app's name, shown in the page title. */
  readonly title: string
  readonly basePath: string
  /** The resolved source (`openapi` or `routes`). */
  readonly source: 'openapi' | 'routes'
  /** Where the page fetches the document from (same origin). */
  readonly specUrl: string
  /** Where the page fetches the per-actor manifest from (same origin). */
  readonly manifestUrl: string
  readonly tryItOut: boolean
  readonly maxSpecBytes: number
  readonly maxResponseBytes: number
  /** A version string for the asset URLs, so a new release is never served from cache. */
  readonly assetVersion: string
}

/**
 * The page's CSP: only the nonce'd script and stylesheet, `fetch` to this origin, no frames,
 * forms, images or base-URI changes, and Trusted Types enforcement (no HTML-string sinks at all).
 *
 * @example
 * pageCsp('abc') // "default-src 'none'; script-src 'nonce-abc'; …"
 */
export function pageCsp(nonce: string): string {
  return [
    "default-src 'none'",
    `script-src 'nonce-${nonce}'`,
    `style-src 'nonce-${nonce}'`,
    "connect-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
    "require-trusted-types-for 'script'",
    "trusted-types 'none'",
  ].join('; ')
}

/**
 * Render the page.
 *
 * @example
 * renderPage(options).startsWith('<!doctype html>') // true
 */
export function renderPage(options: PageOptions): string {
  const base = escapeHtml(options.basePath)
  const nonce = escapeHtml(options.nonce)
  const version = encodeURIComponent(options.assetVersion)
  const data = [
    ['base', options.basePath],
    ['source', options.source],
    ['spec', options.specUrl],
    ['manifest', options.manifestUrl],
    ['try', options.tryItOut ? 'on' : 'off'],
    ['max-spec', String(options.maxSpecBytes)],
    ['max-response', String(options.maxResponseBytes)],
  ]
    .map(([name, value]) => `data-${name}="${escapeHtml(value ?? '')}"`)
    .join(' ')
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<meta name="referrer" content="no-referrer">
<title>${escapeHtml(options.title)} · API explorer</title>
<link rel="stylesheet" href="${base}/assets/app.css?v=${version}" nonce="${nonce}">
</head>
<body ${data}>
<a class="skip" href="#operations">Skip to operations</a>
<header>
<h1 id="title">${escapeHtml(options.title)} · API explorer</h1>
<label class="filter">Filter<input id="filter" type="search" autocomplete="off" spellcheck="false" placeholder="method, path or summary"></label>
</header>
<main>
<p id="status" class="status" role="status" aria-live="polite">Loading the API description…</p>
<div id="notices"></div>
<div id="operations"></div>
</main>
<script src="${base}/assets/app.js?v=${version}" nonce="${nonce}" defer></script>
</body>
</html>
`
}
