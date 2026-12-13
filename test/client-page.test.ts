/**
 * @vitest-environment jsdom
 *
 * The page script end to end in jsdom: loading, hiding by manifest, rendering every value as
 * text (XSS payloads in every field), bounds on hostile documents, and try-it-out (same-origin
 * URL, the framework's CSRF header, no redirects, no request without a click).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { explorerMain } from '../src/client/explorer.ts'
import { renderPage } from '../src/http/page.ts'

type Handler = (url: string, init: RequestInit) => Response | Promise<Response>

const PAYLOAD = '<img src=x onerror="window.__xss=1"><script>window.__xss=2</script>'

let fetchMock: ReturnType<typeof vi.fn<(url: string, init: RequestInit) => Promise<Response>>>

/** Put the real page shell (as the server renders it) into jsdom's document. */
function mountPage(over: Partial<Parameters<typeof renderPage>[0]> = {}): void {
  const html = renderPage({
    nonce: 'n0nce',
    title: 'Shop',
    basePath: '/_strutvane/api-explorer',
    source: 'openapi',
    specUrl: '/openapi.json',
    manifestUrl: '/.well-known/strutvane.json',
    tryItOut: true,
    maxSpecBytes: 64 * 1024,
    maxResponseBytes: 4096,
    assetVersion: 'v1',
    ...over,
  })
  const parsed = new DOMParser().parseFromString(html, 'text/html')
  for (const script of parsed.querySelectorAll('script')) script.remove()
  document.body.replaceWith(document.importNode(parsed.body, true))
}

/** Route fetches by URL path. */
function serve(routes: Record<string, Handler>): void {
  fetchMock = vi.fn(async (url: string, init: RequestInit) => {
    const path = new URL(url, window.location.origin).pathname
    const handler = routes[path]
    if (handler === undefined) return new Response('not found', { status: 404 })
    return handler(url, init)
  })
  window.fetch = fetchMock as unknown as typeof window.fetch
}

const statusText = () => document.getElementById('status')?.textContent ?? ''
const notices = () => [...document.querySelectorAll('.notice')].map((n) => n.textContent)
const operations = () => [...document.querySelectorAll<HTMLDetailsElement>('details.op')]

function open(details: HTMLDetailsElement): void {
  details.open = true
  details.dispatchEvent(new Event('toggle'))
}

function openAll(): void {
  for (const details of operations()) open(details)
}

const DOC = {
  openapi: '3.1.0',
  info: { title: 'Shop API' },
  paths: {
    '/api/customers': {
      get: {
        summary: 'List customers',
        tags: ['Customers'],
        'x-strutvane-resource': 'Customer',
        'x-strutvane-action': 'list',
        parameters: [
          { name: 'search', in: 'query', schema: { type: 'string' }, example: 'acme' },
          { name: 'filter', in: 'query', schema: { type: 'object' } },
          { name: 'X-Idempotency-Key', in: 'header', schema: { type: 'string' } },
          { name: 'Cookie', in: 'header', schema: { type: 'string' } },
          { name: 'session', in: 'cookie', schema: { type: 'string' } },
        ],
        responses: { '200': { description: 'A page' } },
      },
      post: {
        summary: 'Create a customer',
        tags: ['Customers'],
        'x-strutvane-resource': 'Customer',
        'x-strutvane-action': 'create',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: { type: 'object', properties: { name: { type: 'string' } } },
            },
          },
        },
        responses: { '201': { description: 'Created' } },
      },
    },
    '/api/customers/{id}': {
      delete: {
        summary: 'Delete a customer',
        tags: ['Customers'],
        'x-strutvane-resource': 'Customer',
        'x-strutvane-action': 'delete',
        parameters: [{ name: 'id', in: 'path', schema: { type: 'string' } }],
        responses: { '204': { description: 'Deleted' } },
      },
    },
    '/api/invoices': {
      get: {
        summary: 'List invoices',
        tags: ['Invoices'],
        'x-strutvane-resource': 'Invoice',
        'x-strutvane-action': 'list',
        responses: {},
      },
    },
    '/api/ping': {
      get: { summary: 'Ping', deprecated: true, responses: {} },
    },
  },
}

const MANIFEST = {
  resources: [
    {
      name: 'Customer',
      path: 'customers',
      capabilities: { list: true, view: true, create: true, update: false, delete: false },
    },
  ],
}

