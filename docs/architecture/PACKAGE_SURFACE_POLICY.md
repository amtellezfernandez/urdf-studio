# Package and native viewer policy

The npm package includes native viewer runtimes. Counting every third-party
file against the application-source budget makes package checks sensitive to
upstream distribution layout rather than application growth.

## Budgets and review

- Keep the existing 1,500 non-vendor entry limit and the **whole-package**
  60 MiB compressed / 120 MiB unpacked limits. Unregistered paths, including new
  viewer code, count against the non-vendor limit.
- Register a separately budgeted, immutable vendor distribution in
  `tools/scripts/packageSurfaceParams.js` only when justified. Each entry has
  an exact directory boundary, approved package name and version, shipped
  license, count/size caps, and SHA-256 of the entire shipped file tree.
  The denylist and global byte caps still apply to every file.
- When deliberately updating a vendor distribution, review its upstream source,
  dependency/security and license changes; regenerate the content digest from
  the npm pack inventory (sorted relative path, NUL, SHA-256 of bytes, newline).
  Update the version/hash and individual budgets only if the reviewed upgrade
  requires it. Do not register first-party app folders to bypass the core cap.
- Generated dependency copies (MaterialX npm assets) are rebuilt from the lockfile
  at installation/build and must not enter the npm package or Git history.
- The scalar-declaration audit excludes only explicitly registered immutable
  vendor bundles and generated MaterialX artifacts. Local adapters, modified
  viewer sources and application code remain audited. Prefer structured config
  objects; do not wholesale regenerate the existing scalar baseline for unrelated
  changes. This migration adds only previously present signatures verified against
  the unmodified base commit, not new declarations introduced by the PR.

## Verification

`npm run package:check` validates the actual npm pack inventory, not merely the
Git tree. `npm run policy-check` validates source rules; `npm test` includes
negative regression tests for bypasses, tampering and missing licensing.

Longer term, migrate MuJoCo's old checked-in Three.js tree to a reproducible
locked dependency/build artifact, with compatibility tests. Avoid swapping its
version as part of this policy-only change.
