/**
 * The page script's pure functions: `$ref` resolution, examples, schema outlines, operation
 * collection, manifest-based hiding, same-origin URL building (attack table + property test),
 * header and cookie handling, bounded reads, and the fetch options of every request it sends.
 */
import * as fc from 'fast-check'
import { describe, expect, it, vi } from 'vitest'
import {
  buildRequestUrl,
  collectOperations,
  derefSchema,
  exampleFor,
  fetchJson,
  formatBody,
  isSendableHeader,
  manifestRecordSchema,
  type Operation,
  outlineSchema,
  readBounded,
  readCookie,
  resolveRef,
  resourceRefOf,
  schemaType,
  sendRequest,
  showJson,
  visibility,
  walkPointer,
} from '../src/client/explorer.ts'

const ORIGIN = 'http://localhost:3000'

const DOC = {
  openapi: '3.1.0',
  components: {
    schemas: {
      Customer: {
        type: 'object',
        required: ['name'],
        properties: {
          id: { type: 'string', format: 'uuid', readOnly: true },
          name: { type: 'string', description: 'Full name' },
          secret: { type: 'string', writeOnly: true },
          status: { enum: ['active', 'closed'] },
          tags: { type: 'array', items: { type: 'string' } },
        },
      },
      'a/b~c': { type: 'integer', minimum: 3 },
      Loop: { $ref: '#/components/schemas/Loop' },
      Tree: {
        type: 'object',
        properties: { child: { $ref: '#/components/schemas/Tree' } },
      },
    },
  },
}

describe('resolveRef / derefSchema', () => {
  it('resolves local, escaped and array references', () => {
    expect(resolveRef(DOC, '#/components/schemas/a~1b~0c')).toEqual({ type: 'integer', minimum: 3 })
    expect(resolveRef({ list: [{ a: 1 }] }, '#/list/0')).toEqual({ a: 1 })
    expect(resolveRef({ list: [] }, '#/list/x')).toBeUndefined()
    expect(resolveRef(DOC, '#/components/nope')).toBeUndefined()
  })

  it('refuses over-long pointers and remembers results per document', () => {
    const deep: Record<string, unknown> = {}
    let node = deep
    for (let i = 0; i < 40; i++) {
      const next: Record<string, unknown> = {}
      node['a'] = next
      node = next
    }
    expect(resolveRef(deep, `#/${Array(33).fill('a').join('/')}`)).toBeUndefined()
    expect(resolveRef(deep, `#/${Array(32).fill('a').join('/')}`)).toBeTypeOf('object')
    expect(resolveRef(DOC, `#/${'x'.repeat(600)}`)).toBeUndefined()
    const doc = { a: { b: 1 } }
    expect(resolveRef(doc, '#/a/b')).toBe(1)
    doc.a.b = 2
    // Remembered: the document is treated as immutable once loaded.
    expect(resolveRef(doc, '#/a/b')).toBe(1)
    expect(resolveRef({ a: { b: 3 } }, '#/a/b')).toBe(3)
    expect(walkPointer({ a: [{ b: 1 }] }, ['a', '0', 'b'])).toBe(1)
  })

  it('a huge document of deep pointers is read in bounded time (DoS regression)', () => {
    const levels = 100_000
    let deep: unknown = {}
    for (let i = 0; i < levels; i++) deep = { a: deep }
    const pointer = `#/d/${Array(levels).fill('a').join('/')}`
    const parameters = Array.from({ length: 100 }, () => ({ $ref: '#/components/parameters/P' }))
    const paths = Object.fromEntries(
      Array.from({ length: 100 }, (_, i) => [
        `/r${i}`,
        { parameters, get: { parameters }, post: {} },
      ]),
    )
    const doc = { d: deep, components: { parameters: { P: { $ref: pointer } } }, paths }
    const started = performance.now()
    const { operations } = collectOperations(doc, 2000)
    expect(operations).toHaveLength(200)
    expect(performance.now() - started).toBeLessThan(5_000)
  })

  it('refuses external references and never walks the prototype', () => {
    expect(resolveRef(DOC, 'https://evil.example/schema.json')).toBeUndefined()
    expect(resolveRef(DOC, 'other.json#/x')).toBeUndefined()
    expect(resolveRef({}, '#/__proto__')).toBeUndefined()
    expect(resolveRef({}, '#/constructor/prototype')).toBeUndefined()
  })

  it('follows chains, stops cycles and long chains', () => {
    expect(derefSchema(DOC, { $ref: '#/components/schemas/a~1b~0c' })).toEqual({
      type: 'integer',
      minimum: 3,
    })
    expect(derefSchema(DOC, { $ref: '#/components/schemas/Loop' })).toBeUndefined()
    const chain: Record<string, unknown> = {}
    for (let i = 0; i < 12; i++) chain[`s${i}`] = { $ref: `#/s${i + 1}` }
    chain['s12'] = { type: 'string' }
    expect(derefSchema(chain, { $ref: '#/s0' })).toBeUndefined()
    expect(derefSchema(chain, { $ref: '#/s6' })).toEqual({ type: 'string' })
  })

  it('schemaType reads type lists and objects without a type', () => {
    expect(schemaType({ type: ['null', 'integer'] })).toBe('integer')
    expect(schemaType({ type: ['null'] })).toBe('')
    expect(schemaType({ properties: {} })).toBe('object')
    expect(schemaType('x')).toBe('')
  })
})

