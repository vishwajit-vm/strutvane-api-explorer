/**
 * The explorer page's script, written in TypeScript and **served as text**: {@link clientScript}
 * joins the source text of the functions in {@link CLIENT_FUNCTIONS} (`Function.prototype.toString`)
 * and calls {@link explorerMain}. One source, type-checked and unit-tested here, and the exact
 * same code runs in the browser.
 *
 * **Rules for every function in this file** (`test/client-script.test.ts` and
 * `scripts/check-dist-script.mjs` run the served text to catch a break):
 * - self-contained: only browser globals, its own parameters and the other functions listed in
 *   {@link CLIENT_FUNCTIONS}; no imports, no module-level constants;
 * - **XSS rule:** text from the document, the manifest or a response reaches the page only
 *   through `textContent` or form-control values. Never `innerHTML`, `outerHTML`,
 *   `insertAdjacentHTML`, `document.write`, `eval` or `new Function`; never an `href`, `src`,
 *   `style` or `on*` attribute; element ids never come from the document. The page CSP enforces
 *   Trusted Types as a second line.
 * - **Same-origin rule:** every request goes to the page's own origin, built by
 *   {@link buildRequestUrl}, with `mode: 'same-origin'`.
 *
 * @module
 */

/** A JSON object. */
export type JsonRecord = Record<string, unknown>

/**
 * One operation, as the page shows it.
 *
 * @example
 * const op: Operation = { index: 0, method: 'get', path: '/api/customers', operationId: 'customers.index.get', summary: '', description: '', tag: 'customers', deprecated: false, parameters: [], requestBody: undefined, responses: [], resource: undefined, middleware: [] }
 */
export interface Operation {
  readonly index: number
  readonly method: string
  readonly path: string
  readonly operationId: string
  readonly summary: string
  readonly description: string
  readonly tag: string
  readonly deprecated: boolean
  readonly parameters: readonly Parameter[]
  readonly requestBody: RequestBody | undefined
  readonly responses: readonly ResponseInfo[]
  /** The resource and action the manifest decides, when the document names them. */
  readonly resource: ResourceRef | undefined
  readonly middleware: readonly string[]
}

/** A parameter of an operation. */
export interface Parameter {
  readonly name: string
  readonly in: string
  readonly required: boolean
  readonly description: string
  readonly schema: unknown
  readonly example: unknown
}

/** A request body. */
export interface RequestBody {
  readonly contentType: string
  readonly required: boolean
  readonly schema: unknown
  readonly example: unknown
}

/** A documented response. */
export interface ResponseInfo {
  readonly status: string
  readonly description: string
  readonly contentType: string
  readonly schema: unknown
  readonly example: unknown
}

/**
 * Which manifest entry decides an operation: by model `name` (framework document,
 * `x-strutvane-resource`) or by resource `path` (the explorer's `routes` document).
 */
export interface ResourceRef {
  readonly by: 'name' | 'path'
  readonly id: string
  /** The manifest capability: `list`, `view`, `create`, `update`, `delete` or `restore`. */
  readonly capability: string
}

/** Every operation the page lists, and how many were left out (over the cap). */
export interface CollectedOperations {
  readonly operations: readonly Operation[]
  readonly truncated: number
}

/** The outcome of {@link buildRequestUrl}. */
export type BuiltUrl =
  | { readonly ok: true; readonly url: string }
  | { readonly ok: false; readonly error: string }

/** What try-it-out sends. */
export interface TryRequest {
  readonly method: string
  readonly url: string
  readonly headers: readonly (readonly [string, string])[]
  readonly body: string | undefined
}

/** What try-it-out shows. */
export interface TryResult {
  readonly status: number
  readonly statusText: string
  readonly ms: number
  readonly headers: readonly (readonly [string, string])[]
  readonly body: string
  readonly truncated: boolean
  readonly redirected: boolean
  readonly error: string | undefined
}

/**
 * Is `value` a plain JSON object?
 *
 * @example
 * isRecord({}) // true
 * isRecord([]) // false
 */