beforeEach(() => {
  // biome-ignore lint/suspicious/noDocumentCookie: the test plays the framework setting the XSRF-TOKEN cookie
  document.cookie = 'XSRF-TOKEN=; expires=Thu, 01 Jan 1970 00:00:00 GMT'
  delete (window as unknown as Record<string, unknown>)['__xss']
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('loading and hiding', () => {
  it('lists the document’s operations, hides what the manifest refuses, marks the unchecked', async () => {
    mountPage()
    serve({
      '/openapi.json': () => Response.json(DOC),
      '/.well-known/strutvane.json': () => Response.json(MANIFEST),
    })
    await explorerMain(window)
    expect(document.getElementById('title')?.textContent).toBe('Shop API · API explorer')
    const shown = operations().map((d) => d.querySelector('summary')?.textContent)
    expect(shown).toEqual([
      'GET/api/customersList customers',
      'POST/api/customersCreate a customer',
      'GETapi/pingPingdeprecatednot checked'.replace('GETapi', 'GET/api'),
    ])
    expect([...document.querySelectorAll('section.group h2')].map((h) => h.textContent)).toEqual([
      'Customers',
      'other',
    ])
    expect(notices().join(' ')).toContain("2 operation(s) your account can't use are hidden")
    expect(notices().join(' ')).toContain('1 operation(s) marked "not checked"')
    expect(statusText()).toBe('3 operation(s).')
    // Two requests only: the document and the manifest, same origin, never redirected.
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      '/openapi.json',
      '/.well-known/strutvane.json',
    ])
    for (const [, init] of fetchMock.mock.calls)
      expect(init).toMatchObject({
        mode: 'same-origin',
        redirect: 'error',
        credentials: 'same-origin',
      })
  })

  it('without a manifest nothing is hidden, and the banner says so', async () => {
    mountPage()
    serve({ '/openapi.json': () => Response.json(DOC) })
    await explorerMain(window)
    expect(operations()).toHaveLength(5)
    expect(notices().join(' ')).toContain('The manifest could not be loaded')
    expect(document.querySelector('.badge')?.textContent).toBe('deprecated')
  })

  it('the routes source explains what it describes, and shows manifest fields with an example body', async () => {
    mountPage({ source: 'routes', specUrl: '/_strutvane/api-explorer/openapi.json' })
    serve({
      '/_strutvane/api-explorer/openapi.json': () =>
        Response.json({
          openapi: '3.1.0',
          paths: {
            '/api/customers': {
              post: {
                tags: ['customers'],
                'x-strutvane-resource-path': 'customers',
                'x-strutvane-resource-action': 'store',
                'x-strutvane-middleware': ['api', 'auth'],
                responses: { default: { description: 'Not described' } },
              },
            },
          },
        }),
      '/.well-known/strutvane.json': () =>
        Response.json({
          resources: [
            {
              name: 'Customer',
              path: 'customers',
              capabilities: { create: true },
              fields: [
                { name: 'id', readOnly: true, schema: { type: 'string' } },
                { name: 'name', required: true, schema: { type: 'string' } },
              ],
            },
          ],
        }),
    })
    await explorerMain(window)
    expect(notices()[0]).toContain('Built from the route table')
    openAll()
    const body = document.querySelector('.op-body')?.textContent ?? ''
    expect(body).toContain('Record fields (from the manifest)')
    expect(body).toContain('middleware: api, auth')
    expect(body).toContain('name*: string')
    expect((document.querySelector('textarea') as HTMLTextAreaElement).value).toBe(
      '{\n  "name": "string"\n}',
    )
  })

  it.each([
    [{ '/openapi.json': () => new Response('x'.repeat(70 * 1024)) }, 'is larger than'],
    [
      { '/openapi.json': () => Response.json({ swagger: '2.0', paths: {} }) },
      'is not an OpenAPI 3 document',
    ],
    [
      { '/openapi.json': () => Response.json({ openapi: '3.1.0', paths: [] }) },
      'is not an OpenAPI 3 document',
    ],
    [
      { '/openapi.json': () => new Response('<html>', { status: 401 }) },
      'answered 401: sign in first',
    ],
    [{}, 'Set source to "routes"'],
  ])('refuses a bad document with a clear status (%#)', async (routes, message) => {
    mountPage()
    serve(routes as Record<string, Handler>)
    await explorerMain(window)
    expect(statusText()).toContain(message)
    expect(document.getElementById('status')?.className).toBe('status error')
    expect(operations()).toHaveLength(0)
  })

  it('stops on misconfigured data attributes, before any request', async () => {
    mountPage({ specUrl: '//evil.example/openapi.json' })
    serve({})
    await explorerMain(window)
    expect(statusText()).toContain('misconfigured')
    expect(fetchMock).not.toHaveBeenCalled()
    document.body.replaceChildren()
    await explorerMain(window)
  })

  it('caps the operations of a huge document and survives cyclic references', async () => {
    const paths: Record<string, unknown> = {}
    for (let i = 0; i < 2_100; i++)
      paths[`/api/r${i}`] = {
        get: {
          responses: {
            '200': {
              description: 'x',
              content: { 'application/json': { schema: { $ref: '#/components/schemas/Loop' } } },
            },
          },
        },
      }
    mountPage({ maxSpecBytes: 5 * 1024 * 1024 })
    serve({
      '/openapi.json': () =>
        Response.json({
          openapi: '3.0.3',
          paths,
          components: {
            schemas: {
              Loop: { type: 'object', properties: { next: { $ref: '#/components/schemas/Loop' } } },
            },
          },
        }),
    })
    await explorerMain(window)
    expect(operations()).toHaveLength(2_000)
    expect(notices().join(' ')).toContain('100 more are left out')
    const first = operations()[0]
    if (first === undefined) throw new Error('no operation')
    open(first)
    expect(first.querySelectorAll('pre').length).toBeGreaterThan(0)
  })

  it('the filter box hides operations that don’t match', async () => {
    mountPage()
    serve({ '/openapi.json': () => Response.json(DOC) })
    await explorerMain(window)
    const filter = document.getElementById('filter') as HTMLInputElement
    filter.value = 'DELETE'
    filter.dispatchEvent(new Event('input'))
    expect(operations().filter((d) => !d.hidden)).toHaveLength(1)
    filter.value = ''
    filter.dispatchEvent(new Event('input'))
    expect(operations().filter((d) => !d.hidden)).toHaveLength(5)
  })
})