describe('exampleFor', () => {
  const ex = (schema: unknown, forRequest = false, budget = 200) =>
    exampleFor(DOC, schema, 0, { left: budget }, forRequest)

  it('prefers declared values, then builds from the type', () => {
    expect(ex({ type: 'string', example: 'given' })).toBe('given')
    expect(ex({ type: 'string', examples: ['first', 'second'] })).toBe('first')
    expect(ex({ const: 7 })).toBe(7)
    expect(ex({ type: 'integer', default: 5 })).toBe(5)
    expect(ex({ enum: ['b', 'c'] })).toBe('b')
    for (const [format, value] of [
      ['date-time', '2026-01-01T00:00:00Z'],
      ['date', '2026-01-01'],
      ['uuid', '00000000-0000-0000-0000-000000000000'],
      ['email', 'user@example.com'],
      ['uri', 'https://example.com/'],
      ['', 'string'],
    ])
      expect(ex({ type: 'string', format })).toBe(value)
    expect(ex({ type: 'number' })).toBe(0)
    expect(ex({ $ref: '#/components/schemas/a~1b~0c' })).toBe(3)
    expect(ex({ type: 'boolean' })).toBe(false)
    expect(ex({ type: 'null' })).toBeNull()
    expect(ex({ type: 'array', items: { type: 'integer' } })).toEqual([0])
    expect(ex({ oneOf: [{ type: 'boolean' }, { type: 'string' }] })).toBe(false)
    expect(ex({ anyOf: [{ type: 'integer' }] })).toBe(0)
    expect(
      ex({
        allOf: [
          { type: 'object', properties: { a: { type: 'integer' } } },
          { type: 'object', properties: { b: { type: 'boolean' } } },
          { type: 'string' },
        ],
      }),
    ).toEqual({ a: 0, b: false })
    expect(ex({})).toBeNull()
    expect(ex('not a schema')).toBeNull()
  })

  it('leaves read-only fields out of requests and write-only fields out of responses', () => {
    const schema = { $ref: '#/components/schemas/Customer' }
    expect(ex(schema, true)).toEqual({
      name: 'string',
      secret: 'string',
      status: 'active',
      tags: ['string'],
    })
    expect(ex(schema, false)).toEqual({
      id: '00000000-0000-0000-0000-000000000000',
      name: 'string',
      status: 'active',
      tags: ['string'],
    })
  })

  it('is bounded in depth and size, for recursive and huge schemas', () => {
    const tree = ex({ $ref: '#/components/schemas/Tree' })
    expect(JSON.stringify(tree).length).toBeLessThan(500)
    const wide = {
      type: 'object',
      properties: Object.fromEntries(
        Array.from({ length: 5_000 }, (_, i) => [`p${i}`, { type: 'string' }]),
      ),
    }
    expect(Object.keys(ex(wide) as object).length).toBeLessThanOrEqual(200)
    expect(ex({ type: 'string' }, false, 0)).toBeNull()
  })

  it('a property named __proto__ stays data and pollutes nothing', () => {
    const schema = JSON.parse(
      '{"type":"object","properties":{"__proto__":{"type":"object","properties":{"polluted":{"const":true}}}}}',
    ) as unknown
    const value = ex(schema) as Record<string, unknown>
    expect(Object.hasOwn(value, '__proto__')).toBe(true)
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined()
    expect(Object.getPrototypeOf(value)).toBe(Object.prototype)
  })
})

