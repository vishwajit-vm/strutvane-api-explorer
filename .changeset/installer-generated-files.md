---
'@strutvane/api-explorer': patch
---

`node strut add api-explorer` now registers the provider and the config file in the files create-strutvane generates. Its own text patcher refused any provider list with a comment in it and any `defineConfig(() => …)` entry in `config/index.ts`, which every generated app has, so both had to be added by hand. The installer now uses the devkit's `AppPatcher` (`ctx.app`), like the other add-ons. A file in an unfamiliar shape is still left alone, with the lines to add printed (#12).