describe('XSS: every value from the document, the manifest and responses stays text', () => {
  it('renders payloads in titles, tags, summaries, descriptions, parameters, schemas, examples and responses as text', async () => {
    const evil = {
      openapi: '3.1.0',
      info: { title: PAYLOAD },
      paths: {
        [`/api/x/{${PAYLOAD}}`]: {
          post: {
            tags: [PAYLOAD],
            summary: PAYLOAD,
            description: PAYLOAD,
            operationId: PAYLOAD,
            'x-strutvane-middleware': [PAYLOAD],
            parameters: [
              { name: PAYLOAD, in: 'path', description: PAYLOAD, example: PAYLOAD },
              { name: 'q', in: 'query', schema: { enum: [PAYLOAD] }, example: { a: PAYLOAD } },
            ],
            requestBody: {
              content: {
                [PAYLOAD]: {
                  schema: {
                    type: 'object',
                    description: PAYLOAD,
                    properties: { [PAYLOAD]: { type: 'string', example: PAYLOAD } },
                  },
                },
              },
            },
            responses: {
              [PAYLOAD]: {
                description: PAYLOAD,
                content: {
                  'application/json': {
                    schema: { format: PAYLOAD, type: 'string' },
                    example: PAYLOAD,
                  },
                },
              },
            },
          },
        },
      },
    }
    mountPage()
    serve({ '/openapi.json': () => Response.json(evil) })
    await explorerMain(window)
    openAll()
    expect(
      document.querySelectorAll('img, iframe, object, embed, svg, script, a[href]:not(.skip)'),
    ).toHaveLength(0)
    for (const element of document.querySelectorAll('*'))
      for (const attribute of element.attributes)
        expect(attribute.name.startsWith('on')).toBe(false)
    expect(document.body.textContent).toContain(PAYLOAD)
    expect((window as unknown as Record<string, unknown>)['__xss']).toBeUndefined()
  })

  it('shows an HTML response body as text', async () => {
    mountPage()
    serve({
      '/openapi.json': () =>
        Response.json({ openapi: '3.1.0', paths: { '/api/ping': { get: { responses: {} } } } }),
      '/api/ping': () =>
        new Response(PAYLOAD, {
          status: 500,
          headers: { 'content-type': 'text/html', 'x-evil': PAYLOAD },
        }),
    })
    await explorerMain(window)
    openAll()
    ;(document.querySelector('button.send') as HTMLButtonElement).click()
    await vi.waitFor(() => expect(document.querySelector('.output .status-bad')).not.toBeNull())
    expect(document.querySelectorAll('img, script')).toHaveLength(0)
    expect(document.querySelector('.output')?.textContent).toContain(PAYLOAD)
  })
})