export function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Read a property only when the object has it as its own (never through the prototype, so
 * `__proto__` or `constructor` in a document can't reach `Object.prototype`).
 *
 * @example
 * own({ a: 1 }, 'a') // 1
 * own({}, 'constructor') // undefined
 */
export function own(value: unknown, key: string): unknown {
  if (!isRecord(value)) return undefined
  return Object.hasOwn(value, key) ? value[key] : undefined
}

/**
 * A string property, cut at `max` characters, or `''`.
 *
 * @example
 * text({ a: 'hi' }, 'a', 10) // 'hi'
 */
export function text(value: unknown, key: string, max: number): string {
  const found = own(value, key)
  return typeof found === 'string' ? found.slice(0, max) : ''
}

/**
 * Resolve a local `$ref` (`#/components/schemas/Customer`, JSON-pointer escaped) in the document;
 * external, malformed or over-long references (more than 512 characters or 32 segments) resolve
 * to `undefined`. Results are remembered per document (a `WeakMap` kept on the function itself,
 * since the served functions can't share module state), so a reference used by thousands of
 * operations is walked once.
 *
 * @example
 * resolveRef({ components: { schemas: { A: { type: 'string' } } } }, '#/components/schemas/A') // { type: 'string' }
 */
export function resolveRef(doc: unknown, ref: string): unknown {
  if (!ref.startsWith('#/') || ref.length > 512) return undefined
  const segments = ref.slice(2).split('/')
  if (segments.length > 32) return undefined
  const memo = resolveRef as unknown as { cache?: WeakMap<object, Map<string, unknown>> }
  let known: Map<string, unknown> | undefined
  if (typeof doc === 'object' && doc !== null) {
    memo.cache ??= new WeakMap()
    known = memo.cache.get(doc)
    if (known === undefined) {
      known = new Map()
      memo.cache.set(doc, known)
    }
    if (known.has(ref)) return known.get(ref)
  }
  const found = walkPointer(doc, segments)
  known?.set(ref, found)
  return found
}

/**
 * Walk JSON-pointer segments (already split, still escaped) through own properties and array
 * indexes; `undefined` when a step is missing.
 *
 * @example
 * walkPointer({ a: [{ b: 1 }] }, ['a', '0', 'b']) // 1
 */
export function walkPointer(doc: unknown, segments: readonly string[]): unknown {
  let node: unknown = doc
  for (const raw of segments) {
    const key = raw.replaceAll('~1', '/').replaceAll('~0', '~')
    if (Array.isArray(node)) {
      if (!/^\d{1,6}$/.test(key)) return undefined
      node = node[Number(key)]
    } else {
      node = own(node, key)
    }
    if (node === undefined) return undefined
  }
  return node
}

/**
 * Follow `$ref`s (at most 8 hops, cycles stop): the schema itself when it has none, or
 * `undefined` when a reference can't be resolved.
 *
 * @example
 * derefSchema(doc, { $ref: '#/components/schemas/A' })
 */
export function derefSchema(doc: unknown, schema: unknown): unknown {
  let current = schema
  const seen: string[] = []
  for (let hops = 0; hops < 8; hops++) {
    const ref = own(current, '$ref')
    if (typeof ref !== 'string') return current
    if (seen.includes(ref)) return undefined
    seen.push(ref)
    current = resolveRef(doc, ref)
  }
  return undefined
}

/**
 * The first type of a schema (`['string', 'null']` → `string`), or `''`.
 *
 * @example
 * schemaType({ type: ['null', 'integer'] }) // 'integer'
 */
export function schemaType(schema: unknown): string {
  const type = own(schema, 'type')
  if (typeof type === 'string') return type
  if (Array.isArray(type)) {
    const first = type.find((item) => typeof item === 'string' && item !== 'null')
    return typeof first === 'string' ? first : ''
  }
  if (isRecord(own(schema, 'properties'))) return 'object'
  return ''
}

/**
 * An example value for a schema: its own `example`, `examples[0]`, `const`, `default` or first
 * `enum` value, else one built from its type. Bounded: depth 6, `budget.left` nodes (200 by
 * default), so a deep or cyclic schema stays small. With `forRequest`, read-only properties are
 * left out; without it, write-only ones are.
 *
 * @example
 * exampleFor({}, { type: 'object', properties: { id: { type: 'string', format: 'uuid' } } }, 0, { left: 200 }, false)
 */
export function exampleFor(
  doc: unknown,
  schema: unknown,
  depth: number,
  budget: { left: number },
  forRequest: boolean,
): unknown {
  if (budget.left <= 0 || depth > 6) return null
  budget.left--
  const s = derefSchema(doc, schema)
  if (!isRecord(s)) return null
  if (own(s, 'example') !== undefined) return own(s, 'example')
  const examples = own(s, 'examples')
  if (Array.isArray(examples) && examples.length > 0) return examples[0]
  if (own(s, 'const') !== undefined) return own(s, 'const')
  if (own(s, 'default') !== undefined) return own(s, 'default')
  const values = own(s, 'enum')
  if (Array.isArray(values) && values.length > 0) return values[0]
  const allOf = own(s, 'allOf')
  if (Array.isArray(allOf) && allOf.length > 0) {
    const merged: JsonRecord = {}
    for (const part of allOf.slice(0, 10)) {
      const value = exampleFor(doc, part, depth + 1, budget, forRequest)
      if (isRecord(value)) Object.assign(merged, value)
    }
    return merged
  }
  for (const key of ['oneOf', 'anyOf']) {
    const choices = own(s, key)
    if (Array.isArray(choices) && choices.length > 0)
      return exampleFor(doc, choices[0], depth + 1, budget, forRequest)
  }
  const type = schemaType(s)
  if (type === 'string') {
    const format = text(s, 'format', 40)
    if (format === 'date-time') return '2026-01-01T00:00:00Z'
    if (format === 'date') return '2026-01-01'
    if (format === 'uuid') return '00000000-0000-0000-0000-000000000000'
    if (format === 'email') return 'user@example.com'
    if (format === 'uri' || format === 'url') return 'https://example.com/'
    return 'string'
  }
  if (type === 'integer' || type === 'number') {
    const minimum = own(s, 'minimum')
    return typeof minimum === 'number' ? minimum : 0
  }
  if (type === 'boolean') return false
  if (type === 'null') return null
  if (type === 'array') return [exampleFor(doc, own(s, 'items'), depth + 1, budget, forRequest)]
  if (type === 'object') {
    const out: JsonRecord = {}
    const properties = own(s, 'properties')
    if (isRecord(properties)) {
      for (const name of Object.keys(properties).slice(0, 200)) {
        if (budget.left <= 0) break
        const property = derefSchema(doc, properties[name])
        if (forRequest && own(property, 'readOnly') === true) continue
        if (!forRequest && own(property, 'writeOnly') === true) continue
        // defineProperty: a property named __proto__ becomes data, never the prototype.
        Object.defineProperty(out, name, {
          value: exampleFor(doc, property, depth + 1, budget, forRequest),
          enumerable: true,
          writable: true,
          configurable: true,
        })
      }
    }
    return out
  }
  return null
}

/**
 * A readable outline of a schema, one line per property (`name*: string (uuid)`, `*` = required),
 * nested by two spaces. Bounded: depth 8 and `maxLines` lines.
 *
 * @example
 * outlineSchema({}, { type: 'object', required: ['id'], properties: { id: { type: 'string' } } }, 50)
 * // ['object', '  id*: string']
 */
export function outlineSchema(doc: unknown, schema: unknown, maxLines: number): string[] {
  const lines: string[] = []
  const walk = (node: unknown, indent: string, label: string, depth: number): void => {
    if (lines.length >= maxLines) return
    const ref = own(node, '$ref')
    const s = derefSchema(doc, node)
    const refName = typeof ref === 'string' ? ` ${ref.split('/').pop() ?? ''}` : ''
    if (!isRecord(s)) {
      lines.push(`${indent}${label}(unresolved${refName})`)
      return
    }
    const parts: string[] = []
    const type = own(s, 'type')
    const typeText = Array.isArray(type)
      ? type.filter((item) => typeof item === 'string').join(' | ')
      : schemaType(s)
    if (typeText !== '') parts.push(typeText)
    const format = text(s, 'format', 40)
    if (format !== '') parts.push(`(${format})`)
    const values = own(s, 'enum')
    if (Array.isArray(values))
      parts.push(
        `one of ${values
          .slice(0, 20)
          .map((value) => JSON.stringify(value) ?? 'null')
          .join(' | ')}${values.length > 20 ? ' | …' : ''}`,
      )
    if (own(s, 'readOnly') === true) parts.push('read-only')
    if (own(s, 'writeOnly') === true) parts.push('write-only')
    if (own(s, 'deprecated') === true) parts.push('deprecated')
    const description = text(s, 'description', 200)
    const head = `${parts.join(' ') || 'any'}${refName !== '' && depth > 0 ? ` →${refName}` : ''}`
    lines.push(`${indent}${label}${head}${description === '' ? '' : `  — ${description}`}`)
    if (depth >= 8) return
    const inner = `${indent}  `
    for (const key of ['allOf', 'oneOf', 'anyOf']) {
      const choices = own(s, key)
      if (!Array.isArray(choices)) continue
      for (const choice of choices.slice(0, 20)) walk(choice, inner, `${key} `, depth + 1)
    }
    if (schemaType(s) === 'array') walk(own(s, 'items'), inner, 'items: ', depth + 1)
    const properties = own(s, 'properties')
    const required = own(s, 'required')
    const requiredNames = Array.isArray(required) ? required : []
    if (isRecord(properties)) {
      for (const name of Object.keys(properties).slice(0, 100)) {
        const mark = requiredNames.includes(name) ? '*' : ''
        walk(properties[name], inner, `${name}${mark}: `, depth + 1)
      }
    }
    const extra = own(s, 'additionalProperties')
    if (isRecord(extra)) walk(extra, inner, '[key]: ', depth + 1)
  }
  walk(schema, '', '', 0)
  if (lines.length >= maxLines) lines.push('…')
  return lines
}

/**
 * Every operation in the document, in document order, capped at `max` (2,000 on the page).
 * Path-level parameters are merged into each operation (an operation's own win); parameters and
 * bodies are dereferenced. Missing or odd parts are skipped, never thrown on.
 *
 * @example
 * collectOperations(doc, 2000).operations.length
 */
export function collectOperations(doc: unknown, max: number): CollectedOperations {
  const methods = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch']
  const operations: Operation[] = []
  let truncated = 0
  const paths = own(doc, 'paths')
  if (!isRecord(paths)) return { operations, truncated }
  for (const path of Object.keys(paths)) {
    const item = paths[path]
    if (!isRecord(item)) continue
    const shared = collectParameters(doc, own(item, 'parameters'))
    for (const method of methods) {
      const op = own(item, method)
      if (!isRecord(op)) continue
      if (operations.length >= max) {
        truncated++
        continue
      }
      const byKey = new Map<string, Parameter>(shared)
      for (const [key, parameter] of collectParameters(doc, own(op, 'parameters')))
        byKey.set(key, parameter)
      let requestBody: RequestBody | undefined
      const body = derefSchema(doc, own(op, 'requestBody'))
      const content = own(body, 'content')
      if (isRecord(content)) {
        const types = Object.keys(content)
        const contentType = types.find((type) => /json/i.test(type)) ?? types[0]
        if (contentType !== undefined) {
          const media = content[contentType]
          requestBody = {
            contentType: contentType.slice(0, 100),
            required: own(body, 'required') === true,
            schema: own(media, 'schema'),
            example: own(media, 'example'),
          }
        }
      }
      const responses: ResponseInfo[] = []
      const answers = own(op, 'responses')
      if (isRecord(answers)) {
        for (const status of Object.keys(answers).slice(0, 30)) {
          const answer = derefSchema(doc, answers[status])
          const media = own(answer, 'content')
          const types = isRecord(media) ? Object.keys(media) : []
          const contentType = types.find((type) => /json/i.test(type)) ?? types[0] ?? ''
          const chosen = contentType === '' ? undefined : own(media, contentType)
          responses.push({
            status: status.slice(0, 10),
            description: text(answer, 'description', 2000),
            contentType: contentType.slice(0, 100),
            schema: own(chosen, 'schema'),
            example: own(chosen, 'example'),
          })
        }
      }
      const tags = own(op, 'tags')
      const firstTag = Array.isArray(tags) && typeof tags[0] === 'string' ? tags[0] : ''
      const middleware = own(op, 'x-strutvane-middleware')
      operations.push({
        index: operations.length,
        method,
        path: path.slice(0, 2000),
        operationId: text(op, 'operationId', 200),
        summary: text(op, 'summary', 500),
        description: text(op, 'description', 10000),
        tag: firstTag.slice(0, 200) || 'other',
        deprecated: own(op, 'deprecated') === true,
        parameters: [...byKey.values()],
        requestBody,
        responses,
        resource: resourceRefOf(op),
        middleware: Array.isArray(middleware)
          ? middleware.filter((entry) => typeof entry === 'string').slice(0, 50)
          : [],
      })
    }
  }
  return { operations, truncated }
}

/**
 * The parameters of one `parameters` list (at most 100), dereferenced, keyed `in:name`; odd
 * entries are skipped.
 *
 * @example
 * collectParameters(doc, [{ name: 'id', in: 'path' }]).get('path:id')?.required // true
 */
export function collectParameters(doc: unknown, list: unknown): Map<string, Parameter> {
  const out = new Map<string, Parameter>()
  if (!Array.isArray(list)) return out
  for (const raw of list.slice(0, 100)) {
    const p = derefSchema(doc, raw)
    const name = text(p, 'name', 200)
    const where = text(p, 'in', 20)
    if (name === '' || !['path', 'query', 'header', 'cookie'].includes(where)) continue
    out.set(`${where}:${name}`, {
      name,
      in: where,
      required: where === 'path' || own(p, 'required') === true,
      description: text(p, 'description', 2000),
      schema: own(p, 'schema'),
      example: own(p, 'example'),
    })
  }
  return out
}

/**
 * Which manifest entry decides an operation: the framework document's `x-strutvane-resource` +
 * `x-strutvane-action`, or the explorer's `x-strutvane-resource-path` +
 * `x-strutvane-resource-action`. `undefined` when the operation names none (shown "not checked").
 *
 * @example
 * resourceRefOf({ 'x-strutvane-resource': 'Customer', 'x-strutvane-action': 'show' }) // { by: 'name', id: 'Customer', capability: 'view' }
 */
export function resourceRefOf(op: unknown): ResourceRef | undefined {
  const name = own(op, 'x-strutvane-resource')
  const action = own(op, 'x-strutvane-action')
  const fromAction: JsonRecord = {
    list: 'list',
    show: 'view',
    create: 'create',
    update: 'update',
    delete: 'delete',
    restore: 'restore',
  }
  if (typeof name === 'string' && typeof action === 'string') {
    const capability = own(fromAction, action)
    if (typeof capability === 'string') return { by: 'name', id: name, capability }
  }
  const path = own(op, 'x-strutvane-resource-path')
  const resourceAction = own(op, 'x-strutvane-resource-action')
  const fromResource: JsonRecord = {
    index: 'list',
    store: 'create',
    show: 'view',
    update: 'update',
    destroy: 'delete',
  }
  if (typeof path === 'string' && typeof resourceAction === 'string') {
    const capability = own(fromResource, resourceAction)
    if (typeof capability === 'string') return { by: 'path', id: path, capability }
  }
  return undefined
}

/**
 * The manifest resource an operation names, or `undefined`.
 *
 * @example
 * manifestResource(manifest, { by: 'path', id: 'customers', capability: 'list' })
 */
export function manifestResource(manifest: unknown, ref: ResourceRef): JsonRecord | undefined {
  const resources = own(manifest, 'resources')
  if (!Array.isArray(resources)) return undefined
  for (const resource of resources) {
    if (!isRecord(resource)) continue
    if (own(resource, ref.by) === ref.id) return resource
  }
  return undefined
}

/**
 * May the actor call this operation, as far as the manifest says (RFC §6)? `unchecked` when
 * there is no manifest or the operation names no resource; `hidden` when the manifest leaves the
 * resource out or its capability is not `true`.
 *
 * @example
 * visibility(op, manifest) // 'allowed' | 'hidden' | 'unchecked'
 */
export function visibility(op: Operation, manifest: unknown): 'allowed' | 'hidden' | 'unchecked' {
  if (manifest === undefined || op.resource === undefined) return 'unchecked'
  const resource = manifestResource(manifest, op.resource)
  if (resource === undefined) return 'hidden'
  return own(own(resource, 'capabilities'), op.resource.capability) === true ? 'allowed' : 'hidden'
}

/**
 * A JSON schema for a manifest resource's record, from its field descriptors (each field's own
 * `schema`, plus `readOnly` and the required list).
 *
 * @example
 * manifestRecordSchema({ fields: [{ name: 'name', required: true, schema: { type: 'string' } }] })
 */
export function manifestRecordSchema(resource: unknown): JsonRecord {
  const properties: JsonRecord = {}
  const required: string[] = []
  const fields = own(resource, 'fields')
  if (Array.isArray(fields)) {
    for (const field of fields.slice(0, 300)) {
      const name = text(field, 'name', 200)
      if (name === '' || own(field, 'type') === 'hasMany') continue
      const schema = own(field, 'schema')
      const property: JsonRecord = isRecord(schema) ? { ...schema } : {}
      if (own(field, 'readOnly') === true) property['readOnly'] = true
      const help = text(field, 'help', 500) || text(field, 'label', 200)
      if (help !== '' && own(property, 'description') === undefined) property['description'] = help
      Object.defineProperty(properties, name, {
        value: property,
        enumerable: true,
        writable: true,
        configurable: true,
      })
      if (own(field, 'required') === true && own(field, 'readOnly') !== true) required.push(name)
    }
  }
  return { type: 'object', properties, required }
}

/**
 * Build a same-origin request URL from a path template (RFC §5). Refused: templates that aren't
 * a plain absolute path, missing path values, `.` / `..` values, and any result whose origin or
 * path isn't exactly what was asked for (the URL parser normalised something).
 *
 * @example
 * buildRequestUrl('http://localhost:3000', '/api/customers/{id}', { id: '7' }, [['page', '2']], '')
 * // { ok: true, url: 'http://localhost:3000/api/customers/7?page=2' }
 */
export function buildRequestUrl(
  origin: string,
  template: string,
  values: Readonly<Record<string, string>>,
  query: readonly (readonly [string, string])[],
  extraQuery: string,
): BuiltUrl {
  if (!template.startsWith('/') || template.startsWith('//') || /[\\?#\s]/.test(template))
    return { ok: false, error: 'The operation path is not a plain path on this site.' }
  let missing = ''
  let bad = ''
  let path: string
  try {
    path = template.replace(/\{([^{}]+)\}/g, (_whole, name: string) => {
      const value = Object.hasOwn(values, name) ? values[name] : undefined
      if (value === undefined || value === '') missing ||= name
      else if (value === '.' || value === '..') bad ||= name
      return encodeURIComponent(value ?? '')
    })
  } catch {
    // encodeURIComponent refuses a lone UTF-16 surrogate.
    return { ok: false, error: 'A path value holds characters that can’t be sent.' }
  }
  if (missing !== '') return { ok: false, error: `Fill in the path parameter "${missing}".` }
  if (bad !== '') return { ok: false, error: `The path parameter "${bad}" can't be "." or "..".` }
  let url: URL
  try {
    url = new URL(path, origin)
  } catch {
    return { ok: false, error: 'The request URL is not valid.' }
  }
  if (url.origin !== origin || url.pathname !== path)
    return { ok: false, error: 'The request would leave this page’s origin or path; refused.' }
  for (const [name, value] of query)
    if (name !== '' && value !== '') url.searchParams.append(name, value)
  const extra = extraQuery.trim().replace(/^\?/, '')
  if (extra !== '')
    for (const [name, value] of new URLSearchParams(extra)) url.searchParams.append(name, value)
  return { ok: true, url: url.href }
}

/**
 * May the page send a header with this name? Valid token, and not one the browser, the framework
 * or the page itself must control (credentials, CSRF, method override, framing).
 *
 * @example
 * isSendableHeader('X-Idempotency-Key') // true
 * isSendableHeader('Cookie') // false
 */
export function isSendableHeader(name: string): boolean {
  if (!/^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,64}$/.test(name)) return false
  const lower = name.toLowerCase()
  const refused = [
    'accept-charset',
    'accept-encoding',
    'authorization',
    'connection',
    'content-length',
    'content-type',
    'cookie',
    'cookie2',
    'date',
    'dnt',
    'expect',
    'forwarded',
    'host',
    'keep-alive',
    'origin',
    'proxy-authorization',
    'referer',
    'te',
    'trailer',
    'transfer-encoding',
    'upgrade',
    'via',
    'x-csrf-token',
    'x-xsrf-token',
    'x-http-method',
    'x-http-method-override',
    'x-method-override',
    'x-requested-with',
  ]
  return (
    !refused.includes(lower) &&
    !lower.startsWith('proxy-') &&
    !lower.startsWith('sec-') &&
    !lower.startsWith('x-forwarded-')
  )
}

/**
 * A cookie's value from `document.cookie` (URL-decoded when it can be), or `''`.
 *
 * @example
 * readCookie('a=1; XSRF-TOKEN=abc%3D', 'XSRF-TOKEN') // 'abc='
 */
export function readCookie(cookies: string, name: string): string {
  for (const part of cookies.split(';')) {
    const at = part.indexOf('=')
    if (at < 0 || part.slice(0, at).trim() !== name) continue
    const value = part.slice(at + 1).trim()
    try {
      return decodeURIComponent(value)
    } catch {
      return value
    }
  }
  return ''
}

/**
 * Pretty-print JSON text (two-space indent); other text is returned as is.
 *
 * @example
 * formatBody('{"a":1}') // '{\n  "a": 1\n}'
 */
export function formatBody(body: string): string {
  const trimmed = body.trim()
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return body
  try {
    return JSON.stringify(JSON.parse(trimmed), null, 2)
  } catch {
    return body
  }
}

/**
 * JSON for display, cut at `max` characters.
 *
 * @example
 * showJson({ a: 1 }, 100) // '{\n  "a": 1\n}'
 */
export function showJson(value: unknown, max: number): string {
  let out: string
  try {
    out = JSON.stringify(value, null, 2) ?? 'null'
  } catch {
    out = 'null'
  }
  return out.length > max ? `${out.slice(0, max)}\n…` : out
}

/**
 * Read a response body as text, at most `maxBytes` (the rest is not downloaded: the reader is
 * cancelled). `truncated` tells whether more was there.
 *
 * @example
 * await readBounded(response, 1024) // { text: '…', truncated: false }
 */
export async function readBounded(
  response: Response,
  maxBytes: number,
): Promise<{ text: string; truncated: boolean }> {
  const reader = response.body?.getReader()
  if (reader === undefined) return { text: '', truncated: false }
  const decoder = new TextDecoder()
  let out = ''
  let size = 0
  for (;;) {
    const chunk = await reader.read()
    if (chunk.done) break
    const room = maxBytes - size
    if (chunk.value.byteLength > room) {
      out += decoder.decode(chunk.value.subarray(0, room), { stream: true })
      out += decoder.decode()
      await reader.cancel().catch(() => undefined)
      return { text: out, truncated: true }
    }
    size += chunk.value.byteLength
    out += decoder.decode(chunk.value, { stream: true })
  }
  out += decoder.decode()
  return { text: out, truncated: false }
}

/**
 * Fetch a same-origin JSON document (the OpenAPI document or the manifest) with the user's
 * session, at most `maxBytes`. Never follows a redirect.
 *
 * @example
 * await fetchJson(window, '/openapi.json', 5242880) // { ok: true, value } | { ok: false, error }
 */
export async function fetchJson(
  win: Window,
  url: string,
  maxBytes: number,
): Promise<{ ok: true; value: unknown } | { ok: false; error: string; status: number }> {
  let response: Response
  try {
    response = await win.fetch(url, {
      credentials: 'same-origin',
      mode: 'same-origin',
      redirect: 'error',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
      headers: { accept: 'application/json' },
    })
  } catch {
    return { ok: false, error: `Could not load ${url} (network error or redirect).`, status: 0 }
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined)
    const why =
      response.status === 401
        ? 'sign in first'
        : response.status === 403
          ? 'your account may not read it'
          : response.status === 404
            ? 'the app does not serve it'
            : 'the app refused'
    return {
      ok: false,
      error: `${url} answered ${response.status}: ${why}.`,
      status: response.status,
    }
  }
  const body = await readBounded(response, maxBytes)
  if (body.truncated)
    return {
      ok: false,
      error: `${url} is larger than ${maxBytes} bytes (maxSpecBytes in config/api-explorer.ts).`,
      status: response.status,
    }
  try {
    return { ok: true, value: JSON.parse(body.text) }
  } catch {
    return { ok: false, error: `${url} is not valid JSON.`, status: response.status }
  }
}

/**
 * Send a try-it-out request: same origin only (`mode: 'same-origin'`), the user's cookies, no
 * redirects followed, no cache, the real `Origin` (referrer policy `same-origin`), a 30-second
 * timeout; the answer is read up to `maxBytes`. Never throws: a header the browser refuses, a
 * network error or a timeout comes back as `error`.
 *
 * @example
 * await sendRequest(window, { method: 'GET', url, headers: [], body: undefined }, 1048576)
 */
export async function sendRequest(
  win: Window,
  request: TryRequest,
  maxBytes: number,
): Promise<TryResult> {
  const controller = new AbortController()
  const timer = win.setTimeout(() => controller.abort(), 30_000)
  const started = Date.now()
  try {
    const headers = new Headers()
    for (const [name, value] of request.headers) headers.set(name, value)
    const response = await win.fetch(request.url, {
      method: request.method,
      headers,
      ...(request.body === undefined ? {} : { body: request.body }),
      credentials: 'same-origin',
      mode: 'same-origin',
      redirect: 'manual',
      cache: 'no-store',
      // Not 'no-referrer': with it, browsers send `Origin: null` on unsafe same-origin requests
      // (Fetch standard, "append a request Origin header"), and the framework's CSRF check
      // rightly refuses a null Origin. 'same-origin' sends the real Origin (and the explorer's
      // own URL as Referer) to this site only.
      referrerPolicy: 'same-origin',
      signal: controller.signal,
    })
    const redirected =
      response.type === 'opaqueredirect' || (response.status >= 300 && response.status < 400)
    const list: [string, string][] = []
    response.headers.forEach((value, name) => {
      if (list.length < 100) list.push([name, value])
    })
    const read = redirected ? { text: '', truncated: false } : await readBounded(response, maxBytes)
    return {
      status: response.status,
      statusText: response.statusText,
      ms: Date.now() - started,
      headers: list,
      body: read.text,
      truncated: read.truncated,
      redirected,
      error: undefined,
    }
  } catch (error) {
    const aborted = error instanceof Error && error.name === 'AbortError'
    return {
      status: 0,
      statusText: '',
      ms: Date.now() - started,
      headers: [],
      body: '',
      truncated: false,
      redirected: false,
      error: aborted
        ? 'No answer within 30 seconds.'
        : 'The request failed (network error, or the browser refused it).',
    }
  } finally {
    win.clearTimeout(timer)
  }
}

/**
 * Create an element with a class and text (always `textContent`).
 *
 * @example
 * h(document, 'p', 'note', 'Hello')
 */
export function h(doc: Document, tag: string, className: string, content: string): HTMLElement {
  const node = doc.createElement(tag)
  if (className !== '') node.className = className
  if (content !== '') node.textContent = content
  return node
}

/**
 * A titled `<pre>` block of text.
 *
 * @example
 * block(document, 'Example', '{}')
 */
export function block(doc: Document, title: string, body: string): HTMLElement {
  const wrap = h(doc, 'div', 'block', '')
  wrap.append(h(doc, 'h4', '', title), h(doc, 'pre', '', body))
  return wrap
}

/**
 * The body of an operation (description, parameters, body, responses, try-it-out), built the
 * first time it is opened.
 *
 * @example
 * renderOperationBody(window, state, op)
 */
export function renderOperationBody(
  win: Window,
  state: {
    readonly doc: unknown
    readonly manifest: unknown
    readonly source: string
    readonly tryItOut: boolean
    readonly maxResponseBytes: number
  },
  op: Operation,
): HTMLElement {
  const doc = win.document
  const body = h(doc, 'div', 'op-body', '')
  if (op.description !== '') body.append(h(doc, 'p', 'desc', op.description))
  const facts: string[] = []
  if (op.operationId !== '') facts.push(`operationId: ${op.operationId}`)
  if (op.middleware.length > 0) facts.push(`middleware: ${op.middleware.join(', ')}`)
  if (facts.length > 0) body.append(h(doc, 'p', 'facts', facts.join(' · ')))

  if (op.parameters.length > 0) {
    body.append(h(doc, 'h4', '', 'Parameters'))
    const table = h(doc, 'table', '', '')
    const head = h(doc, 'tr', '', '')
    for (const title of ['Name', 'In', 'Required', 'Type', 'Description'])
      head.append(h(doc, 'th', '', title))
    table.append(head)
    for (const p of op.parameters) {
      const row = h(doc, 'tr', '', '')
      row.append(
        h(doc, 'td', 'mono', p.name),
        h(doc, 'td', '', p.in),
        h(doc, 'td', '', p.required ? 'yes' : ''),
        h(doc, 'td', 'mono', outlineSchema(state.doc, p.schema, 1)[0] ?? ''),
        h(doc, 'td', '', p.description),
      )
      table.append(row)
    }
    body.append(table)
  }

  // Fields from the manifest (routes source, resource routes): what a record holds.
  let manifestSchema: JsonRecord | undefined
  if (op.resource !== undefined && op.resource.by === 'path' && state.manifest !== undefined) {
    const resource = manifestResource(state.manifest, op.resource)
    if (resource !== undefined) manifestSchema = manifestRecordSchema(resource)
  }
  let bodyExample: unknown
  if (op.requestBody !== undefined) {
    body.append(
      h(doc, 'h4', '', `Request body${op.requestBody.required ? ' (required)' : ''}`),
      h(doc, 'p', 'facts', op.requestBody.contentType),
      block(doc, 'Schema', outlineSchema(state.doc, op.requestBody.schema, 400).join('\n')),
    )
    bodyExample =
      op.requestBody.example !== undefined
        ? op.requestBody.example
        : exampleFor(state.doc, op.requestBody.schema, 0, { left: 200 }, true)
    body.append(block(doc, 'Example', showJson(bodyExample, 50_000)))
  } else if (manifestSchema !== undefined) {
    body.append(
      h(doc, 'h4', '', 'Record fields (from the manifest)'),
      h(
        doc,
        'p',
        'facts',
        'The route table does not describe bodies; these are the resource’s fields. Check its form request for the exact rules.',
      ),
      block(doc, 'Fields', outlineSchema(state.doc, manifestSchema, 400).join('\n')),
    )
    if (op.method === 'post' || op.method === 'put' || op.method === 'patch') {
      bodyExample = exampleFor(state.doc, manifestSchema, 0, { left: 200 }, true)
      body.append(block(doc, 'Example body', showJson(bodyExample, 50_000)))
    }
  }

  if (op.responses.length > 0) {
    body.append(h(doc, 'h4', '', 'Responses'))
    for (const answer of op.responses) {
      const item = h(doc, 'div', 'response', '')
      item.append(
        h(
          doc,
          'p',
          '',
          `${answer.status}${answer.description === '' ? '' : ` — ${answer.description}`}`,
        ),
      )
      if (answer.schema !== undefined) {
        item.append(
          block(
            doc,
            `Schema${answer.contentType === '' ? '' : ` (${answer.contentType})`}`,
            outlineSchema(state.doc, answer.schema, 400).join('\n'),
          ),
        )
        const example =
          answer.example !== undefined
            ? answer.example
            : exampleFor(state.doc, answer.schema, 0, { left: 200 }, false)
        item.append(block(doc, 'Example', showJson(example, 50_000)))
      }
      body.append(item)
    }
  }
  if (state.tryItOut) body.append(renderTryItOut(win, state, op, bodyExample))
  return body
}

/**
 * The try-it-out form of an operation (RFC §5). Nothing is sent until *Send* is clicked.
 *
 * @example
 * renderTryItOut(window, state, op, { name: 'string' })
 */
export function renderTryItOut(
  win: Window,
  state: { readonly doc: unknown; readonly maxResponseBytes: number },
  op: Operation,
  bodyExample: unknown,
): HTMLElement {
  const doc = win.document
  const section = h(doc, 'div', 'try', '')
  section.append(h(doc, 'h4', '', 'Try it'))
  section.append(
    h(
      doc,
      'p',
      'facts',
      'Sent from this page to this site with your own session: it can do exactly what you can, no more.',
    ),
  )
  const inputs: { readonly param: Parameter; readonly input: HTMLInputElement }[] = []
  for (const param of op.parameters) {
    if (param.in === 'cookie') continue
    if (param.in === 'header' && !isSendableHeader(param.name)) continue
    // Object parameters (deepObject filters, page[…]) go in "Extra query".
    if (param.in === 'query' && schemaType(derefSchema(state.doc, param.schema)) === 'object')
      continue
    const label = h(
      doc,
      'label',
      '',
      `${param.name} (${param.in}${param.required ? ', required' : ''})`,
    )
    const input = doc.createElement('input')
    input.type = 'text'
    input.autocomplete = 'off'
    input.spellcheck = false
    if (param.example !== undefined && param.example !== null)
      input.placeholder = String(
        typeof param.example === 'object' ? JSON.stringify(param.example) : param.example,
      ).slice(0, 200)
    label.append(input)
    section.append(label)
    inputs.push({ param, input })
  }
  const extraLabel = h(doc, 'label', '', 'Extra query (e.g. filter[status][eq]=paid&page[size]=10)')
  const extra = doc.createElement('input')
  extra.type = 'text'
  extra.autocomplete = 'off'
  extra.spellcheck = false
  extraLabel.append(extra)
  section.append(extraLabel)
  const method = op.method.toUpperCase()
  const takesBody =
    op.requestBody !== undefined || method === 'POST' || method === 'PUT' || method === 'PATCH'
  let textarea: HTMLTextAreaElement | undefined
  if (takesBody) {
    const bodyLabel = h(
      doc,
      'label',
      '',
      `Body (${op.requestBody?.contentType || 'application/json'})`,
    )
    textarea = doc.createElement('textarea')
    textarea.rows = 8
    textarea.spellcheck = false
    textarea.value = bodyExample === undefined ? '' : showJson(bodyExample, 50_000)
    bodyLabel.append(textarea)
    section.append(bodyLabel)
  }
  const send = h(doc, 'button', 'send', `Send ${method}`)
  send.setAttribute('type', 'button')
  const output = h(doc, 'div', 'output', '')
  output.setAttribute('aria-live', 'polite')
  section.append(send, output)

  send.addEventListener('click', () => {
    // Every failure ends as a message in the output, never as a stuck "Sending…".
    tryOut().catch(() => {
      output.replaceChildren(h(doc, 'p', 'error', 'The request could not be prepared or sent.'))
    })
  })
  const tryOut = async (): Promise<void> => {
    output.replaceChildren(h(doc, 'p', 'facts', 'Sending…'))
    const values: Record<string, string> = {}
    const query: [string, string][] = []
    const headers: [string, string][] = [['accept', 'application/json']]
    for (const { param, input } of inputs) {
      const value = input.value
      if (param.in === 'path') {
        Object.defineProperty(values, param.name, { value, enumerable: true })
      } else if (param.in === 'query') query.push([param.name, value])
      else if (param.in === 'header' && value !== '') {
        // A header value must be Latin-1 text without line breaks, or the browser refuses it.
        if (!/^[\t\x20-\x7e\x80-\xff]*$/.test(value)) {
          output.replaceChildren(
            h(
              doc,
              'p',
              'error',
              `The header "${param.name}" can only hold plain text (no line breaks).`,
            ),
          )
          return
        }
        headers.push([param.name, value])
      }
    }
    const built = buildRequestUrl(win.location.origin, op.path, values, query, extra.value)
    if (!built.ok) {
      output.replaceChildren(h(doc, 'p', 'error', built.error))
      return
    }
    let payload: string | undefined
    const raw = textarea?.value.trim() ?? ''
    if (raw !== '') {
      const contentType = op.requestBody?.contentType || 'application/json'
      if (/json/i.test(contentType)) {
        try {
          JSON.parse(raw)
        } catch {
          output.replaceChildren(h(doc, 'p', 'error', 'The body is not valid JSON.'))
          return
        }
      }
      if (new TextEncoder().encode(raw).byteLength > 1024 * 1024) {
        output.replaceChildren(h(doc, 'p', 'error', 'The body is larger than 1 MiB.'))
        return
      }
      payload = raw
      headers.push(['content-type', contentType])
    }
    const notes: string[] = []
    if (method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS') {
      const token = readCookie(doc.cookie, 'XSRF-TOKEN')
      if (token === '')
        notes.push(
          'No XSRF-TOKEN cookie: a signed-in request may be refused with 419 (sign in through the app first).',
        )
      else headers.push(['x-xsrf-token', token])
    }
    const result = await sendRequest(
      win,
      { method, url: built.url, headers, body: payload },
      state.maxResponseBytes,
    )
    const parts: HTMLElement[] = []
    for (const note of notes) parts.push(h(doc, 'p', 'facts', note))
    if (result.error !== undefined) parts.push(h(doc, 'p', 'error', result.error))
    else if (result.redirected)
      parts.push(
        h(
          doc,
          'p',
          'error',
          `The API answered with a redirect (${result.status || 'opaque'}); not followed.`,
        ),
      )
    else {
      parts.push(
        h(
          doc,
          'p',
          result.status >= 400 ? 'status-bad' : 'status-ok',
          `${result.status} ${result.statusText} · ${result.ms} ms`,
        ),
      )
      parts.push(
        block(
          doc,
          'Response headers',
          result.headers.map(([name, value]) => `${name}: ${value}`).join('\n'),
        ),
      )
      parts.push(
        block(
          doc,
          result.truncated ? 'Response body (cut at maxResponseBytes)' : 'Response body',
          formatBody(result.body),
        ),
      )
    }
    output.replaceChildren(...parts)
  }
  return section
}

/**
 * The page's entry point: read the settings from `<body data-…>`, load the document and the
 * manifest, and render the operations.
 *
 * @example
 * await explorerMain(window)
 */
export async function explorerMain(win: Window): Promise<void> {
  const doc = win.document
  const data = doc.body.dataset
  const status = doc.getElementById('status')
  const notices = doc.getElementById('notices')
  const list = doc.getElementById('operations')
  const filter = doc.getElementById('filter')
  if (status === null || notices === null || list === null || filter?.tagName !== 'INPUT') return
  const search = filter as HTMLInputElement
  const say = (message: string, bad: boolean): void => {
    status.textContent = message
    status.className = bad ? 'status error' : 'status'
  }
  const notice = (message: string): void => {
    notices.append(h(doc, 'p', 'notice', message))
  }
  const source = data['source'] === 'routes' ? 'routes' : 'openapi'
  const specUrl = data['spec'] ?? ''
  const manifestUrl = data['manifest'] ?? ''
  const maxSpec = Number(data['maxSpec'])
  const maxResponse = Number(data['maxResponse'])
  if (
    !specUrl.startsWith('/') ||
    specUrl.startsWith('//') ||
    !(maxSpec > 0) ||
    !(maxResponse > 0)
  ) {
    say('The page is misconfigured (data attributes).', true)
    return
  }

  const loaded = await fetchJson(win, specUrl, maxSpec)
  if (!loaded.ok) {
    say(
      `${loaded.error}${source === 'openapi' && loaded.status === 404 ? ' Set source to "routes" (or "auto") in config/api-explorer.ts to build one from the route table.' : ''}`,
      true,
    )
    return
  }
  const spec = loaded.value
  const version = own(spec, 'openapi')
  if (typeof version !== 'string' || !version.startsWith('3.') || !isRecord(own(spec, 'paths'))) {
    say(`${specUrl} is not an OpenAPI 3 document.`, true)
    return
  }
  const manifestLoad =
    manifestUrl.startsWith('/') && !manifestUrl.startsWith('//')
      ? await fetchJson(win, manifestUrl, 2 * 1024 * 1024)
      : { ok: false as const, error: '', status: 0 }
  const manifest = manifestLoad.ok && isRecord(manifestLoad.value) ? manifestLoad.value : undefined

  const collected = collectOperations(spec, 2000)
  const title = text(own(spec, 'info'), 'title', 200)
  if (title !== '') {
    const heading = doc.getElementById('title')
    if (heading !== null) heading.textContent = `${title} · API explorer`
  }
  if (source === 'routes')
    notice(
      'Built from the route table: methods, paths and path parameters. Request and response bodies are not described (the framework does not generate an OpenAPI document for this app yet); resource routes show their fields from the manifest.',
    )
  const shown: Operation[] = []
  let hidden = 0
  let unchecked = 0
  for (const op of collected.operations) {
    const verdict = visibility(op, manifest)
    if (verdict === 'hidden') hidden++
    else {
      if (verdict === 'unchecked') unchecked++
      shown.push(op)
    }
  }
  if (manifest === undefined)
    notice(
      'The manifest could not be loaded, so every operation in the document is listed. The API still checks every call you send.',
    )
  else
    notice(
      `${hidden} operation(s) your account can't use are hidden. ${unchecked} operation(s) marked "not checked" are listed because the document lists every operation; the API still checks every call you send.`,
    )
  if (collected.truncated > 0)
    notice(`Only the first 2000 operations are listed; ${collected.truncated} more are left out.`)

  const state = {
    doc: spec,
    manifest,
    source,
    tryItOut: data['try'] === 'on',
    maxResponseBytes: maxResponse,
  }
  const searchText = new Map<HTMLElement, string>()
  const groups = new Map<string, HTMLElement>()
  for (const op of shown) {
    let group = groups.get(op.tag)
    if (group === undefined) {
      group = h(doc, 'section', 'group', '')
      group.append(h(doc, 'h2', '', op.tag))
      groups.set(op.tag, group)
      list.append(group)
    }
    const details = doc.createElement('details')
    details.className = 'op'
    const summary = doc.createElement('summary')
    summary.append(
      h(
        doc,
        'span',
        `method m-${['get', 'post', 'put', 'patch', 'delete'].includes(op.method) ? op.method : 'other'}`,
        op.method.toUpperCase(),
      ),
      h(doc, 'code', 'path', op.path),
      h(doc, 'span', 'summary', op.summary),
    )
    if (op.deprecated) summary.append(h(doc, 'span', 'badge', 'deprecated'))
    if (manifest !== undefined && op.resource === undefined)
      summary.append(h(doc, 'span', 'badge', 'not checked'))
    details.append(summary)
    let built = false
    details.addEventListener('toggle', () => {
      if (!details.open || built) return
      built = true
      details.append(renderOperationBody(win, state, op))
    })
    group.append(details)
    searchText.set(
      details,
      `${op.method} ${op.path} ${op.summary} ${op.operationId} ${op.tag}`.toLowerCase(),
    )
  }
  search.addEventListener('input', () => {
    const wanted = search.value.trim().toLowerCase()
    for (const [details, haystack] of searchText)
      details.hidden = wanted !== '' && !haystack.includes(wanted)
  })
  say(shown.length === 0 ? 'No operations to show.' : `${shown.length} operation(s).`, false)
}

/**
 * The functions the served script is made of, in order ({@link explorerMain} last).
 *
 * @example
 * CLIENT_FUNCTIONS.length > 0 // true
 */
export const CLIENT_FUNCTIONS: readonly ((...args: never[]) => unknown)[] = Object.freeze([
  isRecord,
  own,
  text,
  resolveRef,
  walkPointer,
  derefSchema,
  schemaType,
  exampleFor,
  outlineSchema,
  collectParameters,
  collectOperations,
  resourceRefOf,
  manifestResource,
  visibility,
  manifestRecordSchema,
  buildRequestUrl,
  isSendableHeader,
  readCookie,
  formatBody,
  showJson,
  readBounded,
  fetchJson,
  sendRequest,
  h,
  block,
  renderOperationBody,
  renderTryItOut,
  explorerMain,
])

/**
 * The served script: the functions' source text inside one strict-mode function scope (nothing
 * leaks to `window`), then `explorerMain(window)` once the document is parsed (the tag is
 * `defer`).
 *
 * @example
 * clientScript().includes('explorerMain(window)') // true
 */
export function clientScript(): string {
  const body = CLIENT_FUNCTIONS.map((fn) => fn.toString()).join('\n\n')
  return `(function () {\n'use strict';\n${body}\n\nvoid explorerMain(window);\n})();\n`
}
