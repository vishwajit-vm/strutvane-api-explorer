# RFC (draft): `@strutvane/api-explorer` 0.1, an interactive API explorer

- **Status:** Draft, written before the 0.1 implementation (branch `feat/api-explorer-0.1`). The coordinator ports it to the hub as the next free RFC number.
- **Created:** 2026-12-13
- **Affects:** new add-on `@strutvane/api-explorer` only. No framework change; the framework gaps it found are in §9.
- **Blueprint:** hub `docs/research/2026-11-14-package-checklist.md` #26 ("interactive OpenAPI explorer with try-it-out"); catalogue `docs/research/2026-11-14-package-catalogue-v2.md` §26 (security line: "off in production unless enabled; try-it-out uses the viewer's own credentials, same-origin only; no server-side proxy (SSRF)").
- **Related:** ADR-0011 (OpenAPI from the resource registry), ADR-0019 (the framework's script-free `/docs` page), ADR-0014 (the manifest), RFC-0003 (problem codes), RFC-0010 (draft, hub PR #18: API versions, and §7 "OpenAPI first on the v2 path"), RFC-0012 (inspector: the access rules reused here), integration map §2–6.

## 1. Summary

A page at `/_strutvane/api-explorer` that lists the app's API operations (method, path, parameters, request and response schemas, examples) and lets a developer **try an operation from the browser with their own session**. It is a developer tool, so it is **off** unless switched on, **refused in production** unless explicitly overridden, and **closed** to everyone the app's gate doesn't admit (on your own machine, *local mode* opens it without signing in, exactly as in the inspector).

```text
# .env (local)
API_EXPLORER_ENABLED=true
# then open http://localhost:3000/_strutvane/api-explorer
```

## 2. What the framework offers today (checked 2026-12-13 against `@strutvane/framework` 0.4.2, tag `v0.4.2`)

| Path | OpenAPI document | Notes |
|---|---|---|
| `createHttpApp(app, …)` (`src/http/create-http-app.ts`; also `bootRuntime` in `src/runtime/boot.ts`) | **Yes:** `GET /openapi.json` and the script-free `GET /docs`, built by `buildOpenApiDocument` from the `@hono/zod-openapi` registry. Visible to everyone with `APP_ENV=local`, to identified callers elsewhere, or off (`openapi: false`) | Operations carry `x-strutvane-resource`, `x-strutvane-action`, `x-strutvane-permission`; schemas carry `x-strutvane-field` |
| The v2 `Application` (`Application.configure(…).withRouting(…)`, what `npm create strutvane` apps use) | **No.** Nothing serves `/openapi.json` or `/docs`; RFC-0010 §7 confirms it and makes a v2 generator its own future RFC + ADR | The route table is public (`app.routes`: methods, URI template, name, middleware, `resourceAction`), and the per-actor manifest is served at `/.well-known/strutvane.json` |

There is **no container token or hook** that hands the OpenAPI document (or the HTTP app that holds it) to a service provider, so an add-on can't read the document on the server.

So 0.1 reads the API description from one of two **sources**, chosen per app:

- **`openapi`:** an OpenAPI 3.x document the app serves on its own origin (default `/openapi.json`). The page's script fetches it **in the browser, with the user's session**, under whatever rule the app applies to that path. This is the framework's document on `createHttpApp` apps today, and it is the source every app will use once the v2 generator (RFC-0010 §7) ships.
- **`routes`:** for v2 apps that serve no document, the explorer builds a **minimal OpenAPI 3.1 document from the app's route table** on the server (paths, methods, path parameters, route names, middleware), and the page adds field schemas and examples for resource routes from the per-actor manifest. It describes no other request or response bodies, and says so on the page.
- **`auto`** (default): `openapi` when the route table has a `GET` route at `specPath`, or when the app has no route table (a `createHttpApp` app); `routes` otherwise.

The explorer never rebuilds the framework's document itself (that would be a second generator that can drift) and never fetches anything server-side.

## 3. Scope of 0.1

- The page: operations grouped by tag, a filter box, each operation expandable to its description, parameters, request body (schema outline + generated example), responses (status, description, schema outline, example), and a try-it-out form.
- **Try-it-out** (§5): path, query and header parameters, a JSON body, *Send*; shows status, time, selected response headers and the body as text.
- **Hiding what the actor can't call** (§6), where the app tells us.
- `GET {path}/openapi.json`: the explorer's own document (the `routes` source) behind the same gate. With the `openapi` source the document stays where the app serves it.
- Installer (`node strut add api-explorer`), provider, config, README.

**Not in 0.1:** code samples (curl / fetch), bearer-token try-it-out (pasting a token into a page is a credential-handling surface; the session is enough for developers), API version diffs (needs RFC-0010), an admin-panel screen (RFC-0016 is framework 0.5), Markdown rendering of descriptions (everything is plain text, §7), YAML documents, external `$ref`s.

## 4. Switching it on, and who may see it

`config/api-explorer.ts` (written by the installer) reads `API_EXPLORER_ENABLED` (default `false`) and `API_EXPLORER_ALLOW_PRODUCTION` (default `false`). The activation table is the inspector's (RFC-0012 §3): on only in `local`, `development`, `testing` or `staging` (compared trimmed and case-insensitively; anything else counts as production), or anywhere with the explicit override, which logs a warning at boot. An invalid config fails the boot only when it sets `enabled: true`; otherwise the explorer stays off with one warning.

**Access** (`src/access.ts`, the inspector's rules, kept identical on purpose):

1. A browser request from another site (`Sec-Fetch-Site` other than `same-origin` / `none`, or an `Origin` header whose host and port aren't the `Host` header's; `null` and malformed origins count as foreign) is refused in every mode. The `Origin` rule covers browsers without fetch metadata, where the app's CORS headers would otherwise let a trusted cross-origin page read the explorer.
2. If the app bound a gate (`ApiExplorerGateToken`), the gate decides; only `true` admits; a gate that throws denies. `permissionGate()` is the usual one: a signed-in actor whom the app's `PermissionProvider` grants **`api-explorer.view` exactly** (a wildcard that reaches it, such as `*` or `api-explorer.*`, doesn't count: the gate probes a random action on `api-explorer`, and `view` on a random resource, and refuses when the first is allowed, or the second is allowed without a full `*`; an `admin` with `*` gets in with the exact grant once `api-explorer` is in auth's `wildcardExclude`, #11). Like the inspector it admits platform actors only, unless the app passes `permissionGate({ tenants: true })` (an integrator on a customer's team): the explorer shows no tenant's data and every call runs as the actor, but the route list is the whole app's, which a developer tool shows to the app's own people first.
3. With no gate the explorer is closed, except in **local mode**, which needs all of: `APP_ENV=local` and `local: true`; no trusted proxies (`TRUST_PROXY` 0); no forwarding headers (`Forwarded`, `X-Forwarded-For`, `-Host`, `-Proto`, `X-Real-IP`, `Via`); a loopback client address; a loopback host in the request URL **and in the `Host` header** (a reverse proxy or tunnel on the same machine connects from loopback but forwards a public `Host`; a missing `Host` denies); and an `APP_URL` that is unset or loopback. An app whose `APP_URL` names another host is reached under that name, most likely through a proxy or tunnel, so local mode is switched off at boot (one warning) and only a gate opens the explorer. *Stricter than the inspector, which only warns.* A proxy or tunnel on the same machine that presents itself exactly like a local browser can't be told apart at the HTTP level; local mode is for your own machine only (README).
4. A caller who isn't admitted gets **the app's own 404**: the hook doesn't answer, so a hidden explorer can't be told from a path that doesn't exist.

Only `GET` and `HEAD` are served; anything else, once admitted, is `405 api_explorer_method_not_allowed`. The explorer has no state-changing endpoint of its own, so it needs no CSRF token of its own. Its `path` may not equal, cover or sit inside `apiPrefix`, `specPath` or `manifestPath` (it answers everything under its path for admitted callers, so a careless setting must not shadow the API).

## 5. Try-it-out: never more than the user can do

The request is sent **by the browser, from the page, to the page's own origin**, with the user's own cookie session. There is no server-side proxy (no SSRF surface), and the explorer adds no credential: the framework authenticates and authorizes every call exactly as it would one from `@strutvane/ui`.

- **Same origin only, three times over:** the URL is built from the operation's path template with every path parameter `encodeURIComponent`-encoded; `.` and `..` values are refused (the URL parser would collapse them); the built URL must have the page's origin and exactly the expected path (no normalisation happened); `fetch` runs with `mode: 'same-origin'` (the browser refuses any other origin); and the page CSP has `connect-src 'self'`. The document's `servers` are ignored.
- **No redirects followed:** `redirect: 'manual'`; a 3xx is shown as "redirect not followed", so a route that redirects can't send the request (or the user) elsewhere.
- **CSRF:** unsafe methods (`POST`, `PUT`, `PATCH`, `DELETE`) send the framework's token from the `XSRF-TOKEN` cookie in `X-XSRF-TOKEN`, the way `@strutvane/ui` does; the framework checks it (and the `Origin`) as for any request. The explorer never turns the check off and never sends `X-HTTP-Method-Override`.
- **Only methods from the document**, from a fixed allow-list (`GET`, `HEAD`, `POST`, `PUT`, `PATCH`, `DELETE`, `OPTIONS`). Header parameters from the document are sent only when their name is a valid token and not one the page must control (`cookie`, `authorization`, `host`, `origin`, `x-xsrf-token`, `x-csrf-token`, `x-http-method-override`, `content-length`, …).
- `credentials: 'same-origin'`, `cache: 'no-store'`, `referrerPolicy: 'same-origin'` (not `no-referrer`: with it, browsers send `Origin: null` on unsafe same-origin requests, which the framework's CSRF check refuses; `same-origin` sends the real `Origin` and the explorer's own URL as `Referer`, to this site only), a 30-second timeout, request bodies cut off at 1 MiB, response bodies read up to `maxResponseBytes` (default 1 MiB) and shown as text.
- Nothing is sent without a click: the page never reads its own URL's query or fragment to pre-fill or send anything, so a link can't make a victim's browser send a request through the explorer.

## 6. Hiding operations the actor can't call

Hiding is a convenience, not a control: the API decides every call. The page fetches the manifest (`/.well-known/strutvane.json`), which the framework builds **per actor** from the same policies the API uses, and:

- an operation that names a resource and an action (`openapi` source: `x-strutvane-resource` + `x-strutvane-action`; `routes` source: the explorer's `x-strutvane-resource-path` + `x-strutvane-resource-action`) is **hidden** when the manifest leaves the resource out or its capability for the action is `false`;
- every other operation (custom routes, nested resources, operations of a document without those extensions) is shown with the label **"not checked"**, and the page's banner says that the document lists every operation and the API still checks each call;
- when the manifest can't be loaded, nothing is hidden and the banner says so.

Resources the manifest leaves out for other reasons (pivot tables) are hidden too: hiding errs on the side of showing less.

## 7. Rendering: text only, under a strict CSP

- The page is a shell with **no inline script and no inline style**. One script and one stylesheet are served from `{path}/assets/`, each `<script>`/`<link>` carrying a per-response nonce. The script is written in TypeScript (`src/client/explorer.ts`, type-checked and unit-tested) and turned into a **string literal at build time** (the text of its functions, `scripts/client-text-plugin.mjs`), so an app that bundles or minifies its server can't rename or wrap it; the CI checks the built package, also re-bundled with minification and `keepNames`. Page CSP: `default-src 'none'; script-src 'nonce-…'; style-src 'nonce-…'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; require-trusted-types-for 'script'; trusted-types 'none'`. Trusted Types means a browser that supports it throws on any HTML-string sink, even if a bug tried one.
- Everything from the document, the manifest and responses is put on the page with `textContent`, never `innerHTML` / `insertAdjacentHTML` / `outerHTML` / `document.write` / `eval` / `new Function` (a test scans the served script); no link is built from document text; element ids come from counters, never from the document. Descriptions are plain text (Markdown is not rendered).
- Values the script needs (paths, limits, the source) reach it through escaped `data-` attributes.
- Every answer: `nosniff`, `no-referrer`, `cache-control: no-store`, `X-Frame-Options: DENY`, `Cross-Origin-Resource-Policy: same-origin`, `Cross-Origin-Opener-Policy: same-origin`, `X-Robots-Tag: noindex, nofollow`.

**Bounds** (a large or hostile document must not hang the tab): the document is read up to `maxSpecBytes` (default 5 MiB, at most 50 MiB) and refused above it; at most 2,000 operations are listed (the rest counted); `$ref`s are local only (`#/…`), resolved with a cycle guard and a depth limit (8); generated examples stop at depth 6 and 200 properties; descriptions are cut at 10,000 characters on screen. On the server, the `routes` document is built once per process from at most 5,000 routes.

### Why a minimal UI, not a vendored one

Checked with `npm view` on 2026-12-13:

| Package | Version | License | Unpacked size | Notes |
|---|---|---|---|---|
| `swagger-ui-dist` | 5.36.0 | Apache-2.0 | 13.4 MB | depends on `@scarf/scarf` (install-time telemetry; its install script would need an `allowScripts` entry) |
| `@scalar/api-reference` | 1.88.0 | MIT | 54.7 MB | Vue app, 20+ dependencies |
| `rapidoc` | 15.0.0 | MIT | 2.3 MB | web component |
| `redoc` | 3.3.0 | MIT | 4.5 MB | free version has no try-it-out |
| `@stoplight/elements` | 9.0.30 | Apache-2.0 | 2.8 MB | React app, 12 dependencies incl. `@scarf/scarf` |
| `openapi-explorer` | 2.4.838 | Apache-2.0 | 1.5 MB | lit, `marked`, 16 dependencies |

All of them render descriptions as Markdown → HTML (so a sanitizer sits between app text and the DOM) and let the user aim try-it-out at the document's `servers` or any URL *(general behaviour, unverified per version)*; several pull in telemetry or a framework runtime, and their size dwarfs this package. Our needs are narrow: text-only rendering, same-origin-only requests, a nonce + Trusted Types CSP, and no runtime dependency. A dependency-free script of a few hundred lines, tested in jsdom, is easier to audit than any of them. The trade-off: fewer features (no Markdown, no code samples, a plain look), which 0.1 accepts.

## 8. Connections used (integration map)

- **Hooks:** `http.onRequest` (handler `api-explorer.serve`, after `auth.identity`) answers admitted requests under `path`; not admitted → no answer (app 404).
- **Container tokens:** `HooksToken`, `LoggerToken`, `PermissionProviderToken` (when bound, for `permissionGate`), the explorer's own `ApiExplorerGateToken`.
- **HTTP + manifest:** the page reads `/.well-known/strutvane.json` and (with the `openapi` source) the app's document, in the browser.
- **Installer:** `config/api-explorer.ts`, the two env keys, the provider in `bootstrap/providers.ts`, `apiExplorer` in `config/index.ts`.
- Reads `app.routes` (public, documented on `Application`) for the `routes` source. No other package is imported.

## 9. Framework gaps found

1. **No OpenAPI document on the v2 `Application`** (RFC-0010 §7, item B). Until it exists, v2 apps get the `routes` source: no request/response schemas except manifest fields.
2. **No seam to read the OpenAPI document server-side** (`OpenApiDocumentToken` or an `openapi.build` hook, RFC-0010 open question 8). With one, the explorer could filter the document per actor on the server and serve it behind its own gate instead of relying on the app's rule for `/openapi.json`.
3. **No public API base path** (`ApiRoutingToken` in RFC-0010 §A): the `routes` source needs `apiPrefix` in `config/api-explorer.ts` to match `withRouting({ apiPrefix })`.
4. **Routes answered by hooks** (`/api/auth/*`) are not in the route table, so the `routes` source can't list them.
5. **No public non-model ability check** for v2 apps (a `Gate.allows(user, 'viewApiExplorer')`): `permissionGate` relies on a bound `PermissionProvider`, like the inspector's.

## 10. Threat model

| Threat | Mitigation | Test |
|---|---|---|
| The explorer reachable in production by mistake | Off by default; production refused without the override; boot warning with it | activation tests; app booted with `APP_ENV=production` answers 404 |
| A guest or another user opens it | Deny by default; exact-grant `permissionGate`; hidden = app 404 | access matrix through the app |
| Local mode reached through a reverse proxy, tunnel or forwarding header | `TRUST_PROXY` 0, no forwarding headers, loopback peer, loopback URL host and `Host` header, loopback (or no) `APP_URL`; residual: a same-machine proxy that looks exactly like a local browser (documented: local mode is for your own machine) | forwarded / proxied / public-`Host` / missing-`Host` requests hidden |
| A cross-site page reads the explorer or its document | `Sec-Fetch-Site` and `Origin` checks; `CORP: same-origin` | cross-site request hidden; foreign/`null` `Origin` refused |
| Clickjacking | `frame-ancestors 'none'`, `X-Frame-Options: DENY` | header test |
| XSS through document text (descriptions, examples, enum values, names) or response bodies | `textContent` only; nonce CSP; Trusted Types; no links or ids from document text; sink scan of the served script | payloads in every rendered field stay text in jsdom |
| Try-it-out sent cross-origin or redirected (open redirect) | path-only URL building, exact-path check, `mode: 'same-origin'`, `redirect: 'manual'`, `connect-src 'self'`, `servers` ignored | `//evil`, absolute URLs, `..` values, encoded slashes, 3xx answers |
| CSRF through the explorer | No state-changing endpoint of its own; nothing auto-sent from the URL; the framework's token check applies to try-it-out | no-auto-send test; unsafe call without the cookie token → app's 419 |
| Privilege escalation through try-it-out | Requests carry only the user's own session; no proxy, no stored credentials | by construction; documented |
| Oversized or hostile document (huge, deep, cyclic `$ref`) | byte cap, operation cap, ref depth and cycle guard, example bounds | oversized and cyclic documents in jsdom |
| Route table leaks to the wrong people | the `routes` document is served only to admitted callers | hidden-path tests for `{path}/openapi.json` |
