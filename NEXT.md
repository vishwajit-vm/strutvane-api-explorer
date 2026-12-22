# NEXT: `feat/api-explorer-0.1` (@strutvane/api-explorer 0.1)

## 2026-12-23: brought up to `@strutvane/framework` 0.5.8

Worked on `feat/api-explorer-0.1-fw058` (from `feat/api-explorer-0.1` a4b3112), pushed back to `feat/api-explorer-0.1`.

- **Framework:** dev dependency `0.4.2` → `0.5.8`; peer, `strutvane.framework` and `strutvane.compat` `^0.4.0` → `^0.4.0 || ^0.5.0` (no source change, so 0.4 still works as before). The lockfile resolves only from `registry.npmjs.org`. `npm audit --omit=dev --audit-level=high`: 0 vulnerabilities.
- **What broke:** nothing: types, lint, tests, the build and the dist script check all passed on 0.5.8 without a source change.
- **0.5 changes checked against this package:** the CSRF `Origin` check on API writes (0.5.0) accepts the explorer's try-it-out, which sends the page's own `Origin` and the CSRF token (`referrerPolicy: 'same-origin'`, never `Origin: null`); a hidden explorer still answers the app's own 404 (since 0.5.7 that is a small HTML page for a browser navigation, problem+json otherwise), so hiding stays indistinguishable from "not installed"; the default API prefix stays `/api` (decision #138).
- **Framework gaps (RFC §9) re-checked on 0.5.8:** none closed, so no swap. The v2 `Application` still serves no `/openapi.json` (only `createHttpApp` does), there is no `OpenApiDocumentToken`/`openapi.build` hook, no public API base-path token, `/api/auth/*` hook routes are still outside the route table, and there is no public `Gate.allows`.
- **Not done here:** shared access tokens with the inspector (RFC-0026, still open).
- **Tooling:** every synced file is byte-identical to tooling `origin/main` (c7c8497) `canonical/`. tooling `manifest.json` still has **no `api-explorer` target** (not edited here). `CHANGELOG.md` exists; the pending first-release changeset is kept (wording now says 0.4 and 0.5).
- **Gate** (`npm ci`, then `npm run ci` 3× in a row): 3 runs in a row green from a fresh `npm ci` (02:55, 02:56, 02:57 IST, each exit 0): 9 files, 271 tests passed, coverage 98.89 / 94.79 / 97.58 / 99.34 (stmts / branches / funcs / lines), build OK, dist script check OK. Logs: `packages/_work/_test-logs/api-explorer-058-gate{1,2,3}.log`.
- **Next:** the lead accepts RFC-0024 (hub#49) and sets up the npm trusted publisher; add an `api-explorer` target to tooling `manifest.json`; then merge the PR (never `changeset version` or `RELEASE_ENABLED` before that).

Started 2026-12-13 by an agent for the account A coordinator. From `origin/main` 66bdb4c (README + LICENSE only). Pushed; no PR (the coordinator opens it).

## Done

- Scaffold: synced library-profile files copied verbatim from strutvane-tooling `origin/main` (c7c8497), package.json (peer `^0.4.0`, dev framework 0.4.2, jsdom 31.0.1, rolldown 1.3.4 for the dist check), lockfile, minor changeset, CHANGELOG heading.
- `RFC.md`: design (sources `openapi` / `routes` / `auto`), access, try-it-out, hiding by manifest, rendering + CSP, the vendoring decision (`npm view`, 2026-12-13), framework gaps, threat model.
- Server: settings, activation, access (inspector's rules + an `Origin` check; local mode also needs a loopback or unset `APP_URL`), the `routes` document from `app.routes`, page shell (nonce + Trusted Types CSP, no inline script/style), assets, gated handler, provider (`http.onRequest`, after `auth.identity`), installer (config, env keys, provider, config index).
- Client (`src/client/explorer.ts`): TypeScript built into a string literal at build time (`scripts/client-text-plugin.mjs`); textContent only; bounded refs, examples, outlines; same-origin try-it-out with the framework's CSRF token and the real `Origin`.
- Security review (security-reviewer agent, 2026-12-13): no critical/high. Fixed: try-it-out referrer policy (unsafe calls were refused by the CSRF check), local mode switched off for a non-loopback `APP_URL`, bounded/memoized `$ref` walks, served script as a build-time string, try-it-out errors always shown, explorer `path` may not overlap the API/document/manifest, probe permissions made once per gate, `Origin` check, installer leaves nested lists alone. Each with tests. One residual item is reported to the coordinator, not here (HANDOFF §2.7).
- Checked in Chromium (Browser pane, local demo server in `.vitest/`, not committed): CSP and Trusted Types enforced, no console errors, try-it-out GET/POST, signed-in POST passes the CSRF check (and a wrong token gets 419), `..` refused, redirect not followed.

## Gate *(agent-reported)*

`npm.cmd run ci` 3 runs in a row after the review fixes, each exit 0: 9 files, 271 tests passed, coverage 98.89 / 94.79 / 97.58 / 99.34 (stmts / branches / funcs / lines), build OK, dist check OK (also re-bundled with minify and keepNames). Logs: `packages/_work/_test-logs/api-explorer-gate2-{1,2,3}.log`. Before the review: 249 tests, 3 runs green (`api-explorer-gate{1,2,3}.log`).

## Next

- Coordinator: re-run the gate, open the PR, port `RFC.md` to the hub (next free RFC number), add `api-explorer` to tooling `manifest.json` targets, decide the open questions in the report (local-mode residual risk, shared with the inspector).
- After framework gaps close: read the framework's v2 OpenAPI document (RFC-0010 §7) and a server-side document token; per-actor filtering on the server.