describe('outlineSchema', () => {
  it('lists properties with required marks, types, formats, enums and flags', () => {
    expect(outlineSchema(DOC, { $ref: '#/components/schemas/Customer' }, 50)).toEqual([
      'object',
      '  id: string (uuid) read-only',
      '  name*: string  — Full name',
      '  secret: string write-only',
      '  status: one of "active" | "closed"',
      '  tags: array',
      '    items: string',
    ])
  })

  it('shows combinators, maps, refs and unresolved refs', () => {
    const lines = outlineSchema(
      DOC,
      {
        type: ['object', 'null'],
        deprecated: true,
        oneOf: [{ $ref: '#/components/schemas/a~1b~0c' }, { $ref: '#/nope' }],
        additionalProperties: { type: 'integer' },
        enum: Array.from({ length: 25 }, (_, i) => i),
      },
      50,
    )
    expect(lines[0]).toContain('object | null')
    expect(lines[0]).toContain('deprecated')
    expect(lines[0]).toContain('| …')
    expect(lines).toContain('  oneOf integer → a~1b~0c')
    expect(lines).toContain('  oneOf (unresolved nope)')
    expect(lines).toContain('  [key]: integer')
    expect(outlineSchema(DOC, undefined, 5)).toEqual(['(unresolved)'])
  })

  it('stops at depth and line limits (recursive schemas)', () => {
    const lines = outlineSchema(DOC, { $ref: '#/components/schemas/Tree' }, 1_000)
    expect(lines.length).toBeLessThanOrEqual(10)
    const many = outlineSchema(
      DOC,
      {
        type: 'object',
        properties: Object.fromEntries(Array.from({ length: 300 }, (_, i) => [`p${i}`, {}])),
      },
      20,
    )
    expect(many).toHaveLength(21)
    expect(many.at(-1)).toBe('…')
  })
})