describe('try-it-out', () => {
  async function ready(routes: Record<string, Handler>): Promise<void> {
    mountPage()
    serve({ '/openapi.json': () => Response.json(DOC), ...routes })
    await explorerMain(window)
    openAll()
  }

  const sectionOf = (summary: string): HTMLElement => {
    const details = operations().find((d) =>
      d.querySelector('summary')?.textContent?.includes(summary),
    )
    if (details === undefined) throw new Error(`no operation ${summary}`)
    return details
  }

  it('sends nothing until Send is clicked, whatever the page URL says', async () => {
    window.history.replaceState(null, '', '/_strutvane/api-explorer?send=DELETE#/api/customers/1')
    await ready({})
    expect(fetchMock).toHaveBeenCalledTimes(2)
    window.history.replaceState(null, '', '/')
  })

  it('GET: same origin, query and safe header parameters, no CSRF header, response shown as text', async () => {
    let seen: { url: string; init: RequestInit } | undefined
    await ready({
      '/api/customers': (url, init) => {
        seen = { url, init }
        return Response.json({ data: [] }, { headers: { 'x-total': '0' } })
      },
    })
    const section = sectionOf('List customers')
    const labels = [...section.querySelectorAll('.try label')].map((l) => l.firstChild?.textContent)
    // The object parameter goes in "Extra query"; Cookie and cookie parameters are never sent.
    expect(labels).toEqual([
      'search (query)',
      'X-Idempotency-Key (header)',
      'Extra query (e.g. filter[status][eq]=paid&page[size]=10)',
    ])
    const inputs = section.querySelectorAll<HTMLInputElement>('.try input')
    expect(inputs[0]?.placeholder).toBe('acme')
    ;(inputs[0] as HTMLInputElement).value = 'acme corp'
    ;(inputs[1] as HTMLInputElement).value = 'key-1'
    ;(inputs[2] as HTMLInputElement).value = 'filter[status][eq]=paid'
    ;(section.querySelector('button.send') as HTMLButtonElement).click()
    await vi.waitFor(() => expect(section.querySelector('.status-ok')).not.toBeNull())
    expect(seen?.url).toBe(
      `${window.location.origin}/api/customers?search=acme+corp&filter%5Bstatus%5D%5Beq%5D=paid`,
    )
    expect(seen?.init).toMatchObject({
      method: 'GET',
      mode: 'same-origin',
      redirect: 'manual',
      credentials: 'same-origin',
    })
    const headers = new Headers(seen?.init.headers)
    expect(headers.get('x-idempotency-key')).toBe('key-1')
    expect(headers.get('x-xsrf-token')).toBeNull()
    expect(headers.get('cookie')).toBeNull()
    expect(section.querySelector('.output')?.textContent).toContain('x-total: 0')
  })

  it('POST: sends the framework CSRF token from the XSRF-TOKEN cookie and the JSON body', async () => {
    // biome-ignore lint/suspicious/noDocumentCookie: the test plays the framework setting the XSRF-TOKEN cookie
    document.cookie = 'XSRF-TOKEN=tok%3Den'
    let seen: RequestInit | undefined
    await ready({
      '/api/customers': (_url, init) => {
        seen = init
        return Response.json({ id: 1 }, { status: 201 })
      },
    })
    const section = sectionOf('Create a customer')
    const textarea = section.querySelector('textarea') as HTMLTextAreaElement
    expect(textarea.value).toBe('{\n  "name": "string"\n}')
    ;(section.querySelector('button.send') as HTMLButtonElement).click()
    await vi.waitFor(() =>
      expect(section.querySelector('.status-ok')?.textContent).toContain('201'),
    )
    const headers = new Headers(seen?.headers)
    expect(headers.get('x-xsrf-token')).toBe('tok=en')
    expect(headers.get('content-type')).toBe('application/json')
    expect(seen?.body).toBe('{\n  "name": "string"\n}')
  })

  it('POST without the cookie says a 419 may follow; bad JSON and huge bodies are not sent', async () => {
    await ready({ '/api/customers': () => new Response('', { status: 419 }) })
    const section = sectionOf('Create a customer')
    const textarea = section.querySelector('textarea') as HTMLTextAreaElement
    const send = section.querySelector('button.send') as HTMLButtonElement
    textarea.value = '{not json'
    send.click()
    await vi.waitFor(() =>
      expect(section.querySelector('.output .error')?.textContent).toBe(
        'The body is not valid JSON.',
      ),
    )
    textarea.value = JSON.stringify({ a: 'x'.repeat(1024 * 1024) })
    send.click()
    await vi.waitFor(() =>
      expect(section.querySelector('.output .error')?.textContent).toBe(
        'The body is larger than 1 MiB.',
      ),
    )
    expect(fetchMock).toHaveBeenCalledTimes(2)
    textarea.value = ''
    send.click()
    await vi.waitFor(() => expect(section.querySelector('.output .status-bad')).not.toBeNull())
    expect(section.querySelector('.output')?.textContent).toContain('No XSRF-TOKEN cookie')
  })

  it('refuses missing or dot-segment path values before sending anything', async () => {
    await ready({})
    const section = sectionOf('Delete a customer')
    const input = section.querySelector('.try input') as HTMLInputElement
    const send = section.querySelector('button.send') as HTMLButtonElement
    send.click()
    await vi.waitFor(() =>
      expect(section.querySelector('.output .error')?.textContent).toContain(
        'Fill in the path parameter "id"',
      ),
    )
    input.value = '..'
    send.click()
    await vi.waitFor(() =>
      expect(section.querySelector('.output .error')?.textContent).toContain(
        'can\'t be "." or ".."',
      ),
    )
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('never sends to another origin, whatever the document says (servers, //host paths)', async () => {
    mountPage()
    serve({
      '/openapi.json': () =>
        Response.json({
          openapi: '3.1.0',
          servers: [{ url: 'https://evil.example' }],
          paths: {
            '//evil.example/steal': { get: { responses: {} } },
            '/api/ok': { get: { responses: {} } },
          },
        }),
      '/api/ok': () => Response.json({}),
    })
    await explorerMain(window)
    openAll()
    const [evil, ok] = operations()
    if (evil === undefined || ok === undefined) throw new Error('operations missing')
    ;(evil.querySelector('button.send') as HTMLButtonElement).click()
    await vi.waitFor(() =>
      expect(evil.querySelector('.output .error')?.textContent).toContain('not a plain path'),
    )
    ;(ok.querySelector('button.send') as HTMLButtonElement).click()
    await vi.waitFor(() => expect(ok.querySelector('.status-ok')).not.toBeNull())
    const sent = fetchMock.mock.calls.slice(2).map(([url]) => new URL(url).origin)
    expect(sent).toEqual([window.location.origin])
  })

  it('shows a redirect without following it', async () => {
    await ready({
      '/api/customers': () =>
        new Response(null, { status: 302, headers: { location: 'https://evil.example/' } }),
    })
    const section = sectionOf('List customers')
    ;(section.querySelector('button.send') as HTMLButtonElement).click()
    await vi.waitFor(() =>
      expect(section.querySelector('.output .error')?.textContent).toContain(
        'redirect (302); not followed',
      ),
    )
  })

  it('reports a network failure', async () => {
    await ready({
      '/api/customers': () => {
        throw new TypeError('offline')
      },
    })
    const section = sectionOf('List customers')
    ;(section.querySelector('button.send') as HTMLButtonElement).click()
    await vi.waitFor(() =>
      expect(section.querySelector('.output .error')?.textContent).toContain('The request failed'),
    )
  })

  it('has no form at all when tryItOut is off', async () => {
    mountPage({ tryItOut: false })
    serve({ '/openapi.json': () => Response.json(DOC) })
    await explorerMain(window)
    openAll()
    expect(document.querySelectorAll('.try, button.send')).toHaveLength(0)
  })
})
