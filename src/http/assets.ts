/**
 * The page's stylesheet and script, served as same-origin files under `<path>/assets/`. Both are
 * fixed text built once per process: nothing in them comes from a request or from the document.
 *
 * Element styles are set through classes, never `style` attributes, so the strict CSP needs no
 * `'unsafe-inline'`.
 *
 * @module
 */
import embedded from 'virtual:strutvane-api-explorer-client'

/** The stylesheet. Light and dark themes from the OS, high contrast where asked. */
export const STYLE: string = `
:root{--bg:#f6f7f9;--panel:#fff;--text:#1b1d23;--muted:#5d6170;--border:#d8dae1;--accent:#2f5bd3;
--ok:#1d7a4c;--warn:#9a6200;--bad:#c0362c;--code:#eef0f4;color-scheme:light}
@media (prefers-color-scheme:dark){:root{--bg:#111318;--panel:#1a1c22;--text:#e8e9ee;--muted:#a1a4b2;
--border:#30333c;--accent:#8fa8ff;--ok:#6fd3a0;--warn:#f0b75a;--bad:#ff7b70;--code:#22252d;color-scheme:dark}}
@media (prefers-contrast:more){:root{--muted:var(--text);--border:var(--text)}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--text);font:14px/1.45 system-ui,-apple-system,"Segoe UI",sans-serif}
.skip{position:absolute;left:-999px}.skip:focus{left:8px;top:8px;background:var(--panel);padding:6px;z-index:9}
header{display:flex;flex-wrap:wrap;gap:12px;align-items:center;justify-content:space-between;padding:10px 16px;
border-bottom:1px solid var(--border);background:var(--panel)}
h1{font-size:16px;margin:0}h2{font-size:15px;margin:18px 0 8px}h4{font-size:13px;margin:12px 0 4px}
main{padding:12px 16px;max-width:1200px;margin:0 auto}
label{display:flex;flex-direction:column;gap:2px;font-size:12px;color:var(--muted);margin:6px 0}
label.filter{flex-direction:row;align-items:center;gap:8px;margin:0}
input,textarea,button{font:inherit;color:var(--text);background:var(--panel);border:1px solid var(--border);border-radius:6px;padding:4px 8px}
input{min-height:30px;min-width:240px}textarea{width:100%;font-family:ui-monospace,Consolas,monospace;font-size:12px}
button{cursor:pointer;min-height:32px}button.send{margin-top:8px;border-color:var(--accent);color:var(--accent);font-weight:600}
:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.status{color:var(--muted);font-size:12px;min-height:18px;margin:2px 0 8px}.status.error,.error{color:var(--bad)}
.notice{background:var(--panel);border:1px solid var(--border);border-left:3px solid var(--warn);border-radius:6px;padding:6px 10px;margin:6px 0;font-size:13px}
details.op{background:var(--panel);border:1px solid var(--border);border-radius:8px;margin:6px 0}
details.op>summary{cursor:pointer;padding:6px 10px;display:flex;flex-wrap:wrap;gap:8px;align-items:baseline}
.method{display:inline-block;min-width:64px;font:600 12px ui-monospace,Consolas,monospace}
.m-get{color:var(--ok)}.m-post{color:var(--accent)}.m-put,.m-patch{color:var(--warn)}.m-delete{color:var(--bad)}.m-other{color:var(--muted)}
.path{font:13px ui-monospace,Consolas,monospace;word-break:break-all}.summary{color:var(--muted)}
.badge{font-size:11px;border:1px solid var(--border);border-radius:999px;padding:0 8px;color:var(--muted)}
.op-body{padding:4px 14px 12px;border-top:1px solid var(--border)}
.desc{white-space:pre-wrap;word-break:break-word}.facts{color:var(--muted);font-size:12px;word-break:break-word}
table{border-collapse:collapse;width:100%;font-size:13px}th,td{text-align:left;padding:4px 6px;border-bottom:1px solid var(--border);vertical-align:top}
.mono{font-family:ui-monospace,Consolas,monospace;font-size:12px;word-break:break-all}
pre{margin:4px 0;padding:8px;background:var(--code);border-radius:6px;overflow:auto;max-height:360px;font-size:12px;
font-family:ui-monospace,Consolas,monospace;white-space:pre-wrap;word-break:break-word}
.response{margin:6px 0 10px}.try{margin-top:14px;border-top:1px dashed var(--border);padding-top:6px}
.status-ok{color:var(--ok);font-weight:600}.status-bad{color:var(--bad);font-weight:600}
`

/**
 * The page's script: `src/client/explorer.ts` turned into a string literal at build time
 * (`scripts/client-text-plugin.mjs`), so bundling or minifying the app's server can never change
 * it.
 *
 * @example
 * pageScript().startsWith('(function () {') // true
 */
export function pageScript(): string {
  return embedded
}