describe('collectOperations', () => {
  const doc = {
    paths: {
      '/api/customers/{id}': {
        parameters: [
          { name: 'id', in: 'path', description: 'shared' },
          { $ref: '#/components/parameters/Trace' },
        ],
        get: {
          operationId: 'showCustomer',
          summary: 'Get one',
          tags: ['Customers'],
          parameters: [
            { name: 'id', in: 'path', description: 'own wins', schema: { type: 'string' } },
            { name: 'bad', in: 'body' },
            { in: 'query' },
            'junk',
          ],
          responses: {
            '200': {
              description: 'OK',
              content: {
                'text/plain': {},
                'application/json': { schema: { type: 'object' }, example: { id: 1 } },
              },
            },
            '404': { $ref: '#/components/responses/NotFound' },
          },
          'x-strutvane-resource': 'Customer',
          'x-strutvane-action': 'show',
        },
        patch: {
          deprecated: true,
          requestBody: {
            required: true,
            content: { 'application/json': { schema: { type: 'object' }, example: { a: 1 } } },
          },
          'x-strutvane-middleware': ['auth', 42],
        },
        trace: { summary: 'not a listed method' },
        post: 'junk',
      },
      '/odd': 'junk',
    },
    components: {
      parameters: { Trace: { name: 'X-Trace', in: 'header', required: true } },
      responses: { NotFound: { description: 'Missing' } },
    },
  }

  it('merges path-level parameters, dereferences, and skips odd parts', () => {
    const { operations, truncated } = collectOperations(doc, 100)
    expect(truncated).toBe(0)
    expect(operations.map((op) => op.method)).toEqual(['get', 'patch'])
    const [get, patch] = operations as [Operation, Operation]
    expect(get.parameters).toEqual([
      {
        name: 'id',
        in: 'path',
        required: true,
        description: 'own wins',
        schema: { type: 'string' },
        example: undefined,
      },
      {
        name: 'X-Trace',
        in: 'header',
        required: true,
        description: '',
        schema: undefined,
        example: undefined,
      },
    ])
    expect(get).toMatchObject({
      operationId: 'showCustomer',
      summary: 'Get one',
      tag: 'Customers',
      deprecated: false,
      resource: { by: 'name', id: 'Customer', capability: 'view' },
    })
    expect(get.responses).toEqual([
      {
        status: '200',
        description: 'OK',
        contentType: 'application/json',
        schema: { type: 'object' },
        example: { id: 1 },
      },
      {
        status: '404',
        description: 'Missing',
        contentType: '',
        schema: undefined,
        example: undefined,
      },
    ])
    expect(patch).toMatchObject({
      tag: 'other',
      deprecated: true,
      requestBody: {
        contentType: 'application/json',
        required: true,
        schema: { type: 'object' },
        example: { a: 1 },
      },
      middleware: ['auth'],
      resource: undefined,
    })
  })

  it('caps the number of operations and counts the rest', () => {
    const paths = Object.fromEntries(
      Array.from({ length: 30 }, (_, i) => [`/r${i}`, { get: {}, post: {} }]),
    )
    const { operations, truncated } = collectOperations({ paths }, 25)
    expect(operations).toHaveLength(25)
    expect(truncated).toBe(35)
  })

  it('never throws on arbitrary JSON (property)', async () => {
    await fc.assert(
      fc.property(fc.jsonValue({ maxDepth: 6 }), (value) => {
        collectOperations({ paths: value }, 50)
        collectOperations(value, 50)
      }),
    )
  })
})

describe('manifest: resource refs, visibility, record schema', () => {
  const op = (resource: Operation['resource']): Operation => ({
    index: 0,
    method: 'get',
    path: '/x',
    operationId: '',
    summary: '',
    description: '',
    tag: 'x',
    deprecated: false,
    parameters: [],
    requestBody: undefined,
    responses: [],
    resource,
    middleware: [],
  })
  const manifest = {
    resources: [
      'junk',
      {
        name: 'Customer',
        path: 'customers',
        capabilities: { list: true, view: true, create: false, update: 'yes' },
      },
    ],
  }

  it('reads both extension styles', () => {
    expect(
      resourceRefOf({ 'x-strutvane-resource': 'Customer', 'x-strutvane-action': 'list' }),
    ).toEqual({
      by: 'name',
      id: 'Customer',
      capability: 'list',
    })
    expect(
      resourceRefOf({
        'x-strutvane-resource-path': 'customers',
        'x-strutvane-resource-action': 'destroy',
      }),
    ).toEqual({ by: 'path', id: 'customers', capability: 'delete' })
    expect(resourceRefOf({ 'x-strutvane-resource': 'C', 'x-strutvane-action': 'toString' })).toBe(
      undefined,
    )
    expect(resourceRefOf({})).toBeUndefined()
  })

  it('hides what the manifest refuses or leaves out; unchecked without a manifest or a mark', () => {
    expect(visibility(op({ by: 'name', id: 'Customer', capability: 'view' }), manifest)).toBe(
      'allowed',
    )
    expect(visibility(op({ by: 'path', id: 'customers', capability: 'create' }), manifest)).toBe(
      'hidden',
    )
    // Only `true` allows ("yes" is not true).
    expect(visibility(op({ by: 'path', id: 'customers', capability: 'update' }), manifest)).toBe(
      'hidden',
    )
    expect(visibility(op({ by: 'name', id: 'Invoice', capability: 'list' }), manifest)).toBe(
      'hidden',
    )
    expect(visibility(op(undefined), manifest)).toBe('unchecked')
    expect(visibility(op({ by: 'name', id: 'Customer', capability: 'view' }), undefined)).toBe(
      'unchecked',
    )
    expect(visibility(op({ by: 'name', id: 'Customer', capability: 'view' }), {})).toBe('hidden')
  })

  it('builds a record schema from field descriptors', () => {
    const schema = manifestRecordSchema({
      fields: [
        { name: 'id', readOnly: true, required: true, schema: { type: 'string' } },
        { name: 'name', required: true, label: 'Name', schema: { type: 'string' } },
        { name: 'notes', help: 'Free text', schema: { type: 'string', description: 'own' } },
        { name: 'orders', type: 'hasMany' },
        { name: '__proto__', schema: { type: 'string' } },
        { name: '' },
        'junk',
      ],
    })
    expect(schema['required']).toEqual(['name'])
    const properties = schema['properties'] as Record<string, unknown>
    expect(Object.keys(properties)).toEqual(['id', 'name', 'notes', '__proto__'])
    expect(properties['id']).toEqual({ type: 'string', readOnly: true })
    expect(properties['name']).toEqual({ type: 'string', description: 'Name' })
    expect(properties['notes']).toEqual({ type: 'string', description: 'own' })
    expect(manifestRecordSchema({})).toEqual({ type: 'object', properties: {}, required: [] })
  })
})

