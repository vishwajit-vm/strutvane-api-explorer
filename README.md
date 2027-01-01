# @strutvane/api-explorer

> **Status: 0.1 in development** (branch `feat/api-explorer-0.1`, not on npm yet).

**Interactive API explorer** for [Strutvane](https://github.com/vishwajit-vm/strutvane) apps: a page that lists your API's operations (parameters, request and response schemas, generated examples) and lets you **try them from the browser with your own session**.

| | |
|---|---|
| Package | `@strutvane/api-explorer` |
| Needs | `@strutvane/framework` `^0.4.0 || ^0.5.0 || ^0.6.0 || ^0.7.0 || ^0.8.0` (peer; tested on 0.8.0). No database |
| Design | [`RFC.md`](./RFC.md) |
| License | MIT © Vishwajit Mall |

## Safe by default

- **Off** unless `API_EXPLORER_ENABLED=true`.
- **Refuses production:** it runs only when `APP_ENV` is `local`, `development`, `testing` or `staging`. Anywhere else (`production`, but also `prod`, `live` or a typo) it stays off and logs a warning, unless `API_EXPLORER_ALLOW_PRODUCTION=true` is set as well.
- **Closed:** nobody can open it until your app binds a gate, except on your own machine (*local mode*): `APP_ENV=local`, a direct loopback connection, a loopback `Host` header (`localhost`, `127.0.0.1`, `[::1]`, any port; a request without `Host` is refused), no trusted proxies (`TRUST_PROXY` 0), no forwarding headers (`Forwarded`, `X-Forwarded-*`, `X-Real-IP`, `Via`), and an `APP_URL` that is unset or loopback (any other `APP_URL` switches local mode off, with a warning at boot). Browser requests from another site (`Sec-Fetch-Site`, or an `Origin` that isn't the host asked for) are refused in every mode. A caller who isn't allowed gets your app's normal 404.

> **Never use local mode behind a reverse proxy or a tunnel** (nginx, Caddy, ngrok, Cloudflare Tunnel, a forwarded dev-container port): to the app, such a proxy is a loopback client, and one that presents itself like a local browser can't be told apart from one. Local mode is meant for a browser on the same machine only. Anywhere else, set `local: false` and bind a gate.

- **Try-it-out can never do more than you can.** Requests are sent by your browser, from the page, to the page's own origin, with your own session; there is no server-side proxy. The URL is built from the operation's path with every value encoded, `.`/`..` values are refused, and the browser is told `mode: 'same-origin'` (plus a `connect-src 'self'` CSP), so nothing goes to another site, whatever the document's `servers` say. Redirects are shown, never followed. Unsafe methods send the framework's CSRF token (`X-XSRF-TOKEN` from the `XSRF-TOKEN` cookie) and the page's real `Origin`, like `@strutvane/ui`, so the framework's CSRF check passes for you and nobody else. Nothing is sent until you click **Send**.
- **Text only.** Every name, description, example and response is shown as text, never as HTML (no Markdown either). The page has no inline script or style and runs under a nonce CSP with Trusted Types enforced; nothing is loaded from a CDN.
- **Bounded:** documents up to `maxSpecBytes` (5 MiB), at most 2,000 operations, responses up to `maxResponseBytes` (1 MiB); `$ref`s are local only, with cycle and depth limits.

## Install

```bash
node strut add api-explorer
```

(`node strut install:api-explorer` from framework 0.5.) The installer writes `config/api-explorer.ts`, adds `API_EXPLORER_ENABLED=false` and `API_EXPLORER_ALLOW_PRODUCTION=false` to `.env` and `.env.example`, and lists the provider in `bootstrap/providers.ts` and the config in `config/index.ts`. Installing never switches it on.

On your machine:

```text
# .env
APP_ENV=local
API_EXPLORER_ENABLED=true
```

Then open `http://localhost:3000/_strutvane/api-explorer`.

## Who may open it (staging, shared servers)

Bind a gate in a service provider. `permissionGate()` admits a signed-in platform actor whom your `PermissionProvider` grants **exactly** `api-explorer.view` (a wildcard such as `*` or `api-explorer.*` does not count, so admins don't get it by accident):

```ts
// app/providers/app.provider.ts
import { ApiExplorerGateToken, permissionGate } from '@strutvane/api-explorer/provider'

export class AppServiceProvider extends ServiceProvider {
  override register(app: Application): void {
    app.container.value(ApiExplorerGateToken, permissionGate())
    // Tenant users too (an integrator on a customer's team):
    // app.container.value(ApiExplorerGateToken, permissionGate({ tenants: true }))
  }
}
```

**Letting an `admin` with `*` in.** The generated `admin` role holds `*`. Grant it the permission and keep `*` away from the explorer with `@strutvane/auth`'s `wildcardExclude`:

```ts
// config/auth.ts
roles: {
  admin: { scope: 'global', permissions: ['*', 'api-explorer.view', /* … */] },
},
wildcardExclude: [/* … */, 'api-explorer'],
```

**A wildcard that reaches the explorer doesn't count, even next to the exact grant.** `permissionGate()` can't ask your `PermissionProvider` *how* a permission was granted, only *whether* it is. So besides `api-explorer.view`, it asks for permissions nobody is ever granted by name:

- a random action on `api-explorer`: allowed means `*` or `api-explorer.*` reaches the explorer, and the gate refuses;
- `view` on a random resource: allowed means an action wildcard such as `*.view` (or a full `*`) is held. With a full `*` that the first probe showed doesn't reach `api-explorer` (it is in `wildcardExclude`), the exact grant decides. Otherwise `*.view` may be what grants it, and the gate refuses.

When the gate refuses an actor who is allowed `api-explorer.view` only in a way it can't tell from a wildcard, the visitor gets your app's 404 and the log gets one warning (per gate) saying so and how to fix it.

**Why:** deny by default. A developer tool that lists every route of the app should be opened only by people someone granted it to on purpose, not by everyone whose role happens to match everything. Other ways in:

- give the people who need it a role without wildcards that grants `api-explorer.view` exactly; or
- bind your own gate that decides differently, for example `({ actor }) => actor?.roles.includes('developer') === true`.

A provider that matches patterns inside a segment (`api-explorer.v*`) or by regular expression can't be detected by these probes: grant the exact permission.

Any function `(context) => boolean | Promise<boolean>` works as a gate; only `true` admits, and a gate that throws denies. With a gate bound, local mode no longer applies.

## Where the operations come from

| `source` | What the page reads | Schemas and examples |
|---|---|---|
| `openapi` | The OpenAPI 3.x document your app serves at `specPath` (`/openapi.json`), fetched by your browser with your session (so the app's own rule for that path applies) | Full: parameters, bodies, responses, from the document |
| `routes` | A minimal OpenAPI 3.1 document the explorer builds from your route table (`app.routes`), served at `<path>/openapi.json` behind the explorer's gate | Paths, methods, path parameters, route names and middleware. Resource routes get their **fields** (and an example body) from the manifest; other bodies are not described |
| `auto` (default) | `openapi` when a `GET` route serves `specPath`, else `routes` | |

**Why two sources:** `@strutvane/framework` (0.4 and 0.5.8 alike) serves an OpenAPI document only from `createHttpApp`; apps built with `Application.configure(...).withRouting(...)` (what `npm create strutvane` makes) have none yet. The `routes` source keeps the explorer useful until the framework generates one (hub RFC-0010 §7), and `auto` switches over by itself once a `GET /openapi.json` route exists.

**Hidden operations:** the page reads your per-actor manifest (`/.well-known/strutvane.json`) and hides resource operations it says you can't use. Other operations are marked **not checked**. Hiding is a convenience: the API still checks every call you send.

## Configuration (`config/api-explorer.ts`)

| Setting | Default | |
|---|---|---|
| `enabled` | `false` (`API_EXPLORER_ENABLED`) | Serve the page |
| `allowProduction` | `false` (`API_EXPLORER_ALLOW_PRODUCTION`) | Allow it with `APP_ENV=production` |
| `path` | `/_strutvane/api-explorer` | Where the page lives |
| `local` | `true` | Local mode (see above) |
| `source` | `auto` | `auto`, `openapi` or `routes` |
| `specPath` | `/openapi.json` | Your OpenAPI document (`openapi` source) |
| `manifestPath` | `/.well-known/strutvane.json` | The per-actor manifest |
| `apiPrefix` | `/api` | The `apiPrefix` you pass to `withRouting` (`routes` source lists routes under it) |
| `tryItOut` | `true` | Show the **Try it** form |
| `maxSpecBytes` | 5 MiB | Largest document the page reads (64 KiB to 50 MiB) |
| `maxResponseBytes` | 1 MiB | Most response bytes shown (1 KiB to 16 MiB) |

An unknown key or a wrong value stops the boot with `api_explorer_invalid_config` naming the setting (only a warning while `enabled` is false). Paths must be plain paths on your own origin: schemes, `//host`, `..` and queries are refused, and `path` may not cover or sit inside `apiPrefix`, `specPath` or `manifestPath`.

## Endpoints (all `GET`/`HEAD`, all behind the gate)

| Path | Answer |
|---|---|
| `/_strutvane/api-explorer` | The page |
| `/_strutvane/api-explorer/assets/app.js`, `app.css` | Its script and stylesheet |
| `/_strutvane/api-explorer/openapi.json` | The `routes` document; `404 api_explorer_no_document` with the `openapi` source |

Other methods answer `405 api_explorer_method_not_allowed`. Every answer is `no-store`, `nosniff`, `X-Frame-Options: DENY`, `Cross-Origin-Resource-Policy: same-origin`, `noindex`.

## Not in 0.1

Code samples, bearer-token try-it-out, Markdown descriptions, YAML or external `$ref`s, API version diffs (after RFC-0010), an admin-panel screen (framework 0.5 screens).

## Development

```bash
npm ci
npm run ci   # Biome, tsc, Vitest with coverage, tsdown, then the built page script run in jsdom
```

The page script is written in TypeScript (`src/client/explorer.ts`) and built into the package as a string literal (`scripts/client-text-plugin.mjs`), so bundling or minifying your server never changes it; see `CLAUDE.md` for the rules that keep it working.

## Author

Strutvane is created and maintained by **Vishwajit Mall** — [@vishwajitvm](https://github.com/vishwajitvm) · vishwajitmall50@gmail.com

Trademarks: see [TRADEMARKS.md](TRADEMARKS.md).
