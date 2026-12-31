---
'@strutvane/api-explorer': patch
---

`permissionGate()` admits an `admin` whose role holds `*` plus the exact `api-explorer.view` grant once `config/auth.ts` lists `api-explorer` in `wildcardExclude` (#11). The probe for an action wildcard (`view` on a random resource) no longer refuses an actor whose full `*` it has already shown doesn't reach the explorer. When the gate still refuses an actor who is allowed the permission only through a wildcard, it logs one warning (per gate) that says why and how to fix it, instead of a bare 404. The installer note, the config comment and the README say how to grant it.