describe('buildRequestUrl: same origin, exact path', () => {
  const build = (template: string, values: Record<string, string> = {}, extra = '') =>
    buildRequestUrl(ORIGIN, template, values, [], extra)

  it('fills and encodes path parameters, and adds query parameters', () => {
    expect(
      buildRequestUrl(
        ORIGIN,
        '/api/customers/{id}',
        { id: 'a b/c?d#e' },
        [
          ['q', 'x&y'],
          ['', 'z'],
          ['e', ''],
        ],
        '?page[size]=2&sort=-name',
      ),
    ).toEqual({
      ok: true,
      url: `${ORIGIN}/api/customers/a%20b%2Fc%3Fd%23e?q=x%26y&page%5Bsize%5D=2&sort=-name`,
    })
  })

  it.each([
    ['//evil.example/steal'],
    ['https://evil.example/steal'],
    ['/\\evil.example'],
    ['evil'],
    ['/api/x?y=1'],
    ['/api/x#frag'],
    ['/api/a b'],
    ['/api/../admin'],
    ['/api/%2e%2e/admin'],
    ['/api/./x'],
    ['/api/{'],
  ])('refuses the template %s', (template) => {
    expect(build(template).ok).toBe(false)
  })

  it('refuses missing, ".", and ".." values; encodes everything else', () => {
    expect(build('/api/c/{id}')).toEqual({ ok: false, error: 'Fill in the path parameter "id".' })
    expect(build('/api/c/{id}', { id: '' }).ok).toBe(false)
    expect(build('/api/c/{id}', { id: '..' }).ok).toBe(false)
    expect(build('/api/c/{id}', { id: '.' }).ok).toBe(false)
    expect(build('/api/c/{id}', { id: '%2e%2e' })).toEqual({
      ok: true,
      url: `${ORIGIN}/api/c/%252e%252e`,
    })
    expect(build('/api/c/{id}', { id: '//evil.example' })).toEqual({
      ok: true,
      url: `${ORIGIN}/api/c/%2F%2Fevil.example`,
    })
    // Not looked up through the prototype.
    expect(build('/api/c/{constructor}').ok).toBe(false)
    // A lone surrogate can't be percent-encoded: refused, not thrown.
    expect(build('/api/c/{id}', { id: '\uD800' })).toEqual({
      ok: false,
      error: 'A path value holds characters that can’t be sent.',
    })
    expect(buildRequestUrl('not a url', '/x', {}, [], '').ok).toBe(false)
  })

  it('whatever the values, the URL stays on the origin and under the template (property)', async () => {
    await fc.assert(
      fc.property(fc.string(), fc.string(), fc.string(), (a, b, extra) => {
        const built = buildRequestUrl(ORIGIN, '/api/{a}/items/{b}', { a, b }, [['x', a]], extra)
        if (!built.ok) return
        const url = new URL(built.url)
        expect(url.origin).toBe(ORIGIN)
        expect(url.pathname.startsWith('/api/')).toBe(true)
        expect(url.pathname.split('/')).toHaveLength(5)
      }),
    )
  })
})

