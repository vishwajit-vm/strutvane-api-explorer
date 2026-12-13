# NEXT: `feat/api-explorer-0.1` (@strutvane/api-explorer 0.1)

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
