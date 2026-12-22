# CLAUDE.md: Strutvane API explorer (`@strutvane/api-explorer`)

Project memory for Claude Code in this repository. Keep it short, accurate and current.

## Ecosystem memory (shared by every Strutvane repo)

@.claude/ECOSYSTEM.md

## What this repo is

An interactive API explorer for Strutvane apps: a page at `/_strutvane/api-explorer` that lists the API's operations (parameters, schemas, examples) and tries them out from the browser with the user's own session. An **add-on**: depends only on `@strutvane/framework` (peer `^0.4.0 || ^0.5.0`, dev 0.5.8) through its public subpaths, never on another add-on. Design: `RFC.md` (to be ported to the hub).

## Status

- 0.1 in development on `feat/api-explorer-0.1`. See `NEXT.md` and `RELEASE-READINESS.md`.
- Not yet a target in strutvane-tooling's `manifest.json`: the synced files were copied verbatim from tooling `origin/main` (see NEXT.md).

## Code map

| Path | What |
|---|---|
| `src/settings.ts` | `config/api-explorer.ts` validation (unknown keys refused) |
| `src/activation.ts` | Off / on / production refused / production allowed |
| `src/access.ts` | Deny-by-default access (the inspector's rules): same-origin only, local mode, `permissionGate()` (exact grant) |
| `src/document/routes.ts` | The `routes` source: a minimal OpenAPI 3.1 document from `app.routes` |
| `src/http/*` | The page shell, the assets, the gated handler, RFC 9457 responses |
| `src/client/explorer.ts` | The page's script, written in TypeScript; `scripts/client-text-plugin.mjs` turns the text of its functions into a string literal at build (and test) time; every function in it must be self-contained |
| `src/provider.ts` | Service provider: the `http.onRequest` hook, tokens |
| `src/installer.ts`, `src/install/*` | `node strut add api-explorer` |

## Commands

- `npm run ci`: Biome → tsc → Vitest with coverage (90/90/85/90) → tsdown → `scripts/check-dist-script.mjs` (runs the built page script in jsdom, also after re-bundling with minify and keepNames). No Docker, no database.

## Gotchas

- `src/client/explorer.ts` is shipped to the browser as the text of its functions (Node's type stripping, at build time). Functions there may only use browser globals and each other (no imports, no module constants), and must be listed in `CLIENT_FUNCTIONS`. `test/client-script.test.ts` and `scripts/check-dist-script.mjs` run the served text to catch a break.
- Try-it-out uses `referrerPolicy: 'same-origin'`: `no-referrer` makes browsers send `Origin: null` on unsafe requests, which the framework's CSRF check refuses.
- Put document, manifest and response text on the page with `textContent` only. Never `innerHTML` & co. (a test scans the served script).
- Try-it-out is browser-side and same-origin only; never add a server-side proxy.
- The test client's `actor` only works with `APP_ENV=testing`; local-mode tests use `APP_ENV=local` and no actor.

## Boundaries (non-negotiable)

- Connections used: hooks (`http.onRequest`), container tokens (`HooksToken`, `LoggerToken`, `PermissionProviderToken`, `ApiExplorerGateToken`), HTTP + manifest (in the browser), installer. Reads the public `app.routes`.