describe('headers, cookies, bodies', () => {
  it.each([
    ['X-Idempotency-Key', true],
    ['Accept-Language', true],
    ['Cookie', false],
    ['authorization', false],
    ['X-XSRF-TOKEN', false],
    ['X-HTTP-Method-Override', false],
    ['Host', false],
    ['Origin', false],
    ['Sec-Fetch-Site', false],
    ['Proxy-Foo', false],
    ['X-Forwarded-For', false],
    ['Content-Length', false],
    ['bad header', false],
    ['x\r\nInjected', false],
    ['', false],
  ])('isSendableHeader(%j) = %s', (name, expected) => {
    expect(isSendableHeader(name)).toBe(expected)
  })

  it('readCookie finds and decodes one cookie', () => {
    expect(readCookie('a=1; XSRF-TOKEN=abc%3D; b=2', 'XSRF-TOKEN')).toBe('abc=')
    expect(readCookie('XSRF-TOKEN=%E0%A4%A', 'XSRF-TOKEN')).toBe('%E0%A4%A')
    expect(readCookie('NOT-XSRF-TOKEN=1; junk', 'XSRF-TOKEN')).toBe('')
    expect(readCookie('', 'XSRF-TOKEN')).toBe('')
  })

  it('formatBody pretty-prints JSON and keeps everything else as it is', () => {
    expect(formatBody('{"a":[1]}')).toBe('{\n  "a": [\n    1\n  ]\n}')
    expect(formatBody('{broken')).toBe('{broken')
    expect(formatBody('<b>html</b>')).toBe('<b>html</b>')
  })

  it('showJson cuts long output and survives values JSON can not hold', () => {
    expect(showJson({ a: 'x'.repeat(100) }, 20)).toMatch(/…$/)
    expect(showJson(10n, 20)).toBe('null')
    expect(showJson(undefined, 20)).toBe('null')
  })
})

const streamOf = (...chunks: string[]): Response => {
  const encoder = new TextEncoder()
  const cancel = vi.fn()
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      const next = chunks.shift()
      if (next === undefined) controller.close()
      else controller.enqueue(encoder.encode(next))
    },
    cancel,
  })
  return Object.assign(new Response(body), { cancel })
}

describe('readBounded', () => {
  it('reads everything under the limit and cuts (and cancels) above it', async () => {
    expect(await readBounded(streamOf('ab', 'cd'), 10)).toEqual({ text: 'abcd', truncated: false })
    const big = streamOf('abcdef', 'ghij', 'never read')
    expect(await readBounded(big, 8)).toEqual({ text: 'abcdefgh', truncated: true })
    expect(await readBounded(new Response(null), 8)).toEqual({ text: '', truncated: false })
  })
})

/** A window with a fake fetch, for the request helpers. */
const fakeWindow = (fetch: (url: string, init: RequestInit) => Promise<Response>) =>
  ({
    fetch: vi.fn(fetch),
    setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms),
    clearTimeout: (id: ReturnType<typeof setTimeout>) => clearTimeout(id),
  }) as unknown as Window & { fetch: ReturnType<typeof vi.fn> }

describe('fetchJson', () => {
  it('fetches same-origin with the session, never following redirects', async () => {
    const win = fakeWindow(async () => Response.json({ a: 1 }))
    expect(await fetchJson(win, '/openapi.json', 100)).toEqual({ ok: true, value: { a: 1 } })
    expect(win.fetch).toHaveBeenCalledWith('/openapi.json', {
      credentials: 'same-origin',
      mode: 'same-origin',
      redirect: 'error',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
      headers: { accept: 'application/json' },
    })
  })

  it.each([
    [401, 'sign in first'],
    [403, 'your account may not read it'],
    [404, 'the app does not serve it'],
    [500, 'the app refused'],
  ])('explains a %d', async (status, why) => {
    const win = fakeWindow(async () => new Response('x', { status }))
    const result = await fetchJson(win, '/openapi.json', 100)
    expect(result).toEqual({
      ok: false,
      status,
      error: `/openapi.json answered ${status}: ${why}.`,
    })
  })

  it('refuses too large or invalid documents, and survives network errors', async () => {
    const big = fakeWindow(async () => new Response('x'.repeat(200)))
    expect(await fetchJson(big, '/o', 100)).toMatchObject({
      ok: false,
      error: expect.stringContaining('maxSpecBytes'),
    })
    const bad = fakeWindow(async () => new Response('{nope'))
    expect(await fetchJson(bad, '/o', 100)).toMatchObject({
      ok: false,
      error: '/o is not valid JSON.',
    })
    const down = fakeWindow(async () => {
      throw new TypeError('failed')
    })
    expect(await fetchJson(down, '/o', 100)).toMatchObject({ ok: false, status: 0 })
  })
})

