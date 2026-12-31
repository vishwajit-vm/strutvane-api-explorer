# @strutvane/api-explorer

## 0.1.1

### Patch Changes

- d27e8a1: README: `permissionGate()` refuses any actor that holds a wildcard (`*`, `api-explorer.*`, `*.view`), even one that is also granted `api-explorer.view` exactly, so an `admin` role with `*` can't open the explorer. The README now says so, explains why (deny by default: a developer tool is granted on purpose), and shows the two ways in (a wildcard-free role with the exact grant, or your own gate). Behaviour is unchanged; a test now pins it.

## 0.1.0

### Minor Changes

- 2e702d8: First release of `@strutvane/api-explorer`, an interactive API explorer for `@strutvane/framework` 0.4 and 0.5 apps. It serves a page at `/_strutvane/api-explorer` that lists the API's operations with parameters, schemas and generated examples, and tries them out from the browser with the user's own session (same origin only, the framework's CSRF token, no redirects followed, no server-side proxy). It reads the app's OpenAPI document when the app serves one, and otherwise builds a minimal one from the route table, adding field schemas from the per-actor manifest; operations the manifest says the actor can't use are hidden. Everything is rendered as text under a nonce and Trusted Types CSP, with no third-party code. It is off unless `API_EXPLORER_ENABLED=true`, refuses `APP_ENV=production` unless `API_EXPLORER_ALLOW_PRODUCTION=true`, and is closed until the app binds a gate (or, on your own machine, local mode). `node strut add api-explorer` writes the config, the env keys and the provider.
