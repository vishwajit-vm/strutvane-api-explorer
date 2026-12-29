/**
 * The `routes` source document: which routes are listed, path templates, parameters, resource
 * marks, operation ids, bounds, and the route table of a real booted app.
 */
import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  buildRoutesDocument,
  openApiPath,
  type RouteInfo,
  resourcePath,
  templateName,
} from '../src/document/routes.ts'
import { readRoutes } from '../src/provider.ts'
import { explorerApp } from './helpers/app.ts'

type Doc = {
  openapi: string
  info: { title: string }
  paths: Record<string, Record<string, Record<string, unknown>>>
  'x-strutvane-api-explorer': { source: string; truncated: number }
}

const build = (routes: readonly RouteInfo[], apiPrefix = '/api', maxRoutes?: number): Doc =>
  buildRoutesDocument(routes, {
    title: 'Shop',
    apiPrefix,
    ...(maxRoutes === undefined ? {} : { maxRoutes }),
  }) as Doc

const CUSTOMERS: readonly RouteInfo[] = [
  {
    methods: ['GET', 'HEAD'],
    uri: '/api/customers',
    name: 'customers.index',
    middleware: ['api', 'auth'],
    parameters: [],
    resourceAction: 'index',
  },
  { methods: ['POST'], uri: '/api/customers', name: 'customers.store', resourceAction: 'store' },
  {
    methods: ['GET', 'HEAD'],
    uri: '/api/customers/{customer}',
    name: 'customers.show',
    parameters: [{ name: 'customer' }],
    resourceAction: 'show',
  },
  {
    methods: ['PUT', 'PATCH'],
    uri: '/api/customers/{customer}',
    name: 'customers.update',
    resourceAction: 'update',
  },
  {
    methods: ['DELETE'],
    uri: '/api/customers/{customer}',
    name: 'customers.destroy',
    resourceAction: 'destroy',
  },
]

