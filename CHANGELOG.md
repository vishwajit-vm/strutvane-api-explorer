# @strutvane/api-explorer

## 0.1.6

### Patch Changes

- b2b9da3: Accepts @strutvane/framework 0.8: the peer range and `strutvane.compat` add `^0.8.0` (now `^0.4.0 || ^0.5.0 || ^0.6.0 || ^0.7.0 || ^0.8.0`), so the package installs next to framework 0.8.0 and the 0.8 CLI loads it. The lower bound is unchanged.

## 0.1.5

### Patch Changes

- 392fd7c: Accepts @strutvane/framework 0.7: the peer range and `strutvane.compat` become `^0.4.0 || ^0.5.0 || ^0.6.0 || ^0.7.0`, so the package installs next to framework 0.7.0 and the 0.7 CLI loads it. The lower bound is unchanged.

## 0.1.4

### Patch Changes

- bc9cf3d: `node strut add api-explorer` now registers the provider and the config file in the files create-strutvane generates. Its own text patcher refused any provider list with a comment in it and any `defineConfig(() => …)` entry in `config/index.ts`, which every generated app has, so both had to be added by hand. The installer now uses the devkit's `AppPatcher` (`ctx.app`), like the other add-ons. A file in an unfamiliar shape is still left alone, with the lines to add printed (#12).

## 0.1.3

### Patch Changes

- d11181e: Accepts `@strutvane/framework` 0.6. The peer range and `strutvane.compat` are now `^0.4.0 || ^0.5.0 || ^0.6.0`, so the package installs next to framework 0.6 and the 0.6 CLI loads it (the CLI refuses a package whose compat range does not accept its version). No code change: framework 0.5 keeps working as before.

## 0.1.2

### Patch Changes

- 77e46bb: `permissionGate()` admits an `admin` whose role holds `*` plus the exact `api-explorer.view` grant once `config/auth.ts` lists `api-explorer` in `wildcardExclude` (#11). The probe for an action wildcard (`view` on a random resource) no longer refuses an actor whose full `*` it has already shown doesn't reach the explorer. When the gate still refuses an actor who is allowed the permission only through a wildcard, it logs one warning (per gate) that says why and how to fix it, instead of a bare 404. The installer note, the config comment and the README say how to grant it.

## 0.1.1

### Patch Changes

- d27e8a1: README: `permissionGate()` refuses any actor that holds a wildcard (`*`, `api-explorer.*`, `*.view`), even one that is also granted `api-explorer.view` exactly, so an `admin` role with `*` can't open the explorer. The README now says so, explains why (deny by default: a developer tool is granted on purpose), and shows the two ways in (a wildcard-free role with the exact grant, or your own gate). Behaviour is unchanged; a test now pins it.

## 0.1.0

### Minor Changes

- 2e702d8: First release of `@strutvane/api-explorer`, an interactive API explorer for `@strutvane/framework` 0.4 and 0.5 apps. It serves a page at `/_strutvane/api-explorer` that lists the API's operations with parameters, schemas and generated examples, and tries them out from the browser with the user's own session (same origin only, the framework's CSRF token, no redirects followed, no server-side proxy). It reads the app's OpenAPI document when the app serves one, and otherwise builds a minimal one from the route table, adding field schemas from the per-actor manifest; operations the manifest says the actor can't use are hidden. Everything is rendered as text under a nonce and Trusted Types CSP, with no third-party code. It is off unless `API_EXPLORER_ENABLED=true`, refuses `APP_ENV=production` unless `API_EXPLORER_ALLOW_PRODUCTION=true`, and is closed until the app binds a gate (or, on your own machine, local mode). `node strut add api-explorer` writes the config, the env keys and the provider.