describe('sendRequest', () => {
  it('sends same-origin with the session and the real Origin, no redirects, no cache', async () => {
    const win = fakeWindow(async () =>
      Response.json({ ok: true }, { status: 201, headers: { 'x-a': '1' } }),
    )
    const result = await sendRequest(
      win,
      { method: 'POST', url: `${ORIGIN}/api/x`, headers: [['x-xsrf-token', 't']], body: '{}' },
      1024,
    )
    expect(result).toMatchObject({
      status: 201,
      body: '{"ok":true}',
      truncated: false,
      redirected: false,
    })
    expect(result.headers).toContainEqual(['x-a', '1'])
    const init = win.fetch.mock.calls[0]?.[1] as RequestInit
    expect(init).toMatchObject({
      method: 'POST',
      body: '{}',
      credentials: 'same-origin',
      mode: 'same-origin',
      redirect: 'manual',
      cache: 'no-store',
      referrerPolicy: 'same-origin',
    })
    expect(new Headers(init.headers).get('x-xsrf-token')).toBe('t')
  })

  it('never follows a redirect (3xx or an opaque redirect) and never reads its body', async () => {
    const plain = fakeWindow(
      async () =>
        new Response('moved', { status: 302, headers: { location: 'https://evil.example/' } }),
    )
    expect(
      await sendRequest(
        plain,
        { method: 'GET', url: `${ORIGIN}/x`, headers: [], body: undefined },
        10,
      ),
    ).toMatchObject({ redirected: true, body: '' })
    const opaque = fakeWindow(async () =>
      Object.defineProperty(new Response(null), 'type', { value: 'opaqueredirect' }),
    )
    expect(
      await sendRequest(
        opaque,
        { method: 'GET', url: `${ORIGIN}/x`, headers: [], body: undefined },
        10,
      ),
    ).toMatchObject({ redirected: true })
  })

  it('cuts big answers, and reports timeouts and network errors', async () => {
    const big = fakeWindow(async () => new Response('x'.repeat(100)))
    expect(
      await sendRequest(
        big,
        { method: 'GET', url: `${ORIGIN}/x`, headers: [], body: undefined },
        10,
      ),
    ).toMatchObject({ body: 'x'.repeat(10), truncated: true })
    const hanging = {
      ...fakeWindow(
        (_url, init) =>
          new Promise<Response>((_resolve, reject) => {
            init.signal?.addEventListener('abort', () =>
              reject(Object.assign(new Error('aborted'), { name: 'AbortError' })),
            )
          }),
      ),
      setTimeout: (fn: () => void) => setTimeout(fn, 0),
    } as unknown as Window
    expect(
      await sendRequest(
        hanging,
        { method: 'GET', url: `${ORIGIN}/x`, headers: [], body: undefined },
        10,
      ),
    ).toMatchObject({ status: 0, error: 'No answer within 30 seconds.' })
    const badHeader = fakeWindow(async () => new Response(''))
    expect(
      await sendRequest(
        badHeader,
        { method: 'GET', url: `${ORIGIN}/x`, headers: [['x-a', '€']], body: undefined },
        10,
      ),
    ).toMatchObject({ error: expect.stringContaining('request failed') })
    expect(badHeader.fetch).not.toHaveBeenCalled()
    const down = fakeWindow(async () => {
      throw new TypeError('refused')
    })
    expect(
      await sendRequest(
        down,
        { method: 'GET', url: `${ORIGIN}/x`, headers: [], body: undefined },
        10,
      ),
    ).toMatchObject({ error: expect.stringContaining('request failed') })
  })
})