describe('buildRoutesDocument', () => {
  it('lists API routes as OpenAPI 3.1 operations with resource marks', () => {
    const doc = build(CUSTOMERS)
    expect(doc.openapi).toBe('3.1.0')
    expect(doc.info.title).toBe('Shop')
    expect(Object.keys(doc.paths)).toEqual(['/api/customers', '/api/customers/{customer}'])
    expect(Object.keys(doc.paths['/api/customers'] ?? {})).toEqual(['get', 'post'])
    expect(Object.keys(doc.paths['/api/customers/{customer}'] ?? {})).toEqual([
      'get',
      'put',
      'patch',
      'delete',
    ])
    expect(doc.paths['/api/customers']?.['get']).toMatchObject({
      operationId: 'customers.index.get',
      summary: 'customers.index',
      tags: ['customers'],
      'x-strutvane-route-name': 'customers.index',
      'x-strutvane-middleware': ['api', 'auth'],
      'x-strutvane-resource-path': 'customers',
      'x-strutvane-resource-action': 'index',
    })
    expect(doc.paths['/api/customers/{customer}']?.['delete']).toMatchObject({
      parameters: [{ name: 'customer', in: 'path', required: true, schema: { type: 'string' } }],
      'x-strutvane-resource-action': 'destroy',
      'x-strutvane-resource-path': 'customers',
    })
    expect(doc['x-strutvane-api-explorer']).toEqual({ source: 'routes', truncated: 0 })
  })

  it('leaves out routes outside the prefix and fallbacks; "/" lists everything', () => {
    const routes: RouteInfo[] = [
      ...CUSTOMERS,
      { methods: ['GET'], uri: '/about' },
      { methods: ['GET'], uri: '/apiary' },
      { methods: ['GET'], uri: '/api' },
      { methods: ['GET'], uri: '/{any}', fallback: true },
    ]
    expect(Object.keys(build(routes).paths)).toEqual([
      '/api/customers',
      '/api/customers/{customer}',
      '/api',
    ])
    expect(Object.keys(build(routes, '/').paths)).toContain('/about')
    expect(Object.keys(build(routes, '/').paths)).not.toContain('/{any}')
  })

  it('keeps HEAD only for HEAD-only routes, and ignores unknown methods', () => {
    const doc = build([
      { methods: ['HEAD'], uri: '/api/ping' },
      { methods: ['TRACE', 'CONNECT'], uri: '/api/odd' },
    ])
    expect(Object.keys(doc.paths['/api/ping'] ?? {})).toEqual(['head'])
    expect(doc.paths['/api/odd']).toBeUndefined()
  })

  it('makes operation ids unique and safe, with a fallback for unnamed routes', () => {
    const doc = build([
      { methods: ['GET'], uri: '/api/a', name: 'x y<script>' },
      { methods: ['GET'], uri: '/api/b', name: 'x y<script>' },
      { methods: ['GET'], uri: '/api/c/{id}' },
    ])
    expect(doc.paths['/api/a']?.['get']?.['operationId']).toBe('x_y_script_.get')
    expect(doc.paths['/api/b']?.['get']?.['operationId']).toBe('x_y_script_.get_2')
    expect(doc.paths['/api/c/{id}']?.['get']).toMatchObject({
      operationId: 'get_api_c_id_',
      summary: 'GET /api/c/{id}',
      tags: ['c'],
    })
  })

  it('does not mark nested or odd resource routes (the manifest has no entry for them)', () => {
    const doc = build([
      {
        methods: ['GET'],
        uri: '/api/posts/{post}/comments',
        resourceAction: 'index',
      },
      { methods: ['GET'], uri: '/api/posts/{post}', resourceAction: 'edit' },
    ])
    expect(doc.paths['/api/posts/{post}/comments']?.['get']?.['x-strutvane-resource-path']).toBe(
      undefined,
    )
    expect(doc.paths['/api/posts/{post}']?.['get']?.['x-strutvane-resource-action']).toBe(undefined)
  })

  it('reads at most maxRoutes routes and counts the rest', () => {
    const routes = Array.from({ length: 12 }, (_, i) => ({ methods: ['GET'], uri: `/api/r${i}` }))
    const doc = build(routes, '/api', 5)
    expect(Object.keys(doc.paths)).toHaveLength(5)
    expect(doc['x-strutvane-api-explorer'].truncated).toBe(7)
  })

  it('is deterministic and never throws on arbitrary route URIs (property)', async () => {
    await fc.assert(
      fc.property(
        fc.array(
          fc.record({
            methods: fc.subarray(['GET', 'POST', 'PATCH', 'DELETE', 'HEAD']),
            uri: fc.string({ maxLength: 40 }).map((s) => `/api/${s}`),
            name: fc.option(fc.string({ maxLength: 20 }), { nil: undefined }),
          }),
          { maxLength: 20 },
        ),
        (routes) => {
          const a = JSON.stringify(build(routes))
          expect(JSON.stringify(build(routes))).toBe(a)
        },
      ),
    )
  })
})

describe('helpers', () => {
  it.each([
    ['post', 'post'],
    ['post:slug', 'post'],
    ['id?', 'id'],
  ])('templateName(%s) = %s', (inner, expected) => {
    expect(templateName(inner)).toBe(expected)
  })

  it('openApiPath keeps only placeholder names', () => {
    expect(openApiPath('/api/posts/{post:slug}/c/{id?}')).toBe('/api/posts/{post}/c/{id}')
  })

  it.each([
    ['/api/customers', '/api', 'index', 'customers'],
    ['/api/customers', '/api', 'store', 'customers'],
    ['/api/customers/{customer}', '/api', 'show', 'customers'],
    ['/customers/{c}', '/', 'update', 'customers'],
    ['/api/customers/x', '/api', 'show', undefined],
    ['/api/{tenant}/customers', '/api', 'index', undefined],
    ['/web/customers', '/api', 'index', undefined],
    ['/api/', '/api', 'index', undefined],
    ['/api/a/b', '/api', 'index', undefined],
  ])('resourcePath(%s, %s, %s) = %s', (uri, prefix, action, expected) => {
    expect(resourcePath(uri, prefix, action)).toBe(expected)
  })
})

describe('a real route table', () => {
  it('is read from app.routes after boot', async () => {
    const fixture = await explorerApp({
      api: (router) => {
        router.get('/orders/{order}', () => Response.json({}))
      },
    })
    const routes = readRoutes(fixture.app)
    expect(routes?.some((route) => route.uri === '/api/orders/{order}')).toBe(true)
    const doc = build(routes ?? [])
    expect(doc.paths['/api/orders/{order}']?.['get']?.['parameters']).toEqual([
      { name: 'order', in: 'path', required: true, schema: { type: 'string' } },
    ])
  })
})
