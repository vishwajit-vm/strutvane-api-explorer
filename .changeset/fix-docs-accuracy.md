---
"@strutvane/api-explorer": patch
---

README: `permissionGate()` refuses any actor that holds a wildcard (`*`, `api-explorer.*`, `*.view`), even one that is also granted `api-explorer.view` exactly, so an `admin` role with `*` can't open the explorer. The README now says so, explains why (deny by default: a developer tool is granted on purpose), and shows the two ways in (a wildcard-free role with the exact grant, or your own gate). Behaviour is unchanged; a test now pins it.
